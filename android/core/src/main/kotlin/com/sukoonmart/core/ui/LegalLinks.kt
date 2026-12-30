package com.sukoonmart.core.ui

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign

/** The server's legal pages, opened in the browser. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun LegalLinks(modifier: Modifier = Modifier, pages: List<Pair<String, String>> = listOf("Privacy" to "/privacy", "Terms" to "/terms", "Refunds" to "/refunds", "Delivery" to "/delivery", "Contact us" to "/contact")) {
    val context = LocalContext.current
    FlowRow(modifier) { pages.forEach { (label, path) -> TextButton({ openBill(context, path) }) { Text(label) } } }
}

/** Shown before someone gives us their details. */
@Composable
fun SignUpTerms() = Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
    Text("By creating an account you confirm that you are 18 or older and agree to our terms and privacy policy.", color = Brand.Muted, style = MaterialTheme.typography.bodySmall, textAlign = TextAlign.Center)
    LegalLinks(pages = listOf("Read the terms" to "/terms", "Privacy policy" to "/privacy"))
}
