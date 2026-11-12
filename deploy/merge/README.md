# Merge the fleets server (A) into the admin server (B)

B (admin.pulpitcabs.com, database `fleet_ops`) becomes the one ZeniaFleets platform. A (fleets.zeniafleets.com, database `zenia_fleets`) is merged into it.

**The rule:** nothing on B is changed or removed. `merge-a-into-b.js` only inserts rows from A that B does not have.
- Rows B already has are never touched. When A's copy differs, it is listed as a conflict for the owner to decide.
- A unique-key clash, such as the same email, is also listed as a conflict, never overwritten.

## Order

1. **Code on B first.** Deploy the current code to B and run its migrate chain, so every A table and column exists on B. The tool refuses to run otherwise (exit 2).
2. **Load A's dump into a scratch database on B,** for example `rh_a`. Stream the dump off A; A's disk is nearly full.
3. **Rehearse.** `MODE=dry` runs the whole merge inside a transaction and rolls it back. Read the report.
4. **Owner decisions.**
   - Conflicts and test rows: exclude them with `EXCLUDE="rider_users:5,6;drivers:392"`.
   - Which local fare is right. Fare tables are never merged; a fare change is a separate, explicit edit.
5. **Backup B,** then run `MODE=apply`. It commits only if every check passes.
6. **Documents.** Copy A's uploaded files (`/opt/zenia-fleets/api/uploads`) to B's uploads folder.
7. **Re-enter secrets on B.** Provider passwords are sealed per server and are never copied. Set `NOTIFY_SECRET_KEY` on B so future moves keep them readable.

```bash
SRC_DB=rh_a DST_DB=fleet_ops MODE=dry API_DIR=/path/to/api node merge-a-into-b.js
```

## Rules in the tool

- **B_WINS:** B is the live source for these, and nothing is added to them. Their checksums must match before and after.
  - Every fare table and vehicle types.
  - Coupons and promo issuance.
  - Website enquiries, bookings and their history.
  - Tenants, subscriptions, plans and entitlements.
  - Messaging providers and carousels.
- **SKIP:** these belong to the server that made them, so they are never copied.
  - The message outbox.
  - The notification catalogue, which B re-seeds from code.
  - One-time codes and login logs.
- **Everything else:** insert the rows B lacks.

## Proof printed at the end

- No B table lost a row.
- The B_WINS tables have the same checksum as before.
- Per table: the rows added, already there, in conflict and excluded. The full report is saved as JSON.

## Tested on 13 Oct 2026 with local test data

- Missing rows were added and excluded rows were skipped.
- A changed shared row was listed, not overwritten.
- A missing fare row was not added.
- The outbox was skipped.
- A duplicate email was listed, not inserted.
- A dry run left B unchanged.

A rehearsal on copies of the production databases is still waiting for the owner's go.
