package com.sukoonmart.core.ui

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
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
import androidx.compose.ui.text.style.TextOverflow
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

/** A button gives way a little under the finger. Android's "remove animations" setting switches this off, like every animation in the app. */
@Composable
private fun Modifier.gives(touch: MutableInteractionSource): Modifier {
    val pressed by touch.collectIsPressedAsState()
    val size by animateFloatAsState(if (pressed) 0.97f else 1f, tween(100), label = "press")
    return graphicsLayer { scaleX = size; scaleY = size }
}
@Composable
private fun ButtonFace(text: String, busy: Boolean, icon: ImageVector?) {
    if (busy) { CircularProgressIndicator(Modifier.size(22.dp).semantics { contentDescription = tr("Please wait…") }, color = LocalContentColor.current, strokeWidth = 2.dp); return }
    if (icon != null) { Icon(icon, null, Modifier.size(20.dp)); Spacer(Modifier.width(Space.s)) }
    Text(text, style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
}

/** The one main action of a screen. With [danger] for what cannot be undone. */
@Composable
fun PrimaryButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true, busy: Boolean = false, icon: ImageVector? = null, danger: Boolean = false) {
    val touch = remember { MutableInteractionSource() }
    // While busy it keeps its colour, so that it does not look like something is missing.
    val fill = if (danger) Brand.Red else Brand.Green
    val colors = if (busy) ButtonDefaults.buttonColors(disabledContainerColor = fill, disabledContentColor = Color.White) else ButtonDefaults.buttonColors(containerColor = fill)
    Button(onClick, modifier.gives(touch).heightIn(min = 52.dp), enabled = enabled && !busy, shape = MaterialTheme.shapes.medium, colors = colors, interactionSource = touch) { ButtonFace(text, busy, icon) }
}

/** Everything next to the main action. With [danger] for what cannot be undone. */
@Composable
fun SecondaryButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true, busy: Boolean = false, icon: ImageVector? = null, danger: Boolean = false) {
    val touch = remember { MutableInteractionSource() }
    val ink = if (danger) Brand.Red else Brand.Green
    OutlinedButton(onClick, modifier.gives(touch).heightIn(min = 48.dp), enabled = enabled && !busy, shape = MaterialTheme.shapes.medium, interactionSource = touch,
        colors = ButtonDefaults.outlinedButtonColors(contentColor = ink), border = BorderStroke(1.dp, if (enabled && !busy) ink else Brand.Line)) { ButtonFace(text, busy, icon) }
}

/** Shows capitals but leaves the typed text alone: changing it while someone types fast loses letters. The server stores capitals. */
private val Capitals = VisualTransformation { TransformedText(AnnotatedString(String(CharArray(it.length) { i -> it[i].uppercaseChar() })), OffsetMapping.Identity) }

@Composable
fun Field(
    value: String, onChange: (String) -> Unit, label: String, modifier: Modifier = Modifier, keyboard: KeyboardType = KeyboardType.Text,
    max: Int = 250, singleLine: Boolean = true, help: String? = null, prefix: String? = null, digitsOnly: Boolean = false,
    secret: Boolean = false, capitals: Boolean = false, icon: ImageVector? = null, error: String? = null,
) {
    var hidden by remember { mutableStateOf(secret) }
    OutlinedTextField(
        value, { new -> (if (digitsOnly) new.filter(Char::isDigit) else new).let { if (it.length <= max) onChange(it) } },
        modifier.fillMaxWidth(), label = { Text(label) }, singleLine = singleLine, shape = MaterialTheme.shapes.medium,
        keyboardOptions = KeyboardOptions(if (capitals) KeyboardCapitalization.Characters else KeyboardCapitalization.Unspecified, keyboardType = if (secret) KeyboardType.Password else keyboard), supportingText = (error ?: help)?.let { { Text(it) } }, isError = error != null, leadingIcon = icon?.let { { Icon(it, null) } }, prefix = prefix?.let { { Text(it) } },
        visualTransformation = if (hidden) PasswordVisualTransformation() else if (capitals) Capitals else VisualTransformation.None,
        colors = OutlinedTextFieldDefaults.colors(unfocusedContainerColor = Color.White, focusedContainerColor = Color.White, errorContainerColor = Color.White, unfocusedLeadingIconColor = Brand.Muted, focusedLeadingIconColor = Brand.Green),
        trailingIcon = if (secret) ({ TextButton({ hidden = !hidden }) { Text(if (hidden) "Show" else "Hide") } }) else null,
    )
}

/** A code of [length] digits, one box for each. It is a single field, so pasting and the keyboard's suggestion work. */
@Composable
fun CodeField(value: String, onChange: (String) -> Unit, label: String, modifier: Modifier = Modifier, length: Int = 6) = BasicTextField(
    value, { onChange(it.filter(Char::isDigit).take(length)) }, modifier.fillMaxWidth().semantics { contentDescription = tr(label) }, singleLine = true,
    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), cursorBrush = SolidColor(Color.Transparent),
    decorationBox = {
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(Space.s, Alignment.CenterHorizontally)) {
            repeat(length) { i ->
                Box(Modifier.weight(1f, fill = false).widthIn(max = 52.dp).fillMaxWidth().heightIn(min = 56.dp).clip(MaterialTheme.shapes.medium).background(Color.White).border(if (i == value.length) 2.dp else 1.dp, if (i <= value.length) Brand.Green else MaterialTheme.colorScheme.outline, MaterialTheme.shapes.medium), Alignment.Center) {
                    Text(value.getOrNull(i)?.toString().orEmpty(), style = MaterialTheme.typography.headlineSmall)
                }
            }
        }
    },
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BackBar(title: String, onBack: (() -> Unit)?, actions: @Composable RowScope.() -> Unit = {}) = TopAppBar(
    title = { Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
    navigationIcon = { if (onBack != null) IconButton(onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, tr("Back")) } },
    actions = actions,
)

@Composable fun Loading(modifier: Modifier = Modifier) = Box(modifier.fillMaxSize(), Alignment.Center) { CircularProgressIndicator() }

/** Fills a screen that has nothing else to show. Without an [icon] it shows the logo. */
@Composable
fun Message(title: String, body: String = "", modifier: Modifier = Modifier, action: String? = null, icon: ImageVector? = null, tone: Tone = Tone.Good, onAction: () -> Unit = {}) = Column(
    modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(32.dp), Arrangement.Center, Alignment.CenterHorizontally,
) {
    if (icon == null) Image(painterResource(R.drawable.logo_mark), null, Modifier.size(96.dp))
    else Box(Modifier.size(88.dp).clip(CircleShape).background(tone.tint), Alignment.Center) { Icon(icon, null, Modifier.size(40.dp), tone.ink) }
    Spacer(Modifier.height(Space.l))
    Text(title, style = MaterialTheme.typography.titleLarge, textAlign = TextAlign.Center)
    if (body.isNotEmpty()) Text(body, Modifier.padding(top = 6.dp), style = MaterialTheme.typography.bodyMedium, color = Brand.Muted, textAlign = TextAlign.Center)
    if (action != null) PrimaryButton(action, onAction, Modifier.padding(top = 20.dp).widthIn(min = 180.dp))
}

/** Handles the loading and error states every screen shares, so screens only draw their data. [waiting] can show the shape of what is coming. */
@Composable
fun <T> LoadContent(load: Load<T>, onRetry: () -> Unit, modifier: Modifier = Modifier, waiting: @Composable () -> Unit = { Loading(modifier) }, content: @Composable (T) -> Unit) {
    val data = load.data
    when {
        data != null -> content(data)
        load.error != null -> { WhenBackOnline(onRetry); Message("That didn't load", load.error, modifier, "Try again", AppIcons.Alert, Tone.Attention, onRetry) }
        else -> waiting()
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
    Text(rupees(price), style = if (big) type.headlineMedium else type.titleSmall, fontWeight = FontWeight.Bold, maxLines = 1)
    if (mrp > price) Text(
        rupees(mrp), Modifier.semantics { contentDescription = tr("MRP ${rupees(mrp)}") }, style = (if (big) type.bodyLarge else type.bodySmall).copy(textDecoration = androidx.compose.ui.text.style.TextDecoration.LineThrough), color = Brand.Muted, maxLines = 1, overflow = TextOverflow.Ellipsis,
    )
}

/** The ADD button that turns into a − qty + stepper. [none] is what it says when nothing can be bought. */
@Composable
fun QtyButton(qty: Int, max: Int, onChange: (Int) -> Unit, modifier: Modifier = Modifier, height: Dp = 40.dp, item: String = "", none: String = "Sold out") {
    val shape = MaterialTheme.shapes.small
    if (qty == 0) {
        OutlinedButton({ onChange(1) }, modifier.height(height).widthIn(min = 80.dp), enabled = max > 0, shape = shape, contentPadding = PaddingValues(horizontal = 10.dp),
            border = BorderStroke(1.dp, if (max > 0) Brand.Green else Brand.Line),
            colors = ButtonDefaults.outlinedButtonColors(containerColor = Brand.LeafTint, contentColor = Brand.DeepGreen, disabledContainerColor = Brand.Canvas)) {
            Text(if (max > 0) "ADD" else none, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold, maxLines = 1)
        }
    } else Row(modifier.height(height).clip(shape).background(Brand.Green), Arrangement.SpaceBetween, Alignment.CenterVertically) {
        IconButton({ onChange(qty - 1) }, Modifier.weight(1f, fill = false).width(48.dp).semantics { contentDescription = tr("Remove one $item") }) { Text("−", color = Color.White, style = MaterialTheme.typography.titleMedium) }
        // The number rolls up or down with the change.
        AnimatedContent(qty, Modifier.widthIn(min = 18.dp), { val way = if (targetState > initialState) 1 else -1; (slideInVertically(tween(150)) { it * way } + fadeIn(tween(150))) togetherWith (slideOutVertically(tween(150)) { -it * way } + fadeOut(tween(150))) }, Alignment.Center, "qty") {
            Text("$it", color = Color.White, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center, maxLines = 1)
        }
        IconButton({ onChange(qty + 1) }, Modifier.weight(1f, fill = false).width(48.dp), enabled = qty < max) {
            Icon(Icons.Default.Add, tr("Add one more $item"), Modifier.size(18.dp), Color.White.copy(alpha = if (qty < max) 1f else .45f))
        }
    }
}

private fun toneOf(status: String) = when (status) {
    "delivered", "verified", "approved" -> Tone.Good
    "cancelled", "rejected", "refunded", "suspended" -> Tone.Bad
    "accepted", "packed", "out_for_delivery" -> Tone.Info
    "hidden" -> Tone.Neutral
    else -> Tone.Attention
}
@Composable
fun StatusPill(status: String, text: String = statusLabel(status)) = Pill(text, toneOf(status))
@Composable
fun Pill(text: String, tone: Tone, modifier: Modifier = Modifier) =
    Text(text, modifier.clip(CircleShape).background(tone.tint).padding(horizontal = 10.dp, vertical = 3.dp), tone.ink, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold)

@Composable
fun Panel(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) = Column(
    modifier.fillMaxWidth().clip(MaterialTheme.shapes.large).background(Color.White).border(1.dp, Brand.Line, MaterialTheme.shapes.large).padding(Space.l),
) { CompositionLocalProvider(LocalContentColor provides Brand.Ink) { content() } } // a card is white, whatever the page behind it is

@Composable
fun AmountRow(label: String, value: String, strong: Boolean = false, color: Color = Color.Unspecified) = Row(Modifier.fillMaxWidth().padding(vertical = 3.dp), Arrangement.SpaceBetween) {
    val weight = if (strong) FontWeight.Bold else FontWeight.Normal
    Text(label, Modifier.weight(1f), fontWeight = weight)
    Text(value, fontWeight = weight, color = color)
}

/** What went wrong, read aloud by TalkBack as soon as it appears. */
@Composable
fun ErrorText(text: String?) { if (text != null) Notice(text, Tone.Bad, Modifier.padding(vertical = 6.dp).semantics { liveRegion = LiveRegionMode.Polite }) }

/** A short remark in a coloured box. */
@Composable
fun Notice(text: String, tone: Tone, modifier: Modifier = Modifier, icon: ImageVector = if (tone == Tone.Good) Icons.Outlined.CheckCircle else if (tone == Tone.Bad || tone == Tone.Attention) AppIcons.Alert else Icons.Outlined.Info) =
    Row(modifier.fillMaxWidth().clip(MaterialTheme.shapes.medium).background(tone.tint).padding(horizontal = Space.m, vertical = 10.dp), Arrangement.spacedBy(10.dp)) {
        Icon(icon, null, Modifier.padding(top = 1.dp).size(20.dp), tone.ink)
        Text(text, Modifier.weight(1f), tone.ink, MaterialTheme.typography.bodyMedium, FontWeight.Medium)
    }

@Composable
fun ConfirmDialog(title: String, body: String, confirm: String, onDismiss: () -> Unit, reasonLabel: String? = null, onConfirm: (String) -> Unit) {
    var reason by rememberSaveable { mutableStateOf("") }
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
