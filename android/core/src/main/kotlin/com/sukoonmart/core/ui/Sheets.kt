package com.sukoonmart.core.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

/** A form that slides up from below. The title and the button stay in view while the fields scroll, also above the keyboard. It cannot be closed while [busy]. [other] is a second, less important action. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FormSheet(title: String, confirm: String, onDismiss: () -> Unit, onConfirm: () -> Unit, enabled: Boolean = true, busy: Boolean = false, other: String? = null, onOther: () -> Unit = {}, danger: Boolean = false, content: @Composable ColumnScope.() -> Unit) {
    val working by rememberUpdatedState(busy)
    val state = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = { it != SheetValue.Hidden || !working })
    ModalBottomSheet({ if (!busy) onDismiss() }, sheetState = state, containerColor = Color.White) {
        Column(Modifier.imePadding()) {
            Text(title, Modifier.padding(horizontal = 20.dp).semantics { heading() }, style = MaterialTheme.typography.titleLarge)
            Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()).padding(horizontal = 20.dp, vertical = Space.m), Arrangement.spacedBy(Space.m), content = content)
            Row(Modifier.padding(start = 20.dp, end = 20.dp, top = Space.xs, bottom = Space.l), Arrangement.spacedBy(Space.s), Alignment.CenterVertically) {
                if (other != null) TextButton(onOther, enabled = !busy) { Text(other) }
                PrimaryButton(confirm, onConfirm, Modifier.weight(1f), enabled, busy, danger = danger)
            }
        }
    }
}

/** One of several choices from below. Choosing closes it. [top] is for what must be said first. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun <T> ChoiceSheet(title: String, choices: List<Pair<T, String>>, selected: T, onDismiss: () -> Unit, top: @Composable ColumnScope.() -> Unit = {}, onChoose: (T) -> Unit) = ModalBottomSheet(onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = Color.White) {
    Text(title, Modifier.padding(horizontal = 20.dp).semantics { heading() }, style = MaterialTheme.typography.titleLarge)
    Column(Modifier.verticalScroll(rememberScrollState()).padding(vertical = Space.s)) {
        Column(Modifier.padding(horizontal = 20.dp), content = top)
        choices.forEach { (key, label) ->
            Row(Modifier.fillMaxWidth().selectable(key == selected, role = Role.RadioButton) { onDismiss(); onChoose(key) }.heightIn(min = 52.dp).padding(horizontal = 20.dp), Arrangement.spacedBy(Space.m), Alignment.CenterVertically) {
                RadioButton(key == selected, null); Text(label, fontWeight = if (key == selected) FontWeight.Bold else null)
            }
        }
    }
}

/** The name of a part of a screen, with something like "See all" at the end. */
@Composable
fun SectionHeader(text: String, modifier: Modifier = Modifier, action: String? = null, onAction: () -> Unit = {}) = Row(modifier.fillMaxWidth().heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
    Text(text, Modifier.weight(1f).semantics { heading() }, Brand.Ink, MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
    if (action != null) TextButton(onAction) { Text(action) }
}

/** One line of a menu: an icon, what it is, and where needed its value or a switch in [end]. */
@Composable
fun SettingsRow(icon: ImageVector, title: String, modifier: Modifier = Modifier, body: String? = null, danger: Boolean = false, end: (@Composable () -> Unit)? = null, onClick: (() -> Unit)? = null) = Row(
    modifier.fillMaxWidth().then(if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier).heightIn(min = 56.dp).padding(horizontal = Space.l, vertical = Space.s),
    Arrangement.spacedBy(Space.m), Alignment.CenterVertically,
) {
    val tone = if (danger) Tone.Bad else Tone.Good
    Box(Modifier.size(36.dp).clip(CircleShape).background(tone.tint), Alignment.Center) { Icon(icon, null, Modifier.size(20.dp), tone.ink) }
    Column(Modifier.weight(1f)) {
        Text(title, color = if (danger) Brand.Red else Brand.Ink, style = MaterialTheme.typography.titleSmall)
        if (!body.isNullOrBlank()) Text(body, color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
    }
    if (end != null) end() else if (onClick != null && !danger) Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, null, tint = Brand.Muted)
}

/** Rows that belong together, in one card under a [title]. */
@Composable
fun SettingsGroup(title: String, modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) = Column(modifier) {
    Text(title, Modifier.padding(start = Space.xs, bottom = Space.s).semantics { heading() }, Brand.Muted, MaterialTheme.typography.titleSmall)
    Column(Modifier.fillMaxWidth().clip(MaterialTheme.shapes.large).background(Color.White).border(1.dp, Brand.Line, MaterialTheme.shapes.large)) { CompositionLocalProvider(LocalContentColor provides Brand.Ink) { content() } }
}

/** A card with a name, for one part of a screen or form. */
@Composable
fun Section(icon: ImageVector, title: String, modifier: Modifier = Modifier, body: String? = null, content: @Composable ColumnScope.() -> Unit) = Panel(modifier) {
    Row(Modifier.padding(bottom = Space.m), Arrangement.spacedBy(Space.m), Alignment.CenterVertically) {
        Icon(icon, null, tint = Brand.Green)
        Column { Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold); if (body != null) Text(body, color = Brand.Muted, style = MaterialTheme.typography.bodySmall) }
    }
    Column(verticalArrangement = Arrangement.spacedBy(Space.s), content = content)
}

/** Map, call and the like, beside what they are about. */
@Composable
fun RoundButton(icon: ImageVector, what: String, onClick: () -> Unit) =
    FilledTonalIconButton(onClick, Modifier.size(48.dp), colors = IconButtonDefaults.filledTonalIconButtonColors(Brand.LeafTint, Brand.DeepGreen)) { Icon(icon, tr(what)) }

/** Fewer or more of something, with the number between. */
@Composable
fun CountPicker(n: Int, range: IntRange, what: String, enabled: Boolean = true, onChange: (Int) -> Unit) = Row(verticalAlignment = Alignment.CenterVertically) {
    IconButton({ onChange(n - 1) }, Modifier.semantics { contentDescription = tr("Remove one $what") }, enabled && n > range.first) { Text("−", style = MaterialTheme.typography.titleLarge) }
    Text("$n", Modifier.widthIn(min = 24.dp), fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
    IconButton({ onChange(n + 1) }, enabled = enabled && n < range.last) { Icon(Icons.Default.Add, tr("Add one more $what")) }
}

/** One of several answers, as a line with a round mark. */
@Composable
fun ChoiceRow(text: String, selected: Boolean, onClick: () -> Unit) = Row(Modifier.fillMaxWidth().selectable(selected, role = Role.RadioButton, onClick = onClick).heightIn(min = 48.dp), Arrangement.spacedBy(Space.m), Alignment.CenterVertically) {
    RadioButton(selected, null); Text(text, fontWeight = if (selected) FontWeight.Bold else null)
}

/** The main action of a screen, always in reach at the bottom, clear of the phone's own buttons. */
@Composable
fun BottomActionBar(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) = Column(modifier.fillMaxWidth().background(Color.White)) {
    HorizontalDivider(color = Brand.Line)
    Column(Modifier.navigationBarsPadding().padding(horizontal = Space.l, vertical = Space.m), content = content)
}

/** How far something has come: a name and, once it happened, its time for each step. [at] is the last one that is done. */
@Composable
fun Stepper(steps: List<Pair<String, String>>, at: Int, modifier: Modifier = Modifier) = Column(modifier) {
    steps.forEachIndexed { i, (name, time) ->
        val done = i <= at
        Row(Modifier.height(IntrinsicSize.Min).heightIn(min = 36.dp)) {
            Column(Modifier.width(24.dp).fillMaxHeight(), horizontalAlignment = Alignment.CenterHorizontally) {
                Box(Modifier.size(20.dp).clip(CircleShape).background(if (done) Brand.Green else Brand.Line), Alignment.Center) { if (done) Icon(Icons.Default.Check, tr("Done"), Modifier.size(14.dp), Color.White) }
                if (i < steps.lastIndex) Box(Modifier.width(2.dp).weight(1f).background(if (i < at) Brand.Green else Brand.Line))
            }
            Text(name, Modifier.weight(1f).padding(start = Space.s, bottom = Space.m), if (done) Brand.Ink else Brand.Muted, MaterialTheme.typography.bodyMedium, if (i == at) FontWeight.Bold else FontWeight.Normal)
            Text(time, color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
        }
    }
}

/** One tab of [AppNavBar]. [count] shows how many new things wait there. */
data class NavTab(val label: String, val icon: ImageVector, val count: Int = 0)

@Composable
fun AppNavBar(tabs: List<NavTab>, selected: Int, onSelect: (Int) -> Unit) = Column {
    HorizontalDivider(color = Brand.Line)
    NavigationBar(containerColor = Color.White) {
        val colors = NavigationBarItemDefaults.colors(
            selectedIconColor = Brand.DeepGreen, selectedTextColor = Brand.DeepGreen, indicatorColor = Brand.LeafTint, unselectedIconColor = Brand.Muted, unselectedTextColor = Brand.Muted,
        )
        tabs.forEachIndexed { i, t ->
            NavigationBarItem(i == selected, { onSelect(i) }, colors = colors,
                icon = { BadgedBox({ if (t.count > 0) Badge(containerColor = Brand.DeepOrange, contentColor = Color.White) { Text(if (t.count > 99) "99+" else "${t.count}") } }) { Icon(t.icon, null) } },
                label = { Text(t.label, style = MaterialTheme.typography.labelMedium, fontWeight = if (i == selected) FontWeight.Bold else null, textAlign = TextAlign.Center, maxLines = 1, overflow = TextOverflow.Ellipsis) })
        }
    }
}
