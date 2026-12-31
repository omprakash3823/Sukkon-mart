package com.sukoonmart.core.data

import android.content.Context
import androidx.core.content.edit
import com.sukoonmart.core.ui.Lang
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/** The login token and which side of the app is open (shopping, selling or delivering), kept in app-private storage (backups are disabled in the manifest). */
class Session(context: Context) {
    private val prefs = context.getSharedPreferences("session", Context.MODE_PRIVATE)
    private val _token = MutableStateFlow(prefs.getString("token", null))
    val token: StateFlow<String?> = _token
    private val _selling = MutableStateFlow(prefs.getBoolean("selling", false))
    val selling: StateFlow<Boolean> = _selling

    private val _riding = MutableStateFlow(prefs.getBoolean("riding", false))
    /** The delivery side is open. Never together with [selling]. */
    val riding: StateFlow<Boolean> = _riding

    /** Until someone chooses, the app follows the language of the phone. */
    init { Lang.hindi = prefs.getBoolean("hindi", java.util.Locale.getDefault().language == "hi") }
    fun setHindi(on: Boolean) { prefs.edit { putBoolean("hindi", on) }; Lang.hindi = on }

    fun login(token: String) { prefs.edit { putString("token", token) }; _token.value = token }
    /** Keeps the side, so a shop owner or a delivery person who logs in again lands back where they work. */
    fun logout() { prefs.edit { remove("token") }; _token.value = null }
    fun setSelling(on: Boolean) = open(selling = on, riding = false)
    fun setRiding(on: Boolean) = open(selling = false, riding = on)
    private fun open(selling: Boolean, riding: Boolean) { prefs.edit { putBoolean("selling", selling); putBoolean("riding", riding) }; _selling.value = selling; _riding.value = riding }
}
