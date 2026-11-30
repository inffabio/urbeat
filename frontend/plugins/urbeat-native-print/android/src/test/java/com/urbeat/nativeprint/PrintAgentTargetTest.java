package com.urbeat.nativeprint;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/**
 * Where the job goes. The snapshot is frozen by the backend with System.Text.Json defaults, so the
 * PascalCase spellings are what actually arrives — the camelCase fallback exists for the day that
 * changes.
 */
public class PrintAgentTargetTest {

    private static String snapshot(String body) {
        return "{" + body + "}";
    }

    @Test
    public void readsTheWifiPrinterTheBackendFroze() {
        PrintAgentTarget target = PrintAgentTarget.fromJson(snapshot(
            "\"PrinterName\":\"POS-58 Balcao\",\"ConnectionType\":\"wifi\","
                + "\"WifiIpAddress\":\"192.168.0.50\",\"WifiPort\":9100"));

        assertEquals(PrintAgentTarget.Transport.WIFI, target.transport);
        assertEquals("POS-58 Balcao", target.printerName);
        assertEquals("192.168.0.50", target.host);
        assertEquals(9100, target.port);
        assertNull(target.unsupportedReason);
        assertEquals("192.168.0.50:9100", target.describe());
    }

    @Test
    public void alsoReadsCamelCaseKeys() {
        PrintAgentTarget target = PrintAgentTarget.fromJson(snapshot(
            "\"printerName\":\"POS-58\",\"connectionType\":\"wifi\","
                + "\"wifiIpAddress\":\"10.0.0.7\",\"wifiPort\":515"));

        assertEquals(PrintAgentTarget.Transport.WIFI, target.transport);
        assertEquals("10.0.0.7", target.host);
        assertEquals(515, target.port);
    }

    @Test
    public void readsTheBluetoothPrinterTheBackendFroze() {
        PrintAgentTarget target = PrintAgentTarget.fromJson(snapshot(
            "\"PrinterName\":\"BT-58\",\"ConnectionType\":\"android-bluetooth\","
                + "\"MacAddress\":\"00:11:22:aa:BB:cc\""));

        assertEquals(PrintAgentTarget.Transport.BLUETOOTH, target.transport);
        assertEquals("BT-58", target.printerName);
        assertEquals("00:11:22:AA:BB:CC", target.macAddress);
        assertEquals("Bluetooth 00:11:22:AA:BB:CC", target.describe());
        assertNull(target.unsupportedReason);
    }

    @Test
    public void aBluetoothStoreWithoutAMacIsToldWhereToSetIt() {
        PrintAgentTarget target = PrintAgentTarget.fromJson(snapshot(
            "\"ConnectionType\":\"android-bluetooth\",\"WifiIpAddress\":\"192.168.0.50\""));

        assertEquals(PrintAgentTarget.Transport.MISSING, target.transport);
        assertTrue(target.unsupportedReason.contains("Bluetooth"));
        assertTrue(target.unsupportedReason.contains("Configuracoes > Impressao"));
    }

    @Test
    public void aMalformedMacIsNotSentToTheAdapter() {
        PrintAgentTarget target = PrintAgentTarget.fromJson(snapshot(
            "\"ConnectionType\":\"android-bluetooth\",\"MacAddress\":\"00:11:22:33:44\""));

        assertEquals(PrintAgentTarget.Transport.MISSING, target.transport);
        assertTrue(target.unsupportedReason.contains("00:11:22:33:44"));
    }

    @Test
    public void aTransportOnlyTheDashboardCanDriveIsRefusedInsteadOfGuessed() {
        PrintAgentTarget target = PrintAgentTarget.fromJson(snapshot(
            "\"ConnectionType\":\"local-agent\",\"WifiIpAddress\":\"192.168.0.50\""));

        assertEquals(PrintAgentTarget.Transport.UNSUPPORTED, target.transport);
        assertTrue(target.unsupportedReason.contains("Wi-Fi ou Bluetooth"));
    }

    @Test
    public void anAddressWithoutAConnectionTypeIsStillPrintedOverWifi() {
        PrintAgentTarget legacy = PrintAgentTarget.fromJson(snapshot("\"WifiIpAddress\":\"10.0.0.7\""));

        assertEquals(PrintAgentTarget.Transport.WIFI, legacy.transport);
        assertEquals("10.0.0.7", legacy.host);
    }

    @Test
    public void aMissingSnapshotIsNotSomethingToPrint() {
        PrintAgentTarget target = PrintAgentTarget.fromJson(null);

        assertEquals(PrintAgentTarget.Transport.MISSING, target.transport);
        assertEquals("impressora nao configurada", target.describe());
        assertNotNull(target.unsupportedReason);
    }

    @Test
    public void anUnreadableSnapshotIsRejectedInsteadOfGuessed() {
        assertEquals(PrintAgentTarget.Transport.MISSING, PrintAgentTarget.fromJson("not json").transport);
        assertEquals(PrintAgentTarget.Transport.MISSING, PrintAgentTarget.fromJson("  ").transport);
    }

    @Test
    public void aStoreWithoutAnAddressIsToldWhereToSetIt() {
        PrintAgentTarget target = PrintAgentTarget.fromJson(snapshot("\"ConnectionType\":\"wifi\""));

        assertEquals(PrintAgentTarget.Transport.MISSING, target.transport);
        assertTrue(target.unsupportedReason.contains("Configuracoes > Impressao"));
    }

    @Test
    public void aHostnameTheSocketCannotUseIsRefused() {
        PrintAgentTarget target = PrintAgentTarget.fromJson(snapshot(
            "\"ConnectionType\":\"wifi\",\"WifiIpAddress\":\"192.168.0.50:9100\""));

        assertEquals(PrintAgentTarget.Transport.MISSING, target.transport);
        assertTrue(target.unsupportedReason.contains("192.168.0.50:9100"));
    }

    @Test
    public void anOutOfRangePortFallsBackToTheEscPosDefault() {
        assertEquals(9100, PrintAgentTarget.fromJson(snapshot(
            "\"ConnectionType\":\"wifi\",\"WifiIpAddress\":\"192.168.0.50\",\"WifiPort\":70000")).port);
        assertEquals(9100, PrintAgentTarget.fromJson(snapshot(
            "\"ConnectionType\":\"wifi\",\"WifiIpAddress\":\"192.168.0.50\",\"WifiPort\":0")).port);
    }
}
