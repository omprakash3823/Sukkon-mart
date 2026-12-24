package com.sukoonmart.core.net

import com.sukoonmart.core.BuildConfig
import com.sukoonmart.core.data.Session
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlinx.serialization.json.Json
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import retrofit2.HttpException
import retrofit2.Retrofit
import retrofit2.converter.kotlinx.serialization.asConverterFactory

val AppJson = Json { ignoreUnknownKeys = true; encodeDefaults = true }

class ApiClient(session: Session) {
    private val base = BuildConfig.API_URL.toHttpUrl()

    val http: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(90, TimeUnit.SECONDS) // a sleeping free server needs about a minute to wake
        .addInterceptor { chain ->
            val token = session.token.value
            val ours = chain.request().url.host == base.host && chain.request().url.port == base.port
            val request = if (token != null && ours) {
                chain.request().newBuilder().header("Authorization", "Bearer $token").build()
            } else chain.request()
            chain.proceed(request).also {
                if (it.code == 401 && ours && token != null && session.token.value == token) session.logout()
            }
        }
        .build()

    @PublishedApi internal val retrofit: Retrofit = Retrofit.Builder()
        .baseUrl(base.resolve("api/v1/")!!)
        .client(http)
        .addConverterFactory(AppJson.asConverterFactory("application/json".toMediaType()))
        .build()

    inline fun <reified T> create(): T = retrofit.create(T::class.java)
}

/** Server image paths are relative ("/uploads/x.jpg"). */
fun imageUrl(path: String?): String? = path?.let { BuildConfig.API_URL.trimEnd('/') + it }

val Throwable.apiCode: String? get() = (this as? HttpException)?.errorInfo()?.code

/** Turns any failure into a sentence that is fit to show to a person. */
fun Throwable.userMessage(): String = when (this) {
    is HttpException -> errorInfo()?.message ?: "Something went wrong. Please try again."
    is IOException -> "Can't connect. Check your internet and try again."
    else -> "Something went wrong. Please try again."
}

private fun HttpException.errorInfo(): ErrorInfo? = runCatching {
    // peek, so the body can be read more than once
    val source = response()!!.errorBody()!!.source()
    source.request(64 * 1024)
    AppJson.decodeFromString<ErrorBody>(source.buffer.clone().readUtf8()).error
}.getOrNull()
