package com.neurelix.traceagro_app.trip

import android.content.Context
import android.content.Intent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** A fila de verdade (SQLite): sem rede nada se perde, e sobrevive a fechar e reabrir. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class TripStoreTest {
    private val context: Context get() = RuntimeEnvironment.getApplication()
    private val start = 1_700_000_000_000L

    @Test
    fun threeDaysWithoutInternetAreAllKeptAndGoUpInBatchesWithTheirOwnTimes() {
        val first = TripStore(context)
        val times = List(8640) { start + it * 30_000L }
        for (at in times) first.add("actor", "trip", Point(at, -12.0, -55.0))
        first.note("actor", "trip", "LOCATION_OFF", start)
        // Sem internet: nada sai da fila.
        assertEquals(Answer.FAILED, drain(first.queue("actor"), "trip", { _, _ -> Reply(0) }))
        first.close()

        // App fechado, celular religado: outra abertura do mesmo arquivo.
        val again = TripStore(context)
        assertEquals(8640, again.count("actor", "trip"))
        assertEquals(times.last(), again.last("actor", "trip")!!.at)
        val sent = mutableListOf<String>()
        var batches = 0
        val answer = drain(again.queue("actor"), "trip", { _, body ->
            batches++
            Regex("\"recordedAt\":\"([^\"]+)\"").findAll(body).forEach { sent += it.groupValues[1] }
            if (batches == 1) assertTrue(body.contains("\"kind\":\"LOCATION_OFF\""))
            Reply(200, """{"data":{"saved":100,"tripOpen":true}}""")
        })
        assertEquals(Answer.SENT, answer)
        assertEquals(87, batches)
        assertEquals(8640, sent.size)
        assertEquals("2023-11-14T22:13:20.000Z", sent.first())
        assertEquals(sent.size, sent.toSet().size)
        assertEquals(0, again.count("actor", "trip"))
        assertTrue(again.shipments("actor").isEmpty())
    }

    @Test
    fun aNoteGoesUpEvenWithoutAnyPoint() {
        val store = TripStore(context)
        store.note("actor", "trip", "LOCATION_OFF", start)
        assertEquals(listOf("trip"), store.shipments("actor"))
        var body = ""
        drain(store.queue("actor"), "trip", { _, b -> body = b; Reply(200, "{}") })
        assertTrue(body.startsWith("{\"points\":[],\"notes\":["))
        assertTrue(store.shipments("actor").isEmpty())
    }

    @Test
    fun turningThePhoneOnAgainResumesTheTripAndRecordsIt() {
        context.getSharedPreferences("FlutterSharedPreferences", Context.MODE_PRIVATE).edit()
            .putString("flutter.traceagro.auth.token", "t")
            .putString("flutter.traceagro.auth.identity", """{"actorId":"actor"}""").commit()
        val store = TripStore.of(context)
        store.turnOn(TripStore.Config("actor", "trip", 30_000, "http://localhost:1"))
        val app = shadowOf(RuntimeEnvironment.getApplication())
        // Sem "o tempo todo": só anota; subir o serviço derrubaria o app.
        TripBoot().onReceive(context, Intent(Intent.ACTION_BOOT_COMPLETED))
        assertEquals(null, app.nextStartedService)
        app.grantPermissions(android.Manifest.permission.ACCESS_BACKGROUND_LOCATION)
        TripBoot().onReceive(context, Intent(Intent.ACTION_BOOT_COMPLETED))
        assertEquals(
            TripService::class.java.name,
            app.nextStartedService.component!!.className,
        )
        assertTrue(store.queue("actor").notes("trip", 10).all { it.kind == "PHONE_ON" })
    }
}
