package com.sukoonmart.core.net

import kotlinx.serialization.Serializable

// All money values are integer paise, exactly as the server stores them.

@Serializable data class Ok(val ok: Boolean = true)
@Serializable data class ErrorBody(val error: ErrorInfo)
@Serializable data class ErrorInfo(val code: String, val message: String)
@Serializable data class Page<T>(val items: List<T>, val hasMore: Boolean = false, val brands: List<String> = emptyList() /* only for products */)

@Serializable data class LoginInput(val login: String, val password: String)
/** Sent twice: without a code to get one by email, then with it. */
@Serializable data class SignupInput(val name: String, val phone: String, val email: String, val password: String, val seller: Boolean, val code: String = "", val referralCode: String = "")
@Serializable data class EmailInput(val email: String)
@Serializable data class ResetInput(val email: String, val code: String, val password: String)
/** [devCode] is only filled in by a development server without email. */
@Serializable data class CodeSent(val devCode: String? = null)
@Serializable data class User(
    val id: Int, val phone: String, val name: String = "", val email: String = "",
    val businessGstin: String = "", val businessName: String = "", val businessAddress: String = "", // from the last order with a GST bill
    val refundUpi: String = "", val wantsOffers: Boolean = true,
)
@Serializable data class LoginResult(val token: String, val user: User)
@Serializable data class ProfileUpdate(val name: String)

@Serializable data class Area(val id: Int, val name: String, val city: String, val pincode: String, val etaMinutes: Int)
/** [place] is the middle of the pincode, also where nobody delivers. */
@Serializable data class AreaCheck(val serviceable: Boolean, val area: Area? = null, val place: PlaceInput? = null)
@Serializable data class Category(val id: Int, val name: String, val imageUrl: String? = null, val isFood: Boolean = false)
@Serializable data class Product(
    val id: Int, val name: String, val unit: String, val mrp: Int, val price: Int, val stock: Int,
    val description: String = "", val imageUrl: String? = null, val categoryId: Int = 0, val categoryName: String = "",
    val vendorId: Int = 0, val vendorName: String = "", val vendorOpen: Boolean = true, val opensAt: String? = null, val vendorTakesLater: Boolean = false, // closed now, but it can be ordered for later
    // Only filled in on the product's own page.
    val manufacturer: String = "", val originCountry: String = "", val shelfLife: String = "", val foodType: String = "", val expiresOn: String? = null, val fssai: String = "",
    val images: List<String> = emptyList(), val variants: List<Variant> = emptyList(), val returnDays: Int = 0, val reviews: List<Review> = emptyList(), val vendorRating: Double? = null,
    /** Sizes and colours of the same thing share a [groupId]. [options] is how many there are. */
    val groupId: Int = 0, val color: String = "", val brand: String = "", val options: Int = 1, val ratingAvg: Double? = null, val ratingCount: Int = 0,
    val maxPerCustomer: Int? = null, // in one day
    val here: Boolean = true, // false on the wish list, when it is not sold at this address
) {
    /** "Red, UK 8" */
    val label get() = listOf(color, unit).filter { it.isNotBlank() }.joinToString(", ")
    val photos get() = listOfNotNull(imageUrl) + images
    val discountPercent get() = if (mrp > price) (mrp - price) * 100 / mrp else 0
    val available get() = stock > 0 && (vendorOpen || vendorTakesLater) && here
}
@Serializable data class Variant(val id: Int, val color: String = "", val unit: String, val price: Int, val mrp: Int, val stock: Int, val imageUrl: String? = null)
@Serializable data class Review(val id: Int, val name: String, val rating: Int, val body: String = "", val createdAt: String)
@Serializable data class ReviewInput(val rating: Int, val body: String)
/** [allowed] once the product was delivered to this person. */
@Serializable data class MyReview(val allowed: Boolean, val review: ReviewInput? = null)
/** Opens a "category", a "product" or a "search", or nothing ("none"). */
@Serializable data class Banner(val id: Int, val title: String, val imageUrl: String, val linkType: String = "none", val linkValue: String = "")
/** The products this person saved, and those they are waiting for. */
@Serializable data class Marks(val wished: List<Int> = emptyList(), val waiting: List<Int> = emptyList())
@Serializable data class HomeSection(val category: Category, val products: List<Product>)
@Serializable data class Home(val area: Area? = null, val categories: List<Category>, val deals: List<Product>, val sections: List<HomeSection>, val banners: List<Banner> = emptyList(),
    /** Follow from real orders. Empty when there is nothing true to show; [buyAgain] and [recommended] only after logging in. */
    val bestSellers: List<Product> = emptyList(), val trending: List<Product> = emptyList(), val buyAgain: List<Product> = emptyList(), val recommended: List<Product> = emptyList(), val stores: List<StoreInfo> = emptyList(),
)
/** A shop as customers see it. [here] and [etaMinutes] are about the customer's address, and only known on the shop's own page. */
@Serializable data class StoreInfo(
    val id: Int, val storeName: String, val isOpen: Boolean = true, val opensAt: String? = null, val rating: Double? = null, val ratingCount: Int = 0, val products: Int = 0,
    val here: Boolean = true, val etaMinutes: Int? = null, val fssai: String = "",
)

@Serializable data class AddressInput(
    val label: String, val recipient: String, val phone: String, val line1: String, val landmark: String,
    val city: String, val pincode: String, val lat: Double? = null, val lng: Double? = null, val area: String = "",
)
@Serializable data class Address(
    val id: Int = 0, val label: String = "", val recipient: String = "", val phone: String = "", val line1: String = "", val landmark: String = "",
    val city: String = "", val pincode: String = "", val lat: Double? = null, val lng: Double? = null, val serviceable: Boolean = true,
    /** The end of [line1] that came from the pin on the map. */
    val area: String = "",
) {
    /** [line1] without [area]: what the customer typed. */
    val house get() = if (area.isBlank()) line1 else line1.removeSuffix(area).trimEnd(' ', ',')
    val oneLine get() = listOf(line1, landmark, city, pincode).filter { it.isNotBlank() }.joinToString(", ")
}

@Serializable data class CartItem(val productId: Int, val qty: Int)
@Serializable data class QuoteRequest(val pincode: String, val items: List<CartItem>, val lat: Double? = null, val lng: Double? = null, val couponCode: String = "", val slot: SlotChoice? = null, val useWallet: Boolean = false)
/** [problem] says why the code gives nothing. */
@Serializable data class AppliedCoupon(val code: String, val problem: String? = null)
@Serializable data class Coupon(val code: String, val title: String = "", val kind: String, val value: Int, val maxDiscount: Int? = null, val minSubtotal: Int = 0, val firstOrderOnly: Boolean = false, val endsOn: String? = null)
@Serializable data class Slot(val id: Int, val date: String, val startsAt: String, val endsAt: String, val isFull: Boolean = false)
@Serializable data class CheckoutOptions(val coupons: List<Coupon> = emptyList(), val slots: List<Slot> = emptyList())
@Serializable data class SlotChoice(val id: Int, val date: String)
@Serializable data class QuoteLine(val productId: Int, val qty: Int, val product: Product? = null, val lineTotal: Int, val problem: String? = null)
@Serializable data class Quote(
    val items: List<QuoteLine>, val subtotal: Int, val savings: Int, val deliveryFee: Int, val total: Int, val minOrder: Int,
    val freeAbove: Int? = null, val etaMinutes: Int, val codEnabled: Boolean, val upiEnabled: Boolean, val canCheckout: Boolean,
    val onlineEnabled: Boolean = false, val codLimit: Int? = null, val discount: Int = 0, val coupon: AppliedCoupon? = null,
    /** [wallet] is what the wallet pays now, [walletUsable] what it could. With [needsSlot] a shop is closed and the customer must choose a time. */
    val wallet: Int = 0, val walletUsable: Int = 0, val needsSlot: Boolean = false,
)
@Serializable data class PlaceOrder(
    val addressId: Int, val items: List<CartItem>, val paymentMethod: String, val expectedTotal: Int, val idempotencyKey: String, val note: String,
    val buyerGstin: String = "", val buyerName: String = "", val buyerAddress: String = "", val couponCode: String = "", val slot: SlotChoice? = null, val useWallet: Boolean = false,
)

@Serializable data class OrderItem(
    val id: Int, val name: String, val unit: String, val imageUrl: String? = null, val mrp: Int, val price: Int, val qty: Int, val lineTotal: Int,
    val productId: Int = 0, val refundedQty: Int = 0, val isReturnable: Boolean = false,
)
@Serializable data class OrderEvent(val status: String, val note: String = "", val createdAt: String)
@Serializable data class Refund(val amount: Int, val status: String, val reference: String = "", val detail: String = "")
/** Taken out of the order by the shop before it was sent. */
@Serializable data class Removal(val name: String, val qty: Int, val amount: Int, val reason: String = "")
@Serializable data class ShopOrder(
    val id: Int, val status: String, val storeName: String, val storePhone: String = "", val subtotal: Int, val deliveryShare: Int, val total: Int,
    val cancelReason: String = "", val items: List<OrderItem>, val events: List<OrderEvent> = emptyList(), val refunds: List<Refund>? = null, val removals: List<Removal>? = null, val deliveryCode: String? = null, val complaints: List<Complaint>? = null,
    val rider: RiderInfo? = null, val returns: List<ReturnInfo>? = null, val returnUntil: String? = null, val deliveryProblem: String? = null,
    /** Someone will bring it. Who, the customer sees once it is on the way. */
    val riderChosen: Boolean = false,
    /** Where the shop is, for the map. */
    val storeLat: Double? = null, val storeLng: Double? = null,
)
@Serializable data class RiderInfo(val id: Int, val name: String, val phone: String, val own: Boolean = false, val place: RiderPlace? = null)
@Serializable data class RiderPlace(val lat: Double, val lng: Double, val seenAt: String)
/** [kind] is "return" (money back) or "replace". [status]: requested, approved, collected, done, declined or withdrawn. */
@Serializable data class ReturnInfo(val id: Int, val kind: String, val detail: String, val status: String, val reply: String = "", val items: String = "", val hasPhoto: Boolean = false) {
    val isOpen get() = status in listOf("requested", "approved", "collected")
}
/** A problem the customer reported. [reply] is the answer, once [status] is no longer "open". */
@Serializable data class Complaint(val id: Int, val kind: String, val detail: String, val status: String, val reply: String = "", val hasPhoto: Boolean = false, val createdAt: String = "")
/** What a customer asked about, over all orders. */
@Serializable data class Support(val problems: List<SupportItem> = emptyList(), val returns: List<SupportItem> = emptyList(), val refunds: List<SupportRefund> = emptyList())
/** A problem or a return. [kind] and [status] mean the same as in [Complaint] and [ReturnInfo]. */
@Serializable data class SupportItem(
    val id: Int, val kind: String, val detail: String = "", val status: String, val reply: String = "", val createdAt: String, val orderId: Int, val orderCode: String, val storeName: String = "", val items: String? = null,
)
@Serializable data class SupportRefund(
    val id: Int, val amount: Int, val status: String, val reference: String = "", val reason: String = "", val detail: String = "", val createdAt: String, val paymentMethod: String = "", val orderId: Int, val orderCode: String,
)
/** What this person rated, and what was delivered but not rated yet. */
@Serializable data class MyReviews(val mine: List<RatedProduct> = emptyList(), val waiting: List<RatedProduct> = emptyList())
@Serializable data class RatedProduct(val productId: Int, val name: String, val imageUrl: String? = null, val rating: Int = 0, val body: String = "")
/** What of an old order can be bought now. */
@Serializable data class Again(val items: List<AgainItem>, val missing: List<String> = emptyList())
@Serializable data class AgainItem(val product: Product, val qty: Int)
@Serializable data class PayPage(val url: String)
@Serializable data class Payment(val utr: String, val status: String, val note: String = "")
@Serializable data class UpiDetails(val id: String, val name: String, val uri: String, val qrUrl: String? = null)
@Serializable data class Order(
    val id: Int, val code: String, val status: String, val createdAt: String, val address: Address, val subtotal: Int, val deliveryFee: Int, val total: Int,
    val payable: Int, val paymentMethod: String, val paymentStatus: String, val paymentDueAt: String? = null, val etaMinutes: Int, val note: String = "",
    val vendorOrders: List<ShopOrder>, val payment: Payment? = null, val upi: UpiDetails? = null, val supportPhone: String = "", val supportWhatsapp: String = "",
    val discount: Int = 0, val wallet: Int = 0, val needsRefundUpi: Boolean = false, val couponCode: String = "", val slotStart: String? = null, val slotEnd: String? = null,
) {
    /** True while the customer still has to send payment details. */
    val needsPayment get() = status == "awaiting_payment" && (paymentStatus == "awaiting" || paymentStatus == "rejected")
    val isOpen get() = status !in listOf("delivered", "cancelled", "refunded")
}

/* ---------- vendor app ---------- */
@Serializable data class ShopArea(val name: String, val pincode: String)
@Serializable data class Shop(
    val id: Int, val storeName: String, val ownerName: String, val address: String, val pincode: String, val lat: Double? = null, val lng: Double? = null,
    val gstin: String = "", val fssai: String = "", val payoutUpi: String = "", val bankHolder: String = "", val bankAccount: String = "", val bankIfsc: String = "", val status: String, val statusNote: String = "",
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
    val gstin: String, val fssai: String, val payoutUpi: String, val gstEnrolment: String, val bank: BankInput,
)
/** All three, or none. */
@Serializable data class BankInput(val holder: String = "", val account: String = "", val ifsc: String = "") {
    val complete get() = holder.isNotBlank() && account.length in 9..18 && ifsc.length == 11
    val empty get() = holder.isBlank() && account.isBlank() && ifsc.isBlank()
}
@Serializable data class HoursInput(val opens: String?, val closes: String?)
@Serializable data class OpenInput(val isOpen: Boolean)
@Serializable data class Dashboard(
    val newOrders: Int, val activeOrders: Int, val products: Int, val lowStock: Int, val todaySales: Long, val totalSales: Long,
    val totalCommission: Long, val totalEarnings: Long, val balance: Long, val weekSales: Long = 0, val monthSales: Long = 0, val monthOrders: Int = 0,
)
/** What Sukoon Mart billed the shop for a month ("2026-12") of commission. */
@Serializable data class CommissionBill(val id: Int, val number: String, val kind: String, val period: String, val total: Int)
@Serializable data class LedgerEntry(val id: Int, val type: String, val amount: Int, val note: String = "", val createdAt: String, val orderCode: String? = null)
@Serializable data class VendorProduct(
    val id: Int, val categoryId: Int, val name: String, val description: String = "", val unit: String, val mrp: Int, val price: Int, val stock: Int,
    val imageUrl: String? = null, val isActive: Boolean = true, val isBlocked: Boolean = false, val hsn: String = "", val gstBps: Int? = null,
    val manufacturer: String = "", val originCountry: String = "", val shelfLife: String = "", val foodType: String = "", val expiresOn: String? = null,
    val groupId: Int = 0, val color: String = "", val brand: String = "", val images: List<String> = emptyList(), val ratingAvg: Double? = null, val ratingCount: Int = 0,
    val costPrice: Int? = null, val maxPerCustomer: Int? = null,
) { val label get() = listOf(color, unit).filter { it.isNotBlank() }.joinToString(", ") }
@Serializable data class ProductInput(
    val categoryId: Int, val name: String, val description: String, val unit: String, val mrp: Int, val price: Int, val stock: Int,
    val imageUrl: String?, val isActive: Boolean, val hsn: String, val gstBps: Int?,
    val manufacturer: String, val originCountry: String, val shelfLife: String, val foodType: String, val expiresOn: String, // "" = no date
    val color: String, val brand: String, val images: List<String>, val groupId: Int? = null, // of the product that this is another size of
    val costPrice: Int?, val maxPerCustomer: Int?, // null empties them
)
@Serializable data class ImportProblem(val row: Int, val name: String = "", val message: String)
@Serializable data class ImportResult(val added: Int, val changed: Int, val photos: Int = 0, val problems: List<ImportProblem> = emptyList())
@Serializable data class Rider(val id: Int, val name: String, val phone: String, val isActive: Boolean, val cash: Int = 0, val openOrders: Int = 0, val delivered: Int = 0, val payPerDelivery: Int = 0, val payDue: Int = 0)
@Serializable data class RateInput(val payPerDelivery: Int)
@Serializable data class PayInput(val amount: Int, val note: String)
@Serializable data class RiderInput(val name: String, val phone: String)
@Serializable data class ActiveInput(val isActive: Boolean)
@Serializable data class CashInput(val amount: Int)
@Serializable data class AssignInput(val riderId: Int?)

/* ---------- for delivery people ---------- */
@Serializable data class RiderState(val isRider: Boolean = false, val cash: Int = 0, val payDue: Int = 0, val offers: Boolean = false)
/** An order nearby that nobody brings yet. Distances are straight lines, in kilometres. */
@Serializable data class Offer(
    val id: Int, val code: String, val storeName: String, val storeAddress: String = "", val storeLat: Double? = null, val storeLng: Double? = null, val homeLat: Double? = null, val homeLng: Double? = null,
    val bringTo: String = "", val shopKm: Double? = null, val homeKm: Double? = null, val pay: Int = 0, val collectCash: Int = 0, val pieces: Int = 0, val slotStart: String? = null, val slotEnd: String? = null,
)
/** [share]: also show the customer where this phone is, when an order is on the way. */
@Serializable data class DutyInput(val lat: Double, val lng: Double, val share: Boolean)
@Serializable data class DutyAnswer(val online: Boolean = false, val active: Boolean = false, val offers: List<Offer> = emptyList())
@Serializable data class ArriveInput(val lat: Double, val lng: Double, val accuracy: Double, val fake: Boolean)
@Serializable data class RiderEarnings(val due: Int = 0, val today: Int = 0, val week: Int = 0, val month: Int = 0, val items: List<RiderPay> = emptyList(), val hasMore: Boolean = false)
@Serializable data class RiderPay(val id: Int, val amount: Int, val note: String = "", val createdAt: String, val worksFor: String = "", val orderCode: String? = null)
@Serializable data class PlaceInput(val lat: Double, val lng: Double)
@Serializable data class PickupCode(val code: String)
/** The road to the next stop, by Google. [line] is an encoded polyline. It may only be shown on a Google map. */
@Serializable data class Way(val id: Int, val seconds: Int, val meters: Int, val line: String)
@Serializable data class Ways(val items: List<Way> = emptyList())
@Serializable data class PlaceAnswer(val active: Boolean)
/** [problem] is not_home, refused, address or other. */
@Serializable data class FailedInput(val problem: String, val note: String)
@Serializable data class RiderOrder(
    val id: Int, val status: String, val code: String, val storeName: String, val storeAddress: String = "", val storeLat: Double? = null, val storeLng: Double? = null, val storePhone: String = "",
    val address: Address? = null, val note: String = "", val slotStart: String? = null, val slotEnd: String? = null, val collectCash: Int = 0, val needsCode: Boolean = false, val items: String = "", val deliveredAt: String? = null, val deliveryProblem: String? = null,
    /** With [pickupCheck] the shop needs the [pickupCode]. Once it has [handed] over the goods, a photo of them starts the delivery. */
    val pickupCheck: Boolean = false, val pickupCode: String? = null, val handed: Boolean = false,
    /** Only at the shop the code is shown. */
    val arrived: Boolean = true,
)
@Serializable data class StockDelta(val delta: Int)
@Serializable data class Uploaded(val url: String)
@Serializable data class VendorOrder(
    val id: Int, val code: String, val status: String, val createdAt: String, val address: Address, val note: String = "", val paymentMethod: String,
    val collectCash: Int, val subtotal: Int, val total: Int, val commissionBps: Int, val commission: Int, val vendorEarning: Int,
    val commissionGst: Int = 0, val refundedSubtotal: Int = 0, val buyerGstin: String = "", val buyerName: String = "",
    val cancelReason: String = "", val items: List<OrderItem>, val removals: List<Removal>? = null, val acceptBy: String? = null, val needsCode: Boolean = false, val complaints: List<Complaint>? = null,
    val wallet: Int = 0, val deliveryProblem: String? = null, val failedDeliveries: Int = 0,
    val discount: Int = 0, val rider: RiderInfo? = null, val returns: List<ReturnInfo>? = null, val slotStart: String? = null, val slotEnd: String? = null,
    /** Only the delivery person can take it away, with their code. */
    val needsPickup: Boolean = false, val handedAt: String? = null, val hasPickupPhoto: Boolean = false,
    /** So many delivery people nearby have been asked to bring it. */
    val asked: Int = 0,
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
@Serializable data class AppConfig(val minVersion: Int = 0, val latestVersion: Int = 0, val supportWhatsapp: String = "", val supportPhone: String = "", val smsLogin: Boolean = false)
@Serializable data class CrashReport(val app: String, val version: Int, val device: String, val android: String, val trace: String)
@Serializable data class PhoneNumber(val phone: String)
@Serializable data class PhoneCode(val phone: String, val code: String)
@Serializable data class PasswordInput(val password: String)

/* ---------- notifications and wallet ---------- */
@Serializable data class News(val id: Int, val title: String, val body: String, val orderId: Int? = null, val productId: Int? = null, val createdAt: String, val seen: Boolean = false)
@Serializable data class SeenInput(val side: String, val upTo: Int)
@Serializable data class UpiInput(val upi: String)
@Serializable data class OnInput(val on: Boolean)
@Serializable data class Wallet(val balance: Int, val maxPercent: Int = 0, val invite: Invite? = null, val entries: List<WalletEntry> = emptyList())
@Serializable data class Invite(val code: String, val reward: Int = 0, val welcome: Int = 0, val minOrder: Int = 0, val invited: Int = 0, val rewarded: Int = 0)
@Serializable data class WalletEntry(val id: Int, val type: String, val amount: Int, val note: String = "", val createdAt: String, val orderCode: String? = null)
