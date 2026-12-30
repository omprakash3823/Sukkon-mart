package com.sukoonmart.core.ui

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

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

/** What a coloured pill or box says. Green is for good news and actions, orange asks for attention, red is for problems, blue only informs. */
enum class Tone(val tint: Color, val ink: Color) {
    Good(Brand.LeafTint, Brand.DeepGreen), Attention(Brand.PeachTint, Color(0xFF7A3000)), Bad(Color(0xFFFBE6E4), Brand.Red),
    Info(Color(0xFFE6F0FA), Color(0xFF1B4F8A)), Neutral(Color(0xFFECF0E9), Brand.Muted),
}

/** The only distances to use between things. */
object Space {
    val xs = 4.dp
    val s = 8.dp
    val m = 12.dp
    val l = 16.dp
    val xl = 24.dp
}

/** The phone's own font. No letter spacing, which pulls Hindi letters apart, and lines high enough for the signs above and below them. */
private fun type(size: Int, line: Int, weight: FontWeight = FontWeight.Normal) = TextStyle(fontSize = size.sp, lineHeight = line.sp, fontWeight = weight, letterSpacing = 0.sp)
private val typography = Typography(
    headlineLarge = type(28, 38, FontWeight.Bold), // only for one big amount of money
    headlineMedium = type(24, 34, FontWeight.Bold), headlineSmall = type(20, 28, FontWeight.Bold),
    titleLarge = type(20, 28, FontWeight.Bold), titleMedium = type(16, 24, FontWeight.SemiBold), titleSmall = type(14, 20, FontWeight.SemiBold),
    bodyLarge = type(16, 24), bodyMedium = type(14, 21), bodySmall = type(12, 18),
    labelLarge = type(14, 20, FontWeight.SemiBold), labelMedium = type(12, 17, FontWeight.Medium), labelSmall = type(12, 16, FontWeight.Medium),
)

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
    colorScheme = colors, typography = typography,
    shapes = Shapes(small = RoundedCornerShape(8.dp), medium = RoundedCornerShape(12.dp), large = RoundedCornerShape(16.dp), extraLarge = RoundedCornerShape(24.dp)),
    content = content,
)
