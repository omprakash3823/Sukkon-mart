package com.sukoonmart.core.ui

import androidx.activity.compose.BackHandler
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
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.sukoonmart.core.R
import com.sukoonmart.core.net.EmailInput
import com.sukoonmart.core.net.LoginInput
import com.sukoonmart.core.net.ResetInput
import com.sukoonmart.core.net.SignupInput
import com.sukoonmart.core.net.userMessage
import com.sukoonmart.core.sukoon
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private enum class Step { Login, SignUp, SignUpCode, Forgot, NewPassword }

/** Log in, create an account (checked with an emailed code) or reset the password. Success flips Session.token, which the app root observes. */
@Composable
fun LoginScreen(vendor: Boolean, onVendorChange: (Boolean) -> Unit) {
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

    fun run(block: suspend () -> Unit) = scope.launch {
        busy = true; error = null
        try { block() } catch (e: CancellationException) { throw e } catch (e: Exception) { error = e.userMessage() } finally { busy = false }
    }
    fun go(to: Step) { step = to; error = null; code = ""; if (to != Step.SignUpCode) password = "" }
    fun details() = SignupInput(name.trim(), phone, email.trim(), password, vendor, code, if (vendor) "" else invite.trim())
    fun sendCode() = run {
        code = ""
        val signUp = step == Step.SignUp || step == Step.SignUpCode
        devCode = (if (signUp) app.account.signupCode(details()) else app.account.resetCode(EmailInput(email.trim()))).devCode
        if (step == Step.SignUp) go(Step.SignUpCode) else if (step == Step.Forgot) go(Step.NewPassword)
        wait = 30
    }
    fun back() = go(when (step) { Step.SignUpCode -> Step.SignUp; Step.NewPassword -> Step.Forgot; else -> Step.Login })
    LaunchedEffect(wait) { if (wait > 0) { delay(1000); wait-- } }
    BackHandler(step != Step.Login && !busy) { back() }

    val emailOk = email.trim().let { "@" in it && "." in it.substringAfter('@') }
    val button = Modifier.fillMaxWidth().padding(top = 8.dp)

    Column(
        Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(Brand.LeafTint, Color.White), endY = 1100f)).verticalScroll(rememberScrollState()).safeDrawingPadding().padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp), horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        LanguageButton(Modifier.align(Alignment.End))
        Image(painterResource(R.drawable.logo_mark), "Sukoon Mart", Modifier.padding(vertical = 12.dp).height(if (step == Step.Login) 210.dp else 130.dp))
        if (step == Step.Login || step == Step.SignUp) SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(bottom = 12.dp)) {
            listOf((if (step == Step.Login) "User login" else "User") to false, (if (step == Step.Login) "Vendor login" else "Vendor") to true).forEachIndexed { i, (label, value) ->
                SegmentedButton(vendor == value, { onVendorChange(value); error = null }, SegmentedButtonDefaults.itemShape(i, 2), Modifier.height(52.dp), enabled = !busy) { Text(label, fontWeight = FontWeight.Bold) }
            }
        }
        val (title, body) = when (step) {
            Step.Login -> (if (vendor) "Sell on Sukoon Mart" else "Groceries in minutes") to "Log in with your mobile number or email"
            Step.SignUp -> "Create your account" to "We will email you a code to confirm it's you"
            Step.SignUpCode -> "Check your email" to "Enter the code sent to ${email.trim()}. Look in the spam folder too."
            Step.Forgot -> "Forgot password?" to "Enter the email of your account and we will send you a code"
            Step.NewPassword -> "Set a new password" to "If ${email.trim()} has an account, we have sent it a code. Look in the spam folder too."
        }
        Text(title, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
        Text(body, Modifier.padding(bottom = 8.dp), color = Brand.Muted, textAlign = TextAlign.Center)

        when (step) {
            Step.Login -> {
                Field(login, { login = it }, "Mobile number or email", keyboard = KeyboardType.Email, max = 120)
                Field(password, { password = it }, "Password", max = 128, secret = true)
                TextButton({ if ("@" in login) email = login.trim(); go(Step.Forgot) }, Modifier.align(Alignment.End), enabled = !busy) { Text("Forgot password?") }
                ErrorText(error)
                PrimaryButton("Log in", { run { app.session.login(app.account.login(LoginInput(login.trim(), password)).token) } }, button, login.isNotBlank() && password.isNotEmpty(), busy)
                TextButton({ go(Step.SignUp) }, enabled = !busy) { Text("New here? Create an account") }
            }
            Step.SignUp -> {
                Field(name, { name = it }, "Your name", max = 80)
                Field(phone, { phone = it }, "Mobile number", keyboard = KeyboardType.Phone, max = 10, prefix = "+91 ", digitsOnly = true)
                Field(email, { email = it }, "Email", keyboard = KeyboardType.Email, max = 120)
                Field(password, { password = it }, "Choose a password", max = 128, help = "At least 8 characters", secret = true)
                if (!vendor) Field(invite, { invite = it }, "Invite code (optional)", max = 12, capitals = true)
                ErrorText(error)
                SignUpTerms()
                PrimaryButton("Send code", { sendCode() }, button, name.isNotBlank() && phone.length == 10 && emailOk && password.length >= 8, busy)
                TextButton({ go(Step.Login) }, enabled = !busy) { Text("Already have an account? Log in") }
            }
            Step.Forgot -> {
                Field(email, { email = it }, "Email", keyboard = KeyboardType.Email, max = 120)
                ErrorText(error)
                PrimaryButton("Send code", { sendCode() }, button, emailOk, busy)
                TextButton({ go(Step.Login) }, enabled = !busy) { Text("Back to login") }
            }
            Step.SignUpCode, Step.NewPassword -> {
                val signUp = step == Step.SignUpCode
                Field(code, { code = it }, "6-digit code", keyboard = KeyboardType.Number, max = 6, digitsOnly = true)
                devCode?.let { Text("Test mode: your code is $it", color = Brand.DeepOrange, fontWeight = FontWeight.Medium) }
                if (!signUp) Field(password, { password = it }, "New password", max = 128, help = "At least 8 characters", secret = true)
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
