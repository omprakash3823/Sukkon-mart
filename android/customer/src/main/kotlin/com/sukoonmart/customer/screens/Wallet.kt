package com.sukoonmart.customer.screens

import android.content.Intent
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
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
        LoadContent(load, { vm.wallet.refresh() }, waiting = { SkeletonList() }) { w ->
            LazyColumn(Modifier.fillMaxSize().navigationBarsPadding(), contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                item {
                    Column(Modifier.fillMaxWidth().clip(MaterialTheme.shapes.large).background(Brush.linearGradient(listOf(Brand.Green, Brand.DeepGreen))).padding(20.dp), Arrangement.spacedBy(Space.xs)) {
                        Row(horizontalArrangement = Arrangement.spacedBy(Space.s), verticalAlignment = Alignment.CenterVertically) { Icon(AppIcons.Wallet, null, tint = Color.White); Text("In your wallet", color = Color.White, style = MaterialTheme.typography.titleSmall) }
                        Text(rupees(w.balance), color = Color.White, style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.Bold)
                        Text("Pays up to ${w.maxPercent}% of an order. It cannot be paid out.", color = Color.White, style = MaterialTheme.typography.bodyMedium)
                    }
                }
                w.invite?.let { item { InvitePanel(it) } }
                item { SectionHeader("History") }
                if (w.entries.isEmpty()) item { Text("Nothing in your wallet yet.", color = Brand.Muted) }
                items(w.entries, key = { it.id }) { e ->
                    Panel { Row(horizontalArrangement = Arrangement.spacedBy(Space.m), verticalAlignment = Alignment.CenterVertically) {
                        val tone = if (e.amount > 0) Tone.Good else Tone.Neutral
                        Box(Modifier.size(36.dp).clip(CircleShape).background(tone.tint), Alignment.Center) { Icon(if (e.type == "spent") AppIcons.Bag else if (e.type == "returned") AppIcons.Return else AppIcons.Tag, null, Modifier.size(20.dp), tone.ink) }
                        Column(Modifier.weight(1f)) { Text(entryName(e.type), style = MaterialTheme.typography.titleSmall); Text(listOfNotNull(e.orderCode, e.note.ifBlank { null }, formatTime(e.createdAt)).joinToString(" · "), color = Brand.Muted, style = MaterialTheme.typography.bodySmall) }
                        Text((if (e.amount > 0) "+" else "") + rupees(e.amount), fontWeight = FontWeight.Bold, color = if (e.amount > 0) Brand.DeepGreen else Brand.Ink)
                    } }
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
    SelectionContainer { Text(i.code, Modifier.padding(vertical = Space.m).fillMaxWidth().clip(MaterialTheme.shapes.medium).background(Brand.LeafTint).padding(Space.m), Brand.DeepGreen, MaterialTheme.typography.headlineMedium, FontWeight.Bold, TextAlign.Center) }
    PrimaryButton("Share your code", {
        val text = tr("Order groceries with Sukoon Mart. Enter my invite code ${i.code} when you create your account.")
        runCatching { context.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, "$text https://play.google.com/store/apps/details?id=${context.packageName}"), null)) }
    }, Modifier.fillMaxWidth())
    if (i.invited > 0) Text("${i.invited} joined with your code · ${i.rewarded} rewards", Modifier.padding(top = 6.dp), color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
}

fun validUpi(upi: String) = upi.isEmpty() || Regex("[\\w.\\-]{2,}@[A-Za-z][\\w.\\-]+").matches(upi)
@Composable
fun UpiField(upi: String, onChange: (String) -> Unit) = Field(upi, { onChange(it.trim()) }, "Your UPI ID", keyboard = KeyboardType.Email, max = 80, help = "For example name@bank. We send refunds of cash and UPI orders here.")

/** Asks on an order where its refund should go. */
@Composable
fun RefundUpiField(saved: String, busy: Boolean, onSave: (String) -> Unit) {
    var upi by rememberSaveable(saved) { mutableStateOf(saved) }
    UpiField(upi) { upi = it }
    PrimaryButton("Save UPI ID", { onSave(upi) }, Modifier.fillMaxWidth().padding(top = Space.s), upi != saved && validUpi(upi), busy)
}
