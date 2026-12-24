package com.sukoonmart.core.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.sukoonmart.core.R
import com.sukoonmart.core.net.OtpRequest
import com.sukoonmart.core.net.OtpVerify
import com.sukoonmart.core.net.userMessage
import com.sukoonmart.core.sukoon
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Mobile + OTP. Signing up and logging in are the same step. Success flips Session.token, which the app root observes. */
@Composable
fun LoginScreen(vendor: Boolean, onVendorChange: (Boolean) -> Unit) {
    val app = LocalContext.current.sukoon
    val scope = rememberCoroutineScope()
    var phone by rememberSaveable { mutableStateOf("") }
    var code by rememberSaveable { mutableStateOf("") }
    var codeSent by rememberSaveable { mutableStateOf(false) }
    var devOtp by rememberSaveable { mutableStateOf<String?>(null) }
    var wait by rememberSaveable { mutableIntStateOf(0) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    fun run(block: suspend () -> Unit) = scope.launch {
        busy = true; error = null
        try { block() } catch (e: CancellationException) { throw e } catch (e: Exception) { error = e.userMessage() } finally { busy = false }
    }
    fun send() = run { devOtp = app.account.requestOtp(OtpRequest(phone)).devOtp; code = ""; codeSent = true; wait = 30 }
    LaunchedEffect(wait) { if (wait > 0) { delay(1000); wait-- } }

    Column(
        Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(Brand.LeafTint, Color.White), endY = 1100f)).verticalScroll(rememberScrollState()).safeDrawingPadding().padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Spacer(Modifier.height(36.dp))
        Image(painterResource(R.drawable.logo_mark), null, Modifier.height(150.dp))
        Image(painterResource(R.drawable.logo_wordmark), "Sukoon Mart", Modifier.width(230.dp).padding(top = 12.dp))
        Spacer(Modifier.height(36.dp))
        if (!codeSent) SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(bottom = 24.dp)) {
            listOf("User login" to false, "Vendor login" to true).forEachIndexed { i, (label, value) ->
                SegmentedButton(vendor == value, { onVendorChange(value); error = null }, SegmentedButtonDefaults.itemShape(i, 2), Modifier.height(52.dp), enabled = !busy) { Text(label, fontWeight = FontWeight.Bold) }
            }
        }
        Text(if (vendor) "Sell on Sukoon Mart" else "Groceries in minutes", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
        Text(if (codeSent) "Enter the OTP sent to +91 $phone" else if (vendor) "Log in or register your shop with your mobile" else "Log in or sign up with your mobile", Modifier.padding(top = 4.dp, bottom = 20.dp), color = Brand.Muted)
        if (!codeSent) {
            Field(phone, { phone = it }, "Mobile number", keyboard = KeyboardType.Phone, max = 10, prefix = "+91 ", digitsOnly = true)
            ErrorText(error)
            PrimaryButton("Send OTP", { send() }, Modifier.fillMaxWidth().padding(top = 12.dp), enabled = phone.length == 10, busy = busy)
        } else {
            Field(code, { code = it }, "6-digit OTP", keyboard = KeyboardType.NumberPassword, max = 6, digitsOnly = true)
            devOtp?.let { Text("Test mode: your OTP is $it", Modifier.padding(top = 6.dp), Brand.DeepOrange, fontWeight = FontWeight.Medium) }
            ErrorText(error)
            PrimaryButton("Verify and continue", { run { app.session.login(app.account.verifyOtp(OtpVerify(phone, code)).token) } }, Modifier.fillMaxWidth().padding(top = 12.dp), enabled = code.length == 6, busy = busy)
            Row(Modifier.padding(top = 8.dp)) {
                TextButton({ codeSent = false; error = null }) { Text("Change number") }
                TextButton({ send() }, enabled = wait == 0 && !busy) { Text(if (wait > 0) "Resend in ${wait}s" else "Resend OTP") }
            }
        }
    }
}
