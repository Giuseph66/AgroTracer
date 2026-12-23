package com.neurelix.traceagro_app.trip

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import com.neurelix.traceagro_app.R

/**
 * O celular como rastreador, com o aplicativo aberto ou não: lê o GPS, guarda
 * na fila e manda. É a única fonte de pontos no Android (Doc 21 §2).
 *
 * `stopWithTask=false` e `START_STICKY`: arrastar o app para fora não derruba, e
 * morto por falta de memória o sistema tenta recriar. Depois de "forçar parada"
 * nada volta sozinho; o app religa ao abrir.
 */
class TripService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private lateinit var store: TripStore
    private var wakeLock: PowerManager.WakeLock? = null
    private var watching: Long? = null
    private var shipment: String? = null
    private var last: Point? = null
    private var noticeText = ""

    private val listener = object : LocationListener {
        override fun onLocationChanged(location: Location) = onPoint(location)

        // GPS desligado no caminho: o pedido fica, e volta quando ligarem.
        override fun onProviderEnabled(provider: String) = Unit
        override fun onProviderDisabled(provider: String) = Unit

        @Deprecated("Deprecated in Java")
        override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) = Unit
    }

    private val tick = object : Runnable {
        override fun run() {
            val config = store.config() ?: return stopSelf()
            val session = store.session()
            // Saiu da conta ou entrou outra pessoa: para na hora.
            if (session == null || session.actor != config.actor) {
                store.turnOff()
                return stopSelf()
            }
            events.check()
            alive(config)
            notice(store.prefs.getInt("rejected", 0) == session.token.hashCode())
            send()
            handler.postDelayed(this, config.intervalMs)
        }
    }

    private val events by lazy { TripEvents(this, handler) { send() } }

    /** Ligado mas sem GPS (dentro de casa): diz que está vivo, sem inventar posição. */
    private fun alive(config: TripStore.Config) {
        val now = System.currentTimeMillis()
        val heard = maxOf(last?.at ?: 0, store.prefs.getLong("aliveAt", 0))
        if (now - heard < TripRules.HEARTBEAT_MS) return
        store.prefs.edit().putLong("aliveAt", now).commit()
        store.note(config.actor, config.shipment, "ALIVE", now)
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        store = TripStore.of(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            store.note("TRACKING_OFF")
            store.config()?.let { store.end(it.shipment, "user") }
            TripSync.flush(this, force = true)
            stopSelf()
            return START_NOT_STICKY
        }
        // Retomada pelo sistema vem sem intent: vale o que ficou gravado.
        TripEvents.exits(this)
        if (!foreground()) {
            if (!TripEvents.located(this)) {
                store.noteChange("noPermission", true, "PERMISSION_OFF", "PERMISSION_ON")
                TripSync.flush(this, force = true)
            }
            stopSelf()
            return START_NOT_STICKY
        }
        val config = store.config()
        if (config == null) {
            stopSelf()
            return START_NOT_STICKY
        }
        watch(config)
        events.listen()
        handler.removeCallbacks(tick)
        handler.post(tick)
        return START_STICKY
    }

    /** Arrastar o app para fora não desliga nada: só a pessoa ou o fim da viagem. */
    override fun onTaskRemoved(rootIntent: Intent?) = Unit

    override fun onDestroy() {
        handler.removeCallbacks(tick)
        events.close()
        unwatch()
        wakeLock?.takeIf { it.isHeld }?.release()
        running = false
        super.onDestroy()
    }

    /** Falso = o Android não deixou voltar em segundo plano (falta "o tempo todo"). */
    private fun foreground(): Boolean = try {
        channel()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTICE_ID, build(TEXT), ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
        } else {
            startForeground(NOTICE_ID, build(TEXT))
        }
        noticeText = TEXT
        running = true
        true
    } catch (_: Exception) {
        // SecurityException ou ForegroundServiceStartNotAllowedException.
        false
    }

    @SuppressLint("MissingPermission", "WakelockTimeout")
    private fun watch(config: TripStore.Config) {
        if (shipment != config.shipment) {
            shipment = config.shipment
            last = store.last(config.actor, config.shipment)
        }
        if (wakeLock == null) {
            // Tela apagada: sem isto o ponto é lido, mas não sai do aparelho.
            wakeLock = (getSystemService(Context.POWER_SERVICE) as PowerManager)
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "soberano:trip")
                .apply { acquire() }
        }
        if (watching == config.intervalMs) return
        unwatch()
        val manager = getSystemService(Context.LOCATION_SERVICE) as LocationManager
        val provider = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            manager.allProviders.contains(LocationManager.FUSED_PROVIDER)
        ) LocationManager.FUSED_PROVIDER else LocationManager.GPS_PROVIDER
        try {
            // Sem filtro de distância: caminhão parado também dá sinal de vida.
            manager.requestLocationUpdates(provider, config.intervalMs, 0f, listener, Looper.getMainLooper())
            watching = config.intervalMs
        } catch (_: Exception) {
            // Sem permissão ou sem provedor: a tela do app diz o que falta.
            return
        }
    }

    private fun unwatch() {
        (getSystemService(Context.LOCATION_SERVICE) as LocationManager).removeUpdates(listener)
        watching = null
    }

    private fun onPoint(location: Location) {
        val config = store.config() ?: return stopSelf()
        store.prefs.edit().putLong("heardAt", System.currentTimeMillis()).apply()
        val mock = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) location.isMock else {
            @Suppress("DEPRECATION")
            location.isFromMockProvider
        }
        store.noteChange("mock", mock, "MOCK_ON", "MOCK_OFF")
        fun round(value: Double, places: Double) = Math.round(value * places) / places
        val speed = if (location.hasSpeed()) location.speed * 3.6 else null
        val point = Point(
            at = location.time,
            lat = round(location.latitude, 1e6),
            lon = round(location.longitude, 1e6),
            accuracy = if (location.hasAccuracy()) round(location.accuracy.toDouble(), 10.0) else null,
            speed = speed?.let { round(it, 10.0) },
            // Parado, o rumo é ruído.
            heading = if (location.hasBearing() && (speed ?: 0.0) >= 3) {
                Math.round(location.bearing).toDouble()
            } else null,
        )
        if (TripRules.worthKeeping(last, point, config.intervalMs)) {
            last = point
            store.add(config.actor, config.shipment, point)
        }
        send()
    }

    private fun send() {
        TripSync.flush(this) {
            // A resposta disse que acabou (chegada, cancelamento, bloqueio).
            if (store.config() == null) handler.post { stopSelf() }
        }
    }

    private fun channel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        (getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).createNotificationChannel(
            NotificationChannel(CHANNEL, "Rastreio da viagem", NotificationManager.IMPORTANCE_LOW),
        )
    }

    private fun notice(expired: Boolean) {
        val text = if (expired) "Abra o Soberano para entrar de novo." else TEXT
        if (text == noticeText) return
        noticeText = text
        (getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager)
            .notify(NOTICE_ID, build(text))
    }

    private fun build(text: String): Notification {
        val immutable = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }
        packageManager.getLaunchIntentForPackage(packageName)?.let {
            builder.setContentIntent(PendingIntent.getActivity(this, 0, it, immutable))
        }
        val stop = PendingIntent.getService(
            this, 1, Intent(this, TripService::class.java).setAction(ACTION_STOP), immutable,
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
        }
        @Suppress("DEPRECATION")
        return builder
            .setContentTitle(TITLE)
            .setContentText(text)
            .setStyle(Notification.BigTextStyle().bigText(text))
            .setSmallIcon(R.drawable.ic_trip)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .addAction(0, "Parar de mandar", stop)
            .build()
    }

    companion object {
        private const val CHANNEL = "soberano.trip"
        private const val NOTICE_ID = 7401
        private const val ACTION_STOP = "com.neurelix.traceagro_app.STOP_TRIP"
        private const val TITLE = "Soberano está mandando a posição da viagem"
        private const val TEXT = "Pode fechar o aplicativo. Ela para quando a viagem acabar."

        @Volatile
        var running = false
            private set
    }
}
