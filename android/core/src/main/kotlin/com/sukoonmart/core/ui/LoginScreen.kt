package com.sukoonmart.core.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.sukoonmart.core.R
import com.sukoonmart.core.net.EmailInput
import com.sukoonmart.core.net.LoginInput
import com.sukoonmart.core.net.PhoneCode
import com.sukoonmart.core.net.PhoneNumber
import com.sukoonmart.core.net.ResetInput
import com.sukoonmart.core.net.SignupInput
import com.sukoonmart.core.net.userMessage
import com.sukoonmart.core.sukoon
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private enum class Step { Login, SignUp, SignUpCode, Forgot, NewPassword, Sms, SmsCode }

/** Log in, create an account (checked with an emailed code) or reset the password. Success flips Session.token, which the app root observes. With [onClose] a customer can go on without logging in. [side] is user, vendor or rider. */
@Composable
fun LoginScreen(side: String, onSide: (String) -> Unit, onClose: (() -> Unit)? = null) {
    val vendor = side == "vendor"
    val app = LocalContext.current.sukoon
    val scope = rememberCoroutineScope()
    var step by rememberSaveable { mutableStateOf(Step.Login) }
    var login by rememberSaveable { mutableStateOf("") }
    var name by rememberSaveable { mutableStateOf("") }
    var phone by rememberSaveable { mutableStateOf("") }
    var email by rememberSaveable { mutableStateOf("") }
    var password by rememberSaveable { mutableStateOf("") } // survives a trip to the mail app to read the code
    var invite by rememberSaveable { mutableStateOf("") }
    var code by rememberSaveable { mutableStateOf("") }
    var devCode by rememberSaveable { mutableStateOf<String?>(null) }
    var wait by rememberSaveable { mutableIntStateOf(0) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    /** The owner can switch logging in by SMS on and off. */
    var smsLogin by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(Unit) { try { smsLogin = app.account.appConfig().smsLogin } catch (e: CancellationException) { throw e } catch (_: Exception) {} }

    fun run(block: suspend () -> Unit) = scope.launch {
        busy = true; error = null
        try { block() } catch (e: CancellationException) { throw e } catch (e: Exception) { error = e.userMessage() } finally { busy = false }
    }
    fun go(to: Step) { step = to; error = null; code = ""; if (to != Step.SignUpCode) password = "" }
    fun details() = SignupInput(name.trim(), phone, email.trim(), password, vendor, code, if (vendor) "" else invite.trim())
    fun sendCode() = run {
        code = ""
        if (step == Step.Sms || step == Step.SmsCode) { devCode = app.account.loginCode(PhoneNumber(phone)).devCode; go(Step.SmsCode); wait = 30; return@run }
        val signUp = step == Step.SignUp || step == Step.SignUpCode
        devCode = (if (signUp) app.account.signupCode(details()) else app.account.resetCode(EmailInput(email.trim()))).devCode
        if (step == Step.SignUp) go(Step.SignUpCode) else if (step == Step.Forgot) go(Step.NewPassword)
        wait = 30
    }
    fun back() = go(when (step) { Step.SignUpCode -> Step.SignUp; Step.NewPassword -> Step.Forgot; Step.SmsCode -> Step.Sms; else -> Step.Login })
    LaunchedEffect(wait) { if (wait > 0) { delay(1000); wait-- } }
    BackHandler((step != Step.Login || onClose != null) && !busy) { if (step != Step.Login) back() else onClose?.invoke() }

    val emailOk = email.trim().let { "@" in it && "." in it.substringAfter('@') }
    val button = Modifier.fillMaxWidth().padding(top = 8.dp)

    Column(
        Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(Brand.LeafTint, Color.White), endY = 1100f)).verticalScroll(rememberScrollState()).safeDrawingPadding().padding(horizontal = Space.xl, vertical = Space.m),
        verticalArrangement = Arrangement.spacedBy(8.dp), horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        // The language button sits beside the logo, so that the whole form fits on a small phone, also with an error in it.
        // Large letters need a line of their own.
        val large = LocalDensity.current.fontScale > 1.1f
        if (large) LanguageButton(Modifier.align(Alignment.End))
        Box(Modifier.fillMaxWidth()) {
            Image(painterResource(R.drawable.logo_mark), "Sukoon Mart", Modifier.align(Alignment.Center).padding(vertical = Space.s).height(if (step == Step.Login) 116.dp else 88.dp))
            if (onClose != null) IconButton(onClose, Modifier.align(Alignment.TopStart).offset(x = (-12).dp), enabled = !busy) { Icon(Icons.Outlined.Close, tr("Close")) }
            if (!large) LanguageButton(Modifier.align(Alignment.TopEnd).offset(x = 12.dp)) // its words end where the fields end, clear of the logo
        }
        if (step == Step.Login || step == Step.SignUp) SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(bottom = 12.dp)) {
            listOf("User" to "user", "Vendor" to "vendor", "Delivery" to "rider").forEachIndexed { i, (label, value) ->
                SegmentedButton(side == value, { onSide(value); error = null }, SegmentedButtonDefaults.itemShape(i, 3), Modifier.height(52.dp), enabled = !busy, icon = {}) { Text(label, fontWeight = FontWeight.Bold, maxLines = 1) }
            }
        }
        val (title, body) = when (step) {
            Step.Login -> (when (side) { "vendor" -> "Sell on Sukoon Mart"; "rider" -> "Deliver for Sukoon Mart"; else -> "Groceries in minutes" }) to "Log in with your mobile number or email"
            Step.SignUp -> "Create your account" to if (side == "rider") "Then ask the shop you deliver for to add your mobile number" else "We will email you a code to confirm it's you"
            Step.SignUpCode -> "Check your email" to "Enter the code sent to ${email.trim()}. Look in the spam folder too."
            Step.Sms -> "Log in with an SMS code" to "This works for a mobile number that you confirmed with a code before"
            Step.SmsCode -> "Enter the code" to "If +91 $phone is confirmed on an account, we have sent it a code by SMS."
            Step.Forgot -> "Forgot password?" to "Enter the email of your account and we will send you a code"
            Step.NewPassword -> "Set a new password" to "If ${email.trim()} has an account, we have sent it a code. Look in the spam folder too."
        }
        Text(title, style = MaterialTheme.typography.headlineMedium, textAlign = TextAlign.Center)
        Text(body, Modifier.padding(bottom = 8.dp), style = MaterialTheme.typography.bodyMedium, color = Brand.Muted, textAlign = TextAlign.Center)

        when (step) {
            Step.Login -> {
                Field(login, { login = it }, "Mobile number or email", keyboard = KeyboardType.Email, max = 120, icon = Icons.Outlined.Person)
                Field(password, { password = it }, "Password", max = 128, secret = true, icon = Icons.Outlined.Lock)
                TextButton({ if ("@" in login) email = login.trim(); go(Step.Forgot) }, Modifier.align(Alignment.End), enabled = !busy) { Text("Forgot password?") }
                ErrorText(error)
                PrimaryButton("Log in", { run { app.session.login(app.account.login(LoginInput(login.trim(), password)).token) } }, button, login.isNotBlank() && password.isNotEmpty(), busy)
                if (smsLogin) SecondaryButton("Log in with an SMS code", { login.trim().let { if (it.length == 10 && it.all(Char::isDigit)) phone = it }; go(Step.Sms) }, Modifier.fillMaxWidth(), enabled = !busy, icon = Icons.Outlined.Phone)
                TextButton({ go(Step.SignUp) }, enabled = !busy) { Text("New here? Create an account") }
                if (onClose != null && side == "user") TextButton(onClose, enabled = !busy) { Text("Look around first") }
            }
            Step.SignUp -> {
                Field(name, { name = it }, "Your name", max = 80, icon = Icons.Outlined.Person)
                Field(phone, { phone = it }, "Mobile number", keyboard = KeyboardType.Phone, max = 10, prefix = "+91 ", digitsOnly = true, icon = Icons.Outlined.Phone)
                Field(email, { email = it }, "Email", keyboard = KeyboardType.Email, max = 120, icon = Icons.Outlined.Email)
                Field(password, { password = it }, "Choose a password", max = 128, help = "At least 8 characters", secret = true, icon = Icons.Outlined.Lock)
                if (!vendor) Field(invite, { invite = it }, "Invite code (optional)", max = 12, capitals = true, icon = AppIcons.Tag)
                ErrorText(error)
                SignUpTerms()
                PrimaryButton("Send code", { sendCode() }, button, name.isNotBlank() && phone.length == 10 && emailOk && password.length >= 8, busy)
                TextButton({ go(Step.Login) }, enabled = !busy) { Text("Already have an account? Log in") }
            }
            Step.Sms -> {
                Field(phone, { phone = it }, "Mobile number", keyboard = KeyboardType.Phone, max = 10, prefix = "+91 ", digitsOnly = true, icon = Icons.Outlined.Phone)
                ErrorText(error)
                PrimaryButton("Send code", { sendCode() }, button, phone.length == 10, busy)
                TextButton({ go(Step.Login) }, enabled = !busy) { Text("Use my password instead") }
            }
            Step.SmsCode -> {
                CodeField(code, { code = it }, "6-digit code", Modifier.padding(vertical = Space.s))
                devCode?.let { Text("Test mode: your code is $it", color = Brand.DeepOrange, fontWeight = FontWeight.Medium) }
                ErrorText(error)
                PrimaryButton("Log in", { run { app.session.login(app.account.loginWithCode(PhoneCode(phone, code)).token) } }, button, code.length == 6, busy)
                Row {
                    TextButton({ back() }, enabled = !busy) { Text("Change number") }
                    TextButton({ sendCode() }, enabled = wait == 0 && !busy) { Text(if (wait > 0) "Resend in ${wait}s" else "Resend code") }
                }
                TextButton({ go(Step.Login) }, enabled = !busy) { Text("Use my password instead") }
            }
            Step.Forgot -> {
                Field(email, { email = it }, "Email", keyboard = KeyboardType.Email, max = 120, icon = Icons.Outlined.Email)
                ErrorText(error)
                PrimaryButton("Send code", { sendCode() }, button, emailOk, busy)
                TextButton({ go(Step.Login) }, enabled = !busy) { Text("Back to login") }
            }
            Step.SignUpCode, Step.NewPassword -> {
                val signUp = step == Step.SignUpCode
                CodeField(code, { code = it }, "6-digit code", Modifier.padding(vertical = Space.s))
                devCode?.let { Text("Test mode: your code is $it", color = Brand.DeepOrange, fontWeight = FontWeight.Medium) }
                if (!signUp) Field(password, { password = it }, "New password", max = 128, help = "At least 8 characters", secret = true, icon = Icons.Outlined.Lock)
                ErrorText(error)
                PrimaryButton(if (signUp) "Create account" else "Save and log in", { run {
                    val result = if (signUp) app.account.signup(details()) else app.account.resetPassword(ResetInput(email.trim(), code, password))
                    app.session.login(result.token)
                } }, button, code.length == 6 && password.length >= 8, busy)
                Row {
                    TextButton({ back() }, enabled = !busy) { Text("Change details") }
                    TextButton({ sendCode() }, enabled = wait == 0 && !busy) { Text(if (wait > 0) "Resend in ${wait}s" else "Resend code") }
                }
            }
        }
    }
}
