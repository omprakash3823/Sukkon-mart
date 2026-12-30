package com.sukoonmart.core.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Star
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

private val Gold = Color(0xFFE59A00)

/** "★ 4.3 (12)" */
@Composable
fun Rating(average: Double?, count: Int, modifier: Modifier = Modifier) {
    if (average == null || count == 0) return
    val text = "%.1f".format(java.util.Locale.ENGLISH, average)
    Row(modifier.clearAndSetSemantics { contentDescription = tr("$text of 5 stars, $count ratings") }, verticalAlignment = Alignment.CenterVertically) {
        Icon(Icons.Default.Star, null, Modifier.size(14.dp), Gold)
        Text(" $text ($count)", style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, maxLines = 1)
    }
}
@Composable
fun Stars(rating: Int, modifier: Modifier = Modifier) = Row(modifier.clearAndSetSemantics { contentDescription = tr("$rating of 5 stars") }) {
    repeat(5) { Icon(Icons.Default.Star, null, Modifier.size(16.dp), if (it < rating) Gold else Brand.Line) }
}
@Composable
fun StarPicker(rating: Int, onChange: (Int) -> Unit) = Row(Modifier.selectableGroup()) {
    (1..5).forEach { n ->
        Icon(Icons.Default.Star, tr("$n of 5 stars"), Modifier.size(48.dp).selectable(n == rating, role = Role.RadioButton) { onChange(n) }.padding(4.dp), if (n <= rating) Gold else Brand.Line)
    }
}
