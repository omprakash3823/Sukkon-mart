package com.sukoonmart.core.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.sukoonmart.core.net.PasswordInput
import com.sukoonmart.core.net.userMessage
import com.sukoonmart.core.sukoon
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/** The button and everything behind it, for customers and shops. Afterwards the app is logged out. */
@Composable
fun DeleteAccountButton(shop: Boolean = false) {
    val app = LocalContext.current.sukoon
    val scope = rememberCoroutineScope()
    var open by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var password by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    TextButton({ password = ""; error = null; open = true }) { Text("Delete account", color = Brand.Muted) }
    if (open) AlertDialog({ if (!busy) open = false }, {
        TextButton({
            busy = true; error = null
            scope.launch {
                try { app.account.deleteAccount(PasswordInput(password)); app.session.logout() }
                catch (e: CancellationException) { throw e }
                catch (e: Exception) { error = e.userMessage() }
                finally { busy = false }
            }
        }, enabled = password.isNotEmpty() && !busy) { Text(if (busy) "Deleting…" else "Delete for ever", color = Brand.Red) }
    }, dismissButton = { TextButton({ open = false }, enabled = !busy) { Text("Go back") } }, title = { Text("Delete your account?") }, text = {
        Column(Modifier.verticalScroll(rememberScrollState()), Arrangement.spacedBy(10.dp)) {
            Text("Your name, mobile number, email and addresses are removed. This cannot be undone.")
            if (shop) Text("Your shop is closed and its products are removed. You can also no longer shop with this login.")
            Text("We keep bills and payment records, because tax law requires it.", color = Brand.Muted)
            Field(password, { password = it }, "Your password", max = 128, secret = true)
            ErrorText(error)
        }
    })
}
