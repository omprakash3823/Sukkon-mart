package com.sukoonmart.core.ui

import androidx.compose.animation.core.*
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.unit.dp

/** Grey shapes that breathe while the real thing loads. TalkBack hears one "Loading…" for all of them. */
@Composable
private fun Waiting(modifier: Modifier, content: @Composable ColumnScope.() -> Unit) {
    val alpha by rememberInfiniteTransition(label = "waiting").animateFloat(1f, .45f, infiniteRepeatable(tween(800), RepeatMode.Reverse), label = "alpha")
    Column(modifier.fillMaxWidth().clipToBounds().clearAndSetSemantics { contentDescription = tr("Loading…") }.graphicsLayer { this.alpha = alpha }, content = content)
}
@Composable
private fun Shape(modifier: Modifier, corner: Int = 6) = Box(modifier.clip(RoundedCornerShape(corner.dp)).background(Brand.Line))

/** For a list of cards, such as orders. */
@Composable
fun SkeletonList(modifier: Modifier = Modifier, rows: Int = 5) = Waiting(modifier.padding(Space.m)) {
    repeat(rows) {
        Panel(Modifier.padding(bottom = Space.m)) {
            Shape(Modifier.fillMaxWidth(.45f).height(16.dp))
            Shape(Modifier.padding(top = Space.m).fillMaxWidth(.9f).height(12.dp))
            Shape(Modifier.padding(top = Space.s).fillMaxWidth(.65f).height(12.dp))
        }
    }
}

/** For product cards. */
@Composable
fun SkeletonGrid(modifier: Modifier = Modifier, columns: Int = 2, rows: Int = 3) = Waiting(modifier.padding(Space.m)) {
    repeat(rows) {
        Row(Modifier.padding(bottom = Space.l), Arrangement.spacedBy(Space.m)) {
            repeat(columns) {
                Column(Modifier.weight(1f)) {
                    Shape(Modifier.fillMaxWidth().aspectRatio(1f), 12)
                    Shape(Modifier.padding(top = Space.s).fillMaxWidth(.85f).height(14.dp))
                    Shape(Modifier.padding(top = Space.s).fillMaxWidth(.5f).height(12.dp))
                    Shape(Modifier.padding(top = Space.s).fillMaxWidth().height(40.dp), 8)
                }
            }
        }
    }
}

/** For the start page: categories, then a row of products. */
@Composable
fun SkeletonHome() = Waiting(Modifier.padding(Space.l)) {
    Shape(Modifier.fillMaxWidth().aspectRatio(2.4f), 16)
    repeat(2) { Row(Modifier.padding(top = Space.l), Arrangement.spacedBy(Space.m)) { repeat(4) { Shape(Modifier.weight(1f).aspectRatio(1f), 16) } } }
    Shape(Modifier.padding(top = Space.xl, bottom = Space.m).fillMaxWidth(.4f).height(18.dp))
    Row(horizontalArrangement = Arrangement.spacedBy(Space.m)) { repeat(2) { Shape(Modifier.weight(1f).aspectRatio(.8f), 12) } }
}

/** For one product's page. */
@Composable
fun SkeletonProduct() = Waiting(Modifier.padding(Space.l)) {
    Shape(Modifier.fillMaxWidth().aspectRatio(1.1f), 16)
    listOf(.3f to 14, .8f to 22, .5f to 14, .4f to 26, .95f to 90).forEach { (width, height) -> Shape(Modifier.padding(top = Space.l).fillMaxWidth(width).height(height.dp)) }
}
