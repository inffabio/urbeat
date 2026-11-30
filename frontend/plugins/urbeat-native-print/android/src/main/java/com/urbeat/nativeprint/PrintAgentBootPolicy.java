package com.urbeat.nativeprint;

/**
 * What a reboot or an app update should do with the print agent.
 *
 * <p>Kept apart from {@link PrintAgentBootReceiver} because this is the part that can be wrong in a
 * way the seller pays for: a phone that stays silent after a reboot loses receipts. The receiver
 * contributes only the platform facts (which broadcast arrived, whether a pairing exists); the
 * decision lives here and is unit-tested.
 *
 * <p>There is deliberately no "the seller pressed Parar" memory. "Parar impressao" is a pause until
 * someone presses "Voltar a imprimir" — the persistent off switch is "Desconectar celular". If a
 * pause also survived a reboot, a stop tapped by accident in the notification shade could leave a
 * store printing nothing for days, and the orders waiting on the server make resuming the cheaper
 * mistake.
 */
public final class PrintAgentBootPolicy {

    /** Why the agent was or was not started. */
    public enum Decision {
        /** The app is starting again: reboot or APK replaced, and this phone is still paired. */
        START,
        /** Not a broadcast this receiver acts on. */
        IGNORE,
        /** No pairing on this phone, so there is nothing to print with. */
        NOT_PAIRED;

        public boolean startsAgent() {
            return this == START;
        }
    }

    private PrintAgentBootPolicy() {}

    /**
     * @param bootLike the broadcast was BOOT_COMPLETED or MY_PACKAGE_REPLACED
     * @param paired   this phone still holds a paired device token
     */
    public static Decision decide(boolean bootLike, boolean paired) {
        if (!bootLike) return Decision.IGNORE;
        if (!paired) return Decision.NOT_PAIRED;
        return Decision.START;
    }
}
