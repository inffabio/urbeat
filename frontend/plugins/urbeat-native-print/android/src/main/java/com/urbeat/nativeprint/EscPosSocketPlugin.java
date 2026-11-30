package com.urbeat.nativeprint;

import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Raw ESC/POS over TCP from the phone itself.
 *
 * <p>The browser cannot open a socket, so the WebApi path sends the bytes from the server — which
 * only works when the printer sits on the API's network. A phone on the store's Wi-Fi can talk to
 * the printer directly, and this plugin is that path for Android and iOS.
 *
 * <p>The socket work lives in {@link EscPosTcpSender} because the background print agent needs the
 * same code and must outlive this Bridge. What stays here is the Capacitor contract: parse the
 * call, reject with the codes the TypeScript client translates, resolve with what the screen shows.
 */
@CapacitorPlugin(name = "EscPosSocket")
public class EscPosSocketPlugin extends Plugin {

    /** Confirms the printer answers on that port, without sending a byte. */
    @PluginMethod
    public void ping(PluginCall call) {
        String host = call.getString("host", "").trim();
        Integer port = call.getInt("port");

        EscPosTcpSender.Result result = EscPosTcpSender.probe(
            host, port, EscPosTcpSender.connectTimeout(call.getInt("connectTimeoutMs")));

        if (!result.isSent()) {
            call.reject(result.message, result.status.name());
            return;
        }

        JSObject payload = new JSObject();
        payload.put("reachable", true);
        call.resolve(payload);
    }

    @PluginMethod
    public void send(PluginCall call) {
        String host = call.getString("host", "").trim();
        Integer port = call.getInt("port");

        byte[] payload = decode(call.getString("base64Data", ""));
        if (payload == null) {
            call.reject("The payload is not valid base64", "INVALID_DATA");
            return;
        }

        EscPosTcpSender.Result result = EscPosTcpSender.send(
            host,
            port,
            payload,
            EscPosTcpSender.connectTimeout(call.getInt("connectTimeoutMs")),
            EscPosTcpSender.writeTimeout(call.getInt("writeTimeoutMs")));

        if (!result.isSent()) {
            call.reject(result.message, result.status.name());
            return;
        }

        JSObject sent = new JSObject();
        sent.put("bytes", payload.length);
        call.resolve(sent);
    }

    private byte[] decode(String base64Data) {
        try {
            return Base64.decode(base64Data, Base64.DEFAULT);
        } catch (IllegalArgumentException error) {
            return null;
        }
    }
}
