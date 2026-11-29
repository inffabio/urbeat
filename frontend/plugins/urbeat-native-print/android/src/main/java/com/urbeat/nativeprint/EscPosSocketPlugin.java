package com.urbeat.nativeprint;

import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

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
 * Raw ESC/POS over TCP from the phone itself.
 *
 * <p>The browser cannot open a socket, so the WebApi path sends the bytes from the server — which
 * only works when the printer sits on the API's network. A phone on the store's Wi-Fi can talk to
 * the printer directly, and this plugin is that path for Android and iOS.
 *
 * <p>A write to port 9100 is not acknowledged by the printer: getting `OutputStream.write` back
 * without an error is the only success signal there is, and it is what this plugin reports.
 */
@CapacitorPlugin(name = "EscPosSocket")
public class EscPosSocketPlugin extends Plugin {

    static final int DEFAULT_CONNECT_TIMEOUT_MS = 4000;
    static final int DEFAULT_WRITE_TIMEOUT_MS = 10000;
    private static final int MAX_TIMEOUT_MS = 60000;

    /** Hostname or IPv4 literal; the target is validated here because Java's resolver accepts more. */
    private static final Pattern HOST_PATTERN = Pattern.compile("^[A-Za-z0-9]([A-Za-z0-9.\\-]{0,252})$");

    /**
     * Sockets cannot be interrupted, but a write that never returns can be abandoned: the future is
     * cancelled, the socket closed underneath it, and the seller hears about it in seconds instead
     * of watching a spinner forever.
     */
    private final ExecutorService writeExecutor = Executors.newCachedThreadPool(new ThreadFactory() {
        @Override
        public Thread newThread(Runnable runnable) {
            Thread thread = new Thread(runnable, "urbeat-escpos-write");
            thread.setDaemon(true);
            return thread;
        }
    });

    /** Confirms the printer answers on that port, without sending a byte. */
    @PluginMethod
    public void ping(PluginCall call) {
        Target target;
        try {
            target = validate(call);
        } catch (IllegalArgumentException error) {
            call.reject(error.getMessage(), error instanceof PortException ? "INVALID_PORT" : "INVALID_HOST");
            return;
        }

        int connectTimeoutMs = timeout(call, "connectTimeoutMs", DEFAULT_CONNECT_TIMEOUT_MS);

        Socket socket = new Socket();
        try {
            socket.connect(new InetSocketAddress(target.host, target.port), connectTimeoutMs);
            JSObject result = new JSObject();
            result.put("reachable", true);
            call.resolve(result);
        } catch (SocketTimeoutException error) {
            call.reject("Timed out connecting to " + target.host + ":" + target.port, "CONNECT_TIMEOUT");
        } catch (IOException error) {
            call.reject("Could not connect to " + target.host + ":" + target.port, "CONNECT_FAILED", error);
        } finally {
            closeQuietly(socket);
        }
    }

    @PluginMethod
    public void send(PluginCall call) {
        Target target;
        try {
            target = validate(call);
        } catch (IllegalArgumentException error) {
            call.reject(error.getMessage(), error instanceof PortException ? "INVALID_PORT" : "INVALID_HOST");
            return;
        }

        byte[] payload = decode(call.getString("base64Data", ""));
        if (payload == null) {
            call.reject("The payload is not valid base64", "INVALID_DATA");
            return;
        }
        if (payload.length == 0) {
            call.reject("The payload is empty", "INVALID_DATA");
            return;
        }

        int connectTimeoutMs = timeout(call, "connectTimeoutMs", DEFAULT_CONNECT_TIMEOUT_MS);
        int writeTimeoutMs = timeout(call, "writeTimeoutMs", DEFAULT_WRITE_TIMEOUT_MS);

        // Capacitor already runs plugin methods on a background thread, so the connect can block
        // here; the write gets its own thread only so it can be time-boxed.
        Socket socket = new Socket();
        try {
            socket.connect(new InetSocketAddress(target.host, target.port), connectTimeoutMs);
        } catch (SocketTimeoutException error) {
            closeQuietly(socket);
            call.reject("Timed out connecting to " + target.host + ":" + target.port, "CONNECT_TIMEOUT");
            return;
        } catch (IOException error) {
            closeQuietly(socket);
            call.reject("Could not connect to " + target.host + ":" + target.port, "CONNECT_FAILED", error);
            return;
        }

        try {
            write(socket, payload, writeTimeoutMs);
            JSObject result = new JSObject();
            result.put("bytes", payload.length);
            call.resolve(result);
        } catch (TimeoutException error) {
            call.reject("The printer stopped accepting data", "WRITE_TIMEOUT");
        } catch (ExecutionException error) {
            call.reject("Writing to the printer failed", "WRITE_FAILED", new IOException(error.getCause()));
        } catch (IOException error) {
            call.reject("Writing to the printer failed", "WRITE_FAILED", error);
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            call.reject("Writing to the printer was interrupted", "WRITE_FAILED", new IOException(error));
        } finally {
            closeQuietly(socket);
        }
    }

    @Override
    protected void handleOnDestroy() {
        writeExecutor.shutdownNow();
        super.handleOnDestroy();
    }

    private void write(Socket socket, final byte[] payload, int writeTimeoutMs)
        throws TimeoutException, ExecutionException, InterruptedException, IOException {

        final OutputStream stream = socket.getOutputStream();
        Future<Void> pending = writeExecutor.submit(new Callable<Void>() {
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

    /** The address the seller typed; a blank one would otherwise connect to the local device. */
    private Target validate(PluginCall call) {
        String host = call.getString("host", "").trim();
        if (host.isEmpty() || !HOST_PATTERN.matcher(host).matches()) {
            throw new IllegalArgumentException("Invalid printer host: " + host);
        }

        Integer port = call.getInt("port");
        if (port == null || port < 1 || port > 65535) {
            throw new PortException("Invalid printer port: " + port);
        }

        return new Target(host, port);
    }

    private int timeout(PluginCall call, String name, int fallback) {
        Integer value = call.getInt(name);
        if (value == null || value <= 0 || value > MAX_TIMEOUT_MS) {
            return fallback;
        }
        return value;
    }

    private byte[] decode(String base64Data) {
        try {
            return Base64.decode(base64Data, Base64.DEFAULT);
        } catch (IllegalArgumentException error) {
            return null;
        }
    }

    private void closeQuietly(Socket socket) {
        try {
            socket.close();
        } catch (IOException ignored) {
            // Nothing left to do with a socket that cannot close.
        }
    }

    private static final class Target {
        final String host;
        final int port;

        Target(String host, int port) {
            this.host = host;
            this.port = port;
        }
    }

    /** Distinguishes the two 400s so the screen can name the offending field. */
    private static final class PortException extends IllegalArgumentException {
        PortException(String message) {
            super(message);
        }
    }
}
