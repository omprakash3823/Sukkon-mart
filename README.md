# Sukoon Mart

A multi-vendor quick-commerce MVP. Your own store is the first seller, other shops can join, and commission is worked out on every order.

| Part | Where | Built with |
|---|---|---|
| Sukoon Mart app (customers and vendors, one login) | `android/customer` | Kotlin, Jetpack Compose |
| Vendor screens, a library inside that app | `android/vendor` | Kotlin, Jetpack Compose |
| Customer website, also for iPhone | `backend/public/shop`, at `/` | plain ES modules, no build step |
| Admin app (the web panel in an app) | `android/admin` | Kotlin, WebView |
| Shared Android code (theme, components, API client, login) | `android/core` | Kotlin |
| API + admin panel | `backend` | Node 20, TypeScript, Express, PostgreSQL |

## Run it

### 1. Backend and admin panel

Needs Node 20.12+ and Docker.

```bash
cd backend
npm install
cp .env.example .env      # then set ADMIN_PASSWORD, OWNER_PHONE and OWNER_EMAIL
npm run db:up             # PostgreSQL in Docker, port 5544
npm run seed:demo         # optional: demo shops, products and areas
npm run dev               # website: http://localhost:4321/  admin: http://localhost:4321/admin/
```

Without `seed:demo` you start clean: `npm run dev` creates the tables, your admin login and your store. `ADMIN_PASSWORD` and `OWNER_PHONE` are only read the first time.

### 2. First-time setup in the admin panel

1. **Settings**: your UPI ID, global commission %, support mobile, and who keeps the cash on COD orders.
2. **Delivery areas**: nothing to add. A pincode opens by itself when a shop is near enough, with the delivery fee, minimum order and time from **Settings**. Add an area only to give a pincode other prices, or to switch it off.
3. **Vendors > your store > Edit**: your real store address, pincode and location. Distances are measured from here.
4. **Categories**, then add products in the app: choose **Vendor login**, then **Forgot password** with `OWNER_EMAIL` to set your password.

### 3. Android apps

Open `android/` in Android Studio, pick `customer` (the main app) or `admin`, and press Run. Or from a terminal:

```bash
cd android
./gradlew :customer:assembleDebug :admin:assembleDebug
# APKs: customer/build/outputs/apk/debug/ and admin/build/outputs/apk/debug/
```

The emulator works as is. For a **real phone**, put both devices on the same Wi-Fi and build with your computer's IP:

```bash
./gradlew :customer:assembleDebug -Psukoon.apiUrl=http://192.168.1.10:4321/
```

`sdk.dir` in `android/local.properties` must point at your Android SDK (Android Studio does this for you).

### Demo logins (after `seed:demo`)

| Who | Login |
|---|---|
| Admin | the username and password in `.env` |
| Your store (Vendor login) | `OWNER_EMAIL`: set a password with **Forgot password** |
| Demo vendor (Vendor login) | 9000000002, password `demo-vendor` |
| Customer | create an account; use pincode 110001 to see both shops |

Without a mail server (development only) the code is shown in the app and emails are printed in the server log.

## Accounts and email

- Customers and vendors sign up with name, mobile, email and password. A 6-digit code sent to the email confirms it. They log in with mobile or email.
- **Forgot password** emails a new code. Setting a new password signs out every other phone.
- A **welcome email** goes out when the account is created: how to order for customers, how to set up the shop for vendors. The texts are in `backend/src/services/emails.ts`.
- Codes work for 10 minutes and 5 guesses. An address gets at most 4 codes in 10 minutes and 15 a day.
- The mobile number is not checked, only the email. Accounts from before email login have no password: open **Customers > Login email** in the admin panel, add an email you have checked, and the person uses **Forgot password**.

Set up the mail server in the admin panel under **Email**: press **Test connection** until it says **Connected**, save, then press **Send test**. The password or key is stored in the database and never shown again. Until this is done, a live server cannot send codes, so nobody can sign up or reset a password.

Or set it on the server in `backend/.env` (the admin panel wins if both are set) and check it with `npm run mail:test -- you@example.com`:

| Mail server | Settings |
|---|---|
| Gmail | `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=587`, `SMTP_USER` = your address, `SMTP_PASS` = an [app password](https://myaccount.google.com/apppasswords), `MAIL_FROM` = your address |
| Any other SMTP server | the host, port, user and password from your provider, and `MAIL_FROM` |
| Brevo (needed on Render's free plan, which blocks SMTP) | `BREVO_API_KEY`, and `MAIL_FROM` = a sender you verified in Brevo |

## How orders and money work

- One checkout is one `order`, split into one `vendor_order` per shop. Each shop accepts, packs and delivers its own part.
- The app sends only product ids and quantities. The server sets prices, checks stock and rejects the order if the total the customer saw is out of date.
- Stock is taken when the order is placed and returned if it is cancelled. Two customers cannot buy the last item.
- **Commission** = shop's item total x rate, plus GST if you are registered. The vendor's own rate is used if set, otherwise the global one. The rate is frozen on the order, so later changes never alter past orders. Your store is set to 0%.
- The **delivery fee** belongs to you, is not commissioned, and is shared across the shops in an order by value.
- Money is booked when an order is **delivered**, into two append-only tables: `vendor_ledger` and `platform_ledger`. A refund adds reversing entries; nothing is edited.
- **COD**: by default the shop delivers and keeps the cash, so it owes you commission + delivery fee. If you collect the cash, change it in Settings and you owe the shop its earning. Record payments either way with **Settle**.
- **UPI**: the customer pays your UPI ID, enters the UTR and can add a screenshot. The shop sees the order only after you approve the payment. A UTR cannot be used twice. Unpaid orders are cancelled after 30 minutes (changeable) and the stock is released.
- Cancelling a paid order puts it in **Refunds**. You send the money yourself, then record the reference.

Order states: `awaiting_payment > placed > accepted > packed > out_for_delivery > delivered`, or `cancelled` / `refunded`.

## Staff logins

- Under **Staff** in the admin panel an owner gives each person their own login. **Orders** can handle orders, products and categories. **Accounts** can handle payments, refunds, vendor settlements and GST. **Owner** can do everything. A new person must choose their own password at the first login.
- What each role may use is one list in `services/staff.ts`. A route that is not on it is for owners only.
- **Change record** shows who changed what, with the old and new values. It cannot be edited or deleted, and passwords and keys are never written to it.
- Switch a login off when someone leaves; it is signed out at once. At least one owner always stays.
- **An owner who forgot the password**: another owner can set a new one. Otherwise run `DATABASE_URL=... npm run admin:password -- admin` in `backend/`.

## Deleting an account

- Customers use **Profile > Delete account**, shops **My shop > Delete account**, and both need the password. Without the app, `https://<your server>/delete-account` does the same with a code by email: give this link to Google Play. An owner can also do it under **Customers** for someone who asks.
- It is refused while an order is open, a refund is due, or a shop's balance is not zero.
- Name, mobile, email, password, addresses, payment screenshots and the delivery details on past orders are removed. Bills keep what is printed on them, and money records stay. If a bill is still missing a tax detail, the order keeps the name and address for it until the bill is made.
- Database backups made before the deletion still contain the details, so do not keep them longer than you need.

## Legal pages

- The server shows `/privacy`, `/terms`, `/refunds`, `/delivery` and `/contact`. The app links to them at sign-up, under **Profile** and under **My shop**.
- Fill in the blanks under **Settings > Legal pages**. Until then the blanks are marked, the page says *Draft* and search engines are asked to skip it.
- The text is in `services/legal.ts` and describes what the app does today. Payment times and the delivery code follow Settings by themselves. When you collect or share something new (SMS, a payment gateway, analytics), change the text and its date.
- It is a careful draft, not legal advice: have a lawyer check it.

## Notifications and late orders

- **Set up**: open **Notification setup** in the admin panel and follow the steps there. You need a free Firebase project and two files from it. The app gets the project from the server, so it does not have to be built again. Then press **Send test**.
- **The shop** gets a ringing notification for each new order, and a normal one when the customer or you cancel or change it. **The customer** hears about every step, payment checks, removed items and refunds. Logging out stops them on that phone.
- They are saved together with the order change (`notifications` table), sent right after, and tried again for 15 minutes if Firebase does not answer.
- **An order nobody accepts**: the shop is rung again every 5 minutes. The first time, the owner of your own store is notified too, and the order shows under **Orders > Late**. After 30 minutes it is cancelled, the stock returns and a UPI payment goes to **Refunds**. Change or switch off both times in **Settings**. The time starts when the shop can see the order, so for UPI after you approve the payment.
- A reminder always comes before a cancellation. The checks run on the server once a minute, so on a free server that sleeps they are late. Use a server that stays awake before you rely on them.

- **You** are told about a new shop to check and a UPI payment to check: in the app as the owner of your own store, by email to the address in **Settings > alert email**, and with a sound in the open admin panel.
- **Shops** also hear when you approve, reject or pause them, and when a product runs low or sells out.
- Everything sent in the last 30 days can be read behind the bell in the app and on the website, also without Firebase.
- **Messages** in the admin panel sends an offer to all customers, or only to some pincodes. Customers can switch offers off under Profile.

## Website and iPhone

- Your server's own address opens the shop for customers: browsing, cart, payment, orders, returns, wallet and profile. Shops and delivery people use the Android app.
- On an iPhone: open it in Safari, press **Share**, then **Add to Home Screen**. It then opens like an app. It sends no push notifications; news is behind the bell. A native iPhone app needs a Mac with Xcode and an Apple developer account.
- Its Hindi comes from the app's `Hindi.kt`. Run `npm run hindi` in `backend/` after changing that file; a test fails if you forget.

## Deliveries that fail

- **Could not deliver** (delivery person or shop) or **Not delivered** (admin) brings the order back to the shop as packed, with the reason. The shop sends it again or cancels it; cancelling returns the stock and refunds a paid order.
- The order already has a bill then, so single items can no longer be removed.

## Refunds, payouts and delivery pay

- A customer who paid in cash or by UPI adds a **UPI ID for refunds** under Profile or on the order. You see it under **Refunds**.
- Shops can add a **bank account** besides their UPI ID. You see it when you press **Settle**. You still send the money yourself.
- **Delivery people** can earn a fixed amount per delivery. The shop sets it for its own people, you for yours, and whoever pays writes it down. The person sees it under **Earnings**.

## Wallet and invitations

- Off until you set the rewards in **Settings**. A customer shares their code; when the friend's first order is delivered, both get their reward in the wallet.
- The wallet pays at most the share of the goods set in Settings. Sukoon Mart pays that part, so the shop earns the same. Refunds put it back in the wallet. It cannot be paid out.
- You can add or take away money for one person under **Customers**.

## Where the delivery person is

- A delivery person can turn on **Show customers where I am**. The customer then sees them on a small map on the order while it is on the way. Only the last place is kept, and it is deleted afterwards.
- It keeps working while they use Google Maps, with a notification. Google Play therefore asks you to fill in the **foreground service (location)** declaration in the Play Console, with a short video.
- The map pictures come from OpenStreetMap's free server, which is only for modest use. With many orders, use a paid map provider: change the address in `core/ui/RiderMap.kt`, `public/shop/account.js` and `app.ts`.

## Orders for a closed shop

- With delivery times set up, customers can order from a shop with opening hours while it is closed, for a time when it is open. The shop's time to accept starts when it opens.

## Delivery code

- Turn it on in **Settings** once all shops have app 0.8.0 or newer; older apps cannot enter a code. It applies to orders sent out after that.
- When a shop sends an order out, the customer gets a 4-digit code in the app and in the notification. The shop must enter it to mark the order delivered. Each shop in an order has its own code, and the shop's app is never sent it.
- After 5 wrong codes the shop cannot finish the order. You see the code under **Orders**, and can mark the order delivered without it; the order's history says so.

## Shop features

- **Sizes and colours**: each size or colour is its own product with its own price and stock. In the app: open a product, then **Add another size or colour**. Customers see them together on one page.
- **Coupons** (admin): Sukoon Mart pays the discount. The shop's bill, commission and earnings stay the same.
- **Delivery times** (admin): customers choose one for today, tomorrow or the day after. Without any, everything comes as soon as possible. The shop must still accept in time.
- **Delivery people**: a shop adds its own in the app (My shop), you add yours in the admin panel. The person needs a customer account first; then **My deliveries** appears in their app. Cash on delivery is counted until it is marked as received.
- **Offers nearby** (`services/offers.ts`): a delivery person goes online in the app. When a shop accepts an order, everyone online within 5 km of it is asked, and the first to accept brings it. The pickup code only shows within 200 m of the shop. Both numbers are under Settings. The shop needs a place on the map (Vendors > location). For a phone without GPS the owner presses **Allow without location** on the order; **History** shows who did what.
- **Returns**: off until you set the days in **Settings**. Untick "can be returned" for a category such as food. The shop approves and collects; only the admin can decline or refund.
- **Reviews**: only after delivery. The admin can hide one.
- **Banners** (admin), **WhatsApp support** (number in Settings), **wish list** and **"tell me when it is back"** (needs Firebase for the message).
- **Excel upload** (app, Products): `.xlsx` or `.csv`, checked before anything is saved. The category names must exist already.
- **Photos in the Excel file** (`services/photos.ts`): a picture pasted on the product's row, or a link in the **Photo** column. Links are downloaded after the upload, and the shop gets a message when they are done. A shared Google Drive photo must be open to anyone with the link. Links into the server's own network are refused. The same file again does not fetch the same photos again. Up to 25 MB a file and 5 MB a photo; behind nginx set `client_max_body_size 26m`.
- **Buying price and profit** (`services/profit.ts`): **Buying price** in the app, the admin panel or the Excel file (also as **Rate**). It is frozen on each sale and never sent to customers; you do not see it for other shops. **Profit** in the admin panel shows your own store, without delivery, coupons, wallet and GST.
- **Limit per customer**: how many of a product one customer may order in one day, over all orders of that day. Cancelled orders do not count.

## Online payment, SMS codes and cash limits

- **Online payment**: enter your Razorpay keys under **Payment, SMS & maps**. The customer pays on Razorpay's page in the browser. The server asks Razorpay itself whether the money came, so a faked message changes nothing; the webhook only makes it faster. An order paid after it was cancelled goes to **Refunds**, where **Refund online** sends the money back.
- **SMS codes**: enter your MSG91 key and template there, send a test, then choose in **Settings** who must confirm a mobile number. Needs DLT registration.
- **Google Maps** (optional): the live map shows the road and the arrival time in today's traffic. Two keys: one for the server (Routes API), entered on the same page, and one for the app (Maps SDK for Android, restricted to `com.sukoonmart.customer` and the SHA-1 of your signing key), as `sukoon.mapsKey=...` in `android/local.properties` or with `-Psukoon.mapsKey=...`. Without the app's key the app uses OpenStreetMap and a straight line, because Google does not allow its routes on other maps.
- **Cash orders**: a customer may have 3 open ones at first (**Settings**). You can also set a highest amount, or stop cash orders for one person under **Customers**.

## App versions, crashes and language

- After each release, enter its version code in **Settings** as the version on Google Play: older apps show a note. Only raise the *oldest version that may still be used* when an old app really no longer works; those apps are blocked until they are updated.
- **App crashes** lists each crash once with a count. Traces of a release build are shortened by R8; use the `mapping.txt` saved with that build to read them.
- The app is in English and Hindi. The texts stay English in the code and `core/ui/Hindi.kt` has the translations; a text that is missing there simply shows in English. Push notifications, emails, bills and the admin panel are in English; the list behind the bell is translated.

## Food, shop hours and problems

- Tick **Food or drink** on a category under **Categories**: shops then need an FSSAI number to add or change products in it, and customers see it. Check the ticks once after installing this version; they were guessed from the names. **Vendors** warns about shops that sell food without a number.
- Products can have the maker, country of origin, best before, veg/non-veg and a use-by date. After the use-by date nobody can buy the product.
- Shops can set opening hours in the app (My shop). They then open and close by themselves; the switch still closes them at any time.
- Customers report a problem on the order, with a photo. The shop sees it, and you answer it under **Problems**. A refund is made on the order as before.

## How far shops deliver

- **Your store** delivers by distance like every other shop: up to the kilometres in **Settings** (10 at first, empty for no limit) from its place under **Vendors**, also in areas you added yourself.
- **The same product in several shops** (same name, size, colour and brand) is shown once in lists, from the nearest shop that is open and has it. A shop's own page still shows everything it sells.
- **GST and states**: Without a regular GSTIN the law keeps any shop inside its own state, so set your store's real address.
- **Other shops** choose a distance up to the limit in **Settings** (10 km at first), measured in a straight line from the shop's location. Until a shop has a location, the middle of its pincode is used.
- The customer's exact location is used when the app has it, otherwise the middle of their pincode. The middle of all 19,312 pincodes comes from government data in `backend/data`. The order itself is checked again on the server.
- **Further than the limit**: the shop applies in the app (My shop > Delivery distance). Under **Long distance** you approve it with a monthly charge, or 0 for free. A charge starts only after the shop agrees to it.
- The charge, plus GST if you are registered, is taken from the shop's balance that day and then every month. It goes on the monthly commission bill. It ends when the shop or you stop it, or when you suspend the shop; months that have started are not returned.

## GST and bills

Prices include GST, so bills never change what the customer pays. A bill is made when an order goes **out for delivery** and is never edited; cancelling or refunding after that adds a **credit note**.

- **Two sellers, two bills**: the shop bills the goods, you bill the delivery fee. Both are in one PDF for the customer and admin. The vendor gets only their own.
- **CGST + SGST or IGST** depends on the shop's state (from its GSTIN) and the state of the delivery pincode. Pincodes are matched to states automatically; where two states share a prefix, the admin chooses.
- **Set up**: your store's GSTIN in **Vendors > Edit**, your business details and the GST rate on delivery in **Settings**, then an HSN code and rate on every product. A missing detail never stops a delivery: the bill waits, and **Orders > Bill PDF** says what is missing.
- **New shops** need a GSTIN, or a GST enrolment number if not registered, before approval. Only the admin can change these afterwards. The GSTIN check covers state, pattern and check digit; look up its status on the GST portal yourself.
- **Numbers** run without gaps per shop and financial year: `S12-2627-1` (shop), `C12-...` (its credit notes), `D-...` and `DC-...` (delivery).
- Orders placed before this feature was installed get no bill.

- **Business buyers** can add their GSTIN and business name in the cart. Goods are taxed by where they are delivered, the delivery fee by the state of the buyer's GSTIN.
- **Commission**: once your GSTIN is in Settings, GST (18% by default) is taken from the shop on top of the commission. It is frozen per order and left out for your own store. After each month ends, every shop gets one tax invoice (`M-...`), and one credit note (`MC-...`) for commission returned on refunds.
- **Refunds** after delivery can cover some items, all of them, and the delivery fee, in several steps. Each step makes a credit note and reverses its share of commission, GST and TCS.
- **TCS** is off until you choose it in Settings; it needs its own GST registration. It applies to taxed goods of other shops with a GSTIN. Sales by unregistered shops are listed for GSTR-8 with no TCS. Sales delivered while TCS is off are not recorded for GSTR-8.
- **GST reports** in the admin panel show a month and export CSV files: all bills, an HSN summary and GSTR-8. They warn about dispatched orders without a bill.

- **Removing an item before dispatch**: the shop (Orders > Something not available?) or the admin takes it out. The delivery fee stays the same. A COD customer pays less; for UPI the difference goes to Refunds.
- **Portal files**: GST reports also makes GSTR-1 and GSTR-3B JSON (one GSTIN at a time) and GSTR-8 JSON. For GSTR-3B you type in the GST credit on purchases from GSTR-2B; file GSTR-1 first, because the portal takes the sales figures from it and locks them. Reverse charge, interest and late fees are added on the portal. You upload them on the GST portal, check them and sign there. Items at 0% are put under "exempted".
- **E-invoices**: turn this on in Settings (your GSTIN) or Vendors > Edit (a shop) once turnover is above the government limit. Bills and credit notes to business buyers then wait under GST reports: download the file, upload it on the e-invoice portal, and bring the result back. The IRN and QR code then print on the bill. The code is matched to the bill, but its government signature is not checked.
- **Cess**: none is charged. GST compensation cess was set to nil for most goods on 22 September 2025 and for tobacco and pan masala on 1 February 2026.

Not covered yet: sending returns or e-invoices to the portals without a manual upload (this needs an account with a GST Suvidha Provider), and GST on the printed retail price, which applies to tobacco and pan masala. Have a CA check the first bills, files and reports.

## Project structure

```
backend/
  migrations/          SQL, applied in order at startup
  src/routes/          customer.ts, vendor.ts, admin.ts: validation and HTTP only
  src/services/        orders.ts (orders, stock, commission, ledgers), invoices.ts (GST bills, TCS), invoicePdf.ts, gstReports.ts, gstFiling.ts (portal files, e-invoices), push.ts (notifications), gateway.ts (Razorpay), phone.ts (SMS codes, cash limits), complaints.ts, crashes.ts, photos.ts (photos from Excel), profit.ts, catalog, products, auth, storage, mailer, emails
  src/lib/             money and HTTP helpers
  public/admin/        admin panel (plain ES modules, no build step)
  public/shop/         customer website: app.js (pages), shop.js (buying), account.js, lib.js
  test/                integration tests against a real database
android/
  core/                net/ (API + models), data/ (session, loaders, location), ui/ (theme, components, login)
  customer/            the app: customer side, plus the User/Vendor login choice. Store.kt (cart, location), ViewModels.kt, screens/
  vendor/              vendor side (library): Orders, Products, Earnings, Shop
  admin/               opens the web admin panel full screen
```

All money is stored as whole paise and all rates as basis points (1000 = 10%), so there are no rounding surprises.

Run the backend tests with `npm test` in `backend/`. They create and drop their own `sukoon_test` databases.

## Host it free (for testing)

Render runs the server and Neon keeps the database, both on their free plans.

1. [Neon](https://neon.com): create a project in Singapore and copy its **connection string**.
2. [Render](https://dashboard.render.com/blueprints): **New > Blueprint**, choose this repository, and fill in `DATABASE_URL` (from Neon), `ADMIN_PASSWORD`, `OWNER_PHONE` and `OWNER_EMAIL`. After it starts, set up **Email** in the admin panel with Brevo (see [Accounts and email](#accounts-and-email)).
3. The admin panel is at `https://<your-service>.onrender.com/admin/`. Build the apps with `-Psukoon.apiUrl=https://<your-service>.onrender.com/`.

The free server sleeps after 15 quiet minutes and then takes about a minute to wake.

## Before you go live

1. **Email**: send from your own domain with SPF and DKIM set up at your mail provider, so codes don't land in spam.
2. **Hosting**: see "Host it free" below, or run the backend behind HTTPS (`npm run build && npm start`), set `TRUST_PROXY=1` behind nginx, and use a strong `ADMIN_PASSWORD`. Release builds of the apps only talk to `https://`.
3. **Backups** of PostgreSQL (photos are stored in it too).
4. **Play Store**: a signing key, and the links `https://<your server>/privacy` and `/delete-account`, which Google asks for. Fill in the blanks of the legal pages first (see below).
5. Replace the demo product pictures (Noto emoji art).

## Where future features plug in

- **Automatic payouts** to shops and delivery people: needs a payout provider. The bank details are in `vendors.bank_*`, and `services/riders.ts` and the ledgers hold what is owed.
- **More notifications**: call `notify()` from `services/push.ts` inside the transaction that makes the change.
- **More servers**: move images to S3/R2 in `services/storage.ts` and rate limits to a shared store.
