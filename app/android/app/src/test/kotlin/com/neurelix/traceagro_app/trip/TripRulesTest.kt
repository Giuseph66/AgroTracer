package com.neurelix.traceagro_app.trip

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeNotNull
import org.junit.Test
import java.net.HttpURLConnection
import java.net.URL

private class Memory(points: List<Point>) : PointQueue {
    val left = points.toMutableList()
    override fun take(shipment: String, limit: Int) = left.take(limit)
    override fun drop(shipment: String, times: List<Long>) {
        left.removeAll { it.at in times }
    }
    override fun clear(shipment: String) = left.clear()
}

class TripRulesTest {
    private val start = 1_700_000_000_000L
    private fun point(n: Int, lat: Double = -12.0 - n * 0.001) = Point(start + n * 30_000L, lat, -55.0)
    private fun many(n: Int) = List(n) { point(it) }
    private val ok = Reply(200, """{"data":{"saved":3,"tripOpen":true}}""")

    @Test
    fun keepsOnlyWhatMovedOrTheHeartbeat() {
        val first = point(0, -12.0)
        assertTrue(TripRules.worthKeeping(null, first, 30_000))
        assertFalse(TripRules.worthKeeping(first, point(1, -12.0), 30_000))
        assertTrue(TripRules.worthKeeping(first, point(1, -12.001), 30_000))
        assertFalse(TripRules.worthKeeping(first, Point(start + 5_000, -13.0, -55.0), 30_000))
        assertTrue(TripRules.worthKeeping(first, point(7, -12.0), 30_000))
    }

    @Test
    fun waitsLongerAfterEachFailureUpToTwoMinutes() {
        assertEquals(30_000, TripRules.backoffMs(30_000, 0))
        assertEquals(60_000, TripRules.backoffMs(30_000, 1))
        assertEquals(120_000, TripRules.backoffMs(30_000, 9))
    }

    @Test
    fun sendsInBatchesAndEmptiesTheQueue() {
        val queue = Memory(many(250))
        var calls = 0
        assertEquals(Answer.SENT, drain(queue, "a", { _, _ -> calls++; ok }))
        assertEquals(3, calls)
        assertTrue(queue.left.isEmpty())
    }

    @Test
    fun noInternetKeepsEverything() {
        val queue = Memory(many(5))
        assertEquals(Answer.FAILED, drain(queue, "a", { _, _ -> Reply(0) }))
        assertEquals(5, queue.left.size)
    }

    @Test
    fun aRefusedPointDoesNotHoldTheOthers() {
        val queue = Memory(many(8))
        val bad = "\"lat\":${point(3).lat},"
        assertEquals(Answer.SENT, drain(queue, "a", { _, body -> if (body.contains(bad)) Reply(400) else ok }))
        assertTrue(queue.left.isEmpty())
    }

    @Test
    fun eachAnswerOfTheServerMeansOneThing() {
        fun with(reply: Reply): Pair<Answer, Int> {
            val queue = Memory(many(3))
            return drain(queue, "a", { _, _ -> reply }) to queue.left.size
        }
        assertEquals(Answer.CLOSED to 0, with(Reply(200, """{"data":{"saved":0,"tripOpen":false}}""")))
        assertEquals(Answer.DISABLED to 0, with(Reply(200, """{"data":{"saved":0,"tripOpen":true,"enabled":false}}""")))
        assertEquals(Answer.GONE to 0, with(Reply(404)))
        assertEquals(Answer.AUTH to 3, with(Reply(401, "token expirado")))
        assertEquals(Answer.BLOCKED to 3, with(Reply(401, "aparelho bloqueado")))
        assertEquals(Answer.FAILED to 3, with(Reply(403, "ERR-ORG-SUSPENDED")))
    }

    /** Com TRIP_API, TRIP_TOKEN e TRIP_SHIPMENT: manda de verdade para a API de teste. */
    @Test
    fun sendsToARunningApi() {
        val api = System.getenv("TRIP_API")
        assumeNotNull(api, System.getenv("TRIP_TOKEN"), System.getenv("TRIP_SHIPMENT"))
        val now = System.currentTimeMillis()
        val queue = Memory(listOf(Point(now - 60_000, -11.0, -55.0, 8.0, 60.0, 180.0), Point(now - 30_000, -11.005, -55.0)))
        var sent = 0
        val answer = drain(queue, System.getenv("TRIP_SHIPMENT"), { id, body ->
            val c = URL("$api/v1/shipments/$id/positions").openConnection() as HttpURLConnection
            c.requestMethod = "POST"
            c.doOutput = true
            c.setRequestProperty("content-type", "application/json")
            c.setRequestProperty("authorization", "Bearer ${System.getenv("TRIP_TOKEN")}")
            c.outputStream.use { it.write(body.toByteArray()) }
            val stream = if (c.responseCode < 400) c.inputStream else c.errorStream
            Reply(c.responseCode, stream?.bufferedReader()?.use { it.readText() }.orEmpty())
        }, onSent = { sent++ })
        assertEquals(Answer.SENT, answer)
        assertEquals(1, sent)
        assertTrue(queue.left.isEmpty())
    }
}
