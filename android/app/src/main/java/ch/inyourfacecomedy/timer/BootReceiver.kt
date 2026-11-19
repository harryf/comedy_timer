package ch.inyourfacecomedy.timer

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.provider.Settings
import android.util.Log

/**
 * Puts the clock on screen when the tablet has finished starting up, so nobody has
 * to find the app after a power cut or a flat battery.
 *
 * Android does not let a background app open a screen. The one exception a plain
 * app can get is "Display over other apps" (SYSTEM_ALERT_WINDOW): with it granted,
 * this start is allowed. `bun run deploy` grants it over adb; by hand it is under
 * Settings, Apps, Stage Timer, Appear on top. Without it this does nothing but log.
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED) return
        if (!Settings.canDrawOverlays(context)) {
            Log.w(TAG, "tablet started, but \"Appear on top\" is off: the app cannot open itself")
            NetLog.event("tablet started; app not opened (Appear on top is off)")
            return
        }
        try {
            context.startActivity(Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            NetLog.event("tablet started; app opened itself")
        } catch (e: Exception) {
            Log.e(TAG, "could not open the app after start-up", e)
            NetLog.event("tablet started; app could not open itself: ${e.message}")
        }
    }

    private companion object {
        const val TAG = "StageTimer"
    }
}
