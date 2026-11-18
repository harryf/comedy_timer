package ch.inyourfacecomedy.timer

import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap

/**
 * What the tablet knows about its network, kept in memory for the host page:
 * which devices talked to it and when, what the keep-alive sent, and when the
 * network changed. Evidence for WiFi trouble; nothing here decides anything.
 */
object NetLog {
    private val started = System.currentTimeMillis()
    private val clients = ConcurrentHashMap<String, Long>()
    private val events = ArrayDeque<Pair<Long, String>>()

    @Volatile var sent = 0L
    @Volatile var failed = 0L
    @Volatile var lastError = ""
    @Volatile var gateway = ""
    @Volatile var multicastLock = false

    fun event(text: String) = synchronized(events) {
        events.addLast(System.currentTimeMillis() to text)
        while (events.size > MAX_EVENTS) events.removeFirst()
    }

    /** Called for every request. A device that is new, or back after a silence, is worth a line. */
    fun seen(ip: String?) {
        if (ip == null || ip == "127.0.0.1" || ip == "::1") return
        val now = System.currentTimeMillis()
        val before = clients.put(ip, now)
        if (before == null) event("$ip connected")
        else if (now - before > QUIET_MS) event("$ip back after ${(now - before) / 1000} s")
    }

    /** Devices heard from in the last six hours: the keep-alive talks to each of them. */
    fun recentClients(): List<String> {
        val cutoff = System.currentTimeMillis() - RECENT_MS
        clients.entries.removeIf { it.value < cutoff }
        return clients.keys.toList()
    }

    fun json(ip: String): String {
        val now = System.currentTimeMillis()
        val seen = JSONArray()
        clients.entries.sortedByDescending { it.value }.forEach {
            seen.put(JSONObject().put("ip", it.key).put("agoSec", (now - it.value) / 1000))
        }
        val log = JSONArray()
        synchronized(events) { events.forEach { log.put(JSONObject().put("at", it.first).put("text", it.second)) } }
        return JSONObject()
            .put("ip", ip)
            .put("gateway", gateway)
            .put("upSec", (now - started) / 1000)
            .put("multicastLock", multicastLock)
            .put("keepAlive", JSONObject().put("sent", sent).put("failed", failed).put("lastError", lastError))
            .put("clients", seen)
            .put("events", log)
            .toString()
    }

    private const val MAX_EVENTS = 40
    private const val QUIET_MS = 30_000L
    private const val RECENT_MS = 6 * 3600_000L
}
