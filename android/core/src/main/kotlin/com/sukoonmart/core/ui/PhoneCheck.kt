package com.sukoonmart.core.ui

import androidx.compose.foundation.layout.*
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.sukoonmart.core.net.PhoneCode
import com.sukoonmart.core.net.PhoneNumber
import com.sukoonmart.core.net.userMessage
import com.sukoonmart.core.sukoon
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Confirms the mobile number with a code by SMS. The number can be corrected, for someone who mistyped it at sign-up. */
@Composable
fun PhoneCheckDialog(onDismiss: () -> Unit, onDone: () -> Unit) {
    val app = LocalContext.current.sukoon
    val scope = rememberCoroutineScope()
    var phone by rememberSaveable { mutableStateOf("") }
    var code by rememberSaveable { mutableStateOf("") }
    var sent by rememberSaveable { mutableStateOf(false) }
    var devCode by rememberSaveable { mutableStateOf<String?>(null) }
    var wait by rememberSaveable { mutableIntStateOf(0) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    fun run(block: suspend () -> Unit) = scope.launch {
        busy = true; error = null
        try { block() } catch (e: CancellationException) { throw e } catch (e: Exception) { error = e.userMessage() } finally { busy = false }
    }
    fun send() = run { devCode = app.account.phoneCode(PhoneNumber(phone)).devCode; code = ""; sent = true; wait = 30 }
    LaunchedEffect(Unit) { if (phone.isEmpty()) runCatching { app.account.me() }.onSuccess { if (phone.isEmpty()) phone = it.phone } }
    LaunchedEffect(wait) { if (wait > 0) { delay(1000); wait-- } }
    AlertDialog({ if (!busy) onDismiss() }, {
        TextButton({ if (sent) run { app.account.confirmPhone(PhoneCode(phone, code)); onDone() } else send() }, enabled = !busy && if (sent) code.length == 6 else phone.length == 10) { Text(if (busy) "Please wait…" else if (sent) "Confirm" else "Send code") }
    }, dismissButton = { TextButton(onDismiss, enabled = !busy) { Text("Go back") } }, title = { Text("Confirm your mobile number") }, text = {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(if (sent) "Enter the code we sent by SMS to +91 $phone" else "The shop needs a working number for your order. We send you a code by SMS. You only do this once.")
            if (!sent) Field(phone, { phone = it }, "Mobile number", keyboard = KeyboardType.Phone, max = 10, prefix = "+91 ", digitsOnly = true)
            else {
                Field(code, { code = it }, "6-digit code", keyboard = KeyboardType.Number, max = 6, digitsOnly = true)
                devCode?.let { Text("Test mode: your code is $it", color = Brand.DeepOrange, fontWeight = FontWeight.Medium) }
                Row {
                    TextButton({ sent = false; error = null }, enabled = !busy) { Text("Change number") }
                    TextButton({ send() }, enabled = wait == 0 && !busy) { Text(if (wait > 0) "Resend in ${wait}s" else "Resend code") }
                }
            }
            ErrorText(error)
        }
    })
}
