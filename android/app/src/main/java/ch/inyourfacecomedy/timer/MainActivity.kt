package ch.inyourfacecomedy.timer

import android.annotation.SuppressLint
import android.app.Activity
import android.app.Application
import android.content.Context
import android.graphics.Color
import android.net.wifi.WifiManager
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
