package com.urbeat.nativeprint;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.nio.charset.StandardCharsets;

/**
 * The digest is the only thing standing between a truncated ticket and the customer's counter, so
 * the format has to match what the backend writes byte for byte.
 */
public class PrintAgentDigestTest {

    @Test
    public void hashesToLowercaseHexSha256() {
        // Known SHA-256 of "abc", the standard test vector.
        assertEquals(
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
            PrintAgentDigest.sha256Hex("abc".getBytes(StandardCharsets.US_ASCII)));
    }

    @Test
    public void hashesEmptyInputWithoutFailing() {
        assertEquals(
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
            PrintAgentDigest.sha256Hex(new byte[0]));
    }

    @Test
    public void comparesWithoutCaringAboutCaseOrStrayWhitespace() {
        String hex = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

        assertTrue(PrintAgentDigest.matches(hex, hex.toUpperCase()));
        assertTrue(PrintAgentDigest.matches("  " + hex + "\n", hex));
    }

    @Test
    public void refusesAnyDigestThatDiffersOrIsMissing() {
        String hex = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

        assertFalse(PrintAgentDigest.matches(null, hex));
        assertFalse(PrintAgentDigest.matches(hex, null));
        assertFalse(PrintAgentDigest.matches(hex, hex.substring(0, 63)));
        assertFalse(PrintAgentDigest.matches("", hex));
    }
}
