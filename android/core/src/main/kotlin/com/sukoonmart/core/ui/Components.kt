package com.sukoonmart.core.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Add
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.OffsetMapping
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.TransformedText
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import coil3.compose.AsyncImage
import com.sukoonmart.core.R
import com.sukoonmart.core.data.Load
import com.sukoonmart.core.net.imageUrl
import kotlinx.coroutines.delay

@Composable
fun PrimaryButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true, busy: Boolean = false) {
    Button(onClick, modifier.heightIn(min = 52.dp), enabled = enabled && !busy, shape = MaterialTheme.shapes.medium) {
        if (busy) CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 2.dp) else Text(text, style = MaterialTheme.typography.titleMedium)
    }
}

/** Shows capitals but leaves the typed text alone: changing it while someone types fast loses letters. The server stores capitals. */
private val Capitals = VisualTransformation { TransformedText(AnnotatedString(String(CharArray(it.length) { i -> it[i].uppercaseChar() })), OffsetMapping.Identity) }

@Composable
fun Field(
    value: String, onChange: (String) -> Unit, label: String, modifier: Modifier = Modifier, keyboard: KeyboardType = KeyboardType.Text,
    max: Int = 250, singleLine: Boolean = true, help: String? = null, prefix: String? = null, digitsOnly: Boolean = false,
    secret: Boolean = false, capitals: Boolean = false,
) {
    var hidden by remember { mutableStateOf(secret) }
    OutlinedTextField(
        value, { new -> (if (digitsOnly) new.filter(Char::isDigit) else new).let { if (it.length <= max) onChange(it) } },
        modifier.fillMaxWidth(), label = { Text(label) }, singleLine = singleLine, shape = MaterialTheme.shapes.medium,
        keyboardOptions = KeyboardOptions(if (capitals) KeyboardCapitalization.Characters else KeyboardCapitalization.Unspecified, keyboardType = if (secret) KeyboardType.Password else keyboard), supportingText = help?.let { { Text(it) } }, prefix = prefix?.let { { Text(it) } },
        visualTransformation = if (hidden) PasswordVisualTransformation() else if (capitals) Capitals else VisualTransformation.None,
        trailingIcon = if (secret) ({ TextButton({ hidden = !hidden }) { Text(if (hidden) "Show" else "Hide") } }) else null,
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BackBar(title: String, onBack: (() -> Unit)?, actions: @Composable RowScope.() -> Unit = {}) = TopAppBar(
    title = { Text(title, fontWeight = FontWeight.Bold) },
    navigationIcon = { if (onBack != null) IconButton(onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, tr("Back")) } },
    actions = actions,
)

@Composable fun Loading(modifier: Modifier = Modifier) = Box(modifier.fillMaxSize(), Alignment.Center) { CircularProgressIndicator() }

@Composable
fun Message(title: String, body: String = "", modifier: Modifier = Modifier, action: String? = null, onAction: () -> Unit = {}) = Column(
    modifier.fillMaxSize().padding(32.dp), Arrangement.Center, Alignment.CenterHorizontally,
) {
    Image(painterResource(R.drawable.logo_mark), null, Modifier.size(96.dp))
    Spacer(Modifier.height(16.dp))
    Text(title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
    if (body.isNotEmpty()) Text(body, Modifier.padding(top = 6.dp), color = Brand.Muted, textAlign = TextAlign.Center)
    if (action != null) PrimaryButton(action, onAction, Modifier.padding(top = 20.dp))
}

/** Handles the loading and error states every screen shares, so screens only draw their data. */
@Composable
fun <T> LoadContent(load: Load<T>, onRetry: () -> Unit, modifier: Modifier = Modifier, content: @Composable (T) -> Unit) {
    val data = load.data
    when {
        data != null -> content(data)
        load.error != null -> Message("That didn't load", load.error, modifier, "Try again", onRetry)
        else -> Loading(modifier)
    }
}

@Composable
fun NetImage(path: String?, description: String?, modifier: Modifier = Modifier) = Box(
    modifier.clip(MaterialTheme.shapes.medium).background(Brand.Canvas), Alignment.Center,
) {
    if (path == null) Image(painterResource(R.drawable.logo_mark), description, Modifier.fillMaxSize(0.5f), alpha = 0.35f)
    else AsyncImage(imageUrl(path), description, Modifier.fillMaxSize().padding(4.dp), contentScale = ContentScale.Fit)
}

@Composable
fun PriceRow(price: Int, mrp: Int, big: Boolean = false) = Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
    val type = MaterialTheme.typography
    Text(rupees(price), style = if (big) type.headlineSmall else type.titleSmall, fontWeight = FontWeight.Bold)
    if (mrp > price) Text(
        rupees(mrp), Modifier.semantics { contentDescription = tr("MRP ${rupees(mrp)}") }, style = (if (big) type.bodyLarge else type.bodySmall).copy(textDecoration = androidx.compose.ui.text.style.TextDecoration.LineThrough), color = Brand.Muted,
    )
}

/** The ADD button that turns into a − qty + stepper. */
@Composable
fun QtyButton(qty: Int, max: Int, onChange: (Int) -> Unit, modifier: Modifier = Modifier, height: Dp = 36.dp, item: String = "") {
    val shape = RoundedCornerShape(9.dp)
    if (qty == 0) {
        OutlinedButton({ onChange(1) }, modifier.height(height).widthIn(min = 72.dp), enabled = max > 0, shape = shape, contentPadding = PaddingValues(horizontal = 10.dp),
            border = androidx.compose.foundation.BorderStroke(1.dp, if (max > 0) Brand.Green else Brand.Line),
            colors = ButtonDefaults.outlinedButtonColors(containerColor = Brand.LeafTint, contentColor = Brand.DeepGreen, disabledContainerColor = Brand.Canvas)) {
            Text(if (max > 0) "ADD" else "Sold out", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold, maxLines = 1)
        }
    } else Row(modifier.height(height).clip(shape).background(Brand.Green), Arrangement.SpaceBetween, Alignment.CenterVertically) {
        IconButton({ onChange(qty - 1) }, Modifier.width(32.dp).semantics { contentDescription = tr("Remove one $item") }) { Text("−", color = Color.White, style = MaterialTheme.typography.titleMedium) }
        Text("$qty", Modifier.widthIn(min = 18.dp), Color.White, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
        IconButton({ onChange(qty + 1) }, Modifier.width(32.dp), enabled = qty < max) {
            Icon(Icons.Default.Add, tr("Add one more $item"), Modifier.size(18.dp), Color.White.copy(alpha = if (qty < max) 1f else .45f))
        }
    }
}

@Composable
fun StatusPill(status: String, text: String = statusLabel(status)) {
    val (bg, fg) = when (status) {
        "delivered", "verified", "approved" -> Brand.LeafTint to Brand.DeepGreen
        "cancelled", "rejected", "refunded", "suspended" -> Color(0xFFFBE6E4) to Brand.Red
        else -> Brand.PeachTint to Color(0xFF7A3000)
    }
    Text(text, Modifier.clip(RoundedCornerShape(50)).background(bg).padding(horizontal = 10.dp, vertical = 3.dp), fg, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold)
}

@Composable
fun Panel(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) = Column(
    modifier.fillMaxWidth().clip(MaterialTheme.shapes.large).background(Color.White).border(1.dp, Brand.Line, MaterialTheme.shapes.large).padding(16.dp), content = content,
)

@Composable
fun AmountRow(label: String, value: String, strong: Boolean = false, color: Color = Color.Unspecified) = Row(Modifier.fillMaxWidth().padding(vertical = 3.dp), Arrangement.SpaceBetween) {
    val weight = if (strong) FontWeight.Bold else FontWeight.Normal
    Text(label, Modifier.weight(1f), fontWeight = weight)
    Text(value, fontWeight = weight, color = color)
}

@Composable
fun ErrorText(text: String?) { if (text != null) Text(text, Modifier.padding(vertical = 6.dp), MaterialTheme.colorScheme.error, fontWeight = FontWeight.Medium) }

@Composable
fun ConfirmDialog(title: String, body: String, confirm: String, onDismiss: () -> Unit, reasonLabel: String? = null, onConfirm: (String) -> Unit) {
    var reason by remember { mutableStateOf("") }
    AlertDialog(onDismiss, { TextButton({ onDismiss(); onConfirm(reason.trim()) }, enabled = reasonLabel == null || reason.isNotBlank()) { Text(confirm) } },
        dismissButton = { TextButton(onDismiss) { Text("Go back") } }, title = { Text(title) },
        text = { Column(verticalArrangement = Arrangement.spacedBy(12.dp)) { if (body.isNotEmpty()) Text(body); if (reasonLabel != null) Field(reason, { reason = it }, reasonLabel, max = 200) } })
}

/** Calls [action] now and then every [seconds], but only while the screen is visible. */
@Composable
fun Poll(seconds: Int, vararg keys: Any?, action: () -> Unit) {
    val owner = LocalLifecycleOwner.current
    val current by rememberUpdatedState(action)
    LaunchedEffect(owner, *keys) { owner.repeatOnLifecycle(Lifecycle.State.STARTED) { while (true) { current(); delay(seconds * 1000L) } } }
}
