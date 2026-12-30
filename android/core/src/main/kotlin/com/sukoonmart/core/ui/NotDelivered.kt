package com.sukoonmart.core.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp

fun notDeliveredLabel(problem: String): String = when (problem) {
    "not_home" -> "Nobody was at the address"; "refused" -> "The customer refused it"; "address" -> "The address could not be found"; else -> "Something else"
}

/** The order goes back to the shop, which sends it again or cancels it. */
@Composable
fun NotDeliveredDialog(code: String, onDismiss: () -> Unit, onSave: (problem: String, note: String) -> Unit) {
    var problem by remember { mutableStateOf("") }
    var note by remember { mutableStateOf("") }
    AlertDialog(onDismiss, { TextButton({ onDismiss(); onSave(problem, note.trim()) }, enabled = problem.isNotEmpty() && (problem != "other" || note.isNotBlank())) { Text("Confirm") } },
        dismissButton = { TextButton(onDismiss) { Text("Go back") } }, title = { Text("Could not deliver $code?") }, text = {
            Column(Modifier.verticalScroll(rememberScrollState()), Arrangement.spacedBy(4.dp)) {
                Text("Call the customer first. If it does not work out, the order goes back to the shop.")
                listOf("not_home", "refused", "address", "other").forEach { p ->
                    Row(Modifier.fillMaxWidth().selectable(problem == p, role = Role.RadioButton) { problem = p }.padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) { RadioButton(problem == p, null, Modifier.padding(end = 10.dp)); Text(notDeliveredLabel(p)) }
                }
                Field(note, { note = it }, if (problem == "other") "What happened?" else "Details (optional)", max = 200, singleLine = false)
            }
        })
}
