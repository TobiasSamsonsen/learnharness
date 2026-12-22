package dev.learnharness.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import kotlin.concurrent.thread

class CompanionProxyTest {
	@Test
	fun keepsItsPortAndTakesAnotherWhenThatIsHeld() {
		val free = ServerSocket(0, 1, InetAddress.getByName("127.0.0.1")).use { it.localPort }
		val first = CompanionProxy("127.0.0.1", 9, preferredLocalPort = free)
		val second = CompanionProxy("127.0.0.1", 9, preferredLocalPort = free)
		try {
			assertEquals(free, first.start())
			assertTrue(second.start() != free)
		} finally {
			first.stop()
			second.stop()
		}
	}

	@Test
	fun forwardsBidirectionalLoopbackTraffic() {
		val echoServer = ServerSocket(0, 4, InetAddress.getByName("127.0.0.1"))
		val t = thread(isDaemon = true) {
			val s = echoServer.accept()
			s.use {
				val line = it.getInputStream().bufferedReader().readLine()
				it.getOutputStream().write(("echo:$line\n").toByteArray())
				it.getOutputStream().flush()
			}
		}

		val proxy = CompanionProxy("127.0.0.1", echoServer.localPort)
		try {
			val localPort = proxy.start()
			assertTrue(localPort > 0)
			Socket("127.0.0.1", localPort).use { client ->
				client.getOutputStream().write("hello-tablet\n".toByteArray())
				client.getOutputStream().flush()
				val reply = client.getInputStream().bufferedReader().readLine()
				assertEquals("echo:hello-tablet", reply)
			}
		} finally {
			proxy.stop()
			echoServer.close()
			t.join(1000)
		}
	}
}
