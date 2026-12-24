package com.sukoonmart.core.data

import com.sukoonmart.core.net.Page
import com.sukoonmart.core.net.userMessage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

/** What a screen needs to draw itself: data (possibly stale), whether it is loading, and any error. */
data class Load<T>(val data: T? = null, val loading: Boolean = true, val error: String? = null)

/** Runs [block], keeping old data on screen while refreshing. A new call replaces the one in flight. */
class Loader<T>(private val scope: CoroutineScope, private val block: suspend () -> T) {
    private val _state = MutableStateFlow(Load<T>())
    val state: StateFlow<Load<T>> = _state
    private var job: Job? = null

    /** [quiet] is for background polling: no spinner, and errors do not disturb what is on screen. */
    fun refresh(quiet: Boolean = false) {
        if (quiet && job?.isActive == true) return
        job?.cancel()
        if (!quiet) _state.value = _state.value.copy(loading = true, error = null)
        job = scope.launch {
            try {
                _state.value = Load(block(), loading = false)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (!quiet || _state.value.data == null) _state.value = _state.value.copy(loading = false, error = e.userMessage())
            }
        }
    }
    fun set(value: T) { job?.cancel(); _state.value = Load(value, loading = false) }
    fun reset() { job?.cancel(); _state.value = Load() }
}

/** Endless list on top of the server's page/hasMore contract. */
class Pager<T>(private val scope: CoroutineScope, private val fetch: suspend (page: Int) -> Page<T>) {
    data class State<T>(val items: List<T> = emptyList(), val loading: Boolean = true, val hasMore: Boolean = false, val error: String? = null)
    private val _state = MutableStateFlow(State<T>())
    val state: StateFlow<State<T>> = _state
    private var page = 0
    private var job: Job? = null

    fun refresh(clear: Boolean = false) { job?.cancel(); if (clear) _state.value = State(); load(1) }
    fun more() { if (job?.isActive != true && _state.value.hasMore) load(page + 1) }

    private fun load(n: Int) {
        _state.value = _state.value.copy(loading = true, error = null)
        job = scope.launch {
            try {
                val result = fetch(n)
                page = n
                _state.value = State(if (n == 1) result.items else _state.value.items + result.items, false, result.hasMore)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                _state.value = _state.value.copy(loading = false, error = e.userMessage())
            }
        }
    }
}
