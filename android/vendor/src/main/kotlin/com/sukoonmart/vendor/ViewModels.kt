package com.sukoonmart.vendor

import android.app.Application
import android.net.Uri
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.sukoonmart.core.data.Loader
import com.sukoonmart.core.data.Pager
import com.sukoonmart.core.data.imagePart
import com.sukoonmart.core.net.*
import com.sukoonmart.core.sukoon
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

/** One ViewModel per login; the shop is small enough that its four tabs share it. */
class ShopVm(app: Application) : AndroidViewModel(app) {
    private val api: VendorApi = app.sukoon.client.create()
    private val account = app.sukoon.account

    val shop = Loader(viewModelScope) { api.shop() }.also { it.refresh() }
    val dashboard = Loader(viewModelScope) { api.dashboard() }
    val ledger = Pager(viewModelScope) { api.ledger(it) }
    val commissionBills = Loader(viewModelScope) { api.commissionBills() }
    val products = Loader(viewModelScope) { api.products() }
    val categories = Loader(viewModelScope) { account.categories() }
    val tab = MutableStateFlow("new")
    val orders = Pager(viewModelScope) { api.orders(tab.value, it) }

    private val _busy = MutableStateFlow(false)
    val busy: StateFlow<Boolean> = _busy
    val error = MutableStateFlow<String?>(null)

    private fun action(block: suspend () -> Unit) {
        if (_busy.value) return
        _busy.value = true; error.value = null
        viewModelScope.launch {
            try { block() } catch (e: CancellationException) { throw e } catch (e: Exception) { error.value = e.userMessage() } finally { _busy.value = false }
        }
    }

    fun saveShop(isNew: Boolean, input: ShopInput, onDone: () -> Unit) = action { shop.set(if (isNew) api.register(input) else api.updateShop(input)); onDone() }
    fun setOpen(open: Boolean) = action { shop.set(api.setOpen(OpenInput(open))) }
    fun setHours(opens: String?, closes: String?) = action { shop.set(api.setHours(HoursInput(opens, closes))) }
    fun setDistance(km: Int) = action { shop.set(api.setDistance(DistanceInput(km))) }
    fun applyRange(km: Int, reason: String) = action { shop.set(api.applyRange(RangeInput(km, reason))) }
    fun acceptRange(r: RangeInfo) = action { try { shop.set(api.acceptRange(r.id, RangeAccept(r.km, r.monthlyFee))) } catch (e: Exception) { shop.refresh(quiet = true); throw e } }
    fun stopRange(r: RangeInfo) = action { shop.set(api.stopRange(r.id)) }
    fun logout() = viewModelScope.launch { runCatching { account.logout() }; getApplication<Application>().sukoon.session.logout() }

    fun openTab(t: String) { if (tab.value != t) { tab.value = t; orders.refresh(clear = true) } }
    fun pollOrders() { dashboard.refresh(quiet = true); if (orders.state.value.items.size <= 30) orders.refresh() }
    private fun orderAction(block: suspend () -> Unit) = action { try { block() } finally { orders.refresh(); dashboard.refresh(quiet = true) } }
    fun advance(o: VendorOrder, to: String, code: String? = null) = orderAction { api.setStatus(o.id, StatusInput(to, code)) }
    fun removeItems(o: VendorOrder, items: List<ItemQty>, outOfStock: Boolean, reason: String) = orderAction { api.removeItems(o.id, RemoveInput(items, o.subtotal, outOfStock, reason)); products.refresh(quiet = true) }
    fun cancel(o: VendorOrder, reason: String) = orderAction { api.cancel(o.id, ReasonInput(reason)); products.refresh(quiet = true) }

    fun commissionBill(b: CommissionBill, open: (String) -> Unit) = action { open(api.commissionBill(b.id).path) }
    fun bill(o: VendorOrder, open: (String) -> Unit) = action { open(api.bill(o.id).path) }

    private fun replace(p: VendorProduct) { products.state.value.data?.let { list -> products.set(if (list.any { it.id == p.id }) list.map { if (it.id == p.id) p else it } else (list + p).sortedBy { it.name.lowercase() }) } }
    fun changeStock(p: VendorProduct, delta: Int) = action { replace(api.changeStock(p.id, StockDelta(delta))) }
    fun saveProduct(old: VendorProduct?, input: ProductInput, photo: Uri?, onDone: () -> Unit) = action {
        val image = photo?.let { imagePart(getApplication(), it) ?: run { error.value = "That photo couldn't be opened. Please choose another."; return@action } }
        val withImage = if (image == null) input else input.copy(imageUrl = api.upload(image).url)
        replace(if (old == null) api.addProduct(withImage) else api.updateProduct(old.id, withImage)); onDone()
    }
    fun deleteProduct(p: VendorProduct, onDone: () -> Unit) = action { api.deleteProduct(p.id); products.state.value.data?.let { l -> products.set(l.filter { it.id != p.id }) }; onDone() }
}
