package dev.learnharness.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CompanionWireTest {
	@Test
	fun detectsCompanionLines() {
		assertTrue(CompanionWire.isCompanion("companion probe"))
		assertTrue(CompanionWire.isCompanion("  companion disconnect"))
		assertFalse(CompanionWire.isCompanion("update probe"))
	}

	@Test
	fun parsesValidOperations() {
		assertEquals(CompanionOp.Probe, CompanionWire.parse("companion probe"))
		assertEquals(CompanionOp.Disconnect, CompanionWire.parse("companion disconnect"))
		assertEquals(
			CompanionOp.ConnectPin("192.168.1.42", 43123, "042918"),
			CompanionWire.parse("companion connect-pin 192.168.1.42 43123 042918"),
		)
		assertEquals(
			CompanionOp.ConnectToken("192.168.1.42", 43123, "0123456789abcdef0123456789abcdef"),
			CompanionWire.parse("companion connect-token 192.168.1.42 43123 0123456789abcdef0123456789abcdef"),
		)
	}

	@Test
	fun rejectsMalformedOperations() {
		assertNull(CompanionWire.parse("companion connect-pin 192.168.1.42 43123 123"))
		assertNull(CompanionWire.parse("companion connect-pin 192.168.1.42 99999 123456"))
		assertNull(CompanionWire.parse("companion connect-token 192.168.1.42 43123 short"))
		assertNull(CompanionWire.parse("companion unknown"))
	}

	@Test
	fun saysWhyPairingFailed() {
		assertEquals("That PIN is wrong.", CompanionWire.refused(403, """{"error":"That PIN is wrong."}"""))
		assertEquals("The computer did not let this tablet in (502).", CompanionWire.refused(502, "<html>"))
		assertTrue(CompanionWire.unreachable("192.168.1.42").contains("192.168.1.42"))
	}

	@Test
	fun asksForTheLocalNetworkOnlyWhereAndroidGuardsIt() {
		assertTrue(CompanionWire.needsPermission(37, "192.168.1.42"))
		assertFalse(CompanionWire.needsPermission(36, "192.168.1.42"))
		assertFalse(CompanionWire.needsPermission(37, "127.0.0.1"))
	}

	@Test
	fun formatsStatusAndErrorLines() {
		assertEquals("companion status local - 43123", CompanionWire.statusLine(false, null))
		assertEquals("companion status connected 192.168.1.42 43123", CompanionWire.statusLine(true, "192.168.1.42", 43123))
		assertEquals("companion error bad pin", CompanionWire.errorLine("bad\npin"))
	}
}
