package com.sukoonmart.core

import android.app.Application
import android.content.Context
import androidx.core.content.pm.PackageInfoCompat
import coil3.ImageLoader
import coil3.PlatformContext
import coil3.SingletonImageLoader
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import coil3.request.crossfade
import com.sukoonmart.core.data.Crashes
import com.sukoonmart.core.data.Session
import com.sukoonmart.core.net.AccountApi
import com.sukoonmart.core.net.ApiClient

/** Shared by the Sukoon Mart and Admin apps. Owns the few long-lived objects; swap for Hilt/Koin if this list grows. */
open class SukoonApp : Application(), SingletonImageLoader.Factory {
    override fun onCreate() { super.onCreate(); Crashes(this).start(); session } // the session also sets the language
    val session by lazy { Session(this) }
    val client by lazy { ApiClient(session) }
    val account: AccountApi by lazy { client.create() }

    override fun newImageLoader(context: PlatformContext): ImageLoader = ImageLoader.Builder(context)
        .components { add(OkHttpNetworkFetcherFactory(callFactory = { client.http })) }
        .crossfade(true)
        .build()
}
fun Context.versionCode(): Int = PackageInfoCompat.getLongVersionCode(packageManager.getPackageInfo(packageName, 0)).toInt()
val Context.sukoon: SukoonApp get() = applicationContext as SukoonApp
