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

/** Seconds since [iso], or null when it is not a time. */
fun secondsSince(iso: String): Long? = runCatching { java.time.Duration.between(Instant.parse(normalize(iso)), Instant.now()).seconds }.getOrNull()

/** "21:30" -> "9:30 PM" */
fun clockLabel(time: String): String = runCatching { java.time.LocalTime.parse(time).format(DateTimeFormatter.ofPattern("h:mm a", Locale.ENGLISH)) }.getOrDefault(time)
/** "2027-03-01" -> "1 Mar 2027" */
fun dayLabel(iso: String): String = runCatching { java.time.LocalDate.parse(iso).format(DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH)) }.getOrDefault(iso)
fun problemLabel(kind: String): String = when (kind) {
    "missing" -> "Something is missing"; "wrong" -> "Wrong product"; "damaged" -> "Damaged or spoiled"; "expired" -> "Past its use-by date"; "late" -> "Late or not delivered"; "payment" -> "Problem with the payment"; else -> "Something else"
}

fun statusLabel(status: String): String = when (status) {
    "awaiting_payment" -> "Waiting for payment"
    "placed" -> "Order placed"
    "accepted" -> "Accepted by store"
    "packed" -> "Packed"
    "out_for_delivery" -> "Out for delivery"
    "delivered" -> "Delivered"
    "delivery_failed" -> "Not delivered"
    "cancelled" -> "Cancelled"
    "refunded" -> "Refunded"
    else -> status.replace('_', ' ').replaceFirstChar { it.uppercase() }
}

/** "31 Dec, 7:00 AM – 9:00 AM" */
fun slotLabel(start: String, end: String): String = "${formatTime(start)} – ${formatTime(end).substringAfter(", ")}"
fun returnLabel(status: String, kind: String): String = when (status) {
    "requested" -> "Waiting for an answer"; "approved" -> "Approved, will be collected"; "collected" -> "Collected"; "declined" -> "Not accepted"; "withdrawn" -> "Taken back"
    else -> if (kind == "replace") "Replaced" else "Refund started"
}
fun returnKind(kind: String): String = if (kind == "replace") "Replacement" else "Return"
