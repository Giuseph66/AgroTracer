package com.neurelix.traceagro_app.trip

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.json.JSONObject

/**
 * A fila de posições, por pessoa e viagem, e o que o serviço precisa lembrar
 * para voltar sozinho. Tudo na área privada do aplicativo.
 */
class TripStore private constructor(context: Context) :
    SQLiteOpenHelper(context, "soberano_trip.db", null, 1) {

    private val app = context.applicationContext
    val prefs = app.getSharedPreferences("soberano_trip", Context.MODE_PRIVATE)

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """CREATE TABLE point (
                 actor TEXT NOT NULL, shipment TEXT NOT NULL, at INTEGER NOT NULL,
                 lat REAL NOT NULL, lon REAL NOT NULL, accuracy REAL, speed REAL, heading REAL,
                 PRIMARY KEY (actor, shipment, at))""",
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, from: Int, to: Int) = Unit

    /** Sessão gravada pelo Flutter: uma cópia só, e a renovação é percebida sozinha. */
    data class Session(val token: String, val actor: String, val suspended: Boolean)

    fun session(): Session? {
        val flutter = app.getSharedPreferences("FlutterSharedPreferences", Context.MODE_PRIVATE)
        val token = flutter.getString("flutter.traceagro.auth.token", null) ?: return null
        val raw = flutter.getString("flutter.traceagro.auth.identity", null) ?: return null
        return try {
            val identity = JSONObject(raw)
            Session(token, identity.getString("actorId"), identity.optBoolean("suspended"))
        } catch (_: Exception) {
            null
        }
    }

    /** A viagem que está ligada, de quem. Nulo = nada a coletar. */
    data class Config(val actor: String, val shipment: String, val intervalMs: Long, val url: String)

    fun config(): Config? {
        if (!prefs.getBoolean("on", false)) return null
        return Config(
            prefs.getString("actor", null) ?: return null,
            prefs.getString("shipment", null) ?: return null,
            prefs.getLong("interval", 30_000),
            prefs.getString("url", null) ?: return null,
        )
    }

    /** A pessoa ligou (ou o app voltou): vale até alguém desligar. */
    fun turnOn(config: Config) {
        val same = prefs.getString("shipment", null) == config.shipment &&
            prefs.getString("actor", null) == config.actor
        prefs.edit().apply {
            putBoolean("on", true)
            putString("actor", config.actor)
            putString("shipment", config.shipment)
            putLong("interval", config.intervalMs)
            putString("url", config.url)
            remove("ended")
            remove("endedTrip")
            remove("rejected")
            if (!same) {
                remove("heardAt")
                remove("failures")
                remove("nextTry")
            }
        }.commit()
    }

    fun turnOff() {
        prefs.edit().putBoolean("on", false).commit()
    }

    /** Desligado por fora da tela do app; ela fica sabendo quando abrir. */
    fun end(shipment: String, reason: String) {
        prefs.edit().putString("ended", reason).putString("endedTrip", shipment).commit()
        if (prefs.getString("shipment", null) == shipment) turnOff()
    }

    fun add(actor: String, shipment: String, p: Point) {
        val row = ContentValues().apply {
            put("actor", actor)
            put("shipment", shipment)
            put("at", p.at)
            put("lat", p.lat)
            put("lon", p.lon)
            put("accuracy", p.accuracy)
            put("speed", p.speed)
            put("heading", p.heading)
        }
        writableDatabase.insertWithOnConflict("point", null, row, SQLiteDatabase.CONFLICT_IGNORE)
        // Passou do limite: tira um sim, um não da metade mais antiga.
        if (count(actor, shipment) > TripRules.MAX_POINTS) {
            writableDatabase.execSQL(
                """DELETE FROM point WHERE rowid IN (
                     SELECT rowid FROM (
                       SELECT rowid, row_number() OVER (ORDER BY at) AS n FROM point
                        WHERE actor = ? AND shipment = ?)
                      WHERE n <= ${TripRules.MAX_POINTS / 2} AND n % 2 = 0)""",
                arrayOf(actor, shipment),
            )
        }
    }

    fun count(actor: String, shipment: String): Int = readableDatabase
        .rawQuery("SELECT count(*) FROM point WHERE actor = ? AND shipment = ?", arrayOf(actor, shipment))
        .use { it.moveToFirst(); it.getInt(0) }

    fun shipments(actor: String): List<String> = readableDatabase
        .rawQuery("SELECT DISTINCT shipment FROM point WHERE actor = ?", arrayOf(actor))
        .use { c -> buildList { while (c.moveToNext()) add(c.getString(0)) } }

    fun queue(actor: String) = object : PointQueue {
        override fun take(shipment: String, limit: Int): List<Point> = readableDatabase.rawQuery(
            "SELECT at, lat, lon, accuracy, speed, heading FROM point " +
                "WHERE actor = ? AND shipment = ? ORDER BY at LIMIT $limit",
            arrayOf(actor, shipment),
        ).use { c ->
            buildList {
                fun opt(i: Int) = if (c.isNull(i)) null else c.getDouble(i)
                while (c.moveToNext()) {
                    add(Point(c.getLong(0), c.getDouble(1), c.getDouble(2), opt(3), opt(4), opt(5)))
                }
            }
        }

        override fun drop(shipment: String, times: List<Long>) {
            writableDatabase.execSQL(
                "DELETE FROM point WHERE actor = ? AND shipment = ? AND at IN (${times.joinToString(",")})",
                arrayOf(actor, shipment),
            )
        }

        override fun clear(shipment: String) {
            writableDatabase.delete("point", "actor = ? AND shipment = ?", arrayOf(actor, shipment))
        }
    }

    companion object {
        @Volatile
        private var instance: TripStore? = null

        fun of(context: Context): TripStore = instance ?: synchronized(this) {
            instance ?: TripStore(context.applicationContext).also { instance = it }
        }
    }
}
