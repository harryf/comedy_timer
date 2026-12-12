package ch.inyourfacecomedy.timer

import android.annotation.SuppressLint
import android.app.Activity
import android.app.Application
import android.content.Context
import android.graphics.Color
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InterfaceAddress
import java.net.NetworkInterface
import java.nio.ByteBuffer
import kotlin.random.Random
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
    // Kept in a field on purpose: a MulticastLock that is garbage collected releases itself,
    // which is how the v1.1.1 lock was lost (seen in dumpsys wifi, 2026-11-18).
    private var multicastLock: WifiManager.MulticastLock? = null

    override fun onCreate() {
        super.onCreate()
        try {
            TimerServer(this, PORT).start(NanoHTTPD.SOCKET_READ_TIMEOUT, false)
        } catch (e: Exception) {
            Log.e(TAG, "server did not start on port $PORT", e)
        }
        watchNetwork()
        startKeepAlive()
        advertise()
    }

    // Kept in a field so the registration is not lost with the listener.
    private var advert: NsdManager.RegistrationListener? = null

    /** Lets other apps on the WiFi find the tablet without an address: Bonjour service _stagetimer._tcp. */
    private fun advertise() {
        try {
            val service = NsdServiceInfo().apply {
                serviceName = "Stage Timer"
                serviceType = "_stagetimer._tcp"
                port = PORT
            }
            val listener = object : NsdManager.RegistrationListener {
                override fun onServiceRegistered(info: NsdServiceInfo) = NetLog.event("advertised as " + info.serviceName)
                override fun onRegistrationFailed(info: NsdServiceInfo, code: Int) = NetLog.event("advert failed: " + code)
                override fun onServiceUnregistered(info: NsdServiceInfo) = NetLog.event("advert ended")
                override fun onUnregistrationFailed(info: NsdServiceInfo, code: Int) = Unit
            }
            advert = listener
            (getSystemService(Context.NSD_SERVICE) as NsdManager).registerService(service, NsdManager.PROTOCOL_DNS_SD, listener)
        } catch (e: Exception) {
            Log.w(TAG, "no Bonjour advert", e)
        }
    }

    private fun watchNetwork() {
        try {
            val connectivity = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            connectivity.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) = NetLog.event("network up")
                override fun onLost(network: Network) = NetLog.event("network lost")
                override fun onLinkPropertiesChanged(network: Network, link: LinkProperties) {
                    val address = link.linkAddresses.firstOrNull { it.address is Inet4Address }?.address?.hostAddress ?: "none"
                    NetLog.event("address $address on ${link.interfaceName}")
                }
            })
        } catch (e: Exception) {
            Log.w(TAG, "no network callback", e)
        }
    }

    /**
     * At ROBIN's the tablet stayed connected to the WiFi all night, yet phones could
     * not find it: address lookups (ARP) for the tablet went unanswered until the
     * tablet itself started a conversation (2026-11-17). So the tablet starts one
     * every few seconds:
     *  - a packet to every phone that has talked to it, which keeps that path warm;
     *  - a packet to a random address on the WiFi, which makes Android broadcast an
     *    ARP request carrying the tablet's own address, so the access point and
     *    every device relearn where the tablet is;
     *  - a broadcast and a packet to the router, as before.
     */
    private fun startKeepAlive() {
        try {
            val wifi = applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
            // Without this lock Android filters broadcast frames sent to the tablet and lets the radio sleep longer.
            multicastLock = wifi.createMulticastLock("stage-timer").apply {
                setReferenceCounted(false)
                acquire()
            }
            NetLog.multicastLock = multicastLock?.isHeld == true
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
                    NetLog.sent++
                    NetLog.multicastLock = multicastLock?.isHeld == true
                } catch (e: Exception) {
                    // No WiFi is normal while setting up; say so once, not every three seconds.
                    if (failures++ == 0) Log.w(TAG, "keep-alive not sent: ${e.message}")
                    NetLog.failed++
                    NetLog.lastError = e.message ?: e.javaClass.simpleName
                }
                Thread.sleep(KEEP_ALIVE_MS)
            }
        }
    }

    /** Broadcast, a random neighbour, the router and every known phone, for whatever network the tablet is on now. */
    private fun keepAliveTargets(): List<InetAddress> {
        val targets = mutableListOf<InetAddress>()
        for (nic in NetworkInterface.getNetworkInterfaces()) {
            if (!nic.isUp || nic.isLoopback) continue
            for (address in nic.interfaceAddresses) {
                address.broadcast?.let { targets.add(it) }
                randomNeighbour(address)?.let { targets.add(it) }
            }
        }
        for (ip in NetLog.recentClients()) {
            try {
                targets.add(InetAddress.getByName(ip))
            } catch (e: Exception) {
                // Not an address we can send to; skip it.
            }
        }
        val connectivity = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        connectivity.getLinkProperties(connectivity.activeNetwork)?.routes
            ?.firstOrNull { it.isDefaultRoute && it.gateway is Inet4Address }
            ?.gateway?.let {
                targets.add(it)
                NetLog.gateway = it.hostAddress ?: ""
            }
        return targets
    }

    /**
     * Some other address on the same WiFi. Nobody needs to live there: sending to an
     * address Android has not resolved makes it broadcast "who has X? tell <tablet>".
     */
    private fun randomNeighbour(own: InterfaceAddress): InetAddress? {
        val address = own.address as? Inet4Address ?: return null
        val hostBits = 32 - own.networkPrefixLength
        if (hostBits < 2 || hostBits > 16) return null
        val ip = ByteBuffer.wrap(address.address).int
        val candidate = (ip and (-1 shl hostBits)) or (1 + Random.nextInt((1 shl hostBits) - 2))
        if (candidate == ip) return null
        return InetAddress.getByAddress(ByteBuffer.allocate(4).putInt(candidate).array())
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
