package ch.inyourfacecomedy.timer

import android.content.Context
import android.util.Log
import fi.iki.elonen.NanoHTTPD
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.URL
import java.net.NetworkInterface
import java.security.MessageDigest
import java.security.SecureRandom
import java.text.Normalizer

/**
 * A dumb store with a web server in front. It keeps one JSON document (the
 * show state) and a version number, and serves the web app from assets/www.
 * All timer logic lives in the TypeScript that runs in the pages.
 *
 *   GET  /api/state[?wait=<v>]   {"v":..,"now":..,"clients":..,"state":..}; with wait, holds until v changes.
 *                                A remote names itself with c=<id>; "clients" counts the ids heard from lately.
 *   POST /api/state?v=<v>        header X-Timer-Key; 409 when v is stale, 403 without the key
 *   POST /api/pass[?end=1]       header X-Timer-Key; {"pass":..,"until":..}: a second key for more phones, good for 12 hours.
 *                                It is made on the first ask and stays the same until it runs out or is ended.
 *   POST /api/desk               header X-Timer-Key (the key or the soundboard key); {"pass":..,"until":..}: the key the
 *                                soundboard opens the control page with. Every ask gives it another 12 hours.
 *   POST /api/cue                header X-Timer-Key (the key, the pass or the soundboard key); body {"cue":"next","id":".."}.
 *                                A moment from another app (docs/api.md). It is queued, the display page runs it,
 *                                and its answer is handed back; 503 when no display took it in time.
 *   GET  /api/cue?wait=1         the display page waits here for cues; POST /api/cue?done=<id> is its answer
 *   POST /api/cuekey[?new=1]     the tablet's own key only; {"key":..}: the soundboard key, which may send cues and nothing else
 *   GET  /api/boards             the tablet's own key or the soundboard key only; soundboards kept for the Soundboard app
 *   PUT, GET, DELETE /api/boards/<name>   store (the body is the board file), read back, remove (docs/api.md, "Boards")
 *   GET  /api/info               address and pairing key, for the tablet's own screen only
 *   GET  /api/net                network log (key, or the tablet itself)
 */
class TimerServer(private val ctx: Context, private val port: Int) : NanoHTTPD(port) {

    private val lock = Object()
    private var version = 0L
    private var state = "null"
    private val file = File(ctx.filesDir, "state.json")
    private val key: String
    private val prefs = ctx.getSharedPreferences("timer", Context.MODE_PRIVATE)
    /** The key handed to further phones, and when it stops working. Guarded by lock. */
    private var pass: String? = prefs.getString("pass", null)
    private var passUntil = prefs.getLong("passUntil", 0L)
    /** The key the soundboard opens the control page with, and when it stops working. Guarded by lock. */
    private var desk: String? = prefs.getString("desk", null)
    private var deskUntil = prefs.getLong("deskUntil", 0L)

    init {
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
        dropStaleOverlay()
        // An upload the app did not live to finish.
        boards.listFiles { x -> x.name.endsWith(".tmp") }?.forEach { it.delete() }
    }

    /** A freshly installed APK carries a newer pack than an older refresh: let the APK win. */
    private fun dropStaleOverlay() {
        try {
            val refreshed = File(ctx.filesDir, "pack/pack.json")
            if (!refreshed.exists()) return
            val installed = ctx.packageManager.getPackageInfo(ctx.packageName, 0).lastUpdateTime
            if (installed > refreshed.lastModified()) {
                File(ctx.filesDir, "pack").deleteRecursively()
                Log.i(TAG, "app updated after the last content refresh: using the pack in the APK")
            }
        } catch (e: Exception) {
            Log.w(TAG, "could not compare pack ages", e)
        }
    }

    override fun serve(session: IHTTPSession): Response = try {
        val uri = session.uri
        NetLog.seen(session.remoteIpAddress)
        when {
            uri == "/api/state" && session.method == Method.GET -> getState(session)
            uri == "/api/state" && session.method == Method.POST -> postState(session)
            uri == "/api/pass" && session.method == Method.POST -> pass(session)
            uri == "/api/cuekey" && session.method == Method.POST -> cueKey(session)
            uri == "/api/desk" && session.method == Method.POST -> desk(session)
            uri == "/api/cue" && session.method == Method.GET -> waitingCues(session)
            uri == "/api/cue" && session.method == Method.POST -> if (session.parameters["done"] != null) cueDone(session) else cue(session)
            uri == "/api/boards" || uri.startsWith("/api/boards/") -> boards(session)
            uri == "/api/info" -> info(session)
            uri == "/api/net" -> net(session)
            uri == "/api/mirror" && session.method == Method.POST -> mirror(session)
            uri == "/api/pack" && session.method == Method.POST -> savePack(session)
            session.method == Method.GET -> asset(uri)
            else -> json(Response.Status.METHOD_NOT_ALLOWED, """{"error":"method"}""")
        }
    } catch (e: Exception) {
        Log.e(TAG, "request failed: ${session.uri}", e)
        json(Response.Status.INTERNAL_ERROR, """{"error":"server"}""")
    }

    /** Remotes that asked for the state lately, by the id they send as c. Guarded by lock. */
    private val remotes = HashMap<String, Long>()

    private fun openRemotes(): Int {
        val cutoff = System.currentTimeMillis() - REMOTE_MS
        remotes.values.removeIf { it < cutoff }
        return remotes.size
    }

    /** Call with lock held. */
    private fun envelope() = """{"v":$version,"now":${System.currentTimeMillis()},"clients":${openRemotes()},"state":$state}"""

    private fun getState(session: IHTTPSession): Response {
        val wait = session.parameters["wait"]?.firstOrNull()?.toLongOrNull()
        val remote = session.parameters["c"]?.firstOrNull()?.takeIf { REMOTE_ID.matches(it) }
        synchronized(lock) {
            if (remote != null && (remotes.containsKey(remote) || openRemotes() < MAX_REMOTES)) {
                // A new remote: answer the waiting ones now, so every page shows the new count.
                if (remotes.put(remote, System.currentTimeMillis()) == null) lock.notifyAll()
            }
            if (wait != null && wait == version) lock.wait(LONG_POLL_MS)
            return json(Response.Status.OK, envelope())
        }
    }

    /** The request body as text, or null when it is missing, too big or not a JSON object. */
    private fun jsonBody(session: IHTTPSession): String? {
        val length = session.headers["content-length"]?.toIntOrNull() ?: 0
        if (length <= 0 || length > MAX_BODY) return null
        // Read the raw bytes: NanoHTTPD's own body parser assumes ASCII.
        val bytes = ByteArray(length)
        var read = 0
        while (read < length) {
            val n = session.inputStream.read(bytes, read, length - read)
            if (n < 0) break
            read += n
        }
        val body = String(bytes, 0, read, Charsets.UTF_8)
        return try {
            JSONObject(body)
            body
        } catch (e: Exception) {
            null
        }
    }

    private fun same(a: String, b: String) = MessageDigest.isEqual(a.toByteArray(), b.toByteArray())

    /** The tablet's own key, the pass for further phones or the soundboard's desk pass while they last. All may do the same things. */
    private fun paired(session: IHTTPSession): Boolean {
        val sent = session.headers["x-timer-key"] ?: return false
        if (same(sent, key)) return true
        synchronized(lock) {
            val now = System.currentTimeMillis()
            val p = pass
            if (p != null && now < passUntil && same(sent, p)) return true
            val d = desk
            return d != null && now < deskUntil && same(sent, d)
        }
    }

    private fun pass(session: IHTTPSession): Response {
        if (!paired(session)) return json(Response.Status.FORBIDDEN, """{"error":"key"}""")
        synchronized(lock) {
            val now = System.currentTimeMillis()
            if (session.parameters["end"] != null) {
                pass = null
                passUntil = 0L
                prefs.edit().remove("pass").remove("passUntil").apply()
                return json(Response.Status.OK, """{"pass":null,"until":0}""")
            }
            if (pass == null || now >= passUntil) {
                pass = newKey()
                passUntil = now + PASS_MS
                prefs.edit().putString("pass", pass).putLong("passUntil", passUntil).apply()
            }
            return json(Response.Status.OK, JSONObject().put("pass", pass).put("until", passUntil).toString())
        }
    }

    // ---- cues from another app ------------------------------------------------
    // A queue and nothing more: what a cue means is decided by the display page (src/cues.ts).

    private class Cue(val id: String, val cue: String, val at: Long) {
        var answer: String? = null
    }

    private val cueLock = Object()
    /** Guarded by cueLock. */
    private val cues = ArrayList<Cue>()
    /** The soundboard key. Guarded by lock. */
    private var cueKey: String? = prefs.getString("cueKey", null)

    private fun forbidden() = json(Response.Status.FORBIDDEN, """{"error":"key"}""")

    private fun cueKey(session: IHTTPSession): Response {
        // Only the tablet's own key: a pass runs out after 12 hours and must not leave a lasting key behind.
        val sent = session.headers["x-timer-key"]
        if (sent == null || !same(sent, key)) return forbidden()
        synchronized(lock) {
            if (cueKey == null || session.parameters["new"] != null) {
                cueKey = newKey(16)
                // A page opened with the old soundboard key goes with it.
                desk = null
                deskUntil = 0L
                prefs.edit().putString("cueKey", cueKey).remove("desk").remove("deskUntil").apply()
            }
            return json(Response.Status.OK, JSONObject().put("key", cueKey).toString())
        }
    }

    /**
     * The desk pass, for the soundboard key or the tablet's own key. Not for a phone's pass: a link
     * that runs out must not make one that lasts longer. Its own key, so "Stop this link" on a phone
     * does not cut the laptop off; every ask gives it another 12 hours.
     */
    private fun desk(session: IHTTPSession): Response {
        val sent = session.headers["x-timer-key"] ?: return forbidden()
        synchronized(lock) {
            val k = cueKey
            if (!same(sent, key) && (k == null || !same(sent, k))) return forbidden()
            val now = System.currentTimeMillis()
            if (desk == null || now >= deskUntil) desk = newKey()
            deskUntil = now + PASS_MS
            prefs.edit().putString("desk", desk).putLong("deskUntil", deskUntil).apply()
            return json(Response.Status.OK, JSONObject().put("pass", desk).put("until", deskUntil).toString())
        }
    }

    private fun mayCue(session: IHTTPSession): Boolean {
        if (paired(session)) return true
        val sent = session.headers["x-timer-key"] ?: return false
        val k = synchronized(lock) { cueKey } ?: return false
        return same(sent, k)
    }

    /**
     * Call with cueLock held. A cue is handed out until it is answered or too old. It is not marked
     * as taken: a poll whose connection died would take the cue with it.
     */
    private fun openCues(): List<Cue> {
        val now = System.currentTimeMillis()
        return cues.filter { it.answer == null && now - it.at < CUE_WAIT_MS }
    }

    private fun waitingCues(session: IHTTPSession): Response {
        if (!paired(session)) return forbidden()
        synchronized(cueLock) {
            if (openCues().isEmpty()) cueLock.wait(LONG_POLL_MS)
            val list = JSONArray()
            for (c in openCues()) list.put(JSONObject().put("id", c.id).put("cue", c.cue))
            return json(Response.Status.OK, JSONObject().put("cues", list).toString())
        }
    }

    private fun cueDone(session: IHTTPSession): Response {
        val body = jsonBody(session)
        if (!paired(session)) return forbidden()
        if (body == null) return json(Response.Status.BAD_REQUEST, """{"error":"body"}""")
        val id = session.parameters["done"]?.firstOrNull()
        synchronized(cueLock) {
            val c = cues.firstOrNull { it.id == id }
            if (c != null && c.answer == null) {
                c.answer = body
                cueLock.notifyAll()
            }
        }
        return json(Response.Status.OK, """{"ok":true}""")
    }

    private fun cue(session: IHTTPSession): Response {
        // The body is read before the key is checked, so a refused request leaves nothing unread on the connection.
        val body = jsonBody(session)
        if (!mayCue(session)) return forbidden()
        if (body == null) return json(Response.Status.BAD_REQUEST, """{"error":"body"}""")
        val ask = JSONObject(body)
        val name = ask.opt("cue")
        if (name !is String || name !in CUE_NAMES) return json(Response.Status.BAD_REQUEST, """{"error":"cue"}""")
        val given = ask.opt("id")
        if (given != null && (given !is String || !CUE_ID.matches(given))) return json(Response.Status.BAD_REQUEST, """{"error":"id"}""")
        val id = given as String? ?: newKey(12)
        synchronized(cueLock) {
            val now = System.currentTimeMillis()
            cues.removeAll { now - it.at >= CUE_KEEP_MS }
            // The same id again is the same press sent twice: it gets the first one's answer.
            var c = cues.firstOrNull { it.id == id }
            if (c == null) {
                c = Cue(id, name, now)
                cues.add(c)
                cueLock.notifyAll()
            }
            val until = now + CUE_WAIT_MS
            while (c.answer == null) {
                val left = until - System.currentTimeMillis()
                if (left <= 0) break
                cueLock.wait(left)
            }
            // No display page took it in time. It is not run later: a stale jingle must not step the show.
            return c.answer?.let { json(Response.Status.OK, it) }
                ?: json(Response.Status.SERVICE_UNAVAILABLE, JSONObject().put("id", id).put("ok", false).put("why", "display").toString())
        }
    }

    // ---- soundboards kept for the Soundboard app --------------------------------
    // One file per board in filesDir/boards: apart from the show state, and an app update leaves
    // filesDir alone. A store and nothing more: what is in a board is the Soundboard's business.

    private val boards get() = File(ctx.filesDir, "boards")
    private val boardLock = Object()

    private fun boardFile(name: String) = File(boards, "$name.soundboard")

    /** The board's SHA-256, from the note written beside it, or worked out again when the note is missing or older. */
    private fun boardSha(file: File): String {
        val note = File(file.path + ".sha")
        if (note.isFile && note.lastModified() >= file.lastModified()) return note.readText().trim()
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buffer = ByteArray(64 * 1024)
            while (true) {
                val n = input.read(buffer)
                if (n < 0) break
                digest.update(buffer, 0, n)
            }
        }
        return hex(digest).also { note.writeText(it) }
    }

    private fun hex(digest: MessageDigest) = digest.digest().joinToString("") { "%02x".format(it) }

    private fun boardNames() = boards.listFiles { x -> x.isFile && x.name.endsWith(".soundboard") }?.map { it.name.removeSuffix(".soundboard") } ?: emptyList()

    /**
     * An answer to a request whose body was not read. A small body is read and thrown away, so the
     * sender gets the answer and the connection stays good. A large one (a whole board) is not worth
     * the WiFi: the connection is closed after the answer.
     */
    private fun closing(response: Response) = response.also { it.addHeader("Connection", "close") }

    private fun refusing(session: IHTTPSession, response: Response): Response {
        var left = session.headers["content-length"]?.toLongOrNull() ?: 0L
        if (left > MAX_BODY || session.headers["transfer-encoding"] != null) return closing(response)
        val buffer = ByteArray(16 * 1024)
        while (left > 0) {
            val n = session.inputStream.read(buffer, 0, minOf(buffer.size.toLong(), left).toInt())
            if (n < 0) break
            left -= n
        }
        return response
    }

    private fun boards(session: IHTTPSession): Response {
        val uri = session.uri
        val method = session.method
        // The tablet's own key or the soundboard key. Not a phone's pass and not the desk pass: boards are the Soundboard's.
        val sent = session.headers["x-timer-key"]
        val k = synchronized(lock) { cueKey }
        if (sent == null || (!same(sent, key) && (k == null || !same(sent, k)))) return refusing(session, forbidden())
        if (uri == "/api/boards") {
            if (method != Method.GET) return refusing(session, json(Response.Status.METHOD_NOT_ALLOWED, """{"error":"method"}"""))
            val list = JSONArray()
            synchronized(boardLock) {
                for (name in boardNames().sortedBy { it.lowercase() }) {
                    val file = boardFile(name)
                    list.put(JSONObject().put("name", name).put("bytes", file.length()).put("sha256", boardSha(file)).put("saved", file.lastModified()))
                }
            }
            boards.mkdirs()
            return json(Response.Status.OK, JSONObject().put("boards", list).put("free", boards.usableSpace).put("max", MAX_BOARD_BYTES).toString())
        }
        if (method != Method.GET && method != Method.PUT && method != Method.DELETE) return refusing(session, json(Response.Status.METHOD_NOT_ALLOWED, """{"error":"method"}"""))
        // NanoHTTPD has taken the percent signs out of the address already.
        val name = Normalizer.normalize(uri.removePrefix("/api/boards/"), Normalizer.Form.NFC)
        if (!BOARD_NAME.matches(name)) return refusing(session, json(Response.Status.BAD_REQUEST, """{"error":"name"}"""))
        val file = boardFile(name)
        return when (method) {
            Method.GET -> synchronized(boardLock) {
                if (!file.isFile) return json(Response.Status.NOT_FOUND, """{"error":"not found"}""")
                val response = newFixedLengthResponse(Response.Status.OK, "application/octet-stream", file.inputStream(), file.length())
                response.addHeader("Content-Disposition", "attachment; filename*=UTF-8''" + java.net.URLEncoder.encode(name, "UTF-8").replace("+", "%20") + ".soundboard")
                response.addHeader("X-Board-Sha256", boardSha(file))
                response.addHeader("Cache-Control", "no-store")
                response
            }
            Method.DELETE -> synchronized(boardLock) {
                if (!file.isFile) return json(Response.Status.NOT_FOUND, """{"error":"not found"}""")
                File(file.path + ".sha").delete()
                if (file.delete()) json(Response.Status.OK, """{"ok":true}""") else json(Response.Status.INTERNAL_ERROR, """{"error":"delete"}""")
            }
            else -> storeBoard(session, name, file)
        }
    }

    private fun storeBoard(session: IHTTPSession, name: String, file: File): Response {
        val given = session.headers["content-length"]
            ?: return refusing(session, if (session.headers["transfer-encoding"] != null) json(LENGTH_REQUIRED, """{"error":"length"}""") else json(Response.Status.BAD_REQUEST, """{"error":"body"}"""))
        val length = given.toLongOrNull()
        if (length == null || length <= 0) return refusing(session, json(Response.Status.BAD_REQUEST, """{"error":"body"}"""))
        if (length > MAX_BOARD_BYTES) return refusing(session, json(TOO_LARGE, """{"error":"size"}"""))
        boards.mkdirs()
        val replaced = file.isFile
        if (!replaced && boardNames().size >= MAX_BOARDS) return refusing(session, json(NO_ROOM, """{"error":"count"}"""))
        if (boards.usableSpace - length < BOARD_KEEP_FREE) return refusing(session, json(NO_ROOM, """{"error":"room"}"""))
        // Into a file of its own first: a board is there whole or not at all.
        val tmp = File(boards, "up-${newKey(8)}.tmp")
        try {
            val digest = MessageDigest.getInstance("SHA-256")
            var left = length
            tmp.outputStream().use { out ->
                val buffer = ByteArray(64 * 1024)
                while (left > 0) {
                    val n = session.inputStream.read(buffer, 0, minOf(buffer.size.toLong(), left).toInt())
                    if (n < 0) break
                    digest.update(buffer, 0, n)
                    out.write(buffer, 0, n)
                    left -= n
                }
            }
            if (left > 0) return closing(json(Response.Status.BAD_REQUEST, """{"error":"short"}"""))
            val sha = hex(digest)
            synchronized(boardLock) {
                if (!tmp.renameTo(file)) return json(Response.Status.INTERNAL_ERROR, """{"error":"rename"}""")
                File(file.path + ".sha").writeText(sha)
                return json(Response.Status.OK, JSONObject().put("name", name).put("bytes", length).put("sha256", sha).put("saved", file.lastModified()).put("replaced", replaced).toString())
            }
        } catch (e: IOException) {
            // The sender went away or the disk refused: nothing is kept, the board that was there stays.
            Log.w(TAG, "board upload failed: ${e.message}")
            return closing(json(Response.Status.BAD_REQUEST, """{"error":"short"}"""))
        } finally {
            tmp.delete()
        }
    }

    // ---- content overlay -----------------------------------------------------
    // The APK ships a content pack in assets/www/pack. Files written to
    // filesDir/pack win over it, so content can be refreshed without a rebuild.
    // The pages decide what to fetch; this side only copies and stores.

    private val overlay = File(ctx.filesDir, "pack")

    /** Body: {"items":[{"url":"https://inyourfacecomedy.ch/..","path":"photos/x.jpg"}]}. Copies each URL into the overlay. */
    private fun mirror(session: IHTTPSession): Response {
        if (!paired(session)) return json(Response.Status.FORBIDDEN, """{"error":"key"}""")
        val body = jsonBody(session) ?: return json(Response.Status.BAD_REQUEST, """{"error":"body"}""")
        val items = JSONObject(body).optJSONArray("items") ?: return json(Response.Status.BAD_REQUEST, """{"error":"items"}""")
        if (items.length() > MAX_MIRROR_ITEMS) return json(Response.Status.BAD_REQUEST, """{"error":"too many"}""")
        val results = JSONArray()
        for (i in 0 until items.length()) {
            val item = items.getJSONObject(i)
            val path = item.optString("path")
            val ok = SAFE_PATH.matches(path) && fetchTo(item.optString("url"), File(overlay, path))
            results.put(JSONObject().put("path", path).put("ok", ok))
        }
        return json(Response.Status.OK, JSONObject().put("results", results).toString())
    }

    private fun fetchTo(address: String, target: File): Boolean {
        val url = try {
            URL(address)
        } catch (e: Exception) {
            return false
        }
        if (url.protocol != "https" || url.host != SITE_HOST) return false
        var connection: HttpURLConnection? = null
        return try {
            connection = (url.openConnection() as HttpURLConnection).apply {
                connectTimeout = 8000
                readTimeout = 12000
                instanceFollowRedirects = false
            }
            if (connection.responseCode != 200) return false
            target.parentFile?.mkdirs()
            val tmp = File(target.parentFile, target.name + ".tmp")
            var total = 0L
            connection.inputStream.use { input ->
                tmp.outputStream().use { output ->
                    val buffer = ByteArray(16 * 1024)
                    while (true) {
                        val n = input.read(buffer)
                        if (n < 0) break
                        total += n
                        if (total > MAX_MIRROR_BYTES) throw IOException("too large: $address")
                        output.write(buffer, 0, n)
                    }
                }
            }
            total > 0 && tmp.renameTo(target)
        } catch (e: Exception) {
            Log.w(TAG, "mirror failed: $address (${e.message})")
            false
        } finally {
            connection?.disconnect()
        }
    }

    /** Replaces pack.json in the overlay with the posted document. */
    private fun savePack(session: IHTTPSession): Response {
        if (!paired(session)) return json(Response.Status.FORBIDDEN, """{"error":"key"}""")
        val body = jsonBody(session) ?: return json(Response.Status.BAD_REQUEST, """{"error":"body"}""")
        return try {
            overlay.mkdirs()
            val tmp = File(overlay, "pack.json.tmp")
            tmp.writeText(body)
            if (tmp.renameTo(File(overlay, "pack.json"))) json(Response.Status.OK, """{"ok":true}""")
            else json(Response.Status.INTERNAL_ERROR, """{"error":"rename"}""")
        } catch (e: IOException) {
            Log.e(TAG, "could not save pack.json", e)
            json(Response.Status.INTERNAL_ERROR, """{"error":"write"}""")
        }
    }

    private fun postState(session: IHTTPSession): Response {
        // The body is read before the key is checked, so a refused write leaves nothing unread on the connection.
        val read = jsonBody(session)
        if (!paired(session)) return json(Response.Status.FORBIDDEN, """{"error":"key"}""")
        val body = read ?: return json(Response.Status.BAD_REQUEST, """{"error":"body"}""")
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

    private fun local(session: IHTTPSession) = session.remoteIpAddress.let { it == "127.0.0.1" || it == "::1" }

    private fun net(session: IHTTPSession): Response {
        if (!local(session) && !paired(session)) return json(Response.Status.FORBIDDEN, """{"error":"key"}""")
        return json(Response.Status.OK, NetLog.json(localIp()))
    }

    private fun asset(uri: String): Response {
        val path = if (uri == "/") "host.html" else uri.trimStart('/')
        if (path.contains("..")) return json(Response.Status.FORBIDDEN, """{"error":"path"}""")
        val refreshed = if (path.startsWith("pack/")) File(ctx.filesDir, path).takeIf { it.isFile } else null
        val stream = try {
            refreshed?.inputStream() ?: ctx.assets.open("www/$path")
        } catch (e: IOException) {
            return json(Response.Status.NOT_FOUND, """{"error":"not found"}""")
        }
        val ext = path.substringAfterLast('.', "")
        val response = newChunkedResponse(Response.Status.OK, MIME[ext] ?: "application/octet-stream", stream)
        response.addHeader("Cache-Control", if (ext in FRESH || path.startsWith("pack/")) "no-cache" else "max-age=3600")
        return response
    }

    private fun json(status: Response.IStatus, body: String): Response {
        val response = newFixedLengthResponse(status, "application/json; charset=utf-8", body)
        response.addHeader("Cache-Control", "no-store")
        return response
    }

    companion object {
        private const val TAG = "TimerServer"
        // Short on purpose: every open host page and the tablet exchange packets at least this often.
        private const val LONG_POLL_MS = 8_000L
        // A remote polls at least every 8 s; one that was silent this long has gone.
        private const val REMOTE_MS = 15_000L
        private const val MAX_REMOTES = 50
        private const val PASS_MS = 12 * 3600_000L
        private val REMOTE_ID = Regex("^[A-Za-z0-9]{1,16}$")
        private const val MAX_BODY = 1_000_000
        private val CUE_NAMES = setOf("preshow", "open", "next", "break", "restart", "end", "undo")
        private val CUE_ID = Regex("^[A-Za-z0-9_-]{1,40}$")
        private const val CUE_WAIT_MS = 4_000L
        private const val CUE_KEEP_MS = 60_000L
        private const val SITE_HOST = "inyourfacecomedy.ch"
        private const val MAX_MIRROR_ITEMS = 20
        private const val MAX_MIRROR_BYTES = 3_000_000L
        // Boards: 1 GB each at most, 50 of them, and 1 GB of the tablet stays free.
        private const val MAX_BOARD_BYTES = 1024L * 1024 * 1024
        private const val MAX_BOARDS = 50
        private const val BOARD_KEEP_FREE = 1024L * 1024 * 1024
        // A letter or digit first and last (or a closing bracket last), 80 characters at most: no path, no hidden file.
        private val BOARD_NAME = Regex("""^[\p{L}\p{N}](?:[\p{L}\p{N} ._()&'-]{0,78}[\p{L}\p{N})])?$""")
        private fun status(code: Int, text: String) = object : Response.IStatus {
            override fun getDescription() = "$code $text"
            override fun getRequestStatus() = code
        }
        private val LENGTH_REQUIRED = status(411, "Length Required")
        private val TOO_LARGE = status(413, "Payload Too Large")
        private val NO_ROOM = status(507, "Insufficient Storage")
        private val SAFE_PATH = Regex("""^((photos|flyers)/)?[A-Za-z0-9][A-Za-z0-9._-]*\.(jpg|jpeg|png|webp|json)$""")
        private val FRESH = setOf("html", "js", "css", "json")
        private val MIME = mapOf(
            "html" to "text/html; charset=utf-8",
            "js" to "text/javascript; charset=utf-8",
            "css" to "text/css; charset=utf-8",
            "json" to "application/json; charset=utf-8",
            "png" to "image/png",
            "jpg" to "image/jpeg",
            "jpeg" to "image/jpeg",
            "webp" to "image/webp",
            "gif" to "image/gif",
            "svg" to "image/svg+xml",
            "woff2" to "font/woff2",
        )

        private fun newKey(length: Int = 10): String {
            val alphabet = "abcdefghjkmnpqrstuvwxyz23456789"
            val random = SecureRandom()
            return (1..length).map { alphabet[random.nextInt(alphabet.length)] }.joinToString("")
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
