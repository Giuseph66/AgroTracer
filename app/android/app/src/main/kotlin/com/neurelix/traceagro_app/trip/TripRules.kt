package com.neurelix.traceagro_app.trip

import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import kotlin.math.asin
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

/*
 * As regras do rastreio, sem nada do Android, para testar na JVM. São as mesmas
 * do TripTracker em Dart, que segue valendo no navegador.
 * Coordenada é dado sensível (AGENTS §3.6): nunca vai para log.
 */

data class Point(
    val at: Long,
    val lat: Double,
    val lon: Double,
    val accuracy: Double? = null,
    val speed: Double? = null,
    val heading: Double? = null,
)

object TripRules {
    /** Uns quinze dias rodando sem internet, a um ponto cada 30 s. */
    const val MAX_POINTS = 50_000
    const val BATCH = 100

    /** Parado, ainda dá sinal de vida: o site chama de "ao vivo" até 5 minutos. */
    const val HEARTBEAT_MS = 210_000L
    private const val MIN_MOVE_M = 50.0

    fun worthKeeping(last: Point?, point: Point, intervalMs: Long): Boolean {
        if (last == null) return true
        val gap = point.at - last.at
        // Relógio corrigido no caminho: o ponto de antes ficou no futuro.
        if (gap < -600_000) return true
        if (gap < intervalMs - 3000) return false
        val noise = max(MIN_MOVE_M, point.accuracy ?: 0.0)
        return gap >= HEARTBEAT_MS || meters(last, point) >= noise
    }

    fun meters(a: Point, b: Point): Double {
        val rad = Math.PI / 180
        val h = sin((b.lat - a.lat) * rad / 2).pow(2) +
            cos(a.lat * rad) * cos(b.lat * rad) * sin((b.lon - a.lon) * rad / 2).pow(2)
        return 2 * 6_371_000 * asin(min(1.0, sqrt(h)))
    }

    /** Espera crescente entre tentativas, até 2 minutos. */
    fun backoffMs(intervalMs: Long, failures: Int): Long =
        min(intervalMs * (1L shl min(failures, 4)), 120_000)

    fun body(points: List<Point>, notes: List<Note> = emptyList()): String {
        val iso = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
        iso.timeZone = TimeZone.getTimeZone("UTC")
        val said = notes.joinToString(",", ",\"notes\":[", "]}") { n ->
            "{\"kind\":\"${n.kind}\",\"at\":\"${iso.format(Date(n.at))}\"}"
        }
        return points.joinToString(",", "{\"points\":[", "]" + if (notes.isEmpty()) "}" else said) { p ->
            buildString {
                append("{\"lat\":${p.lat},\"lon\":${p.lon},\"recordedAt\":\"${iso.format(Date(p.at))}\"")
                p.accuracy?.let { append(",\"accuracyM\":$it") }
                p.speed?.let { append(",\"speedKmh\":$it") }
                p.heading?.let { append(",\"heading\":$it") }
                append('}')
            }
        }
    }
}

/**
 * O que aconteceu com o celular na viagem (localização desligada, desligado,
 * sem internet) e o sinal de vida de quem está ligado mas sem GPS.
 */
data class Note(val at: Long, val kind: String)

/** O que o servidor respondeu; [status] 0 = não chegou lá. */
data class Reply(val status: Int, val body: String = "")

enum class Answer {
    /** A fila da viagem foi toda. */
    SENT,

    /** A viagem acabou (chegada ou cancelamento); a fila foi toda. */
    CLOSED,

    /** A fazenda desligou o rastreio. */
    DISABLED,

    /** A viagem não é mais desta pessoa. */
    GONE,

    /** Sessão vencida: só o aplicativo aberto resolve. */
    AUTH,

    /** Aparelho bloqueado pela fazenda. */
    BLOCKED,

    /** Sem internet, conta suspensa ou servidor fora: tenta depois. */
    FAILED,
}

interface PointQueue {
    fun take(shipment: String, limit: Int): List<Point>
    fun drop(shipment: String, times: List<Long>)
    fun clear(shipment: String)
    fun notes(shipment: String, limit: Int): List<Note> = emptyList()
    fun dropNotes(shipment: String, notes: List<Note>) = Unit
}

/** Manda a fila de [shipment] em lotes. Só apaga o que o servidor respondeu. */
fun drain(
    queue: PointQueue,
    shipment: String,
    post: (shipment: String, body: String) -> Reply,
    onSent: () -> Unit = {},
): Answer {
    var size = TripRules.BATCH
    var closed = false
    while (true) {
        val batch = queue.take(shipment, size)
        val notes = queue.notes(shipment, TripRules.BATCH)
        // Sem ponto nenhum também vai: localização desligada é isso.
        if (batch.isEmpty() && notes.isEmpty()) return if (closed) Answer.CLOSED else Answer.SENT
        val reply = post(shipment, TripRules.body(batch, notes))
        val times = batch.map { it.at }
        when (reply.status) {
            200, 201 -> {
                if (reply.body.contains("\"enabled\":false")) {
                    queue.clear(shipment)
                    return Answer.DISABLED
                }
                // Repetido também sai: o servidor já tem.
                queue.drop(shipment, times)
                queue.dropNotes(shipment, notes)
                size = TripRules.BATCH
                if (reply.body.contains("\"tripOpen\":false")) closed = true
                else if (!reply.body.contains("\"saved\":0")) onSent()
            }
            // Um ponto que o servidor não aceita não pode segurar os outros.
            400, 422 -> if (batch.size > 1) size = batch.size / 2 else {
                if (batch.isEmpty()) queue.dropNotes(shipment, notes) else queue.drop(shipment, times)
                size = TripRules.BATCH
            }
            404 -> {
                queue.clear(shipment)
                return Answer.GONE
            }
            401 -> return if (reply.body.contains("bloqueado")) Answer.BLOCKED else Answer.AUTH
            else -> return Answer.FAILED
        }
    }
}
