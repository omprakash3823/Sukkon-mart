package com.sukoonmart.core.ui

import java.text.NumberFormat
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.abs

private val india: Locale = Locale.forLanguageTag("en-IN")

fun rupees(paise: Long): String {
    val nf = NumberFormat.getNumberInstance(india)
    if (paise % 100 != 0L) { nf.minimumFractionDigits = 2; nf.maximumFractionDigits = 2 }
    return (if (paise < 0) "-₹" else "₹") + nf.format(abs(paise) / 100.0)
}
fun rupees(paise: Int) = rupees(paise.toLong())

/** "45.5" -> 4550. Null when it is not a valid price. */
fun parseRupees(text: String): Int? = text.trim().toBigDecimalOrNull()?.movePointRight(2)
    ?.let { runCatching { it.intValueExact() }.getOrNull() }?.takeIf { it > 0 }
fun plainRupees(paise: Int): String = paise.toBigDecimal().movePointLeft(2).stripTrailingZeros().toPlainString()

private val dateTime = DateTimeFormatter.ofPattern("d MMM, h:mm a", Locale.ENGLISH)
fun formatTime(iso: String): String = runCatching { dateTime.format(Instant.parse(normalize(iso)).atZone(ZoneId.systemDefault())) }.getOrDefault("")
// Times nested in database JSON arrive as "...+00:00"; Instant.parse on older Android only takes "Z".
private fun normalize(iso: String) = iso.replace(Regex("\\+00(:00)?$"), "Z")

fun statusLabel(status: String): String = when (status) {
    "awaiting_payment" -> "Waiting for payment"
    "placed" -> "Order placed"
    "accepted" -> "Accepted by store"
    "packed" -> "Packed"
    "out_for_delivery" -> "Out for delivery"
    "delivered" -> "Delivered"
    "cancelled" -> "Cancelled"
    "refunded" -> "Refunded"
    else -> status.replace('_', ' ').replaceFirstChar { it.uppercase() }
}
