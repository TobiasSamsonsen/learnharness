package dev.learnharness.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LoginWireTest {
	@Test fun pageLinesBecomeOps() {
		assertEquals(LoginOp.Probe, LoginWire.parse("login probe"))
		assertEquals(LoginOp.Check, LoginWire.parse(" login check\n"))
		assertEquals(LoginOp.Start, LoginWire.parse("login start"))
	}

	@Test fun unknownLoginVerbsAreIgnored() {
		assertNull(LoginWire.parse("login"))
		assertNull(LoginWire.parse("login now"))
		assertNull(LoginWire.parse("login start please"))
		assertNull(LoginWire.parse("update probe"))
	}

	@Test fun routingIsByThePrefixOnly() {
		assertTrue(LoginWire.isLogin("login probe"))
		assertTrue(LoginWire.isLogin("  login whatever"))
		assertFalse(LoginWire.isLogin("update probe"))
		assertFalse(LoginWire.isLogin("logins"))
	}

	@Test fun theShellAnswersAreFixedLines() {
		assertEquals("login ready", LoginWire.READY)
		assertEquals("login expired", LoginWire.EXPIRED)
		assertEquals("login done", LoginWire.DONE)
	}

	@Test fun theCredentialsFileSaysSignedOutWhenTheRefreshTokenIsGone() {
		// the Tab's file on 2026-11-29 (tokens emptied by a refused refresh)
		assertTrue(LoginWire.signedOutByFile("""{"claudeAiOauth":{"accessToken":"","refreshToken":"","expiresAt":0,"scopes":["user:inference"]}}"""))
		assertTrue(LoginWire.signedOutByFile("""{"claudeAiOauth":{"accessToken":"x"}}"""))
		assertTrue(LoginWire.signedOutByFile(null))
		// an expired access token alone is normal: the CLI refreshes it
		assertFalse(LoginWire.signedOutByFile("""{"claudeAiOauth":{"accessToken":"a","refreshToken" : "r","expiresAt":1000}}"""))
		assertFalse(LoginWire.signedOutByFile(""))
	}

	@Test fun aResumeCheckIsThrottledButAnAskedOneIsNot() {
		assertFalse(LoginWire.checkDue(lastMs = 100_000, nowMs = 130_000, asked = false))
		assertTrue(LoginWire.checkDue(lastMs = 100_000, nowMs = 160_000, asked = false))
		assertTrue(LoginWire.checkDue(lastMs = 100_000, nowMs = 100_001, asked = true))
	}
}
