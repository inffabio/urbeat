package com.urbeat.nativeprint;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.regex.Pattern;

/**
 * Raw ESC/POS over TCP, shared by the screen's printer test and the background print agent.
 *
 * <p>A write to port 9100 is never acknowledged by the printer: getting {@code OutputStream.write}
 * back without an error is the only success signal there is, and it is what this class reports.
 *
 * <p>The two callers differ in what they do with a failure. The screen just shows the message; the
 * agent has to tell the server whether the printer may have received bytes — which is the whole
 * point of {@link Result#writeStarted}. A failure before the socket is connected cannot have
 * printed anything; a failure after it can have printed part of the ticket.
 *
 * <p>The executor is a single static daemon pool, never shut down. The old per-plugin executor was
 * closed with the Bridge, which was fine while the socket only lived inside the WebView; the agent
 * outlives the Bridge, so the pool has to as well. Daemon threads die with the process.
 */
public final class EscPosTcpSender {

    public static final int DEFAULT_CONNECT_TIMEOUT_MS = 4000;
    public static final int DEFAULT_WRITE_TIMEOUT_MS = 10000;
    private static final int MAX_TIMEOUT_MS = 60000;

    /** Hostname or IPv4 literal; the target is validated here because Java's resolver accepts more. */
    private static final Pattern HOST_PATTERN = Pattern.compile("^[A-Za-z0-9]([A-Za-z0-9.\\-]{0,252})$");

    /**
     * Sockets cannot be interrupted, but a write that never returns can be abandoned: the future is
     * cancelled, the socket closed underneath it, and the caller hears about it in seconds instead
     * of watching a spinner forever.
     */
    private static final ExecutorService WRITE_EXECUTOR = Executors.newCachedThreadPool(new ThreadFactory() {
        @Override
        public Thread newThread(Runnable runnable) {
            Thread thread = new Thread(runnable, "urbeat-escpos-write");
            thread.setDaemon(true);
            return thread;
        }
    });

    private EscPosTcpSender() {
    }

    /** What happened, precise enough for the plugin's error codes and for the agent's ack. */
    public enum Status {
        SENT,
        INVALID_HOST,
        INVALID_PORT,
        INVALID_DATA,
        CONNECT_TIMEOUT,
        CONNECT_FAILED,
        WRITE_TIMEOUT,
        WRITE_FAILED
    }

    public static final class Result {
        public final Status status;
        public final String address;
        /** True once the socket connected: from then on the printer may have seen bytes. */
        public final boolean writeStarted;
        public final String message;

        Result(Status status, String address, boolean writeStarted, String message) {
            this.status = status;
            this.address = address;
            this.writeStarted = writeStarted;
            this.message = message;
        }

        public boolean isSent() {
            return status == Status.SENT;
        }
    }

    /** Confirms the printer answers on that port, without sending a byte. */
    public static Result probe(String host, Integer port, Integer connectTimeoutMs) {
        String address = host + ":" + port;
        if (!isValidHost(host)) {
            return new Result(Status.INVALID_HOST, address, false, "Invalid printer host: " + host);
        }
        if (!isValidPort(port)) {
            return new Result(Status.INVALID_PORT, address, false, "Invalid printer port: " + port);
        }

        Socket socket = new Socket();
        try {
            socket.connect(new InetSocketAddress(host, port), connectTimeout(connectTimeoutMs));
            return new Result(Status.SENT, address, false, null);
        } catch (SocketTimeoutException error) {
            return new Result(Status.CONNECT_TIMEOUT, address, false, "Timed out connecting to " + address);
        } catch (IOException error) {
            return new Result(Status.CONNECT_FAILED, address, false, "Could not connect to " + address);
        } finally {
            closeQuietly(socket);
        }
    }

    /** Writes the bytes as they are. The caller is the one that decides what a failure means. */
    public static Result send(
        String host, Integer port, byte[] payload, Integer connectTimeoutMs, Integer writeTimeoutMs) {

        String address = host + ":" + port;
        if (!isValidHost(host)) {
            return new Result(Status.INVALID_HOST, address, false, "Invalid printer host: " + host);
        }
        if (!isValidPort(port)) {
            return new Result(Status.INVALID_PORT, address, false, "Invalid printer port: " + port);
        }
        if (payload == null || payload.length == 0) {
            return new Result(Status.INVALID_DATA, address, false, "The payload is empty");
        }

        Socket socket = new Socket();
        try {
            socket.connect(new InetSocketAddress(host, port), connectTimeout(connectTimeoutMs));
        } catch (SocketTimeoutException error) {
            closeQuietly(socket);
            return new Result(Status.CONNECT_TIMEOUT, address, false, "Timed out connecting to " + address);
        } catch (IOException error) {
            closeQuietly(socket);
            return new Result(Status.CONNECT_FAILED, address, false, "Could not connect to " + address);
        }

        try {
            write(socket, payload, writeTimeout(writeTimeoutMs));
            return new Result(Status.SENT, address, true, null);
        } catch (TimeoutException error) {
            return new Result(Status.WRITE_TIMEOUT, address, true, "The printer stopped accepting data");
        } catch (ExecutionException error) {
            return new Result(Status.WRITE_FAILED, address, true, "Writing to the printer failed");
        } catch (IOException error) {
            return new Result(Status.WRITE_FAILED, address, true, "Writing to the printer failed");
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            return new Result(Status.WRITE_FAILED, address, true, "Writing to the printer was interrupted");
        } finally {
            closeQuietly(socket);
        }
    }

    public static boolean isValidHost(String host) {
        return host != null && !host.isEmpty() && HOST_PATTERN.matcher(host).matches();
    }

    public static boolean isValidPort(Integer port) {
        return port != null && port >= 1 && port <= 65535;
    }

    public static int connectTimeout(Integer value) {
        return clampTimeout(value, DEFAULT_CONNECT_TIMEOUT_MS);
    }

    public static int writeTimeout(Integer value) {
        return clampTimeout(value, DEFAULT_WRITE_TIMEOUT_MS);
    }

    private static int clampTimeout(Integer value, int fallback) {
        if (value == null || value <= 0 || value > MAX_TIMEOUT_MS) return fallback;
        return value;
    }

    private static void write(Socket socket, final byte[] payload, int writeTimeoutMs)
        throws TimeoutException, ExecutionException, InterruptedException, IOException {

        final OutputStream stream = socket.getOutputStream();
        Future<Void> pending = WRITE_EXECUTOR.submit(new Callable<Void>() {
            @Override
            public Void call() throws IOException {
                stream.write(payload);
                stream.flush();
                return null;
            }
        });

        try {
            pending.get(writeTimeoutMs, TimeUnit.MILLISECONDS);
        } catch (TimeoutException | ExecutionException | InterruptedException error) {
            // Closing the socket is what actually unblocks the abandoned write.
            pending.cancel(true);
            closeQuietly(socket);
            throw error;
        }
    }

    private static void closeQuietly(Socket socket) {
        try {
            socket.close();
        } catch (IOException ignored) {
            // Nothing left to do with a socket that cannot close.
        }
    }
}
