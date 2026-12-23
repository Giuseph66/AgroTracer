package com.neurelix.traceagro_app.trip

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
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
        // Sem "o tempo todo" o serviço não consegue subir daqui, e um serviço
        // que desiste antes de mostrar o aviso derruba o app.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q &&
            context.checkSelfPermission(Manifest.permission.ACCESS_BACKGROUND_LOCATION) !=
            PackageManager.PERMISSION_GRANTED
        ) return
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
