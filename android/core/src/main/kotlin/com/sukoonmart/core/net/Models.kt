package com.sukoonmart.core.net

import kotlinx.serialization.Serializable

// All money values are integer paise, exactly as the server stores them.

@Serializable data class Ok(val ok: Boolean = true)
@Serializable data class ErrorBody(val error: ErrorInfo)
@Serializable data class ErrorInfo(val code: String, val message: String)
@Serializable data class Page<T>(val items: List<T>, val hasMore: Boolean = false)

@Serializable data class LoginInput(val login: String, val password: String)
/** Sent twice: without a code to get one by email, then with it. */
@Serializable data class SignupInput(val name: String, val phone: String, val email: String, val password: String, val seller: Boolean, val code: String = "")
@Serializable data class EmailInput(val email: String)
@Serializable data class ResetInput(val email: String, val code: String, val password: String)
/** [devCode] is only filled in by a development server without email. */
@Serializable data class CodeSent(val devCode: String? = null)
@Serializable data class User(
    val id: Int, val phone: String, val name: String = "", val email: String = "",
    val businessGstin: String = "", val businessName: String = "", val businessAddress: String = "", // from the last order with a GST bill
)
@Serializable data class LoginResult(val token: String, val user: User)
@Serializable data class ProfileUpdate(val name: String)

@Serializable data class Area(val id: Int, val name: String, val city: String, val pincode: String, val etaMinutes: Int)
@Serializable data class AreaCheck(val serviceable: Boolean, val area: Area? = null)
@Serializable data class Category(val id: Int, val name: String, val imageUrl: String? = null, val isFood: Boolean = false)
@Serializable data class Product(
    val id: Int, val name: String, val unit: String, val mrp: Int, val price: Int, val stock: Int,
    val description: String = "", val imageUrl: String? = null, val categoryId: Int = 0, val categoryName: String = "",
    val vendorId: Int = 0, val vendorName: String = "", val vendorOpen: Boolean = true, val opensAt: String? = null,
    // Only filled in on the product's own page.
    val manufacturer: String = "", val originCountry: String = "", val shelfLife: String = "", val foodType: String = "", val expiresOn: String? = null, val fssai: String = "",
) {
    val discountPercent get() = if (mrp > price) (mrp - price) * 100 / mrp else 0
    val available get() = stock > 0 && vendorOpen
}
@Serializable data class HomeSection(val category: Category, val products: List<Product>)
@Serializable data class Home(val area: Area? = null, val categories: List<Category>, val deals: List<Product>, val sections: List<HomeSection>)

@Serializable data class AddressInput(
    val label: String, val recipient: String, val phone: String, val line1: String, val landmark: String,
    val city: String, val pincode: String, val lat: Double? = null, val lng: Double? = null,
)
@Serializable data class Address(
    val id: Int = 0, val label: String = "", val recipient: String = "", val phone: String = "", val line1: String = "", val landmark: String = "",
    val city: String = "", val pincode: String = "", val lat: Double? = null, val lng: Double? = null, val serviceable: Boolean = true,
) {
    val oneLine get() = listOf(line1, landmark, city, pincode).filter { it.isNotBlank() }.joinToString(", ")
}

@Serializable data class CartItem(val productId: Int, val qty: Int)
@Serializable data class QuoteRequest(val pincode: String, val items: List<CartItem>, val lat: Double? = null, val lng: Double? = null)
@Serializable data class QuoteLine(val productId: Int, val qty: Int, val product: Product? = null, val lineTotal: Int, val problem: String? = null)
@Serializable data class Quote(
    val items: List<QuoteLine>, val subtotal: Int, val savings: Int, val deliveryFee: Int, val total: Int, val minOrder: Int,
    val freeAbove: Int? = null, val etaMinutes: Int, val codEnabled: Boolean, val upiEnabled: Boolean, val canCheckout: Boolean,
    val onlineEnabled: Boolean = false, val codLimit: Int? = null,
)
@Serializable data class PlaceOrder(
    val addressId: Int, val items: List<CartItem>, val paymentMethod: String, val expectedTotal: Int, val idempotencyKey: String, val note: String,
    val buyerGstin: String = "", val buyerName: String = "", val buyerAddress: String = "",
)

@Serializable data class OrderItem(
    val id: Int, val name: String, val unit: String, val imageUrl: String? = null, val mrp: Int, val price: Int, val qty: Int, val lineTotal: Int,
)
@Serializable data class OrderEvent(val status: String, val note: String = "", val createdAt: String)
@Serializable data class Refund(val amount: Int, val status: String, val reference: String = "", val detail: String = "")
/** Taken out of the order by the shop before it was sent. */
@Serializable data class Removal(val name: String, val qty: Int, val amount: Int, val reason: String = "")
@Serializable data class ShopOrder(
    val id: Int, val status: String, val storeName: String, val storePhone: String = "", val subtotal: Int, val deliveryShare: Int, val total: Int,
    val cancelReason: String = "", val items: List<OrderItem>, val events: List<OrderEvent> = emptyList(), val refunds: List<Refund>? = null, val removals: List<Removal>? = null, val deliveryCode: String? = null, val complaints: List<Complaint>? = null,
)
/** A problem the customer reported. [reply] is the answer, once [status] is no longer "open". */
@Serializable data class Complaint(val id: Int, val kind: String, val detail: String, val status: String, val reply: String = "", val hasPhoto: Boolean = false)
/** What of an old order can be bought now. */
@Serializable data class Again(val items: List<AgainItem>, val missing: List<String> = emptyList())
@Serializable data class AgainItem(val product: Product, val qty: Int)
@Serializable data class PayPage(val url: String)
@Serializable data class Payment(val utr: String, val status: String, val note: String = "")
@Serializable data class UpiDetails(val id: String, val name: String, val uri: String, val qrUrl: String? = null)
@Serializable data class Order(
    val id: Int, val code: String, val status: String, val createdAt: String, val address: Address, val subtotal: Int, val deliveryFee: Int, val total: Int,
    val payable: Int, val paymentMethod: String, val paymentStatus: String, val paymentDueAt: String? = null, val etaMinutes: Int, val note: String = "",
    val vendorOrders: List<ShopOrder>, val payment: Payment? = null, val upi: UpiDetails? = null, val supportPhone: String = "",
) {
    /** True while the customer still has to send payment details. */
    val needsPayment get() = status == "awaiting_payment" && (paymentStatus == "awaiting" || paymentStatus == "rejected")
    val isOpen get() = status !in listOf("delivered", "cancelled", "refunded")
}

/* ---------- vendor app ---------- */
@Serializable data class ShopArea(val name: String, val pincode: String)
@Serializable data class Shop(
    val id: Int, val storeName: String, val ownerName: String, val address: String, val pincode: String, val lat: Double? = null, val lng: Double? = null,
    val gstin: String = "", val fssai: String = "", val payoutUpi: String = "", val status: String, val statusNote: String = "",
    val isOpen: Boolean, val isPlatformStore: Boolean = false, val effectiveCommissionBps: Int = 0, val areas: List<ShopArea> = emptyList(),
    val gstEnrolment: String = "", val chargesGst: Boolean = false, val gstRates: List<Int> = emptyList(),
    /** [reachKm] is how far it delivers now, [limitKm] the most it may choose, [freeKm] what every shop gets without asking. */
    val reachKm: Int = 0, val limitKm: Int = 0, val freeKm: Int = 0, val range: Range = Range(),
    /** "09:00", or null when only the shop's own switch counts. [openNow] is both together. */
    val openTime: String? = null, val closeTime: String? = null, val openNow: Boolean = true,
)
/** Permission to deliver further than [Shop.freeKm]: the running one, and the last request if it is still open or was refused. */
@Serializable data class Range(val active: RangeInfo? = null, val request: RangeInfo? = null)
@Serializable data class RangeInfo(val id: Int, val km: Int, val status: String, val monthlyFee: Int = 0, val monthlyGst: Int = 0, val note: String = "", val nextChargeOn: String? = null)
@Serializable data class DistanceInput(val km: Int)
@Serializable data class RangeInput(val km: Int, val reason: String)
/** What the shop saw and agreed to. */
@Serializable data class RangeAccept(val km: Int, val monthlyFee: Int)
@Serializable data class ShopResult(val vendor: Shop? = null)
@Serializable data class ShopInput(
    val storeName: String, val ownerName: String, val address: String, val pincode: String, val lat: Double? = null, val lng: Double? = null,
    val gstin: String, val fssai: String, val payoutUpi: String, val gstEnrolment: String,
)
@Serializable data class HoursInput(val opens: String?, val closes: String?)
@Serializable data class OpenInput(val isOpen: Boolean)
@Serializable data class Dashboard(
    val newOrders: Int, val activeOrders: Int, val products: Int, val lowStock: Int, val todaySales: Long, val totalSales: Long,
    val totalCommission: Long, val totalEarnings: Long, val balance: Long,
)
/** What Sukoon Mart billed the shop for a month ("2026-12") of commission. */
@Serializable data class CommissionBill(val id: Int, val number: String, val kind: String, val period: String, val total: Int)
@Serializable data class LedgerEntry(val id: Int, val type: String, val amount: Int, val note: String = "", val createdAt: String, val orderCode: String? = null)
@Serializable data class VendorProduct(
    val id: Int, val categoryId: Int, val name: String, val description: String = "", val unit: String, val mrp: Int, val price: Int, val stock: Int,
    val imageUrl: String? = null, val isActive: Boolean = true, val isBlocked: Boolean = false, val hsn: String = "", val gstBps: Int? = null,
    val manufacturer: String = "", val originCountry: String = "", val shelfLife: String = "", val foodType: String = "", val expiresOn: String? = null,
)
@Serializable data class ProductInput(
    val categoryId: Int, val name: String, val description: String, val unit: String, val mrp: Int, val price: Int, val stock: Int,
    val imageUrl: String?, val isActive: Boolean, val hsn: String, val gstBps: Int?,
    val manufacturer: String, val originCountry: String, val shelfLife: String, val foodType: String, val expiresOn: String, // "" = no date
)
@Serializable data class StockDelta(val delta: Int)
@Serializable data class Uploaded(val url: String)
@Serializable data class VendorOrder(
    val id: Int, val code: String, val status: String, val createdAt: String, val address: Address, val note: String = "", val paymentMethod: String,
    val collectCash: Int, val subtotal: Int, val total: Int, val commissionBps: Int, val commission: Int, val vendorEarning: Int,
    val commissionGst: Int = 0, val refundedSubtotal: Int = 0, val buyerGstin: String = "", val buyerName: String = "",
    val cancelReason: String = "", val items: List<OrderItem>, val removals: List<Removal>? = null, val acceptBy: String? = null, val needsCode: Boolean = false, val complaints: List<Complaint>? = null,
)
/** A link to a bill PDF that works for a few minutes without logging in. */
@Serializable data class BillLink(val path: String)
/** [code] is what the customer reads out at the door. */
@Serializable data class StatusInput(val status: String, val code: String? = null)
@Serializable data class ItemQty(val id: Int, val qty: Int)
/** [subtotal] is what the shop saw, so a repeated tap cannot remove twice. */
@Serializable data class RemoveInput(val items: List<ItemQty>, val subtotal: Int, val outOfStock: Boolean, val reason: String)
@Serializable data class ReasonInput(val reason: String)

/** How this phone registers with Firebase. Null until the admin has set it up. */
@Serializable data class PushConfig(val projectId: String, val appId: String, val apiKey: String, val senderId: String)
@Serializable data class PushSetup(val config: PushConfig? = null)
@Serializable data class PhoneInput(val token: String)
@Serializable data class AppConfig(val minVersion: Int = 0, val latestVersion: Int = 0)
@Serializable data class CrashReport(val app: String, val version: Int, val device: String, val android: String, val trace: String)
@Serializable data class PhoneNumber(val phone: String)
@Serializable data class PhoneCode(val phone: String, val code: String)
@Serializable data class PasswordInput(val password: String)
