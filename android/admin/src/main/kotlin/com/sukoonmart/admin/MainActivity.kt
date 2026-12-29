package com.sukoonmart.admin

import android.annotation.SuppressLint
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.ViewGroup
import android.webkit.*
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Surface
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import com.sukoonmart.core.BuildConfig
import com.sukoonmart.core.ui.Message
import com.sukoonmart.core.ui.SukoonTheme

/** The web admin panel as an app, so there is a single admin interface to maintain. */
class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent { SukoonTheme { Surface(Modifier.fillMaxSize()) { AdminPanel(onExit = ::finish) } } }
    }
}

@SuppressLint("SetJavaScriptEnabled") // only our own admin panel is ever loaded here
@Composable
private fun AdminPanel(onExit: () -> Unit) {
    var web by remember { mutableStateOf<WebView?>(null) }
    var loading by remember { mutableStateOf(true) }
    var failed by remember { mutableStateOf(false) }
    var files by remember { mutableStateOf<ValueCallback<Array<Uri>>?>(null) }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        files?.onReceiveValue(uri?.let { arrayOf(it) }) // must always answer, or the page's file button stops working
        files = null
    }
    val pickFile = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri -> files?.onReceiveValue(uri?.let { arrayOf(it) }); files = null }
    BackHandler {
        val w = web
        if (w == null || failed) onExit()
        else w.evaluateJavascript("(() => { const d = document.querySelector('dialog[open]'); if (d) d.close(); return !!d; })()") { closed ->
            if (closed != "true") if (w.canGoBack()) w.goBack() else onExit()
        }
    }
    Box(Modifier.fillMaxSize().safeDrawingPadding()) {
        AndroidView(modifier = Modifier.fillMaxSize(), factory = { context ->
            WebView(context).apply {
                layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
                settings.javaScriptEnabled = true
                settings.domStorageEnabled = true
                settings.allowFileAccess = false
                settings.allowContentAccess = true // lets the page read the photo you pick
                webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                        // Bills are PDFs, which a WebView cannot show, so they open in the browser.
                        if (request.url.toString().startsWith(BuildConfig.API_URL) && request.url.pathSegments.firstOrNull() != "invoices") return false
                        runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, request.url)) }
                        return true
                    }
                    override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) { if (request.isForMainFrame) failed = true }
                    override fun onPageFinished(view: WebView, url: String) { loading = false }
                }
                webChromeClient = object : WebChromeClient() {
                    override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                        files?.onReceiveValue(null)
                        files = callback
                        if (params.acceptTypes.any { it.startsWith("image/") }) pick.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
                        else pickFile.launch("*/*") // the Firebase files; phones disagree about the type of .json
                        return true
                    }
                }
                loadUrl(BuildConfig.API_URL + "admin/")
                web = this
            }
        }, onRelease = { it.destroy() })
        if (failed) Surface(Modifier.fillMaxSize()) {
            Message("Can't reach the server", "Check that the server is running and this phone is on the same Wi-Fi.", action = "Try again") { failed = false; loading = true; web?.reload() }
        } else if (loading) LinearProgressIndicator(Modifier.fillMaxWidth())
    }
}
