package dev.learnharness.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BarsWireTest {
	@Test fun theThemeLinesAreRead() {
		assertEquals(true, BarsWire.parse("bars light"))
		assertEquals(false, BarsWire.parse(" bars dark\n"))
		assertNull(BarsWire.parse("bars"))
		assertNull(BarsWire.parse("bars sepia"))
	}

	@Test fun routingIsByThePrefixOnly() {
		assertTrue(BarsWire.isBars("bars light"))
		assertFalse(BarsWire.isBars("barsight"))
		assertFalse(BarsWire.isBars("update probe"))
	}

	@Test fun darkIconsOnlyOverALightPage() {
		assertTrue(BarsWire.darkIcons(pageShown = true, lightPage = true))
		assertFalse(BarsWire.darkIcons(pageShown = true, lightPage = false))
		assertFalse(BarsWire.darkIcons(pageShown = false, lightPage = true))
	}
}
