package com.neurelix.traceagro_app.trip

import android.content.Context
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * O único lugar que envia posições, numa fila de trabalho só: serviço e tela
 * pedem por aqui e nunca mandam o mesmo ponto em paralelo.
 * Nunca renova nem apaga a sessão: isso é do aplicativo.
 */
object TripSync {
    private val worker = Executors.newSingleThreadExecutor()

    /** [done] roda na fila de trabalho quando a viagem ligada deixou de valer. */
    fun flush(context: Context, force: Boolean = false, done: () -> Unit = {}) {
        val store = TripStore.of(context)
        worker.execute {
            try {
                send(store, force)
            } catch (_: Exception) {
                // Tenta de novo no próximo relógio.
            }
            done()
        }
    }

    private fun send(store: TripStore, force: Boolean) {
        val session = store.session() ?: return
        val url = store.prefs.getString("url", null) ?: return
        val now = System.currentTimeMillis()
        if (!force && now < store.prefs.getLong("nextTry", 0)) return
        // Token que o servidor já recusou: só outro resolve.
        if (store.prefs.getInt("rejected", 0) == session.token.hashCode()) return
        val active = store.config()?.takeIf { it.actor == session.actor }?.shipment
        val trips = store.shipments(session.actor).sortedByDescending { it == active }
        for (shipment in trips) {
            // Saiu da conta ou trocou de pessoa no meio: para na hora.
            val answer = drain(
                store.queue(session.actor),
                shipment,
                { id, body -> post(store, session, "$url/v1/shipments/$id/positions", body) },
                onSent = {
                    store.prefs.edit()
                        .putLong("sent.$shipment", System.currentTimeMillis())
                        .remove("failures").remove("nextTry").remove("rejected")
                        .commit()
                },
            )
            val isActive = shipment == active
            when (answer) {
                Answer.SENT -> store.prefs.edit().remove("failures").remove("nextTry").commit()
                Answer.CLOSED -> if (isActive) store.end(shipment, "closed")
                Answer.GONE -> if (isActive) store.end(shipment, "gone")
                Answer.DISABLED -> if (isActive) store.end(shipment, "disabled")
                Answer.BLOCKED -> {
                    if (isActive) store.end(shipment, "blocked")
                    store.prefs.edit().putInt("rejected", session.token.hashCode()).commit()
                    return
                }
                Answer.AUTH -> {
                    // Renovado enquanto o pedido ia: vale o novo na próxima.
                    if (store.session()?.token == session.token) {
                        store.prefs.edit().putInt("rejected", session.token.hashCode()).commit()
                    }
                    return
                }
                Answer.FAILED -> {
                    val failures = store.prefs.getInt("failures", 0)
                    val interval = store.prefs.getLong("interval", 30_000)
                    store.prefs.edit()
                        .putInt("failures", failures + 1)
                        .putLong("nextTry", System.currentTimeMillis() + TripRules.backoffMs(interval, failures))
                        .commit()
                    return
                }
            }
        }
    }

    private fun post(store: TripStore, session: TripStore.Session, url: String, body: String): Reply {
        if (store.session()?.actor != session.actor) return Reply(0)
        var connection: HttpURLConnection? = null
        return try {
            connection = (URL(url).openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 20_000
                readTimeout = 20_000
                doOutput = true
                setRequestProperty("content-type", "application/json")
                setRequestProperty("authorization", "Bearer ${session.token}")
                outputStream.use { it.write(body.toByteArray()) }
            }
            val status = connection.responseCode
            val stream = if (status < 400) connection.inputStream else connection.errorStream
            Reply(status, stream?.bufferedReader()?.use { it.readText() }.orEmpty())
        } catch (_: Exception) {
            Reply(0)
        } finally {
            connection?.disconnect()
        }
    }
}
