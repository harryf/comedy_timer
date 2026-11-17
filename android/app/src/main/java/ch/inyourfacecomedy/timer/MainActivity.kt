package ch.inyourfacecomedy.timer

import android.annotation.SuppressLint
import android.app.Activity
import android.app.Application
import android.content.Context
import android.graphics.Color
import android.net.ConnectivityManager
import android.net.wifi.WifiManager
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.Inet4Address
import java.net.InetAddress
import java.net.NetworkInterface
import kotlin.concurrent.thread
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import fi.iki.elonen.NanoHTTPD

const val PORT = 8080
private const val TAG = "StageTimer"

/** The server lives as long as the process, not as long as one screen. */
class TimerApp : Application() {
    override fun onCreate() {
        super.onCreate()
        try {
            TimerServer(this, PORT).start(NanoHTTPD.SOCKET_READ_TIMEOUT, false)
        } catch (e: Exception) {
            Log.e(TAG, "server did not start on port $PORT", e)
        }
        startKeepAlive()
    }

    /**
     * An idle tablet sends nothing, and the venue network then loses track of it:
     * phones get no answer although the app is running (seen 2026-11-17). So the
     * tablet speaks every few seconds: one small broadcast, which every access
     * point and switch on the network sees, and one packet to the router.
     */
    private fun startKeepAlive() {
        try {
            val wifi = applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
            // Without this lock Android may drop broadcast frames sent to the tablet.
            wifi.createMulticastLock("stage-timer").apply { setReferenceCounted(false) }.acquire()
        } catch (e: Exception) {
            Log.w(TAG, "no multicast lock", e)
        }
        thread(isDaemon = true, name = "keep-alive") {
            val payload = "stage-timer".toByteArray()
            var failures = 0
            while (true) {
                try {
                    DatagramSocket().use { socket ->
                        socket.broadcast = true
                        for (target in keepAliveTargets()) {
                            socket.send(DatagramPacket(payload, payload.size, target, KEEP_ALIVE_PORT))
                        }
                    }
                    failures = 0
                } catch (e: Exception) {
                    // No WiFi is normal while setting up; say so once, not every three seconds.
                    if (failures++ == 0) Log.w(TAG, "keep-alive not sent: ${e.message}")
                }
                Thread.sleep(KEEP_ALIVE_MS)
            }
        }
    }

    /** The WiFi broadcast address plus the router, for whatever network the tablet is on now. */
    private fun keepAliveTargets(): List<InetAddress> {
        val targets = mutableListOf<InetAddress>()
        for (nic in NetworkInterface.getNetworkInterfaces()) {
            if (!nic.isUp || nic.isLoopback) continue
            for (address in nic.interfaceAddresses) address.broadcast?.let { targets.add(it) }
        }
        val connectivity = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        connectivity.getLinkProperties(connectivity.activeNetwork)?.routes
            ?.firstOrNull { it.isDefaultRoute && it.gateway is Inet4Address }
            ?.gateway?.let { targets.add(it) }
        return targets
    }

    private companion object {
        const val KEEP_ALIVE_PORT = 47474
        const val KEEP_ALIVE_MS = 3000L
    }
}

/** Full screen, always on, full brightness: shows the display page from our own server. */
class MainActivity : Activity() {

    private lateinit var web: WebView
    private var wifiLock: WifiManager.WifiLock? = null
    private val main = Handler(Looper.getMainLooper())

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        setShowWhenLocked(true)
        setTurnScreenOn(true)
        window.attributes = window.attributes.apply { screenBrightness = 1f }

        web = WebView(this).apply {
            setBackgroundColor(Color.BLACK)
            overScrollMode = View.OVER_SCROLL_NEVER
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.textZoom = 100
            webViewClient = object : WebViewClient() {
                // The page is the product: if its process dies, bring it straight back.
                override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                    Log.e(TAG, "web renderer gone (crashed=${detail.didCrash()}), restarting the screen")
                    recreate()
                    return true
                }

                override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                    if (!request.isForMainFrame) return
                    Log.w(TAG, "display page failed (${error.description}), retrying")
                    main.postDelayed({ view.loadUrl(DISPLAY_URL) }, 1000)
                }
            }
        }
        setContentView(web)
        web.loadUrl(DISPLAY_URL)

        val wifi = applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
        wifiLock = wifi.createWifiLock(WifiManager.WIFI_MODE_FULL_LOW_LATENCY, "stage-timer").apply { setReferenceCounted(false) }
    }

    override fun onResume() {
        super.onResume()
        hideBars()
        wifiLock?.acquire()
    }

    override fun onPause() {
        wifiLock?.release()
        super.onPause()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) hideBars()
    }

    private fun hideBars() {
        window.setDecorFitsSystemWindows(false)
        window.insetsController?.let {
            it.hide(WindowInsets.Type.systemBars())
            it.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        }
    }

    // A stray Back press must not close the clock mid-show. Home still leaves the app.
    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
    }

    companion object {
        private const val DISPLAY_URL = "http://127.0.0.1:$PORT/display.html"
    }
}
