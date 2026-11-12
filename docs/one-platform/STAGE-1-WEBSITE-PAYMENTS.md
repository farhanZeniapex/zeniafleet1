# Stage 1: pulpitcabs.com bookings and payments on ZeniaFleets

**Goal:** pulpitcabs.com books and takes payment on the ZeniaFleets platform (api.pulpitcabs.com) instead of the old customerapi, with prices and coupons unchanged and nothing a customer's browser can tamper with.

**Status, 26 Oct 2026:**
- The server changes are built, tested and on the new server (test mode).
- The website change is ready on its own branch.
- Nothing live has changed.

## What today's website does (mapped 26 Oct)

- **Calls:** every booking call goes to customerapi: get_trip_fare, visitors_trip_fare, book_now, apply_coupon, createOrder, verify_payment. A "mirror" copies the steps to api.pulpitcabs.com. Content calls (FAQs, blogs, city pages) also use customerapi and stay there for now.
- **The amount** is worked out in the browser:
  - the cab total, minus the driver allowance on round trips (in the uncommitted SEO work);
  - minus the coupon;
  - then full payment, or a fixed 20%.
- **The old customerapi** creates the Razorpay order for whatever amount the browser sends.
- **Coupons:** the website reads any discount of 100 or less as a percentage. So PULPIT10, stored as a flat ₹10, gives customers 10% off with no limit, and any flat code of ₹100 or less is misread the same way.
- **Prices:** the live customerapi already prices from the ZeniaFleets rate cards. All mirrored bookings since 11 Sep show the same price on both systems (83 of 83); every difference is from the 2 to 11 Sep set-up.
- **Cabs offered:** in 7 bookings the customer chose a cab ZeniaFleets did not offer for that trip, mostly Hatch Back one-way, which the rate cards switch off. After the switch those cabs no longer show on one-way searches.
- **Rental:** 5 of 32 rental searches (6-hour packages) have no rate card on either system. The website shows its placeholder rates for them, as today.
- **Security:** a live Razorpay secret key is written into the old customerapi's source code. It should be rotated at the switch.

## Server changes (api/src, in place on the new server)

- **`routes/website.js`**
  - `book_now` saves the server's own total and GST for the chosen cab (from the quote in `quoted_fares`), not the browser's.
  - `createOrder`, in live mode, accepts the browser's amount only between the price with the coupon and the price without it (full or advance), and creates the Razorpay order for that amount.
    - For round trips the upper limit also allows a site build that still includes the driver allowance.
    - It refuses a lower amount ("The price was updated").
    - It refuses a cab this server never quoted ("Our team will call you").
    - It refuses a zero total.
    - A production server in mock mode refuses to confirm bookings; `RAZORPAY_ALLOW_MOCK=1` overrides it for staging.
  - `verify_payment` records what Razorpay took (`getPayment`: order match, status captured or authorized, amount). If Razorpay can't be reached it falls back to the amount the server put on the order, never the browser's figure.
  - `verify_payment` and `razorpay_webhook` share a MySQL named lock per enquiry, so the two arriving together create one booking.
  - `apply_coupon`:
    - the discount is worked out on the server's own total for the chosen cab;
    - a personal carousel code works only for the phone it was issued to;
    - at most 30 tries per 10 minutes per address.
  - The per-address limits are 30 searches per 10 minutes and 20 bookings per hour (they were 10 and 8), tunable with `WEBSITE_FARE_LIMIT` and `WEBSITE_BOOK_LIMIT`.
  - `createOrder` errors return their own message instead of a generic 500.
- **`services/fare-explain.js`** exports `parseSnapshot` and `cardFor`.
- **Tests:**
  - `node src/test-website-payment.js`: 17 checks, with Razorpay faked in-process. Passing locally and on the new server.
  - The related suites still pass: control-center 311, control-center-notify 270, route-guard 642, gov-reports 403, auth-resolver 24, phone-match 11.

## Website change (branch `zeniafleets-primary`, worktree `Desktop/pulpit-website-zf`)

**Uncommitted.** The main folder has the SEO colleague's uncommitted work on `seo-phase0`, and it was not touched. A copy of the change is in `deploy/one-platform/website-zeniafleets-primary.patch`; it applies cleanly on top of that work (checked with `git apply --check`).

- **`src/store/Cab/CabAction.js`:** the mirror runs only while `REACT_APP_BACKEND_URL` is customerapi, and `REACT_APP_FLEETS_MIRROR=off` stops it. The old switch only recognised "zeniafleets", so with api.pulpitcabs.com every search would have been sent twice, with two WhatsApp carousels.
- **`src/screens/BookCab/PaymentCard/index.js`:**
  - the coupon discount is taken as rupees, as the backend worked it out;
  - part-payment uses the cab's own advance % (20 when none);
  - the label shows that %.

## Go-live order (after the new-server switch)

1. **PULPIT10.** Create it on ZeniaFleets as **10% off** with the cap the owner chooses; today it has no cap. The website and the carousel links apply it automatically. Expired old codes (FIRST TRIP, PULPIT305, PULPIT102) are not recreated.
2. **Razorpay dashboard (owner).**
   - Add the webhook `https://api.pulpitcabs.com/website/razorpay_webhook`, event `payment.captured`.
   - Its secret must equal `RAZORPAY_WEBHOOK_SECRET` on the server.
3. **Website build.**
   - Merge `zeniafleets-primary` once the SEO work is committed. This includes the round-trip driver-allowance rule from that work.
   - Build with `REACT_APP_BACKEND_URL=https://api.pulpitcabs.com`.
4. **Server.** Set `RAZORPAY_MODE=live` and restart, at the same moment the new website build goes up.
5. **Deploy the website**, keeping the previous build for a one-minute rollback.
6. **Test (owner's go):** one small real booking and payment, then check the booking, the amount and the WhatsApp confirmation.
7. **Rotate the Razorpay key secret** in the dashboard and update `RAZORPAY_KEY_SECRET` on the server. The old customerapi has it written into its source.
8. **Watch** a day of bookings.

**Rollback:** redeploy the previous website build. customerapi keeps running until Stage 4.

## Known, not blocking

- **Old links:** estimate links minted by customerapi before the switch will not open on ZeniaFleets. The platform's own carousel links start working at the switch.
- **Success page:** it shows "paid" from the cab's advance %, so full-payment and coupon bookings show the wrong figure. Ads and GA report the cab total as the conversion value, not the amount paid. Both are website fixes for later.
- **Mixed text settings:** `promo_issuance` on the admin server uses a different collation from `coupon_code` (utf8mb4_0900_ai_ci vs utf8mb4_unicode_ci), so a direct join between them fails. The app does not join them; tidy it when convenient.
- **rider.pulpitcabs.com** moves to the platform once live Razorpay is on, then the old fleets server retires.
