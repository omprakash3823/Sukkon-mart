package com.sukoonmart.core.ui

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp

/** Sampled from the logo; the text-bearing shades are darkened so white text on them stays readable. */
object Brand {
    val Green = Color(0xFF1F7A0C)
    val DeepGreen = Color(0xFF175C09)
    val Lime = Color(0xFF90D500)
    val Orange = Color(0xFFFF7A00)
    val DeepOrange = Color(0xFFC04A00)
    val LeafTint = Color(0xFFE9F6E1)
    val PeachTint = Color(0xFFFFF0E0)
    val Ink = Color(0xFF1C2419)
    val Muted = Color(0xFF5D6A57)
    val Line = Color(0xFFDFE6DA)
    val Canvas = Color(0xFFF6F9F4)
    val Red = Color(0xFFB3261E)
}

private val colors = lightColorScheme(
    primary = Brand.Green, onPrimary = Color.White, primaryContainer = Brand.LeafTint, onPrimaryContainer = Brand.DeepGreen,
    secondary = Brand.DeepOrange, onSecondary = Color.White, secondaryContainer = Brand.LeafTint, onSecondaryContainer = Brand.DeepGreen,
    tertiary = Brand.DeepOrange, tertiaryContainer = Brand.PeachTint, onTertiaryContainer = Color(0xFF7A3000),
    background = Color.White, onBackground = Brand.Ink, surface = Color.White, onSurface = Brand.Ink,
    surfaceVariant = Brand.Canvas, onSurfaceVariant = Brand.Muted, surfaceContainer = Color.White, surfaceContainerLow = Color.White,
    surfaceContainerHigh = Color.White, surfaceContainerHighest = Brand.Canvas, outline = Color(0xFFA9B7A2), outlineVariant = Brand.Line, error = Brand.Red,
)

@Composable
fun SukoonTheme(content: @Composable () -> Unit) = MaterialTheme(
    colorScheme = colors,
    shapes = Shapes(small = RoundedCornerShape(8.dp), medium = RoundedCornerShape(12.dp), large = RoundedCornerShape(16.dp)),
    content = content,
)
