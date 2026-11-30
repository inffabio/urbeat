package com.urbeat.nativeprint;

import android.util.Base64;

/**
 * Turns one claimed job into bytes on the printer, and reports what happened with enough detail for
 * the server's three outcomes.
 *
 * <p>The distinction the whole design hangs on is {@code failed} versus {@code ambiguous}:
 *
 * <ul>
 *   <li>{@code failed} means the printer certainly did not print — bad base64, a corrupted payload,
 *       no target, a connection that never opened. Nothing reached the paper, so the job is parked
 *       on the store's attention list and the seller can queue a reprint from the dashboard.
 *   <li>{@code ambiguous} means bytes may have reached the printer — a write that timed out or a
 *       connection reset after it was established. Re-sending could print a second copy, so the job
 *       is parked with a warning instead, for the seller to check the counter before reprinting.
 * </ul>
 *
 * <p>Nothing here touches Android except {@code Base64}, which keeps the decision testable.
 */
public final class PrintAgentExecutor {

    /** The three values the ack endpoint accepts. */
    public static final String OUTCOME_COMPLETED = "completed";
    public static final String OUTCOME_FAILED = "failed";
    public static final String OUTCOME_AMBIGUOUS = "ambiguous";

    /** What to tell the server, and what to show on the notification. */
    public static final class Outcome {
        public final String outcome;
        public final String message;

        Outcome(String outcome, String message) {
            this.outcome = outcome;
            this.message = message;
        }

        public boolean isCompleted() {
            return OUTCOME_COMPLETED.equals(outcome);
        }
    }

    private PrintAgentExecutor() {
    }

    public static Outcome execute(PrintAgentJob job) {
        byte[] payload;
        try {
            payload = Base64.decode(job.payloadBase64, Base64.DEFAULT);
        } catch (IllegalArgumentException error) {
            return failed("O conteudo do cupom chegou corrompido (base64 invalido).");
        }

        if (payload.length == 0) {
            return failed("O conteudo do cupom chegou vazio.");
        }

        String digest = PrintAgentDigest.sha256Hex(payload);
        if (!PrintAgentDigest.matches(job.payloadSha256, digest)) {
            // A ticket that lost bytes would print with the address or the total missing, which is
            // worse than not printing at all — it goes to the attention list for a reprint.
            return failed("O cupom chegou incompleto e nao foi impresso. Tente novamente.");
        }

        PrintAgentTarget target = PrintAgentTarget.fromJson(job.targetSnapshotJson);
        if (target.transport == PrintAgentTarget.Transport.BLUETOOTH) {
            return overBluetooth(target, payload);
        }
        if (target.transport != PrintAgentTarget.Transport.WIFI) {
            return failed(target.unsupportedReason);
        }

        EscPosTcpSender.Result result = EscPosTcpSender.send(
            target.host,
            target.port,
            payload,
            EscPosTcpSender.DEFAULT_CONNECT_TIMEOUT_MS,
            EscPosTcpSender.DEFAULT_WRITE_TIMEOUT_MS);

        if (result.isSent()) {
            return new Outcome(OUTCOME_COMPLETED, "Impresso em " + target.describe() + ".");
        }

        String detail = result.message == null ? result.status.name() : result.message;
        switch (result.status) {
            case CONNECT_TIMEOUT:
            case CONNECT_FAILED:
                // The socket never opened, so not a byte was sent — the seller can reprint safely.
                return failed("Nao foi possivel falar com a impressora em " + target.describe()
                    + " (" + detail + "). Confira se ela esta ligada e na mesma rede do celular.");
            case INVALID_HOST:
            case INVALID_PORT:
                return failed("A impressora configurada em " + target.describe()
                    + " tem um endereco invalido. Confira o IP em Configuracoes > Impressao.");
            default:
                // WRITE_TIMEOUT and WRITE_FAILED: connected, so the printer may have taken part of
                // the ticket. Never retried automatically.
                return new Outcome(OUTCOME_AMBIGUOUS, "A impressora em " + target.describe()
                    + " parou de receber a impressao no meio (" + detail
                    + "). Confira o papel; o pedido nao sera reimpresso sozinho.");
        }
    }

    private static Outcome overBluetooth(PrintAgentTarget target, byte[] payload) {
        EscPosBluetoothSender.Result result = EscPosBluetoothSender.send(
            target.macAddress,
            payload,
            EscPosTcpSender.DEFAULT_CONNECT_TIMEOUT_MS,
            EscPosTcpSender.DEFAULT_WRITE_TIMEOUT_MS);

        if (result.isSent()) {
            return new Outcome(OUTCOME_COMPLETED, "Impresso em " + target.describe() + ".");
        }

        String detail = result.message == null ? result.status.name() : result.message;
        switch (result.status) {
            case WRITE_TIMEOUT:
            case WRITE_FAILED:
                // The socket opened, so the printer may have taken part of the ticket. Never retried
                // automatically — a duplicate is worse than a seller printing by hand.
                return new Outcome(OUTCOME_AMBIGUOUS, "A impressora em " + target.describe()
                    + " parou de receber a impressao no meio (" + detail
                    + "). Confira o papel; o pedido nao sera reimpresso sozinho.");
            default:
                // Nothing was written: not connected, no permission, no adapter, bad address. The
                // agent only claims pending jobs, so this one stays failed until the seller
                // reprints it from the dashboard.
                return failed("Nao foi possivel imprimir em " + target.describe()
                    + " por Bluetooth (" + detail + ").");
        }
    }

    private static Outcome failed(String message) {
        return new Outcome(OUTCOME_FAILED, message);
    }
}
