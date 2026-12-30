package com.sukoonmart.core.ui

import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import com.sukoonmart.core.sukoon

/**
 * The app is written in English, and [HINDI] holds the translations. Every text goes through [tr] on its way to the screen,
 * also messages from the server. A text without a translation is shown as it is.
 */
object Lang {
    var hindi by mutableStateOf(false)
    private val cache = HashMap<String, String>() // only used while drawing, so on one thread
    private class Pattern(val regex: Regex, val hindi: String)
    private val patterns by lazy {
        HINDI.filterKeys { "{}" in it }.map { (en, hi) -> Pattern(Regex(en.split("{}").joinToString("(.+?)") { Regex.escape(it) }, RegexOption.DOT_MATCHES_ALL), hi) }
    }
    internal fun translate(text: String): String = cache.getOrPut(text) { if (cache.size > 1500) cache.clear(); find(text) }
    private fun find(text: String): String {
        val t = text.trim()
        if (t.none { it in 'a'..'z' || it in 'A'..'Z' }) return text
        HINDI[t]?.let { return text.replace(t, it) }
        for (p in patterns) {
            val parts = p.regex.matchEntire(t)?.groupValues?.drop(1) ?: continue
            // {} are filled in order; {1}, {2} when Hindi needs another order.
            var n = 0
            return text.replace(t, Regex("\\{(\\d?)\\}").replace(p.hindi) { m -> find(parts[m.groupValues[1].toIntOrNull()?.minus(1) ?: n++]) })
        }
        return if (" · " in t) t.split(" · ").joinToString(" · ") { find(it) } else text
    }
}
fun tr(text: String): String = if (Lang.hindi) Lang.translate(text) else text

/** Material's Text, but in the chosen language. Files outside this package import it by name, so that it is used instead of Material's. */
@Composable
fun Text(
    text: String, modifier: Modifier = Modifier, color: Color = Color.Unspecified, style: TextStyle = LocalTextStyle.current, fontWeight: FontWeight? = null,
    textAlign: TextAlign? = null, overflow: TextOverflow = TextOverflow.Clip, maxLines: Int = Int.MAX_VALUE, minLines: Int = 1,
) = androidx.compose.material3.Text(tr(text), modifier, color, style = style, fontWeight = fontWeight, textAlign = textAlign, overflow = overflow, maxLines = maxLines, minLines = minLines)

/** Offers the other language, in that language. */
@Composable
fun LanguageButton(modifier: Modifier = Modifier) {
    val session = LocalContext.current.sukoon.session
    TextButton({ session.setHindi(!Lang.hindi) }, modifier) { androidx.compose.material3.Text(if (Lang.hindi) "Use in English" else "हिंदी में देखें") }
}
