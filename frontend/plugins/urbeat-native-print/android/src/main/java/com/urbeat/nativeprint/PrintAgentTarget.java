package com.urbeat.nativeprint;

import org.json.JSONObject;

import java.util.regex.Pattern;

/**
 * Where a job must go, frozen on the server when the order was accepted.
 *
 * <p>The backend serialises {@link com.urbeat.Application.Printing.PrintOrderTargetSnapshot} with
 * {@code System.Text.Json} defaults, so the keys arrive PascalCase. Both spellings are read: the
 * wire names are the backend's business and the app should not break the day a serializer option
 * changes.
 *
 * <p>Two transports are printable headlessly: TCP 9100 for network printers and Bluetooth SPP for
 * the cheap 58 mm units most stores own. A Bluetooth target carries the printer's MAC in
 * {@code MacAddress}; the RFCOMM channel is discovered by {@code createRfcommSocketToServiceRecord}
 * with the standard serial-port UUID, so no channel guess is needed. Anything else — USB, the
 * browser dialog — is acknowledged as failed with a message pointing the seller at a transport the
 * phone can drive.
 */
public final class PrintAgentTarget {

    public enum Transport {
        WIFI,
        BLUETOOTH,
        /** No usable address in the snapshot (no IP, no MAC). */
        MISSING,
        /** The store printed over something the agent cannot drive headlessly. */
        UNSUPPORTED
    }

    /** The "android-bluetooth" connection type the dashboard writes for the cordova BT adapter. */
    public static final String CONNECTION_BLUETOOTH = "android-bluetooth";
    public static final String CONNECTION_WIFI = "wifi";

    /** Standard Bluetooth serial port profile UUID, used by every ESC/POS Bluetooth printer. */
    public static final String SPP_UUID = "00001101-0000-1000-8000-00805F9B34FB";

    /** Upper-case AA:BB:CC:DD:EE:FF; the form both the dashboard and Android report. */
    private static final Pattern MAC_PATTERN =
        Pattern.compile("^([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$");

    public final Transport transport;
    public final String printerName;
    public final String host;
    public final int port;
    public final String macAddress;
    public final String unsupportedReason;

    private PrintAgentTarget(
        Transport transport,
        String printerName,
        String host,
        int port,
        String macAddress,
        String unsupportedReason) {
        this.transport = transport;
        this.printerName = printerName;
        this.host = host;
        this.port = port;
        this.macAddress = macAddress;
        this.unsupportedReason = unsupportedReason;
    }

    public static PrintAgentTarget fromJson(String snapshotJson) {
        if (snapshotJson == null || snapshotJson.trim().isEmpty()) {
            return new PrintAgentTarget(
                Transport.MISSING, "", "", 0, "", "A loja nao informou a impressora do pedido.");
        }

        JSONObject json;
        try {
            json = new JSONObject(snapshotJson);
        } catch (org.json.JSONException error) {
            return new PrintAgentTarget(
                Transport.MISSING, "", "", 0, "", "Os dados da impressora do pedido estao ilegiveis.");
        }

        String printerName = text(json, "PrinterName", "printerName");
        String connectionType = text(json, "ConnectionType", "connectionType");
        String wifiIpAddress = text(json, "WifiIpAddress", "wifiIpAddress");
        int wifiPort = number(json, "WifiPort", "wifiPort", 9100);
        String macAddress = text(json, "MacAddress", "macAddress");

        if (isBluetooth(connectionType)) {
            return bluetoothTarget(printerName, macAddress);
        }

        if (!connectionType.isEmpty() && !CONNECTION_WIFI.equalsIgnoreCase(connectionType)) {
            // The store is set up for a transport only the dashboard can drive (browser dialog, the
            // desktop local agent, USB). Printing over Wi-Fi anyway would contradict the settings the
            // seller made, so the job is refused with a message that says what to change.
            return new PrintAgentTarget(
                Transport.UNSUPPORTED,
                printerName,
                "",
                0,
                "",
                "A loja usa o transporte '" + connectionType
                    + "', que o celular Android nao imprime sozinho. Escolha Wi-Fi ou Bluetooth em Configuracoes > Impressao.");
        }

        if (wifiIpAddress.isEmpty()) {
            return new PrintAgentTarget(
                Transport.MISSING,
                printerName,
                "",
                0,
                "",
                "A loja nao informou o IP de uma impressora Wi-Fi. Configure o endereco em Configuracoes > Impressao.");
        }

        if (!EscPosTcpSender.isValidPort(wifiPort)) wifiPort = 9100;

        if (!EscPosTcpSender.isValidHost(wifiIpAddress)) {
            return new PrintAgentTarget(
                Transport.MISSING,
                printerName,
                wifiIpAddress,
                wifiPort,
                "",
                "O endereco da impressora Wi-Fi (" + wifiIpAddress + ") nao e valido.");
        }

        return new PrintAgentTarget(Transport.WIFI, printerName, wifiIpAddress, wifiPort, "", null);
    }

    private static PrintAgentTarget bluetoothTarget(String printerName, String macAddress) {
        if (macAddress.isEmpty()) {
            return new PrintAgentTarget(
                Transport.MISSING,
                printerName,
                "",
                0,
                "",
                "A loja nao informou o endereco Bluetooth da impressora. Escolha a impressora em Configuracoes > Impressao.");
        }

        if (!MAC_PATTERN.matcher(macAddress).matches()) {
            return new PrintAgentTarget(
                Transport.MISSING,
                printerName,
                "",
                0,
                macAddress,
                "O endereco Bluetooth da impressora (" + macAddress + ") nao e valido.");
        }

        return new PrintAgentTarget(Transport.BLUETOOTH, printerName, "", 0, normalizeMac(macAddress), null);
    }

    private static boolean isBluetooth(String connectionType) {
        return CONNECTION_BLUETOOTH.equalsIgnoreCase(connectionType);
    }

    private static String normalizeMac(String macAddress) {
        return macAddress.toUpperCase(java.util.Locale.ROOT);
    }

    /** Describes the target in the message the seller reads on the dashboard. */
    public String describe() {
        if (transport == Transport.BLUETOOTH) {
            return macAddress.isEmpty() ? "impressora Bluetooth nao configurada" : "Bluetooth " + macAddress;
        }

        return host.isEmpty() ? "impressora nao configurada" : host + ":" + port;
    }

    private static String text(JSONObject json, String pascal, String camel) {
        String value = json.optString(pascal, "");
        if (value.isEmpty()) value = json.optString(camel, "");
        return value == null ? "" : value.trim();
    }

    private static int number(JSONObject json, String pascal, String camel, int fallback) {
        int value = json.optInt(pascal, Integer.MIN_VALUE);
        if (value == Integer.MIN_VALUE) value = json.optInt(camel, Integer.MIN_VALUE);
        return value == Integer.MIN_VALUE ? fallback : value;
    }
}
