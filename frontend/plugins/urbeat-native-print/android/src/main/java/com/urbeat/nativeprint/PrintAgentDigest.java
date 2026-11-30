package com.urbeat.nativeprint;

import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

/**
 * The integrity check the server asks for on every job.
 *
 * <p>The payload crosses the network as base64 and is hashed again on arrival: a ticket that lost
 * bytes in transit would otherwise reach the printer as a half-rendered receipt with the customer's
 * address cut off, and nobody would know. The digest is lowercase hex, which is what the backend
 * writes ({@code EscPosRenderer.Sha256Hex}).
 */
public final class PrintAgentDigest {

    private static final char[] HEX = "0123456789abcdef".toCharArray();

    private PrintAgentDigest() {
    }

    /** Lowercase hex SHA-256, the format {@code payloadSha256} carries. */
    public static String sha256Hex(byte[] data) {
        MessageDigest digest;
        try {
            digest = MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException error) {
            // Every Android build ships SHA-256; failing here means the runtime is broken.
            throw new IllegalStateException("SHA-256 is unavailable", error);
        }

        byte[] hash = digest.digest(data);
        char[] out = new char[hash.length * 2];
        for (int i = 0; i < hash.length; i++) {
            int value = hash[i] & 0xff;
            out[i * 2] = HEX[value >>> 4];
            out[i * 2 + 1] = HEX[value & 0x0f];
        }
        return new String(out);
    }

    /** Compares the digests without caring about case or stray whitespace from an intermediary. */
    public static boolean matches(String expectedHex, String actualHex) {
        if (expectedHex == null || actualHex == null) return false;
        return expectedHex.trim().equalsIgnoreCase(actualHex.trim());
    }
}
