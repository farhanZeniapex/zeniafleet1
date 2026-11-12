import React, { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { portal, website, inr, TRIP_TYPES } from "../api.js";
import { useSession } from "../App.jsx";

/* Rental packages the website prices (hours → included km). */
const RENTAL_PACKAGES = [
  { hours: 4, km: 40, label: "4 hr · 40 km" },
  { hours: 8, km: 80, label: "8 hr · 80 km" },
  { hours: 12, km: 120, label: "12 hr · 120 km" },
];

const priceOf = (v) => Number(v.displayPrice ?? v.total ?? v.price ?? v.grand_total ?? 0);
const isUrl = (s) => typeof s === "string" && /^https?:\/\//.test(s);

/* Match a deep-link ?cab=hatchback|sedan|suv to whatever the fare API named the
   vehicle (model names vary — Swift, Dzire, Innova …). Used to pre-select the
   card the customer tapped in the WhatsApp cab carousel. */
const CAB_ALIASES = {
  hatchback: ["hatch", "wagon", "alto", "swift", "celerio", "i10", "i20", "santro"],
  sedan: ["sedan", "dzire", "etios", "aspire", "xcent", "amaze", "tigor", "verna"],
  suv: ["suv", "innova", "crysta", "ertiga", "xylo", "marazzo", "carens", "triber", "muv"],
};
function matchCab(vehicles, cab) {
  const key = String(cab || "").toLowerCase().replace(/[^a-z]/g, "");
  if (!key) return null;
  const aliases = CAB_ALIASES[key] || [key];
  return vehicles.find((v) => {
    const n = String(v.name || v.vehicle_name || "").toLowerCase();
    return n.includes(key) || aliases.some((a) => n.includes(a));
  }) || null;
}

function Field({ label, hint, children }) {
  return (
    <div className="field">
      <label>{label}</label>
      {children}
      {hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
}

export default function Book() {
  const { me } = useSession();
  const nav = useNavigate();
  const [sp] = useSearchParams();

  const today = new Date().toISOString().slice(0, 10);
  const nextHour = `${String((new Date().getHours() + 1) % 24).padStart(2, "0")}:00`;

  // Deep-link prefill (from the WhatsApp cab carousel / any pulpitcabs.com link):
  //   ?cab=hatchback|sedan|suv  ?pickup= ?drop= ?city= ?dropcity= ?date=YYYY-MM-DD ?time=HH:MM ?type=1|2|3
  const cabParam = sp.get("cab") || "";
  const validType = [1, 2, 3].includes(Number(sp.get("type"))) ? Number(sp.get("type")) : 1;

  const [f, setF] = useState({
    trip_type: validType,
    round_trip: 0,
    pickup: sp.get("pickup") || "",
    drop: sp.get("drop") || "",
    pickup_city: sp.get("city") || "",
    drop_city: sp.get("dropcity") || "",
    trip_date: sp.get("date") || today,
    trip_time: sp.get("time") || nextHour,
    return_date: "",
    package_hours: 8,
  });
  const up = (k, v) => setF((s) => ({ ...s, [k]: v }));

  const [phase, setPhase] = useState("form"); // form | quote | done
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const [quote, setQuote] = useState(null); // { vehicles, visitorEntryId, web_trip_unique_id, distance }
  const [picked, setPicked] = useState(null);
  const [offers, setOffers] = useState([]);
  const [credit, setCredit] = useState(0);
  const [coupon, setCoupon] = useState(null); // { code, discount }
  const [useCredit, setUseCredit] = useState(false);
  const [couponInput, setCouponInput] = useState("");

  useEffect(() => {
    portal("/coupons").then((d) => setOffers(d.offers || [])).catch(() => {});
    portal("/credits").then((d) => setCredit(Number(d.balance || 0))).catch(() => {});
  }, []);

  // Arriving from a cab-carousel deep link with a route already chosen → jump
  // straight to the live quote (cab pre-selected), so the customer lands on
  // exactly the ride they tapped in WhatsApp instead of re-typing it.
  const autoRan = useRef(false);
  useEffect(() => {
    if (autoRan.current) return;
    const enough = f.pickup && (f.trip_type === 2 || f.drop);
    if (enough) { autoRan.current = true; getFares(); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const isRental = f.trip_type === 2;
  const isOut = f.trip_type === 3;

  async function getFares(e) {
    e?.preventDefault();
    setErr(""); setBusy(true);
    try {
      const body = {
        trip_type: f.trip_type,
        round_trip: isOut ? f.round_trip : 0,
        pickup: f.pickup,
        drop: isRental ? f.pickup : f.drop,
        pickup_city: f.pickup_city,
        drop_city: isRental ? f.pickup_city : (f.drop_city || f.pickup_city),
        trip_date: f.trip_date,
        trip_time: f.trip_time,
        return_date: isOut && f.round_trip ? f.return_date : undefined,
        return_time: isOut && f.round_trip ? f.trip_time : undefined,
        package_type_in_hours: isRental ? String(f.package_hours) : undefined,
        phone_number: me?.mobile_number,
        ip_address: "rider-portal",
      };
      const j = await website("/get_trip_fare", body);
      const data = j.data;
      const vehicles = Array.isArray(data) ? data : [];
      if (!vehicles.length) {
        throw new Error(data?.message || "No cabs available for this route. Try different cities.");
      }
      setQuote({
        vehicles,
        visitorEntryId: j.visitorEntryId,
        web_trip_unique_id: j.web_trip_unique_id,
        distance: j.distance,
      });
      setPicked(matchCab(vehicles, cabParam) || vehicles[0]);
      setCoupon(null); setUseCredit(false); setCouponInput("");
      setPhase("quote");
    } catch (e2) { setErr(e2.message); } finally { setBusy(false); }
  }

  // running total = picked price − coupon − (credit reserved)
  const base = picked ? priceOf(picked) : 0;
  const afterCoupon = Math.max(0, base - (coupon?.discount || 0));
  const creditApplied = useCredit ? Math.min(credit, afterCoupon) : 0;
  const payable = Math.max(0, afterCoupon - creditApplied);

  async function applyCoupon(code, coupon_for) {
    if (!code || !quote) return;
    setErr("");
    try {
      const j = await website("/apply_coupon", {
        visitorEntryId: quote.visitorEntryId,
        coupon_for: coupon_for ?? "",
        code,
        grand_total: base,
      });
      setCoupon({ code, discount: Number(j.discount || (base - (j.grand_total_new ?? base))) });
    } catch (e2) { setErr(e2.message); }
  }

  async function confirm() {
    if (!picked || !quote) return;
    setErr(""); setBusy(true);
    try {
      // reserve credit server-side first so the ledger + booking agree
      let finalTotal = afterCoupon;
      if (useCredit && creditApplied > 0) {
        const r = await portal("/apply_credit", {
          method: "POST",
          body: { visitorEntryId: quote.visitorEntryId, grand_total: afterCoupon },
        });
        finalTotal = Number(r.grand_total_new ?? afterCoupon);
      }
      await website("/book_now", {
        visitorEntryId: quote.visitorEntryId,
        web_trip_unique_id: quote.web_trip_unique_id,
        vehicle_id: picked.vehicle_id,
        grand_total: finalTotal,
        estimate_fare: priceOf(picked),
        GST: picked.gst_percentage ?? picked.gst ?? 0,
        GSTCalculate: picked.gst ?? 0,
        KM: quote.distance ?? picked.km ?? 0,
        advance_booking: false,
        advance_booking_amount: 0,
      });
      setPhase("done");
    } catch (e2) { setErr(e2.message); } finally { setBusy(false); }
  }

  if (phase === "done") {
    return (
      <div className="rise" style={{ maxWidth: 520, margin: "40px auto", textAlign: "center" }}>
        <div className="card" style={{ padding: 32 }}>
          <div style={{ fontSize: 46 }}>✅</div>
          <div className="h1" style={{ marginTop: 8 }}>Booking placed</div>
          <p className="sub" style={{ margin: "8px 0 20px" }}>
            Our team will confirm your {picked?.name} and share driver details shortly. You'll also get a confirmation on {me?.mobile_number}.
          </p>
          <div className="grid grid--2">
            <button className="btn btn--ghost" onClick={() => { setPhase("form"); setQuote(null); setPicked(null); }}>Book another</button>
            <button className="btn btn--primary" onClick={() => nav("/trips")}>View my trips</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 640, margin: "0 auto" }}>
      <div className="rise" style={{ margin: "20px 0 14px" }}>
        <div className="h1">Book a cab</div>
        <div className="sub">Live Pulpit Cabs fares — the same rates as pulpitcabs.com.</div>
      </div>

      {err ? <div className="note note--bad">{err}</div> : null}

      {phase === "form" && (
        <form className="card rise-1" onSubmit={getFares}>
          <div className="seg seg--wide" style={{ marginBottom: 14 }}>
            {TRIP_TYPES.map((t) => (
              <button type="button" key={t.id} className={f.trip_type === t.id ? "on" : ""} onClick={() => up("trip_type", t.id)}>
                {t.label}
              </button>
            ))}
          </div>

          <Field label="Pickup address" hint="Street / area / landmark">
            <input required value={f.pickup} onChange={(e) => up("pickup", e.target.value)} placeholder="e.g. PDPU Road, Gandhinagar" />
          </Field>
          <Field label="Pickup city">
            <input required value={f.pickup_city} onChange={(e) => up("pickup_city", e.target.value)} placeholder="e.g. Gandhinagar" />
          </Field>

          {!isRental && (
            <>
              <Field label="Drop address">
                <input required value={f.drop} onChange={(e) => up("drop", e.target.value)} placeholder="Where to?" />
              </Field>
              {isOut && (
                <Field label="Drop city">
                  <input value={f.drop_city} onChange={(e) => up("drop_city", e.target.value)} placeholder="Destination city" />
                </Field>
              )}
            </>
          )}

          {isRental && (
            <Field label="Package">
              <div className="seg seg--wide">
                {RENTAL_PACKAGES.map((p) => (
                  <button type="button" key={p.hours} className={f.package_hours === p.hours ? "on" : ""} onClick={() => up("package_hours", p.hours)}>
                    {p.label}
                  </button>
                ))}
              </div>
            </Field>
          )}

          <div className="grid grid--2">
            <Field label="Date"><input type="date" required min={today} value={f.trip_date} onChange={(e) => up("trip_date", e.target.value)} /></Field>
            <Field label="Pickup time"><input type="time" required value={f.trip_time} onChange={(e) => up("trip_time", e.target.value)} /></Field>
          </div>

          {isOut && (
            <label className="switch" style={{ margin: "4px 0 12px", display: "flex", gap: 10, alignItems: "center" }}>
              <input type="checkbox" checked={!!f.round_trip} onChange={(e) => up("round_trip", e.target.checked ? 1 : 0)} />
              <span>Round trip</span>
            </label>
          )}
          {isOut && f.round_trip ? (
            <Field label="Return date"><input type="date" required min={f.trip_date} value={f.return_date} onChange={(e) => up("return_date", e.target.value)} /></Field>
          ) : null}

          <button className="btn btn--primary btn--wide" disabled={busy}>{busy ? <span className="spin" /> : "See fares →"}</button>
        </form>
      )}

      {phase === "quote" && quote && (
        <>
          <div className="card rise-1" style={{ marginBottom: 14 }}>
            <div className="spread">
              <div className="sub">{f.pickup_city || f.pickup} {!isRental ? `→ ${f.drop_city || f.drop}` : `· ${f.package_hours} hr`}</div>
              <button className="btn btn--ghost btn--sm" onClick={() => setPhase("form")}>Edit</button>
            </div>
            {quote.distance ? <div className="sub" style={{ marginTop: 4 }}>Approx. {quote.distance} km</div> : null}
          </div>

          <div className="h2" style={{ marginBottom: 8 }}>Choose your cab</div>
          <div className="grid" style={{ gap: 10, marginBottom: 16 }}>
            {quote.vehicles.map((v) => (
              <div
                key={v.vehicle_id}
                className={`card card--tap veh ${picked?.vehicle_id === v.vehicle_id ? "veh--on" : ""}`}
                onClick={() => setPicked(v)}
                style={picked?.vehicle_id === v.vehicle_id ? { borderColor: "var(--teal)", boxShadow: "0 0 0 2px var(--teal)" } : {}}
              >
                <div className="spread">
                  <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
                    <div style={{ fontSize: 26 }}>{isUrl(v.image) ? <img src={v.image} alt="" style={{ height: 34 }} /> : "🚗"}</div>
                    <div>
                      <div style={{ fontWeight: 700 }}>{v.name}</div>
                      <div className="sub">{v.seat_capacity ? `${v.seat_capacity} seats` : ""}{v.info ? ` · ${v.info}` : ""}</div>
                    </div>
                  </div>
                  <div style={{ fontWeight: 800, fontSize: 17, color: "var(--teal)" }}>{inr(priceOf(v))}</div>
                </div>
              </div>
            ))}
          </div>

          {/* offers */}
          {offers.length > 0 && (
            <div style={{ marginBottom: 14 }}>
              <div className="h2" style={{ marginBottom: 8 }}>Offers</div>
              <div className="chips">
                {offers.map((o) => (
                  <button
                    key={o.code}
                    className={`chip ${coupon?.code === o.code ? "chip--good" : "chip--pick"}`}
                    onClick={() => applyCoupon(o.code, o.coupon_for)}
                    title={o.description || ""}
                  >
                    {coupon?.code === o.code ? "✓ " : "🏷️ "}{o.code}{o.discount ? ` · ${inr(o.discount)} off` : ""}
                  </button>
                ))}
              </div>
              <div className="pill-row" style={{ marginTop: 8 }}>
                <input value={couponInput} onChange={(e) => setCouponInput(e.target.value.toUpperCase())} placeholder="Have a code?"
                  style={{ flex: 1, padding: "9px 12px", borderRadius: 10, border: "1.5px solid var(--line)", background: "var(--bg)", color: "var(--ink)", fontFamily: "inherit" }} />
                <button className="btn btn--ghost btn--sm" onClick={() => applyCoupon(couponInput, (offers.find((o) => o.code === couponInput)?.coupon_for) ?? "")}>Apply</button>
              </div>
            </div>
          )}

          {/* credit */}
          {credit > 0 && (
            <label className="card" style={{ marginBottom: 14, display: "flex", gap: 10, alignItems: "center", cursor: "pointer", borderColor: useCredit ? "var(--orange)" : undefined }}>
              <input type="checkbox" checked={useCredit} onChange={(e) => setUseCredit(e.target.checked)} />
              <span style={{ fontWeight: 600 }}>🎁 Use my Pulpit credit</span>
              <span style={{ marginLeft: "auto", fontWeight: 700, color: "var(--orange)" }}>{inr(credit)} available</span>
            </label>
          )}

          {/* summary */}
          <div className="card rise-2" style={{ marginBottom: 16 }}>
            <div className="spread sub" style={{ marginBottom: 6 }}><span>{picked?.name} fare</span><span>{inr(base)}</span></div>
            {coupon ? <div className="spread sub" style={{ marginBottom: 6 }}><span>Coupon {coupon.code}</span><span>− {inr(coupon.discount)}</span></div> : null}
            {creditApplied > 0 ? <div className="spread sub" style={{ marginBottom: 6, color: "var(--orange)" }}><span>Pulpit credit</span><span>− {inr(creditApplied)}</span></div> : null}
            <div className="spread" style={{ fontWeight: 800, fontSize: 17, marginTop: 6 }}><span>To pay</span><span>{inr(payable)}</span></div>
            <div className="sub" style={{ marginTop: 4 }}>Inclusive of taxes. Pay online or to the driver.</div>
          </div>

          <button className="btn btn--orange btn--wide" disabled={busy || !picked} onClick={confirm}>
            {busy ? <span className="spin" /> : `Confirm booking · ${inr(payable)}`}
          </button>
        </>
      )}
    </div>
  );
}
