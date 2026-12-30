package com.sukoonmart.customer.screens

import android.content.Intent
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavHostController
import com.sukoonmart.core.net.Invite
import com.sukoonmart.core.ui.*
import com.sukoonmart.core.ui.Text
import com.sukoonmart.customer.WalletVm

private fun entryName(type: String) = when (type) { "referral" -> "Reward for inviting a friend"; "welcome" -> "Welcome reward"; "spent" -> "Used for an order"; "returned" -> "Back from an order"; else -> "From Sukoon Mart" }

/** Money for the next order, and inviting friends. */
@Composable
fun WalletScreen(nav: NavHostController, vm: WalletVm = viewModel()) {
    val load by vm.wallet.state.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.wallet.refresh() }
    Column(Modifier.fillMaxSize().background(Brand.Canvas)) {
        BackBar("Wallet and invitations", { nav.popBackStack() })
        LoadContent(load, { vm.wallet.refresh() }) { w ->
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                item {
                    Column(Modifier.fillMaxWidth().clip(MaterialTheme.shapes.large).background(Brand.Green).padding(18.dp)) {
                        Text("In your wallet", color = Color.White); Text(rupees(w.balance), color = Color.White, style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.Bold)
                        Text("Pays up to ${w.maxPercent}% of an order. It cannot be paid out.", color = Color.White)
                    }
                }
                w.invite?.let { item { InvitePanel(it) } }
                if (w.entries.isEmpty()) item { Text("Nothing in your wallet yet.", color = Brand.Muted) }
                items(w.entries, key = { it.id }) { e ->
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) { Text(entryName(e.type), fontWeight = FontWeight.SemiBold); Text(listOfNotNull(e.orderCode, e.note.ifBlank { null }, formatTime(e.createdAt)).joinToString(" · "), color = Brand.Muted, style = MaterialTheme.typography.bodySmall) }
                        Text((if (e.amount > 0) "+" else "") + rupees(e.amount), fontWeight = FontWeight.Bold, color = if (e.amount > 0) Brand.DeepGreen else Brand.Ink)
                    }
                }
            }
        }
    }
}

@Composable
private fun InvitePanel(i: Invite) = Panel {
    val context = LocalContext.current
    Text("Invite a friend", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
    if (i.reward > 0) Text("You get ${rupees(i.reward)} when their first order is delivered.")
    if (i.welcome > 0) Text("Your friend gets ${rupees(i.welcome)}.")
    if (i.minOrder > 0) Text("The first order must be at least ${rupees(i.minOrder)}.", color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
    Text(i.code, Modifier.padding(vertical = 8.dp), style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
    PrimaryButton("Share your code", {
        val text = tr("Order groceries with Sukoon Mart. Enter my invite code ${i.code} when you create your account.")
        runCatching { context.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, "$text https://play.google.com/store/apps/details?id=${context.packageName}"), null)) }
    }, Modifier.fillMaxWidth())
    if (i.invited > 0) Text("${i.invited} joined with your code · ${i.rewarded} rewards", Modifier.padding(top = 6.dp), color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
}

/** Asks where a refund should go. Used in the profile, and on an order that waits for it. */
@Composable
fun RefundUpiField(saved: String, busy: Boolean, onSave: (String) -> Unit) {
    var upi by remember(saved) { mutableStateOf(saved) }
    Field(upi, { upi = it.trim() }, "Your UPI ID", keyboard = KeyboardType.Email, max = 80, help = "For example name@bank. We send refunds of cash and UPI orders here.")
    if (upi != saved) Button({ onSave(upi) }, enabled = !busy && (upi.isEmpty() || Regex("[\\w.\\-]{2,}@[A-Za-z][\\w.\\-]+").matches(upi))) { Text("Save UPI ID") }
}
