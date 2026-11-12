# Stage 3: the rider and driver apps on ZeniaFleets

Mapped 26 Oct 2026 from the local app and backend code. Nothing live changed.

## The honest headline

Pulpit's two apps are not "a backend to repoint". They are a live ride-hailing service and a driver marketplace that ZeniaFleets does not have yet. The apps can only move once that engine exists on ZeniaFleets, built and tested. The old system also has serious live security holes (see the last section) that must not be carried across.

## What the apps actually do

### Rider app ("Pulpit") does
- Sign in by phone OTP (first login creates the account).
- Instant city ride: pick drop, see a price, book. The request goes to nearby drivers, a driver accepts, the car is tracked live on the map, start OTP, pay (Cashfree), rate.
- Outstation ride: customer posts a trip, drivers bid, customer picks a bid.
- Saved places, trip history, invoices, coupons, notifications, support chat.

### Driver app ("Pulpit Partner") does
- Sign in by phone OTP; one person can be an agent, a travel agency, a driver, or a driver-owner.
- Onboard with KYC: licence, Aadhaar, PAN, police verification; add vehicles with RC, insurance, permit, fitness, PUC; add bank accounts.
- Buy a subscription plan (per vehicle type) that unlocks posting and bidding.
- Post trips and post empty-return cabs; browse others' posts; bid and negotiate.
- Accept, assign, run the trip (start/end OTP, live location), rate.
- Take payment into a Pulpit-held account (escrow), release it, and withdraw earnings to a bank account (Cashfree payouts).

### What ZeniaFleets has today
- **Ready:** phone sign-in (for existing numbers), driver/vehicle/vendor masters, KYC documents, outstation fare quotes, website bookings, rider trip history and invoices, Razorpay payments, coupons, the message engine (SMS, WhatsApp, email).
- **Close, in the rental module:** a "push a duty to vendors, first to accept wins" flow with a proper lock, a vendor wallet with a real ledger, and bank-file payouts. This is the right pattern to grow the marketplace from.
- **Missing:** instant dispatch, live car tracking (no real-time server at all), bidding and negotiation, the escrow hold, API payouts to drivers, driver subscription plans, an agent identity, push notifications to phones, ratings.

## The plan, in phases

Each phase is built on ZeniaFleets, tested on the new server in test mode, and released so old app versions keep working until most people have updated. Effort is rough and assumes this is the main focus.

### Phase A, foundations (about 1 week)
- First-login account creation in phone sign-in (both apps expect it).
- A phone-push sender in the message engine (ZeniaFleets has none today).
- An "agent" identity (a broker with no vehicles of their own).
- One person holding several roles behind one phone number.
- A customerapi-shaped reply layer so the apps' expected responses match.

### Phase B, rider outstation + website (days, mostly done)
- Outstation quotes already match. Add the "customer posts, drivers bid" path once the marketplace core (Phase D) exists; until then outstation books to the desk like the website.
- Rider sign-in, profile, saved places, history, invoices, payments: wire the app to the existing ZeniaFleets endpoints.

### Phase C, instant city rides (2 to 3 weeks)
- A real-time server for dispatch and live tracking (the one piece ZeniaFleets has nothing for).
- Match a booking to nearby available drivers, offer one at a time, accept, live location, start OTP, complete.
- Server-decided fares (never the phone's figure, which is how the old app works today).

### Phase D, driver marketplace (3 to 4 weeks)
- Posting (city, rental, outstation) and cab posts, grown from the rental duty-push pattern.
- Bidding, counter-offers, negotiation, assignment.
- Subscription plans that gate posting and bidding, with server-verified payment.
- The payment hold (escrow) as a proper state machine with a real money ledger, not a mutable number. The design already exists in `pulpit-next/docs/MODULES.md`.
- API payouts to drivers (one provider, see the decisions).

### Phase E, data migration (1 to 2 weeks, overlaps the above)
- Follows the Stage 2 map: accounts, drivers, vehicles, bank details, posts, bids, plans, history, into ZeniaFleets as company 1, matched by phone.
- **Data problems to handle (already in the old data, not caused by us):**
  - Driver bank account numbers are mostly lost (stored as a maxed-out number): 48 of 70 are unusable. Drivers re-enter the account to be paid.
  - Payout statuses and beneficiary ids are corrupted; the payout history imports as read-only reference only.
  - The bids table is missing columns the old code expected, so escrow links in the old data are unreliable.

### Phase F, release (days, plus a watch period)
- Publish Pulpit-branded builds of both apps under the existing Play Store names, so current users get an update.
- Keep the old apps working on the old servers during the overlap, then force the update.
- Then retire the old customerapi, driverapi, admin and database box.

## Decisions only the owner can make
1. **One payment provider.** The apps use Cashfree (orders and payouts); the website and ZeniaFleets use Razorpay. The escrow needs a licensed split product (Razorpay Route or Cashfree Easy Split). Pick one for the whole platform.
2. **App code base.** Build the new apps from (a) the current Pulpit apps, (b) the ZeniaFleets two-app shells, or (c) the July "pulpit-next" rebuild. Recommended: the ZeniaFleets two apps, reusing the best screens, since they serve every company.
3. **Marketplace scope on day one.** The old system mixes a driver-to-driver marketplace (post and bid) with ordinary customer ride-hailing. Decide which goes live first.
4. **Cut-off date** after which old app versions must update.

## Serious live security holes found in the OLD system (act regardless of the move)

These are open today on the live customerapi and driver backend, on real customers and drivers. ZeniaFleets does not copy any of them, but they are live now.

1. **Account takeover.** Any customer or driver account can be signed into with OTP `1234`; the driver backend can mint a login token for any phone number with no OTP at all. For drivers, that token also reaches the payout routes.
2. **No login on the driver backend.** About 140 driver-backend addresses take "who you are" from the request, so one driver can edit, assign or delete another's trips, and get free subscriptions.
3. **Money can be forged.** The escrow and payout webhooks are unsigned; a forged message can mark a payment received or re-credit a wallet. A refund can be triggered on any order. Payouts deduct on "pending", have no lock, and can double-spend.
4. **Open "test" address cancels every trip in progress** and frees all drivers, with no login.
5. **Payment amounts come from the phone** on both apps, so a user can set their own fare.
6. **The payment secret is inside both app files**, extractable by anyone who downloads the app, and more secrets are committed in the code repositories.
7. **The live tracking channel has no security**, so anyone can read any driver's live location and phone, or spoof a driver's position.

What the owner can do now, without waiting for the move:
- Rotate the Cashfree and Razorpay keys that are in the apps and the code.
- Have the developer take the driver backend's token-replace and open test addresses offline.
These are the developer's to do on the live boxes; this session does not deploy to them.
