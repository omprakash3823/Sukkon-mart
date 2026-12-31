package com.sukoonmart.customer

import android.os.SystemClock
import com.sukoonmart.core.net.Way
import com.sukoonmart.core.net.Ways
import kotlin.math.cos
import kotlin.math.hypot
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch

/** A point on the road. */
data class Dot(val lat: Double, val lng: Double)

/** A road and when it was asked for, so that the minutes go on counting down until the next answer. */
class Road(val way: Way, val askedAt: Long) {
    val dots: List<Dot> = decode(way.line)
    fun minutesLeft(now: Long = SystemClock.elapsedRealtime()): Int = ((way.seconds - (now - askedAt) / 1000 + 59) / 60).toInt().coerceAtLeast(1)
}

/** Keeps the roads of a delivery fresh. Every question costs money, so it asks once a minute, and sooner only when they took another road. */
class Trip(private val scope: CoroutineScope) {
    val roads = MutableStateFlow<Map<Int, Road>>(emptyMap())
    private var asked: Long? = null
    private var stop: Any? = null
    private var job: Job? = null
    /** Call often. [goal] is where it goes: when that changes, the old road is wrong at once. */
    fun keep(goal: Any, offRoad: Boolean, ask: suspend () -> Ways) {
        val now = SystemClock.elapsedRealtime()
        if (goal != stop) { stop = goal; asked = null; job?.cancel(); roads.value = emptyMap() }
        if (job?.isActive == true || asked?.let { now - it < if (offRoad) 20_000 else 60_000 } == true) return
        asked = now
        job = scope.launch {
            try {
                val found = ask().items.associate { it.id to Road(it, SystemClock.elapsedRealtime()) }
                // Without an answer the last one stays for a while, but not for ever.
                roads.value = roads.value.filterValues { now - it.askedAt < 180_000 } + found
            } catch (e: CancellationException) { throw e } catch (_: Exception) {}
        }
    }
}

/** Google's encoded polyline. */
internal fun decode(line: String): List<Dot> {
    val out = ArrayList<Dot>(); var i = 0; var lat = 0; var lng = 0
    fun next(): Int { var shift = 0; var n = 0; do { val b = line[i++].code - 63; n = n or ((b and 31) shl shift); shift += 5 } while (b >= 32); return if (n and 1 != 0) (n shr 1).inv() else n shr 1 }
    try { while (i < line.length) { lat += next(); lng += next(); out += Dot(lat / 1e5, lng / 1e5) } } catch (_: IndexOutOfBoundsException) {} // cut off
    return out
}

/** What is left of the road from [at], and how many metres [at] is away from it. */
internal fun ahead(dots: List<Dot>, at: Dot): Pair<List<Dot>, Double> {
    if (dots.size < 2) return dots to Double.MAX_VALUE
    val my = 111_320.0; val mx = my * cos(Math.toRadians(at.lat))
    var best = Double.MAX_VALUE; var from = 0; var foot = dots[0]
    for (i in 0 until dots.size - 1) {
        val ax = (dots[i].lng - at.lng) * mx; val ay = (dots[i].lat - at.lat) * my; val dx = (dots[i + 1].lng - dots[i].lng) * mx; val dy = (dots[i + 1].lat - dots[i].lat) * my
        val long = dx * dx + dy * dy; val t = if (long == 0.0) 0.0 else (-(ax * dx + ay * dy) / long).coerceIn(0.0, 1.0)
        val far = hypot(ax + t * dx, ay + t * dy)
        if (far < best) { best = far; from = i; foot = Dot(dots[i].lat + (dots[i + 1].lat - dots[i].lat) * t, dots[i].lng + (dots[i + 1].lng - dots[i].lng) * t) }
    }
    return listOf(foot) + dots.drop(from + 1) to best
}
internal const val OFF_ROAD_METERS = 120.0
