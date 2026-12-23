package com.neurelix.traceagro_app.trip

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build

/**
 * Celular religado com viagem ligada: anota e volta a mandar. Sem local "o
 * tempo todo" o Android recusa, e a viagem só volta quando o app abrir.
 */
class TripBoot : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED) return
        val store = TripStore.of(context)
        val config = store.config() ?: return
        if (store.session()?.actor != config.actor) return
        store.note("PHONE_ON")
        try {
            val service = Intent(context, TripService::class.java)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(service)
            } else {
                context.startService(service)
            }
        } catch (_: Exception) {
            // Fica para quando o aplicativo abrir.
        }
    }
}
