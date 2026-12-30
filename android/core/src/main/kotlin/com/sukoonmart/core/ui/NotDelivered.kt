package com.sukoonmart.core.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable

fun notDeliveredLabel(problem: String): String = when (problem) {
    "not_home" -> "Nobody was at the address"; "refused" -> "The customer refused it"; "address" -> "The address could not be found"; else -> "Something else"
}

/** The order goes back to the shop, which sends it again or cancels it. */
@Composable
fun NotDeliveredSheet(code: String, onDismiss: () -> Unit, onSave: (problem: String, note: String) -> Unit) {
    var problem by rememberSaveable { mutableStateOf("") }
    var note by rememberSaveable { mutableStateOf("") }
    FormSheet("Could not deliver $code?", "Confirm", onDismiss, { onDismiss(); onSave(problem, note.trim()) }, problem.isNotEmpty() && (problem != "other" || note.isNotBlank())) {
        Text("Call the customer first. If it does not work out, the order goes back to the shop.", color = Brand.Muted)
        Column { listOf("not_home", "refused", "address", "other").forEach { p -> ChoiceRow(notDeliveredLabel(p), problem == p) { problem = p } } }
        Field(note, { note = it }, if (problem == "other") "What happened?" else "Details (optional)", max = 200, singleLine = false)
    }
}

/** The last check at the door: the cash, and the customer's code when one is needed. */
@Composable
fun DeliveredSheet(collectCash: Int, needsCode: Boolean, onDismiss: () -> Unit, onDelivered: (String?) -> Unit) {
    var code by rememberSaveable { mutableStateOf("") }
    FormSheet("Order delivered?", "Yes, delivered", onDismiss, { onDismiss(); onDelivered(code.takeIf { needsCode }) }, !needsCode || code.length == 4) {
        if (collectCash > 0) Notice("Make sure you have collected ${rupees(collectCash)} in cash.", Tone.Attention, icon = AppIcons.Wallet) else Notice("This order is already paid.", Tone.Good)
        if (needsCode) {
            Text("Delivery code", style = MaterialTheme.typography.titleSmall)
            CodeField(code, { code = it }, "Delivery code", length = 4)
            Text("Ask the customer. It is in their app, on the order's page.", color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
        }
    }
}
