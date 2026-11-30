package com.urbeat.nativeprint;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * The four endpoints of the device half of the print agent, over plain {@link HttpURLConnection}.
 *
 * <p>No OkHttp: the contract is a handful of small JSON bodies, no dependency in the app pulls in an
 * HTTP client, and one more TLS stack on a phone whose only job is printing is weight nobody needs.
 *
 * <p>Every method returns the HTTP status with the body instead of throwing on 4xx. The loop has to
 * treat 204, 401, 409 and 5xx very differently, and losing that distinction inside an exception
 * would only make the caller parse the exception back into a status code.
 */
public final class PrintAgentApi {

    private static final int CONNECT_TIMEOUT_MS = 10_000;
    private static final int READ_TIMEOUT_MS = 20_000;

    /** A status code and the raw body; the body is empty for 204. */
    public static final class Response {
        public final int status;
        public final String body;

        Response(int status, String body) {
            this.status = status;
            this.body = body;
        }

        public boolean isSuccess() {
            return status >= 200 && status < 300;
        }

        public boolean isUnauthorized() {
            return status == HttpURLConnection.HTTP_UNAUTHORIZED;
        }

        public JSONObject json() {
            try {
                return new JSONObject(body == null ? "{}" : body);
            } catch (org.json.JSONException error) {
                return new JSONObject();
            }
        }
    }

    /** Sent to `/pair`; the response carries the token that proves this phone afterwards. */
    public static final class PairRequest {
        public final String code;
        public final String deviceName;
        public final String platform;
        public final String appVersion;

        public PairRequest(String code, String deviceName, String platform, String appVersion) {
            this.code = code;
            this.deviceName = deviceName;
            this.platform = platform;
            this.appVersion = appVersion;
        }
    }

    /** Exchanges the six-character code for a device token. 400 means the code is wrong or stale. */
    public Response pair(String apiBaseUrl, PairRequest request) throws IOException {
        JSONObject body = new JSONObject();
        try {
            body.put("code", request.code);
            body.put("deviceName", request.deviceName);
            body.put("platform", request.platform);
            body.put("appVersion", request.appVersion);
        } catch (org.json.JSONException error) {
            throw new IOException("Could not build the pairing request", error);
        }

        return post(apiBaseUrl, "/api/print-agent/pair", null, body.toString());
    }

    /** 200 with a job, or 204 when this store has nothing waiting. */
    public Response claimNext(String apiBaseUrl, String token) throws IOException {
        return post(apiBaseUrl, "/api/print-agent/jobs/next", token, null);
    }

    /** 200 accepted, 404 the job is gone, 409 the lease was lost and the claim must not be retried. */
    public Response acknowledge(
        String apiBaseUrl,
        String token,
        long cursor,
        String claimToken,
        String outcome,
        String message,
        String operationKey) throws IOException {

        JSONObject body = new JSONObject();
        try {
            body.put("claimToken", claimToken);
            body.put("outcome", outcome);
            if (message != null && !message.isEmpty()) body.put("message", truncate(message, 500));
            if (operationKey != null && !operationKey.isEmpty()) body.put("operationKey", operationKey);
        } catch (org.json.JSONException error) {
            throw new IOException("Could not build the acknowledgement", error);
        }

        return post(apiBaseUrl, "/api/print-agent/jobs/" + cursor + "/ack", token, body.toString());
    }

    /** 204 while the device is still paired; 401 once the token was replaced or revoked. */
    public Response heartbeat(String apiBaseUrl, String token, String appVersion) throws IOException {
        JSONObject body = new JSONObject();
        try {
            if (appVersion != null && !appVersion.isEmpty()) body.put("appVersion", appVersion);
        } catch (org.json.JSONException error) {
            throw new IOException("Could not build the heartbeat", error);
        }

        return post(apiBaseUrl, "/api/print-agent/heartbeat", token, body.toString());
    }

    /**
     * One POST. {@code jsonBody == null} sends no content at all, which is what `jobs/next` expects:
     * it takes no parameters, and ASP.NET Core answers a body-less POST with the next job or 204.
     */
    private Response post(String apiBaseUrl, String path, String token, String jsonBody) throws IOException {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(apiBaseUrl + path).openConnection();
            connection.setRequestMethod("POST");
            connection.setConnectTimeout(CONNECT_TIMEOUT_MS);
            connection.setReadTimeout(READ_TIMEOUT_MS);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestProperty("Accept", "application/json");
            if (token != null) connection.setRequestProperty("Authorization", "Bearer " + token);

            if (jsonBody == null) {
                connection.setDoOutput(true);
                connection.setFixedLengthStreamingMode(0);
                OutputStream empty = connection.getOutputStream();
                empty.close();
            } else {
                byte[] bytes = jsonBody.getBytes(StandardCharsets.UTF_8);
                connection.setDoOutput(true);
                connection.setFixedLengthStreamingMode(bytes.length);
                connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                OutputStream stream = connection.getOutputStream();
                stream.write(bytes);
                stream.close();
            }

            int status = connection.getResponseCode();
            InputStream stream = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
            return new Response(status, readAll(stream));
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private static String readAll(InputStream stream) throws IOException {
        if (stream == null) return "";
        try {
            ByteArrayOutputStream buffer = new ByteArrayOutputStream();
            byte[] chunk = new byte[4096];
            int read;
            while ((read = stream.read(chunk)) != -1) {
                buffer.write(chunk, 0, read);
            }
            return new String(buffer.toByteArray(), StandardCharsets.UTF_8);
        } finally {
            stream.close();
        }
    }

    private static String truncate(String value, int max) {
        return value.length() <= max ? value : value.substring(0, max);
    }
}
