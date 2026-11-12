import React from "react";
import Icon from "../icons.jsx";

/**
 * Car kit: everything the rental screens need to talk about a car.
 *
 *   <CarArt cls="SUV" width={120} />           side-view silhouette per class
 *   <Plate no="GJ01YT0002" />                   licence-plate badge
 *   <Specs v={vehicle} />                        seats · fuel · km/day row with icons
 *   <CarCard v={vehicle} status=... actions=.../>  the "unit card" for fleet galleries
 *   <CarTypeList vehicles={..} />                fleet split by class with utilisation
 *   <BookingTypePill b={booking} />              12 hr / 24 hr / Multi-day / Weekly / Monthly
 *   <OverviewStrip counts=.. value=.. onChange/> bookings overview (New, Upcoming, Ongoing...)
 *   <Agenda items=[..] />                        pickups, returns, service in time order
 *   <VehiclePicker vehicles=.. value=.. onChange/> visual picker used by New reservation
 */

export const CLASS_META = {
  hatch: { label: "Hatchback", match: /hatch|swift|i20|wagon|alto|kwid|polo|baleno|tiago/i },
  sedan: { label: "Sedan", match: /sedan|dzire|city|verna|ciaz|amaze|aura|slavia|virtus/i },
  suv: { label: "SUV", match: /suv|creta|innova|brezza|nexon|xuv|scorpio|fortuner|seltos|venue|thar|harrier|ertiga|carens/i },
  muv: { label: "MUV / Van", match: /muv|mpv|van|minivan|tempo|traveller|carnival|eeco|marazzo/i },
  lux: { label: "Luxury", match: /lux|premium|bmw|audi|mercedes|benz|jaguar|volvo|lexus/i },
};
export const CLASS_ORDER = ["hatch", "sedan", "suv", "muv", "lux"];

/** Normalise a vehicle_class (or brand_model) to one of the drawn classes. */
export function carClass(v) {
  const s = `${(v && (v.vehicle_class || v)) || ""} ${(v && v.brand_model) || ""}`;
  for (const k of ["lux", "muv", "suv", "sedan", "hatch"]) if (CLASS_META[k].match.test(s)) return k;
  return "sedan";
}
export const classLabel = (k) => (CLASS_META[k] || CLASS_META.sedan).label;

const BODY = "#1C2430", GLASS = "#9FBBD8", GLASS2 = "#C9DAEC", WHEEL = "#0F172A", HUB = "#94A3B8", LAMP = "#F79009", TAIL = "#E5484D", TRIM = "#3B4757";

// Side-view silhouettes in a 160 x 70 box. Wheels at x=42 and x=120, ground y=56.
const SHAPES = {
  hatch: (
    <>
      <path d="M18 50 L22 34 Q26 24 36 22 L56 12 Q60 10 66 10 H108 Q116 10 120 16 L128 26 L150 30 Q156 32 156 38 V50 Q156 54 152 54 H22 Q18 54 18 50 Z" fill={BODY} />
      <path d="M40 24 L58 14 H68 V28 H36 Z" fill={GLASS} /><path d="M72 14 H106 Q112 14 115 19 L122 28 H72 Z" fill={GLASS} />
      <path d="M22 44 H154" stroke={TRIM} strokeWidth="1.2" opacity=".55" />
      <rect x="150" y="34" width="6" height="6" rx="2" fill={LAMP} /><rect x="18" y="36" width="5" height="7" rx="2" fill={TAIL} />
    </>
  ),
  sedan: (
    <>
      <path d="M8 50 L12 36 Q14 30 22 28 L48 24 L66 12 Q70 9 76 9 H106 Q114 9 120 15 L134 28 L152 31 Q158 33 158 40 V50 Q158 54 154 54 H12 Q8 54 8 50 Z" fill={BODY} />
      <path d="M52 26 L68 14 H82 V27 H50 Z" fill={GLASS} /><path d="M86 14 H106 Q110 14 113 17 L124 28 H86 Z" fill={GLASS} />
      <path d="M12 44 H156" stroke={TRIM} strokeWidth="1.2" opacity=".55" />
      <rect x="151" y="35" width="7" height="6" rx="2" fill={LAMP} /><rect x="8" y="38" width="6" height="7" rx="2" fill={TAIL} />
    </>
  ),
  suv: (
    <>
      <path d="M10 48 L12 30 Q13 24 20 22 L30 21 L48 9 Q52 6 58 6 H112 Q120 6 126 12 L140 24 L154 28 Q160 30 160 36 V48 Q160 54 155 54 H15 Q10 54 10 48 Z" fill={BODY} />
      <path d="M34 22 L52 10 H78 V25 H32 Z" fill={GLASS} /><path d="M84 10 H112 Q116 10 119 13 L130 25 H84 Z" fill={GLASS} />
      <path d="M44 4 H124" stroke={TRIM} strokeWidth="3" strokeLinecap="round" />
      <path d="M14 44 H158" stroke={TRIM} strokeWidth="1.2" opacity=".55" /><path d="M80 25 V44" stroke={TRIM} strokeWidth="1.2" opacity=".6" />
      <rect x="153" y="33" width="7" height="7" rx="2" fill={LAMP} /><rect x="10" y="34" width="6" height="8" rx="2" fill={TAIL} />
    </>
  ),
  muv: (
    <>
      <path d="M10 50 L12 26 Q13 18 22 16 L34 15 L46 8 Q50 5 56 5 H114 Q122 5 128 11 L142 24 L156 28 Q160 30 160 36 V50 Q160 54 155 54 H15 Q10 54 10 50 Z" fill={BODY} />
      <path d="M22 24 L46 10 H70 V26 H20 Z" fill={GLASS} /><path d="M76 10 H100 V26 H76 Z" fill={GLASS} /><path d="M106 10 H114 Q118 10 121 13 L132 26 H106 Z" fill={GLASS} />
      <path d="M14 44 H158" stroke={TRIM} strokeWidth="1.2" opacity=".55" /><path d="M72 8 V46 M102 8 V46" stroke={TRIM} strokeWidth="1.2" opacity=".6" />
      <rect x="153" y="33" width="7" height="7" rx="2" fill={LAMP} /><rect x="10" y="32" width="6" height="9" rx="2" fill={TAIL} />
    </>
  ),
  lux: (
    <>
      <path d="M4 50 L8 38 Q10 32 20 30 L44 27 L64 13 Q68 10 74 10 H104 Q114 10 121 16 L136 30 L154 33 Q160 35 160 41 V50 Q160 54 156 54 H8 Q4 54 4 50 Z" fill={BODY} />
      <path d="M48 28 L66 15 H82 V29 H46 Z" fill={GLASS2} /><path d="M86 15 H104 Q109 15 112 18 L124 29 H86 Z" fill={GLASS2} />
      <path d="M8 46 H158" stroke="#B8C2D0" strokeWidth="1.6" opacity=".9" />
      <rect x="152" y="36" width="8" height="5" rx="2" fill={LAMP} /><rect x="4" y="39" width="7" height="6" rx="2" fill={TAIL} />
    </>
  ),
};

export function CarArt({ cls, width = 120, className = "", plain, style, title }) {
  const k = CLASS_META[cls] ? cls : carClass(cls);
  const h = Math.round(width * 70 / 160);
  return (
    <span className={`carart ${plain ? "carart--plain" : ""} ${className}`} style={{ width: plain ? width : width + 16, height: plain ? h : h + 14, ...style }} title={title || classLabel(k)} aria-label={classLabel(k)} role="img">
      <svg viewBox="0 0 160 70" width={width} height={h} style={{ width: "84%", height: "auto" }}>
        {SHAPES[k]}
        <circle cx="42" cy="54" r="11" fill={WHEEL} /><circle cx="42" cy="54" r="5.5" fill={HUB} /><circle cx="42" cy="54" r="2" fill={WHEEL} />
        <circle cx="120" cy="54" r="11" fill={WHEEL} /><circle cx="120" cy="54" r="5.5" fill={HUB} /><circle cx="120" cy="54" r="2" fill={WHEEL} />
        <ellipse cx="82" cy="66" rx="70" ry="3" fill="#1C2430" opacity=".08" />
      </svg>
    </span>
  );
}

export function Plate({ no, size, className = "" }) {
  const s = String(no || "").replace(/\s+/g, "").toUpperCase();
  const pretty = s.length >= 8 ? `${s.slice(0, 4)} ${s.slice(4, -4)} ${s.slice(-4)}`.replace(/\s+/g, " ").trim() : s || "-";
  return <span className={`plate ${size ? `plate--${size}` : ""} ${className}`}><i>IND</i><span>{pretty}</span></span>;
}

const FUEL_LABEL = { petrol: "Petrol", diesel: "Diesel", cng: "CNG", electric: "Electric", ev: "Electric", hybrid: "Hybrid" };
export function Specs({ v, compact }) {
  const fuel = v?.fuel_type ? (FUEL_LABEL[String(v.fuel_type).toLowerCase()] || v.fuel_type) : null;
  return (
    <div className="specs" style={compact ? { gap: "4px 10px", fontSize: 11.5 } : undefined}>
      {v?.seats ? <span><Icon name="seat" size={13} />{v.seats} seats</span> : null}
      {fuel ? <span><Icon name="fuel" size={13} />{fuel}</span> : null}
      {v?.transmission ? <span><Icon name="gear" size={13} />{v.transmission}</span> : null}
      {v?.allowed_km_day ? <span><Icon name="gauge" size={13} />{v.allowed_km_day} km/day</span> : (v?.unlimited_km ? <span><Icon name="gauge" size={13} />Unlimited km</span> : null)}
      {v?.home_location ? <span><Icon name="pin" size={13} />{v.home_location}</span> : null}
    </div>
  );
}

export const RENT_STATUS_TONE = { available: "ok", on_rent: "info", booked: "warn", maintenance: "bad", inspection: "warn", unlisted: "muted" };
export const RENT_STATUS_LABEL = { available: "Available", on_rent: "On rent", booked: "Booked", maintenance: "Maintenance", inspection: "Inspection", unlisted: "Unlisted" };

/** The unit card. `status`/`statusTone` override the rental_status pill; `extra` renders between specs and footer. */
export function CarCard({ v, status, statusTone, sub, extra, actions, rate, onClick, className = "" }) {
  const k = carClass(v);
  const st = status || RENT_STATUS_LABEL[v?.rental_status] || (v?.listed ? "Listed" : "Unlisted");
  const tone = statusTone || RENT_STATUS_TONE[v?.rental_status] || (v?.listed ? "ok" : "muted");
  return (
    <div className={`car-card ${className}`} onClick={onClick} style={onClick ? { cursor: "pointer" } : undefined}>
      <div className="car-card__art">
        <span className={`pill ${tone} dot`}>{st}</span>
        <CarArt cls={k} width={150} plain />
        <Plate no={v?.registration_number} size="sm" />
      </div>
      <div className="car-card__top">
        <div style={{ minWidth: 0 }}>
          <div className="car-card__name u-ellipsis">{v?.brand_model || "Vehicle #" + v?.vehicle_id}</div>
          <div className="car-card__sub">{classLabel(k)}{sub ? ` · ${sub}` : ""}</div>
        </div>
        <span className="pill">{classLabel(k)}</span>
      </div>
      <Specs v={v} compact />
      {extra}
      {(actions || rate != null) && (
        <div className="car-card__foot">
          <span className="car-card__rate">{rate != null ? <>{rate}<small> / day</small></> : <small>rate on call</small>}</span>
          <div className="tbl-actions">{actions}</div>
        </div>
      )}
    </div>
  );
}

/** Fleet split by class: count, on rent, and a utilisation bar per class. */
export function CarTypeList({ vehicles = [], onPick }) {
  const groups = {};
  for (const v of vehicles) { const k = carClass(v); (groups[k] = groups[k] || { total: 0, out: 0, avail: 0 }); groups[k].total++; if (v.rental_status === "on_rent") groups[k].out++; if (v.rental_status === "available") groups[k].avail++; }
  const keys = CLASS_ORDER.filter((k) => groups[k]);
  if (!keys.length) return <div className="empty">No cars listed yet.</div>;
  return (
    <div className="cartype">
      {keys.map((k) => {
        const g = groups[k]; const pct = g.total ? Math.round((g.out / g.total) * 100) : 0;
        return (
          <div key={k} className="cartype__row" onClick={onPick ? () => onPick(k) : undefined} style={onPick ? { cursor: "pointer" } : undefined}>
            <CarArt cls={k} width={52} />
            <div style={{ minWidth: 0 }}>
              <b>{classLabel(k)}</b>
              <small>{g.avail} available · {g.out} on rent</small>
              <div className="progress" style={{ marginTop: 6, height: 5 }}><span style={{ width: `${pct}%`, background: pct >= 80 ? "var(--warn)" : "var(--brand)" }} /></div>
            </div>
            <div className="cartype__n">{g.total}<small>{pct}% out</small></div>
          </div>
        );
      })}
    </div>
  );
}

/** Booking type from the rental window: the office quotes 12 hr, 24 hr, multi-day, weekly and monthly plans. */
export const BOOKING_TYPES = {
  h12: { label: "12 hr", icon: "hourglass", hint: "half-day slab" },
  h24: { label: "24 hr", icon: "sunset", hint: "one day" },
  multi: { label: "Multi-day", icon: "calendar", hint: "2 to 6 days" },
  week: { label: "Weekly", icon: "weekly", hint: "7 to 29 days" },
  month: { label: "Monthly lease", icon: "building", hint: "30 days and above" },
};
export function bookingType(b) {
  if (!b?.pickup_at || !b?.return_at) return "h24";
  const hrs = (new Date(b.return_at) - new Date(b.pickup_at)) / 36e5;
  if (hrs <= 14) return "h12"; if (hrs <= 30) return "h24"; if (hrs < 24 * 7) return "multi"; if (hrs < 24 * 30) return "week"; return "month";
}
export function BookingTypePill({ b, type, tiny }) {
  const k = type || bookingType(b); const t = BOOKING_TYPES[k] || BOOKING_TYPES.h24;
  return <span className={`btype btype--${k}`} style={tiny ? { fontSize: 10.5, padding: "2px 7px 2px 6px" } : undefined} title={t.hint}><Icon name={t.icon} size={12} strokeWidth={2.2} />{t.label}</span>;
}

/** Bookings overview buckets, the way an operator thinks about the day. */
export const OVERVIEW = [
  { key: "new", label: "New", icon: "inbox", ov: "var(--warn)", statuses: ["draft", "quote", "pending_kyc", "pending_payment"], sub: "quote or KYC pending" },
  { key: "upcoming", label: "Upcoming", icon: "calendar", ov: "var(--info)", statuses: ["confirmed", "ready"], sub: "confirmed, not yet out" },
  { key: "ongoing", label: "Ongoing", icon: "navigation", ov: "var(--ok)", statuses: ["handover", "active", "extension_requested"], sub: "cars on the road" },
  { key: "overdue", label: "Overdue", icon: "clock", ov: "var(--bad)", statuses: ["overdue"], sub: "past the return time" },
  { key: "done", label: "Completed", icon: "checkCircle", ov: "var(--text-3)", statuses: ["returned", "inspection", "settlement", "completed", "billed"], sub: "returned and settling" },
  { key: "cancelled", label: "Cancelled", icon: "x", ov: "var(--text-4)", statuses: ["cancelled", "no_show"], sub: "including no-shows" },
];
export function overviewCounts(bookings = []) {
  const c = {}; for (const o of OVERVIEW) c[o.key] = bookings.filter((b) => o.statuses.includes(b.status)).length; return c;
}
export function OverviewStrip({ counts = {}, value, onChange }) {
  return (
    <div className="overview">
      {OVERVIEW.map((o) => (
        <button key={o.key} type="button" className={`overview__cell ${value === o.key ? "on" : ""}`} style={{ "--ov": o.ov }} onClick={() => onChange?.(value === o.key ? "" : o.key)}>
          <div className="overview__l"><Icon name={o.icon} size={13} strokeWidth={2.2} />{o.label}</div>
          <div className="overview__n">{counts[o.key] ?? 0}</div>
          <div className="overview__s">{o.sub}</div>
        </button>
      ))}
    </div>
  );
}

/** items: [{ at (Date|ISO), title, sub, tone, icon, onClick }] sorted by time. */
export function Agenda({ items = [], empty = "Nothing scheduled." }) {
  if (!items.length) return <div className="empty" style={{ padding: "18px 0" }}>{empty}</div>;
  const toneColor = { ok: "var(--ok)", info: "var(--info)", warn: "var(--warn)", bad: "var(--bad)", brand: "var(--brand)", muted: "var(--text-4)" };
  return (
    <div className="agenda">
      {items.map((it, i) => {
        const d = new Date(it.at);
        return (
          <div key={i} className="agenda__item" onClick={it.onClick} style={{ "--ag": toneColor[it.tone] || "var(--brand)", cursor: it.onClick ? "pointer" : undefined }}>
            <div className="agenda__time">{d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}<small>{d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}</small></div>
            <span className="agenda__bar" />
            <div style={{ minWidth: 0 }}><b className="u-ellipsis">{it.title}</b><small className="u-ellipsis">{it.sub}</small></div>
            {it.icon && <span className="sc__icon" style={{ width: 30, height: 30, borderRadius: 9, background: "var(--surface-3)", color: "var(--text-3)" }}><Icon name={it.icon} size={14} /></span>}
          </div>
        );
      })}
    </div>
  );
}

export function VehiclePicker({ vehicles = [], value, onChange, rate }) {
  if (!vehicles.length) return <div className="empty">No listed vehicles with a rate plan.</div>;
  return (
    <div className="vehpick">
      {vehicles.map((v) => (
        <button key={v.vehicle_id} type="button" className={`vehpick__c ${Number(value) === v.vehicle_id ? "on" : ""}`} onClick={() => onChange(v.vehicle_id)}>
          <div className="u-between"><CarArt cls={v} width={70} plain /><span className={`pill ${RENT_STATUS_TONE[v.rental_status] || "muted"} tiny dot`}>{RENT_STATUS_LABEL[v.rental_status] || "Listed"}</span></div>
          <b className="u-ellipsis">{v.brand_model || "Vehicle"}</b>
          <div className="u-between"><Plate no={v.registration_number} size="sm" />{rate ? <span className="sub" style={{ fontWeight: 650, color: "var(--text-1)" }}>{rate(v)}</span> : null}</div>
        </button>
      ))}
    </div>
  );
}
