package com.neurelix.traceagro_app.trip

import android.Manifest
import android.app.Activity
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import io.flutter.plugin.common.BinaryMessenger
import io.flutter.plugin.common.MethodChannel

/** A tela liga, desliga e pergunta; quem coleta e envia é o [TripService]. */
class TripChannel(private val activity: Activity, messenger: BinaryMessenger) {
    init {
        TripEvents.exits(activity)
        MethodChannel(messenger, "soberano/trip").setMethodCallHandler { call, result ->
            val store = TripStore.of(activity)
            when (call.method) {
                "start" -> {
                    store.turnOn(
                        TripStore.Config(
                            call.argument<String>("actor")!!,
                            call.argument<String>("shipment")!!,
                            call.argument<Number>("intervalMs")!!.toLong(),
                            call.argument<String>("url")!!,
                        ),
                    )
                    result.success(start())
                }
                "stop" -> {
                    val shipment = call.argument<String>("shipment")
                    if (shipment == null || store.prefs.getString("shipment", null) == shipment) {
                        store.turnOff()
                        activity.stopService(Intent(activity, TripService::class.java))
                    }
                    result.success(null)
                }
                "flush" -> TripSync.flush(activity, force = true) {
                    activity.runOnUiThread { result.success(null) }
                }
                "note" -> {
                    val session = store.session()
                    // Quem nunca ligou o rastreio também precisa do endereço para o envio.
                    store.prefs.edit().putString("url", call.argument<String>("url")!!).commit()
                    if (session != null) {
                        store.note(session.actor, call.argument<String>("shipment")!!, call.argument<String>("kind")!!)
                    }
                    result.success(null)
                }
                "status" -> result.success(status(store))
                "health" -> result.success(health())
                "askBackground" -> {
                    askBackground()
                    result.success(null)
                }
                "openNotices" -> {
                    openNotices()
                    result.success(null)
                }
                "openApp" -> {
                    openApp()
                    result.success(null)
                }
                else -> result.notImplemented()
            }
        }
    }

    private fun start(): Boolean = try {
        val intent = Intent(activity, TripService::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            activity.startForegroundService(intent)
        } else {
            activity.startService(intent)
        }
        true
    } catch (_: Exception) {
        false
    }

    private fun status(store: TripStore): Map<String, Any?> {
        val config = store.config()
        val session = store.session()
        val shipment = store.prefs.getString("shipment", null)
        fun time(key: String) = store.prefs.getLong(key, 0).takeIf { it > 0 }
        return mapOf(
            "running" to TripService.running,
            "shipment" to config?.shipment,
            "waiting" to if (session != null && shipment != null) store.count(session.actor, shipment) else 0,
            "sentAt" to shipment?.let { time("sent.$it") },
            "heardAt" to time("heardAt"),
            "failing" to (store.prefs.getInt("failures", 0) > 0),
            "ended" to store.prefs.getString("ended", null),
            "endedTrip" to store.prefs.getString("endedTrip", null),
        )
    }

    private fun granted(permission: String) =
        activity.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

    /** O que falta para o rastreio aguentar o aplicativo fechado. */
    private fun health(): Map<String, Boolean> {
        val notices = activity.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val power = activity.getSystemService(Context.POWER_SERVICE) as PowerManager
        return mapOf(
            "background" to (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q ||
                granted(Manifest.permission.ACCESS_BACKGROUND_LOCATION)),
            "notices" to (Build.VERSION.SDK_INT < Build.VERSION_CODES.N || notices.areNotificationsEnabled()),
            "battery" to power.isIgnoringBatteryOptimizations(activity.packageName),
        )
    }

    /**
     * "O tempo todo" é um pedido à parte, depois do normal. Do Android 11 em
     * diante o sistema abre a tela de permissão; se não perguntar mais, vão os
     * ajustes do aplicativo.
     */
    private fun askBackground() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
        val prefs = TripStore.of(activity).prefs
        if (prefs.getBoolean("askedBackground", false) &&
            !activity.shouldShowRequestPermissionRationale(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
        ) {
            openApp()
            return
        }
        prefs.edit().putBoolean("askedBackground", true).apply()
        activity.requestPermissions(arrayOf(Manifest.permission.ACCESS_BACKGROUND_LOCATION), 7302)
    }

    private fun openNotices() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return openApp()
        activity.startActivity(
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, activity.packageName),
        )
    }

    private fun openApp() {
        activity.startActivity(
            Intent(
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.fromParts("package", activity.packageName, null),
            ),
        )
    }
}
