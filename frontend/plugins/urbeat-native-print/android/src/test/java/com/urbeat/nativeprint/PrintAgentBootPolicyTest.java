package com.urbeat.nativeprint;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** Which broadcasts bring the agent back, and which must not start anything. */
public class PrintAgentBootPolicyTest {

    @Test
    public void startsWhenAPairedPhoneRebootsOrIsUpdated() {
        assertTrue(PrintAgentBootPolicy.decide(true, true).startsAgent());
    }

    @Test
    public void neverStartsWithoutAPairing() {
        // Nothing to print with, and no error worth waking anyone for.
        assertFalse(PrintAgentBootPolicy.decide(true, false).startsAgent());
    }

    @Test
    public void ignoresBroadcastsThatAreNotBootOrUpdate() {
        assertFalse(PrintAgentBootPolicy.decide(false, true).startsAgent());
        assertFalse(PrintAgentBootPolicy.decide(false, false).startsAgent());
    }
}
