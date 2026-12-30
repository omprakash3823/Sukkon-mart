package com.sukoonmart.core.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.sukoonmart.core.data.Pager
import com.sukoonmart.core.net.News
import com.sukoonmart.core.net.SeenInput
import com.sukoonmart.core.sukoon
import kotlinx.coroutines.CancellationException

/** Everything that was sent to this person as [side] ("customer", "shop" or "rider"), also when the phone was off or notifications were not allowed. */
@Composable
fun InboxScreen(side: String, onOpen: (News) -> Unit, onBack: () -> Unit) {
    val account = LocalContext.current.sukoon.account
    val scope = rememberCoroutineScope()
    val pager = remember(side) { Pager(scope) { account.notifications(side, it) } }
    val s by pager.state.collectAsStateWithLifecycle()
    BackHandler(onBack = onBack)
    LaunchedEffect(pager) { pager.refresh() }
    // Seen as soon as it was on screen. The dots stay until the next visit.
    LaunchedEffect(s.items.firstOrNull()?.id) {
        val newest = s.items.firstOrNull()?.takeIf { !it.seen } ?: return@LaunchedEffect
        try { account.seen(SeenInput(side, newest.id)) } catch (e: CancellationException) { throw e } catch (_: Exception) {}
    }
    Column(Modifier.fillMaxSize().background(Brand.Canvas)) {
        BackBar("Notifications", onBack)
        when {
            s.items.isEmpty() && s.loading -> SkeletonList()
            s.items.isEmpty() && s.error != null -> Message("That didn't load", s.error!!, action = "Try again", icon = AppIcons.Alert, tone = Tone.Attention) { pager.refresh() }
            s.items.isEmpty() -> Message("Nothing new", "News about your orders appears here.", icon = Icons.Outlined.Notifications)
            else -> LazyColumn(Modifier.fillMaxSize().navigationBarsPadding(), contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                items(s.items, key = { it.id }) { n ->
                    Panel(Modifier.clip(MaterialTheme.shapes.large).clickable(enabled = n.orderId != null || n.productId != null) { onOpen(n) }) {
                        Row(horizontalArrangement = Arrangement.spacedBy(Space.m)) {
                            val tone = if (n.seen) Tone.Neutral else Tone.Good
                            Box(Modifier.size(40.dp).clip(CircleShape).background(tone.tint), Alignment.Center) { Icon(if (n.orderId != null) AppIcons.Receipt else if (n.productId != null) AppIcons.Box else Icons.Outlined.Notifications, null, Modifier.size(20.dp), tone.ink) }
                            Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
                                Text(n.title, style = MaterialTheme.typography.titleSmall, fontWeight = if (n.seen) FontWeight.Medium else FontWeight.Bold); Text(n.body, style = MaterialTheme.typography.bodyMedium); Text(formatTime(n.createdAt), color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
                            }
                            if (!n.seen) Box(Modifier.padding(top = 6.dp).size(9.dp).clip(CircleShape).background(Brand.DeepOrange))
                        }
                    }
                }
                if (s.hasMore) item { TextButton({ pager.more() }, Modifier.fillMaxWidth(), enabled = !s.loading) { Text("Show older ones") } }
            }
        }
    }
}

/** A bell with the number of new ones. */
@Composable
fun BellButton(side: String, onClick: () -> Unit) {
    val account = LocalContext.current.sukoon.account
    var count by remember { mutableIntStateOf(0) }
    var round by remember { mutableIntStateOf(0) }
    Poll(30) { round++ }
    LaunchedEffect(round) { if (round > 0) try { count = account.unread()[side] ?: 0 } catch (e: CancellationException) { throw e } catch (_: Exception) {} }
    IconButton(onClick) {
        BadgedBox({ if (count > 0) Badge(containerColor = Brand.DeepOrange) { Text(if (count > 99) "99+" else "$count") } }) { Icon(Icons.Default.Notifications, tr("Notifications"), tint = Brand.Green) }
    }
}
