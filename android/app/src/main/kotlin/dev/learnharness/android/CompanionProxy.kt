package dev.learnharness.android

import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.Collections
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread

/**
 * Local loopback TCP forwarder (`127.0.0.1:<localPort>` -> `<remoteHost>:<remotePort>`).
 *
 * Keeps the Android WebView strictly on `http://127.0.0.1:<localPort>` while paired to a laptop,
 * preserving native S-Pen `InkBridge`, `SpeechBridge`, `getUserMedia` secure context, and
 * loopback-only cleartext network security config. The local port is the same every time when it is free: what the page remembers on
 * the tablet (the pen, the paper) belongs to that address.
 */
class CompanionProxy(
	val remoteHost: String,
	val remotePort: Int,
	private val connectTimeoutMs: Int = 5000,
	private val preferredLocalPort: Int = LOCAL_PORT,
) {
	private val running = AtomicBoolean(false)
	private var serverSocket: ServerSocket? = null
	private val activeSockets = Collections.synchronizedSet(mutableSetOf<Socket>())

	@Volatile
	var localPort: Int = 0
		private set

	fun start(): Int {
		if (!running.compareAndSet(false, true)) return localPort
		val loopback = InetAddress.getByName("127.0.0.1")
		val srv = try {
			ServerSocket(preferredLocalPort, 16, loopback)
		} catch (_: Exception) {
			ServerSocket(0, 16, loopback) // another copy of the app, or the connection this one replaces, holds it
		}
		serverSocket = srv
		localPort = srv.localPort
		thread(isDaemon = true, name = "lh-companion-accept") {
			while (running.get()) {
				val client = try {
					srv.accept()
				} catch (_: Exception) {
					break
				}
				activeSockets.add(client)
				thread(isDaemon = true, name = "lh-companion-conn") {
					handle(client)
				}
			}
		}
		return localPort
	}

	private fun handle(client: Socket) {
		val upstream = Socket()
		try {
			upstream.connect(InetSocketAddress(remoteHost, remotePort), connectTimeoutMs)
			activeSockets.add(upstream)
			val t1 = thread(isDaemon = true, name = "lh-companion-c2u") {
				pipe(client.getInputStream(), upstream.getOutputStream())
				try { upstream.shutdownOutput() } catch (_: Exception) {}
			}
			pipe(upstream.getInputStream(), client.getOutputStream())
			try { client.shutdownOutput() } catch (_: Exception) {}
			t1.join(2000)
		} catch (_: Exception) {
			// connection closed or unreachable
		} finally {
			activeSockets.remove(client)
			activeSockets.remove(upstream)
			try { client.close() } catch (_: Exception) {}
			try { upstream.close() } catch (_: Exception) {}
		}
	}

	private fun pipe(input: InputStream, output: OutputStream) {
		val buf = ByteArray(16 * 1024)
		try {
			while (true) {
				val n = input.read(buf)
				if (n <= 0) break
				output.write(buf, 0, n)
				output.flush()
			}
		} catch (_: Exception) {
			// EOF or socket closed
		}
	}

	companion object {
		const val LOCAL_PORT = 43124
	}

	fun stop() {
		if (!running.compareAndSet(true, false)) return
		localPort = 0
		try { serverSocket?.close() } catch (_: Exception) {}
		serverSocket = null
		val snapshot = synchronized(activeSockets) { activeSockets.toList() }
		activeSockets.clear()
		for (s in snapshot) {
			try { s.close() } catch (_: Exception) {}
		}
	}
}
