package com.neurelix.traceagro_app.trip

import android.Manifest
import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.location.LocationManager
import android.net.ConnectivityManager
import android.net.Network
import android.os.Build
import android.os.Handler
import android.provider.Settings

/**
 * O que acontece com o celular durante a viagem, anotado na hora, mesmo sem
 * internet. Só entra o que o Android deixa saber; o resto o site chama de sem
 * sinal.
 */
class TripEvents(private val context: Context, private val handler: Handler, private val changed: () -> Unit) {
    private val store = TripStore.of(context)
    private var listening = false
    private var lostAt = 0L

    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(c: Context, intent: Intent) {
            if (intent.action == Intent.ACTION_SHUTDOWN) store.note("PHONE_OFF")
            check()
            changed()
        }
    }

    /** Sem rede por dois minutos é notícia; piscada de sinal não é. */
    private val offline = Runnable {
        if (!store.prefs.getBoolean("noNet", false) && lostAt > 0) {
            store.prefs.edit().putBoolean("noNet", true).commit()
            store.note("NET_OFF", lostAt)
        }
    }

    private val network = object : ConnectivityManager.NetworkCallback() {
        override fun onLost(network: Network) {
            lostAt = System.currentTimeMillis()
            handler.postDelayed(offline, 120_000)
        }

        override fun onAvailable(network: Network) {
            lostAt = 0
            handler.removeCallbacks(offline)
            store.noteChange("noNet", false, "NET_OFF", "NET_ON")
            changed()
        }
    }

    fun listen() {
        if (listening) return
        listening = true
        val filter = IntentFilter().apply {
            addAction(LocationManager.PROVIDERS_CHANGED_ACTION)
            addAction(Intent.ACTION_AIRPLANE_MODE_CHANGED)
            addAction(Intent.ACTION_SHUTDOWN)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            context.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
            context.registerReceiver(receiver, filter)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            connectivity().registerDefaultNetworkCallback(network)
        }
        check()
    }

    fun close() {
        if (!listening) return
        listening = false
        context.unregisterReceiver(receiver)
        handler.removeCallbacks(offline)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            connectivity().unregisterNetworkCallback(network)
        }
    }

    /** Localização, permissão e modo avião, pelo estado de agora. */
    fun check() {
        val location = context.getSystemService(Context.LOCATION_SERVICE) as LocationManager
        val enabled = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            location.isLocationEnabled
        } else {
            location.isProviderEnabled(LocationManager.GPS_PROVIDER)
        }
        store.noteChange("noGps", !enabled, "LOCATION_OFF", "LOCATION_ON")
        store.noteChange("noPermission", !located(context), "PERMISSION_OFF", "PERMISSION_ON")
        val airplane = Settings.Global.getInt(context.contentResolver, Settings.Global.AIRPLANE_MODE_ON, 0) != 0
        store.noteChange("airplane", airplane, "AIRPLANE_ON", "AIRPLANE_OFF")
    }

    private fun connectivity() = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager

    companion object {
        fun located(context: Context) = context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED ||
            context.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED

        /**
         * O processo morreu com viagem ligada: o Android conta quando e por quê
         * (do 11 em diante). Atualização do próprio app não conta.
         */
        fun exits(context: Context) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return
            val store = TripStore.of(context)
            if (store.config() == null) return
            val seen = store.prefs.getLong("exitSeen", System.currentTimeMillis())
            val updated = context.packageManager.getPackageInfo(context.packageName, 0).lastUpdateTime
            val manager = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
            var newest = seen
            for (exit in manager.getHistoricalProcessExitReasons(context.packageName, 0, 8)) {
                if (exit.timestamp <= seen || exit.processName != context.packageName) continue
                newest = maxOf(newest, exit.timestamp)
                if (kotlin.math.abs(exit.timestamp - updated) < 60_000) continue
                val kind = when (exit.reason) {
                    ApplicationExitInfo.REASON_USER_REQUESTED,
                    ApplicationExitInfo.REASON_USER_STOPPED,
                    ApplicationExitInfo.REASON_LOW_MEMORY,
                    -> "APP_CLOSED"
                    ApplicationExitInfo.REASON_PERMISSION_CHANGE -> "PERMISSION_OFF"
                    else -> null
                } ?: continue
                store.note(kind, exit.timestamp)
            }
            store.prefs.edit().putLong("exitSeen", newest).commit()
        }
    }
}
