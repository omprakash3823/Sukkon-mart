package com.sukoonmart.core.ui

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import com.sukoonmart.core.net.PasswordInput
import com.sukoonmart.core.net.userMessage
import com.sukoonmart.core.sukoon
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/** The [button] and everything behind it, for customers and shops. Afterwards the app is logged out. */
@Composable
fun DeleteAccountButton(shop: Boolean = false, button: @Composable (onClick: () -> Unit) -> Unit = { TextButton(it) { Text("Delete account", color = Brand.Muted) } }) {
    val app = LocalContext.current.sukoon
    val scope = rememberCoroutineScope()
    var open by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var password by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    button { password = ""; error = null; open = true }
    if (open) FormSheet("Delete your account?", "Delete for ever", { open = false }, {
        busy = true; error = null
        scope.launch {
            try { app.account.deleteAccount(PasswordInput(password)); app.session.logout() }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) { error = e.userMessage() }
            finally { busy = false }
        }
    }, password.isNotEmpty(), busy, danger = true) {
        Text("Your name, mobile number, email and addresses are removed. This cannot be undone.")
        if (shop) Text("Your shop is closed and its products are removed. You can also no longer shop with this login.")
        Text("We keep bills and payment records, because tax law requires it.", color = Brand.Muted)
        Field(password, { password = it }, "Your password", max = 128, secret = true, icon = Icons.Outlined.Lock)
        ErrorText(error)
    }
}
