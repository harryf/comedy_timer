package ch.inyourfacecomedy.timer

import android.content.Context
import android.util.Log
import fi.iki.elonen.NanoHTTPD
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.Inet4Address
import java.net.NetworkInterface
import java.security.SecureRandom

/**
 * A dumb store with a web server in front. It keeps one JSON document (the
 * show state) and a version number, and serves the web app from assets/www.
 * All timer logic lives in the TypeScript that runs in the pages.
 *
 *   GET  /api/state[?wait=<v>]   {"v":..,"now":..,"state":..}; with wait, holds until v changes
 *   POST /api/state?v=<v>        header X-Timer-Key; 409 when v is stale, 403 without the key
 *   GET  /api/info               address and pairing key, for the tablet's own screen only
 */
class TimerServer(private val ctx: Context, private val port: Int) : NanoHTTPD(port) {

    private val lock = Object()
    private var version = 0L
    private var state = "null"
    private val file = File(ctx.filesDir, "state.json")
    private val key: String

    init {
        val prefs = ctx.getSharedPreferences("timer", Context.MODE_PRIVATE)
        key = prefs.getString("key", null) ?: newKey().also { prefs.edit().putString("key", it).apply() }
        try {
            if (file.exists()) {
                val text = file.readText()
                val cut = text.indexOf('\n')
                val saved = text.substring(cut + 1)
                JSONObject(saved)
                version = text.substring(0, cut).toLong()
                state = saved
            }
        } catch (e: Exception) {
            Log.w(TAG, "saved state unreadable, starting empty", e)
        }
    }

    override fun serve(session: IHTTPSession): Response = try {
        val uri = session.uri
        when {
            uri == "/api/state" && session.method == Method.GET -> getState(session)
            uri == "/api/state" && session.method == Method.POST -> postState(session)
            uri == "/api/info" -> info(session)
            session.method == Method.GET -> asset(uri)
            else -> json(Response.Status.METHOD_NOT_ALLOWED, """{"error":"method"}""")
        }
    } catch (e: Exception) {
        Log.e(TAG, "request failed: ${session.uri}", e)
        json(Response.Status.INTERNAL_ERROR, """{"error":"server"}""")
    }

    private fun envelope() = """{"v":$version,"now":${System.currentTimeMillis()},"state":$state}"""

    private fun getState(session: IHTTPSession): Response {
        val wait = session.parameters["wait"]?.firstOrNull()?.toLongOrNull()
        synchronized(lock) {
            if (wait != null && wait == version) lock.wait(LONG_POLL_MS)
            return json(Response.Status.OK, envelope())
        }
    }

    private fun postState(session: IHTTPSession): Response {
        if (session.headers["x-timer-key"] != key) return json(Response.Status.FORBIDDEN, """{"error":"key"}""")
        val length = session.headers["content-length"]?.toIntOrNull() ?: 0
        if (length <= 0 || length > MAX_BODY) return json(Response.Status.BAD_REQUEST, """{"error":"size"}""")
        // Read the raw bytes: NanoHTTPD's own body parser assumes ASCII.
        val bytes = ByteArray(length)
        var read = 0
        while (read < length) {
            val n = session.inputStream.read(bytes, read, length - read)
            if (n < 0) break
            read += n
        }
        val body = String(bytes, 0, read, Charsets.UTF_8)
        try {
            JSONObject(body)
        } catch (e: Exception) {
            return json(Response.Status.BAD_REQUEST, """{"error":"json"}""")
        }
        val based = session.parameters["v"]?.firstOrNull()?.toLongOrNull()
        synchronized(lock) {
            if (based != version) return json(Response.Status.CONFLICT, envelope())
            state = body
            version++
            save()
            lock.notifyAll()
            return json(Response.Status.OK, envelope())
        }
    }

    private fun save() {
        try {
            val tmp = File(ctx.filesDir, "state.json.tmp")
            tmp.writeText("$version\n$state")
            if (!tmp.renameTo(file)) Log.e(TAG, "could not replace state.json")
        } catch (e: IOException) {
            Log.e(TAG, "could not save state", e)
        }
    }

    private fun info(session: IHTTPSession): Response {
        val from = session.remoteIpAddress
        if (from != "127.0.0.1" && from != "::1") return json(Response.Status.FORBIDDEN, """{"error":"local only"}""")
        val body = JSONObject().put("ip", localIp()).put("port", port).put("key", key)
        return json(Response.Status.OK, body.toString())
    }

    private fun asset(uri: String): Response {
        val path = if (uri == "/") "host.html" else uri.trimStart('/')
        if (path.contains("..")) return json(Response.Status.FORBIDDEN, """{"error":"path"}""")
        val stream = try {
            ctx.assets.open("www/$path")
        } catch (e: IOException) {
            return json(Response.Status.NOT_FOUND, """{"error":"not found"}""")
        }
        val ext = path.substringAfterLast('.', "")
        val response = newChunkedResponse(Response.Status.OK, MIME[ext] ?: "application/octet-stream", stream)
        response.addHeader("Cache-Control", if (ext in FRESH) "no-cache" else "max-age=3600")
        return response
    }

    private fun json(status: Response.Status, body: String): Response {
        val response = newFixedLengthResponse(status, "application/json; charset=utf-8", body)
        response.addHeader("Cache-Control", "no-store")
        return response
    }

    companion object {
        private const val TAG = "TimerServer"
        private const val LONG_POLL_MS = 25_000L
        private const val MAX_BODY = 1_000_000
        private val FRESH = setOf("html", "js", "css", "json")
        private val MIME = mapOf(
            "html" to "text/html; charset=utf-8",
            "js" to "text/javascript; charset=utf-8",
            "css" to "text/css; charset=utf-8",
            "json" to "application/json; charset=utf-8",
            "png" to "image/png",
            "jpg" to "image/jpeg",
            "gif" to "image/gif",
            "svg" to "image/svg+xml",
            "woff2" to "font/woff2",
        )

        private fun newKey(): String {
            val alphabet = "abcdefghjkmnpqrstuvwxyz23456789"
            val random = SecureRandom()
            return (1..10).map { alphabet[random.nextInt(alphabet.length)] }.joinToString("")
        }

        /** The tablet's address on the WiFi (or hotspot) it is on; empty when there is none. */
        fun localIp(): String = try {
            NetworkInterface.getNetworkInterfaces().toList()
                .filter { it.isUp && !it.isLoopback }
                .sortedBy { if (it.name.startsWith("wlan")) 0 else 1 }
                .flatMap { it.inetAddresses.toList() }
                .firstOrNull { it is Inet4Address && it.isSiteLocalAddress }
                ?.hostAddress ?: ""
        } catch (e: Exception) {
            Log.w(TAG, "no network address", e)
            ""
        }
    }
}
