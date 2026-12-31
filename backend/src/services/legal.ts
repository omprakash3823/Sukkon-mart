import { z } from "zod";
import { db, type Row } from "../db.js";
import { f } from "../lib/http.js";
import { getSettings } from "./orders.js";
import { mapsStatus } from "./ways.js";

/**
 * The public legal pages. They describe what this app does, so when the app starts to collect, share or keep
 * something else, or refunds work differently, change the text here and TEXT_CHANGED with it.
 */
const TEXT_CHANGED = new Date("2026-12-31T00:00:00+05:30");

const phone = z.union([z.literal(""), f.phone]), email = z.union([z.literal(""), f.email]);
export const legalBody = z.object({
  supportEmail: email, grievanceName: z.string().trim().max(80), grievanceRole: z.string().trim().max(80), grievancePhone: phone, grievanceEmail: email,
  reportProblemHours: z.number().int().min(1, "Give customers at least 1 hour").max(720).nullable(), refundDays: z.number().int().min(1).max(30, "Refunds can take at most 30 days").nullable(), courtsCity: z.string().trim().max(60),
});
/** What the pages need, and how a blank is shown in them. */
const NEEDED: Record<string, string> = {
  businessName: "Your legal business name", businessAddress: "Your business address", supportPhone: "Support mobile", supportEmail: "Support email",
  grievanceName: "Name of the complaints officer", grievanceRole: "Job title of the complaints officer", grievancePhone: "Mobile of the complaints officer", grievanceEmail: "Email of the complaints officer",
  reportProblemHours: "Hours to report a problem", refundDays: "Working days for a refund", courtsCity: "City of the courts",
};
export const missing = (s: Row) => Object.keys(NEEDED).filter((k) => s[k] == null || s[k] === "").map((k) => NEEDED[k]!);
export async function saveLegal(b: z.infer<typeof legalBody>) {
  await db.run(`UPDATE settings SET support_email=$1, grievance_name=$2, grievance_role=$3, grievance_phone=$4, grievance_email=$5, report_problem_hours=$6, refund_days=$7, courts_city=$8, legal_changed_at=now()`,
    [b.supportEmail, b.grievanceName, b.grievanceRole, b.grievancePhone, b.grievanceEmail, b.reportProblemHours, b.refundDays, b.courtsCity]);
  return getSettings();
}

const esc = (v: unknown) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const ul = (...items: (string | false | null | undefined)[]) => `<ul>${items.filter(Boolean).map((i) => `<li>${i}</li>`).join("")}</ul>`;
const plural = (n: string, one: string) => `${n} ${one}${n === "1" ? "" : "s"}`;

type Ctx = { s: Row; v: (key: string) => string; mail: (key: string) => string; tel: (key: string) => string; support: string; maps: boolean };
type Page = { title: string; body: (c: Ctx) => string };

const officer = ({ v, mail, tel }: Ctx) => `<p>${v("grievanceName")}, ${v("grievanceRole")}<br>Phone: ${tel("grievancePhone")}<br>Email: ${mail("grievanceEmail")}<br>${v("businessName")}, ${v("businessAddress")}</p>
<p>We confirm that we received your complaint within 48 hours and aim to solve it as soon as we can, at most within one month of receiving it.</p>`;

export const PAGES: Record<string, Page> = {
  privacy: { title: "Privacy policy", body: (c) => `
<p>This policy explains what personal data Sukoon Mart collects in its Android app and on its website, why, who sees it and how you can have it removed. Sukoon Mart is run by ${c.v("businessName")}, ${c.v("businessAddress")} ("we").</p>
<h2>What we collect</h2>${ul(
    "<b>Your account:</b> name, mobile number, email and password. We store the password scrambled, so nobody here can read it.",
    "<b>Delivery details:</b> the names, phone numbers and addresses you save, and notes you add to an order.",
    "<b>Location:</b> only when you press the location button and allow it. We use it to fill in your address and to find shops near enough to deliver. It is saved together with an address you save. We do not follow where you go. For delivery people there is one exception, described below.",
    "<b>Orders and payments:</b> what you ordered, the amounts and refunds. For UPI also the transaction number (UTR) and the payment screenshot, if you add one. When you pay online, Razorpay takes the payment and tells us its number and whether it succeeded. We never see your UPI PIN, card or bank login.",
    "<b>Problems and returns:</b> what you write and the photo you add, if any.",
    "<b>Refunds:</b> the UPI ID you want your refunds on, if you give one.",
    "<b>Wallet and invitations:</b> your balance and what changed it, your invite code, and who invited you.",
    "<b>Reviews, wish list and stock alerts:</b> the stars and text you give a product, and the products you save or want to hear about.",
    "<b>Delivery people:</b> name, mobile number, the orders delivered, the cash collected and handed over, and what they earned and were paid. Also the photo of the goods they take when they collect an order. While they are <b>online</b> to receive deliveries, the app sends their location, even when they use another app, so that we can offer them orders nearby. We keep only the last place and delete it when they go offline. When they arrive at a shop, their location is compared with that of the shop, and the distance is written down with the order. If they agree to <b>Show customers where I am</b>, the app also sends their location while an order is on the way, even when they use another app. Android shows a notification during that time. We keep only the last place, not the route, and delete it when the delivery ends.",
    "<b>Business purchases:</b> your GSTIN, business name and address, if you ask for a GST bill.",
    "<b>Notifications:</b> a number that identifies the app on your phone, so that we can send order updates, and offers unless you turn them off under Profile. We also keep the messages, so that you can read them in the app.",
    "<b>Shops:</b> the shop's and owner's name, address, location, GST and FSSAI numbers, the UPI ID and bank account for payouts, products, and records of sales, charges and settlements.",
    "<b>Security:</b> your internet (IP) address, to stop repeated wrong logins, and whether your mobile number was confirmed with an SMS code.",
    "<b>Crashes:</b> when the app stops working, a technical report with the phone model, Android version and app version. It does not say who you are.",
    "<b>On the website:</b> your browser keeps your login, cart and chosen place until you log out. We use no advertising or tracking cookies.")}
<p>The app does not read your contacts, messages or photos. It only receives a photo that you choose yourself. It contains no advertising, and we do not sell your data.</p>
<h2>Why we use it</h2>${ul("To run your account and send login codes by email.", "To deliver your orders, take payments and make refunds.", "To send order updates and answer your questions.", "To tell you about offers, if you have not turned that off.", "To pay rewards for inviting friends.", "To make bills and keep the accounts that tax law requires.", "To prevent misuse and keep accounts safe.")}
<h2>Who sees it</h2>${ul(
    "<b>The shops you order from</b> see the name, phone number, address, items and note of that order, so they can deliver it, and a problem you report about it with its photo. The bill shows your name, phone number and address, and your GSTIN if you gave one.",
    "<b>The delivery person</b> sees the name, phone number, address, items and note of the order while they deliver it. You see their name and phone number while your order is on its way, and on a map where they are if they allow it.",
    "<b>Everyone</b> can read a review, with your first name.",
    "<b>Customers</b> see a shop's name. For food they also see its FSSAI number. Its bills also show the owner's name, address and GST number.",
    `<b>Companies that work for us</b>: the hosting company that runs our server and database, the company that sends our emails, Google (Firebase) for notifications, Razorpay for online payments and refunds, MSG91 for SMS codes, and OpenStreetMap for the map of your delivery, which receives your internet (IP) address and the part of the map you look at.${c.maps ? " Google Maps shows the live map and works out the road and the arrival time. For that it receives the places of the shop, the delivery person and your address, but not your name or number, and your internet (IP) address. <a href=\"https://maps.google.com/help/terms_maps/\">Google's terms</a> and <a href=\"https://policies.google.com/privacy\">privacy policy</a> apply to it." : ""} Your phone's own address service, usually Google's, turns your location into an address. They may process data outside India.`,
    "<b>Your UPI app and bank</b>, when you pay by UPI. Their own privacy policies apply.",
    "<b>Authorities</b>, when the law requires it, for example GST returns.")}
<h2>How long we keep it</h2>${ul(
    "Your account, addresses and order details: until you delete your account.",
    "Bills and records of orders and payments: as long as tax law requires. For GST that is at least 72 months after the due date of the annual return for that year. Bills keep the name, phone number and address printed on them, even after you delete your account.",
    "Problems, returns and their photos, reviews, wish list and stock alerts: until you delete your account. SMS codes: 2 days. Crash reports: 90 days after the last time.",
    "Notifications: 30 days. A login on a phone: at most 60 days, or until you log out.",
    "Backup copies of our database may still contain deleted data until they are replaced.")}
<h2>How we protect it</h2>
<p>Data travels between the app and our server encrypted. Our staff each have their own login that only opens what their work needs. No system is perfectly safe. If a leak affects your data, we will tell you and the authorities as the law requires.</p>
<h2>Your choices</h2>${ul(
    "<b>See and correct:</b> your name and addresses are in the app under Profile. Ask us for a copy of your other data, or to correct it.",
    `<b>Delete:</b> use Profile &gt; Delete account in the app, or <a href="/delete-account">this page</a>.`,
    "<b>Location and notifications:</b> you can turn both off in your phone's settings. You can then type your address yourself. Offers can be turned off under Profile without losing order updates.",
    "<b>Withdraw consent</b> or name someone to act for you: write to us. We cannot deliver orders without a name, phone number and address.")}
<h2>Children</h2><p>Sukoon Mart is for people of 18 years and older. If you think a child has made an account, tell us and we will delete it.</p>
<h2>Questions and complaints</h2><p>Write to ${c.support}. If that does not help, contact our complaints officer:</p>${officer(c)}
<h2>Changes</h2><p>When this policy changes, we publish the new version here. The date at the top shows when it last changed.</p>` },

  terms: { title: "Terms of use", body: (c) => `
<p>These terms apply when you use the Sukoon Mart app or website, as a customer or as a shop. Sukoon Mart is run by ${c.v("businessName")}, ${c.v("businessAddress")} ("we"). By making an account you agree to them.</p>
<h2>What Sukoon Mart is</h2>
<p>Sukoon Mart is a marketplace. Independent shops sell their own products here, and we also run our own store. The app shows which shop sells each product. You buy from that shop, and it is responsible for its products and their bill. We run the app, handle payments and refunds as described here, and charge the delivery fee.</p>
<h2>Your account</h2>${ul("You must be 18 or older.", "Give correct details and keep your password and codes to yourself. Tell us at once if someone else uses your account.", `You can <a href="/delete-account">delete your account</a> at any time, once open orders and payments are finished.`)}
<h2>Prices and orders</h2>${ul(
    "Prices are in rupees and include GST. The delivery fee and the total are shown before you order.",
    "Your order is a request to buy. The sale is agreed when the shop accepts it.",
    "A shop can decline an order or remove an item that is not available. You then pay less, or get that money back.",
    "Product pictures are examples. Check the label on the pack for ingredients, allergens and the use-by date.",
    "A coupon works only within the conditions shown with it. If part of the order is cancelled or returned, the coupon counts for what is left.",
    "Reviews must be honest and about the product. We may hide a review that is insulting, false or advertising.",
    "If a price is clearly a mistake, the shop may cancel the order and you get all your money back.")}
<h2>Payment</h2>${ul(c.s.codEnabled && "<b>Cash on delivery:</b> pay the exact amount when the order arrives.",
    c.s.upiEnabled && `<b>UPI:</b> pay the amount shown and enter the transaction number (UTR). The shop gets your order after we have checked the payment. An order that is not paid within ${plural(esc(c.s.paymentWindowMinutes), "minute")} is cancelled.`,
    c.s.onlineEnabled && `<b>Online:</b> pay by UPI, card or net banking on Razorpay's page. An order that is not paid within ${plural(esc(c.s.paymentWindowMinutes), "minute")} is cancelled.`,
    "We may limit cash on delivery, for example the amount, the number of open orders, or for someone who refused orders before, and may ask you to confirm your mobile number.",
    "Entering a false transaction number or screenshot is fraud. We may block the account and report it.")}
<p>See also <a href="/refunds">Cancellation and refunds</a> and <a href="/delivery">Delivery</a>.</p>
<h2>Wallet and invitations</h2>${ul(
    "Your wallet holds rewards and money that we return to it. It pays a part of an order, as shown in the cart. It cannot be paid out, sold or given to someone else.",
    "When we offer rewards for inviting friends, the app shows the amounts and conditions. The reward comes when the first order of someone who is new to Sukoon Mart is delivered.",
    "We may take back rewards that were gained by making false accounts or orders. We may change or end this offer. Rewards you already have stay yours.")}
<h2>For shops</h2>${ul(
    "You confirm that your shop details, product descriptions, prices and pictures are true, and that you have the licences you need, such as FSSAI for food and GST registration or enrolment.",
    "Sell only genuine products that are legal, safe and within their use-by date, never above the MRP. You are responsible for your products, your bills and your taxes.",
    "Accept, pack and deliver orders on time. Use a customer's details only for that customer's order.",
    "We charge a commission on each delivered order, plus GST where it applies. The app shows your rate. A new rate only applies to new orders. Refunds, collected cash, tax we must hold back by law, and charges you agreed to for a longer delivery distance are also settled in your balance, which you can see under Earnings.",
    "We may refund a customer when a product was wrong, damaged, missing or not as described, and take that amount from your balance.",
    "We may pause or close a shop that breaks these terms or the law. We tell you the reason. What we owe you stays yours.")}
<h2>What is not allowed</h2><p>Do not use Sukoon Mart for anything illegal, place false orders, abuse shops, customers or staff, copy the app's content for other uses, or try to break into or overload our systems. We may block accounts that do.</p>
<h2>Responsibility</h2><p>We take care to keep the app working and correct, but cannot promise that it is always available or free of mistakes. We are not responsible for losses we could not reasonably prevent, such as network failures. Nothing in these terms takes away rights that you have by law, including under the Consumer Protection Act, 2019.</p>
<h2>Law and courts</h2><p>Indian law applies. The courts of ${c.v("courtsCity")} decide disputes. A consumer can also go to the consumer commission that the law allows, such as the one where they live.</p>
<h2>Complaints</h2><p>Write to ${c.support} first. If that does not help, contact our complaints officer:</p>${officer(c)}
<h2>Changes</h2><p>We publish new versions here with their date. Orders you already placed keep the terms from when you placed them.</p>` },

  refunds: { title: "Cancellation and refunds", body: (c) => `
<h2>Cancelling an order</h2>${ul(
    "<b>You</b> can cancel in the app, free of charge, until a shop has accepted the order. Open the order and press Cancel.",
    c.s.upiEnabled && `While we are checking your UPI payment, or after a shop has accepted, contact ${c.support}. Once the shop has started, we can't always stop the order.`,
    !c.s.upiEnabled && `After a shop has accepted, contact ${c.support}. Once the shop has started, we can't always stop the order.`,
    "<b>The shop or we</b> may cancel when products are not available or the order can't be delivered. The app shows the reason.",
    c.s.acceptCancelMinutes && `If a shop has not accepted your order within about ${plural(esc(c.s.acceptCancelMinutes), "minute")}, it is cancelled by itself.`,
    (c.s.upiEnabled || c.s.onlineEnabled) && `A UPI or online order that is not paid within ${plural(esc(c.s.paymentWindowMinutes), "minute")} is cancelled by itself.`)}
<h2>When you get money back</h2>${ul(
    "The order was cancelled after you paid: the full amount, including the delivery fee.",
    "An item was not available and you had already paid: what you paid for that item, after any coupon.",
    "Something arrived wrong, damaged, spoiled, past its use-by date or not as described, or did not arrive: the price of those items. If the whole order is refunded, also the delivery fee.")}
<h2>Reporting a problem</h2>
<p>Check your order when it arrives. Open the order in the app and press <b>Report a problem</b>, or contact ${c.support}, within ${plural(c.v("reportProblemHours"), "hour")} of delivery. Add a photo if you can. We answer in the app. Keep the product until we have answered. This time helps us check quickly; it does not limit your rights by law.</p>
${c.s.returnDays ? `<h2>Returns and replacements</h2><p>You can ask to return or replace a product within ${plural(esc(c.s.returnDays), "day")} of delivery. Open the order in the app and press <b>Return or replace</b>. The product must be unused, with its tags and packing. The shop collects it. After that you get your money back or a new one. The delivery fee is not refunded. Food and other products that the app shows as not returnable can only be reported as a problem.</p>`
    : "<p>Because most products are food and daily goods, we can't take back something that is in order because you changed your mind.</p>"}
<h2>How refunds are paid</h2>${ul(
    `We pay within ${plural(c.v("refundDays"), "working day")} after the refund is approved. Your bank may need extra time to show it.`,
    "If you paid by UPI, we send the money to the account you paid from, or another UPI ID that you confirm. If you paid in cash, add your UPI ID in the app, under the order or under Profile, so that we can send it.",
    "What you paid from your wallet goes back to your wallet.",
    c.s.onlineEnabled && "If you paid online, the money goes back through Razorpay to the card, account or UPI ID you used.",
    "The app shows the refund under your order.")}
<h2>Not satisfied?</h2><p>Contact our complaints officer:</p>${officer(c)}` },

  delivery: { title: "Delivery", body: (c) => `${ul(
    "We deliver in the areas you can choose in the app. Enter your pincode to see if we reach you and which shops do.",
    "The delivery fee, minimum order and expected time depend on your area. The app shows them before you order.",
    "The time is an estimate, not a promise. Weather, traffic or a busy shop can delay an order. The app shows each step.",
    "If the app offers delivery times, you can choose one. We do our best to arrive within it.",
    "Each shop delivers its own part, so an order from two shops can arrive in two deliveries.",
    c.s.deliveryCodeEnabled && "The app shows a 4-digit code for your order. Give it to the delivery person only when you have received your order.",
    "Make sure someone can receive the order and answer the phone. If nobody can be reached, the order goes back to the shop. The shop calls you and sends it again or cancels it.",
    "When a shop is closed you may still be able to order for a later time, when it is open.",
  )}<p>Is your order late or missing? Contact ${c.support}. See also <a href="/refunds">Cancellation and refunds</a>.</p>` },

  contact: { title: "Contact us", body: (c) => `
<h2>Help with an order or your account</h2><p>Phone: ${c.tel("supportPhone")}<br>Email: ${c.mail("supportEmail")}</p>
<h2>Complaints officer</h2>${officer(c)}
<h2>Our company</h2><p>${c.v("businessName")}<br>${c.v("businessAddress")}${c.s.businessGstin ? `<br>GSTIN: ${esc(c.s.businessGstin)}` : ""}</p>` },
};

export async function legalPage(key: string): Promise<string> {
  const { configured: maps } = await mapsStatus();
  const page = PAGES[key]!, s = await getSettings(), blanks = missing(s).length > 0;
  const blank = (k: string) => s[k] == null || s[k] === "", v = (k: string) => (blank(k) ? `<mark>[${esc(NEEDED[k])}]</mark>` : esc(s[k]));
  const mail = (k: string) => (blank(k) ? v(k) : `<a href="mailto:${esc(s[k])}">${esc(s[k])}</a>`), tel = (k: string) => (blank(k) ? v(k) : `<a href="tel:+91${esc(s[k])}">+91 ${esc(s[k])}</a>`);
  const date = new Date(Math.max(TEXT_CHANGED.getTime(), new Date(s.legalChangedAt ?? 0).getTime())).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "long", year: "numeric" });
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${page.title} - Sukoon Mart</title>${blanks ? '\n  <meta name="robots" content="noindex">' : ""}
  <link rel="icon" href="/logo.png">
  <link rel="stylesheet" href="/site/site.css">
</head>
<body>
  <main>
    <img src="/logo.png" alt="Sukoon Mart" width="120">
    ${blanks ? '<p class="draft">Draft: the marked details are still to be filled in.</p>' : ""}
    <h1>${page.title}</h1>
    <p class="muted">Last updated: ${date}</p>
    ${page.body({ s, v, mail, tel, support: `${mail("supportEmail")} or ${tel("supportPhone")}`, maps })}
    <nav aria-label="More pages">${Object.entries(PAGES).map(([k, p]) => `<a href="/${k}"${k === key ? ' aria-current="page"' : ""}>${p.title}</a>`).join("")}<a href="/delete-account">Delete account</a></nav>
  </main>
</body>
</html>`;
}
