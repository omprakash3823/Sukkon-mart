package com.sukoonmart.core.data

import android.content.Context
import androidx.core.content.edit
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/** The login token and which side of the app is open (shopping or selling), kept in app-private storage (backups are disabled in the manifest). */
class Session(context: Context) {
    private val prefs = context.getSharedPreferences("session", Context.MODE_PRIVATE)
    private val _token = MutableStateFlow(prefs.getString("token", null))
    val token: StateFlow<String?> = _token
    private val _selling = MutableStateFlow(prefs.getBoolean("selling", false))
    val selling: StateFlow<Boolean> = _selling

    fun login(token: String) { prefs.edit { putString("token", token) }; _token.value = token }
    /** Keeps [selling], so a shop owner who logs in again lands back in their shop. */
    fun logout() { prefs.edit { remove("token") }; _token.value = null }
    fun setSelling(on: Boolean) { prefs.edit { putBoolean("selling", on) }; _selling.value = on }
}
