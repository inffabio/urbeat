package com.urbeat.nativeprint;

import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothSocket;
import android.content.Context;

import java.io.IOException;
import java.io.OutputStream;
import java.util.UUID;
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
 * ESC/POS over Bluetooth SPP, for the 58 mm printers most Brazilian stores already own.
 *
 * <p>Mirrors {@link EscPosTcpSender}: the distinction that matters for the agent is whether bytes
 * may have reached the printer. A failed {@code connect} sends nothing; a write that times out after
 * the socket opened may have printed half a ticket and must be reported as ambiguous.
 *
 * <p>The printer is paired ahead of time — the agent has no screen to run discovery on. The MAC
 * comes from the target snapshot the server froze onto the job, and the RFCOMM channel is looked up
 * through the standard serial-port UUID, so no channel number is guessed.
 *
 * <p>The app context is installed once by the plugin/service. Without it the class refuses to touch
 * Android's Bluetooth stack, which keeps it loadable (and its failure path testable) on the JVM.
 */
public final class EscPosBluetoothSender {

    private static final Pattern MAC_PATTERN =
        Pattern.compile("^([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$");

    private static final ExecutorService IO_EXECUTOR =
        Executors.newCachedThreadPool(new ThreadFactory() {
            @Override
            public Thread newThread(Runnable runnable) {
                Thread thread = new Thread(runnable, "urbeat-escpos-bluetooth");
                thread.setDaemon(true);
                return thread;
            }
        });

    /** Set by the plugin/service on the main thread before any job can be printed. */
    private static volatile Context appContext;

    private EscPosBluetoothSender() {
    }

    public enum Status {
        SENT,
        UNAVAILABLE,
        INVALID_MAC,
        INVALID_DATA,
        BLUETOOTH_OFF,
        PERMISSION_DENIED,
        CONNECT_TIMEOUT,
        CONNECT_FAILED,
        WRITE_TIMEOUT,
        WRITE_FAILED
    }

    public static final class Result {
        public final Status status;
        public final String message;
        /** True once the socket connected: from then on the printer may have seen bytes. */
        public final boolean writeStarted;

        Result(Status status, boolean writeStarted, String message) {
            this.status = status;
            this.writeStarted = writeStarted;
            this.message = message;
        }

        public boolean isSent() {
            return status == Status.SENT;
        }
    }

    /** The application context is what reaches Android's Bluetooth stack; the WebView is not needed. */
    public static void installAppContext(Context context) {
        if (context != null) {
            appContext = context.getApplicationContext();
        }
    }

    public static boolean isInstalled() {
        return appContext != null;
    }

    public static Result send(
        String macAddress, byte[] payload, int connectTimeoutMs, int writeTimeoutMs) {

        if (payload == null || payload.length == 0) {
            return new Result(Status.INVALID_DATA, false, "O conteudo do cupom chegou vazio.");
        }
        if (macAddress == null || !MAC_PATTERN.matcher(macAddress.trim()).matches()) {
            return new Result(
                Status.INVALID_MAC,
                false,
                "O endereco Bluetooth da impressora nao e valido: " + macAddress);
        }

        Context context = appContext;
        if (context == null) {
            return new Result(
                Status.UNAVAILABLE,
                false,
                "O agente nao conseguiu falar com o Bluetooth deste aparelho.");
        }

        BluetoothAdapter adapter;
        try {
            BluetoothManager manager = context.getSystemService(BluetoothManager.class);
            adapter = manager == null ? null : manager.getAdapter();
        } catch (SecurityException error) {
            return permissionDenied();
        }

        if (adapter == null) {
            return new Result(Status.UNAVAILABLE, false, "Este aparelho nao tem Bluetooth.");
        }

        try {
            if (!adapter.isEnabled()) {
                return new Result(
                    Status.BLUETOOTH_OFF,
                    false,
                    "O Bluetooth do celular esta desligado. Ligue o Bluetooth e pareie a impressora.");
            }

            // Discovery slows SPP connects down and drops half of them.
            adapter.cancelDiscovery();

            BluetoothDevice device = adapter.getRemoteDevice(macAddress.trim().toUpperCase());
            BluetoothSocket socket = device.createRfcommSocketToServiceRecord(
                UUID.fromString(PrintAgentTarget.SPP_UUID));

            return print(socket, payload, connectTimeoutMs, writeTimeoutMs);
        } catch (IllegalArgumentException error) {
            return new Result(
                Status.INVALID_MAC, false, "O endereco Bluetooth da impressora nao e valido: " + macAddress);
        } catch (SecurityException error) {
            return permissionDenied();
        } catch (IOException error) {
            return new Result(
                Status.CONNECT_FAILED,
                false,
                "Nao foi possivel preparar a conexao Bluetooth (" + error.getMessage() + ").");
        }
    }

    private static Result print(
        final BluetoothSocket socket, final byte[] payload, int connectTimeoutMs, int writeTimeoutMs) {

        Future<Void> connecting = IO_EXECUTOR.submit(new Callable<Void>() {
            @Override
            public Void call() throws IOException {
                socket.connect();
                return null;
            }
        });

        try {
            connecting.get(connectTimeoutMs, TimeUnit.MILLISECONDS);
        } catch (TimeoutException error) {
            connecting.cancel(true);
            closeQuietly(socket);
            return new Result(
                Status.CONNECT_TIMEOUT,
                false,
                "A impressora Bluetooth demorou demais para responder. Confira se ela esta ligada e pareada.");
        } catch (ExecutionException error) {
            closeQuietly(socket);
            return new Result(
                Status.CONNECT_FAILED,
                false,
                "Nao foi possivel conectar na impressora Bluetooth. Confira se ela esta ligada e pareada.");
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            closeQuietly(socket);
            return new Result(Status.CONNECT_FAILED, false, "A conexao Bluetooth foi interrompida.");
        }

        return write(socket, payload, writeTimeoutMs);
    }

    private static Result write(final BluetoothSocket socket, final byte[] payload, int writeTimeoutMs) {
        final OutputStream stream;
        try {
            stream = socket.getOutputStream();
        } catch (IOException error) {
            closeQuietly(socket);
            return new Result(
                Status.WRITE_FAILED,
                true,
                "A impressora Bluetooth nao aceitou os dados (" + error.getMessage() + ").");
        }

        try {
            Future<Void> writing = IO_EXECUTOR.submit(new Callable<Void>() {
                @Override
                public Void call() throws IOException {
                    stream.write(payload);
                    stream.flush();
                    return null;
                }
            });

            try {
                writing.get(writeTimeoutMs, TimeUnit.MILLISECONDS);
            } catch (TimeoutException error) {
                writing.cancel(true);
                closeQuietly(socket);
                return new Result(
                    Status.WRITE_TIMEOUT, true, "A impressora Bluetooth parou de aceitar dados.");
            }
            return new Result(Status.SENT, true, null);
        } catch (ExecutionException error) {
            return new Result(
                Status.WRITE_FAILED, true, "Falha ao enviar os dados para a impressora Bluetooth.");
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            return new Result(Status.WRITE_FAILED, true, "O envio Bluetooth foi interrompido.");
        } finally {
            closeQuietly(socket);
        }
    }

    private static Result permissionDenied() {
        return new Result(
            Status.PERMISSION_DENIED,
            false,
            "O app nao tem permissao para usar o Bluetooth. Abra a tela de impressao e permita o acesso quando o Android pedir.");
    }

    private static void closeQuietly(BluetoothSocket socket) {
        try {
            socket.close();
        } catch (IOException ignored) {
            // Nothing left to do with a socket that cannot close.
        }
    }
}
