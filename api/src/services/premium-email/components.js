"use strict";
/**
 * Email-safe components. Each returns an HTML string built from tables + inline
 * styles (the only thing Gmail/Outlook reliably honour). Responsive behaviour is
 * driven by class hooks + a <style> block injected by EmailLayout.
 *
 * Every component takes already-normalized data and renders NOTHING when its
 * data is absent: callers can drop a component in unconditionally.
 */
const B = require("./brand");
const { has, inr, km, esc, prettyDate } = require("./format");
const { vehicleIconSvg, keyFor, DEFAULT_CAPACITY, VEHICLE_META } = require("./vehicle-icons");
const C = B.color, F = B.font;

/* ------------------------------------------------------------------ layout */
function EmailLayout({ title, preheader, body }) {
  return `<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">
<html xmlns="http://www.w3.org/1999/xhtml" lang="en"><head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<meta http-equiv="X-UA-Compatible" content="IE=edge"/>
<meta name="color-scheme" content="light"/>
<title>${esc(title || B.company.brand)}</title>
<!--[if mso]><style>table{border-collapse:collapse}td,th,div,p,a{font-family:Arial,Helvetica,sans-serif !important}</style><![endif]-->
<style>
  body{margin:0;padding:0;background:${C.bg};-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%}
  img{border:0;outline:none;line-height:100%;-ms-interpolation-mode:bicubic}
  a{text-decoration:none}
  .px{padding-left:32px;padding-right:32px}
  @media only screen and (max-width:620px){
    .container{width:100% !important}
    .px{padding-left:20px !important;padding-right:20px !important}
    .stack{display:block !important;width:100% !important}
    .stack-r{padding-top:14px !important}
    .btn a{display:block !important;width:auto !important}
    .h1{font-size:20px !important}
    .amt{font-size:15px !important}
    .hideM{display:none !important}
  }
</style>
</head>
<body>
<div style="display:none;max-height:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:${C.bg}">${esc(preheader || "")}&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.bg}"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" class="container" width="${B.maxWidth}" cellpadding="0" cellspacing="0" style="width:${B.maxWidth}px;max-width:100%;background:${C.card};border:1px solid ${C.line};border-radius:16px;overflow:hidden">
${body}
</table>
</td></tr></table>
</body></html>`;
}

/* ------------------------------------------------------------------ header */
function Header(bk) {
  const ref = has(bk.bookingReference)
    ? `<td align="right" valign="middle" style="font-family:${F.family};font-size:${F.small};color:${C.inkFaint};letter-spacing:.2px">Booking&nbsp;<span style="color:${C.inkSoft};font-weight:700">#${esc(bk.bookingReference)}</span></td>`
    : "";
  return `<tr><td class="px" style="padding-top:22px;padding-bottom:18px;border-bottom:1px solid ${C.line}">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
      <td valign="middle"><img src="${esc(B.company.logoUrl)}" width="${B.company.logoWidth}" alt="${esc(B.company.brand)}" style="display:block;height:auto"/></td>
      ${ref}
    </tr></table>
  </td></tr>`;
}

/* -------------------------------------------------------------- status badge */
const STATUS = {
  confirmed:  { label: "Booking Confirmed", mark: "✓", ...pal("success") },
  assigned:   { label: "Driver Assigned",   mark: "✓", ...pal("success") },
  completed:  { label: "Trip Completed",    mark: "✓", ...pal("success") },
  paid:       { label: "Payment Received",  mark: "✓", ...pal("success") },
  refunded:   { label: "Refund Completed",  mark: "✓", ...pal("success") },
  pending:    { label: "Payment Pending",   mark: "◷", ...pal("warning") },
  reminder:   { label: "Booking Incomplete", mark: "◷", ...pal("warning") },
  enquiry:    { label: "Fare Quote",        mark: "◷", ...pal("info") },
  refunding:  { label: "Refund Processing", mark: "↻", ...pal("info") },
  updated:    { label: "Booking Updated",   mark: "↻", ...pal("info") },
  driverchanged:{ label:"Driver Updated",   mark: "↻", ...pal("info") },
  arriving:   { label: "Driver On The Way", mark: "→", ...pal("info") },
  rating:     { label: "Trip Completed",    mark: "✓", ...pal("success") },
  cancelled:  { label: "Booking Cancelled", mark: "×", ...pal("danger") },
};
function pal(k) { return { fg: C[k], bg: C[k + "Bg"], line: C[k + "Line"] }; }

function StatusBadge(key, overrideLabel) {
  const s = STATUS[key] || STATUS.confirmed;
  return `<table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="background:${s.bg};border:1px solid ${s.line};border-radius:999px;padding:7px 14px;font-family:${F.family};font-size:${F.small};font-weight:700;color:${s.fg};letter-spacing:.2px"><span style="font-size:14px">${s.mark}</span>&nbsp;&nbsp;${esc(overrideLabel || s.label)}</td></tr></table>`;
}

/* ----------------------------------------------------------------- section */
function Intro({ heading, lead }) {
  return `<tr><td class="px" style="padding-top:26px">
    ${heading ? `<div class="h1" style="font-family:${F.family};font-size:${F.h1};line-height:1.25;font-weight:800;color:${C.ink};margin:14px 0 0">${esc(heading)}</div>` : ""}
    ${lead ? `<div style="font-family:${F.family};font-size:${F.body};line-height:1.55;color:${C.inkSoft};margin-top:8px">${lead}</div>` : ""}
  </td></tr>`;
}
const SectionLabel = (t) => `<div style="font-family:${B.font.family};font-size:${B.font.tiny};font-weight:700;letter-spacing:.9px;text-transform:uppercase;color:${C.inkFaint};margin:0 0 10px">${esc(t)}</div>`;
const Gap = (h = 22) => `<tr><td style="font-size:0;line-height:0;height:${h}px">&nbsp;</td></tr>`;
const CardOpen = () => `<tr><td class="px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.cardAlt};border:1px solid ${C.line};border-radius:${B.radius}"><tr><td style="padding:18px 18px">`;
const CardClose = () => `</td></tr></table></td></tr>`;

/* ------------------------------------------------------------- journey card */
function JourneyCard(bk) {
  if (!has(bk.pickupLocation) && !has(bk.dropLocation)) return "";
  const row = (dotColor, label, place) => `
    <tr>
      <td width="24" valign="top" style="padding-top:3px"><div style="width:11px;height:11px;border-radius:50%;background:${dotColor};margin:0 auto"></div></td>
      <td valign="top" style="font-family:${F.family}">
        <div style="font-size:${F.tiny};font-weight:700;letter-spacing:.6px;text-transform:uppercase;color:${C.inkFaint}">${label}</div>
        <div style="font-size:${F.body};font-weight:700;color:${C.ink};line-height:1.4;margin-top:2px">${esc(place || "-")}</div>
      </td>
    </tr>`;
  const connector = `<tr><td width="24" style="padding:2px 0"><div style="width:2px;height:18px;background:${C.line};margin:0 auto"></div></td><td></td></tr>`;
  // Pickup date + time as clear, separately-labelled fields.
  const dt = (label, value) => has(value) ? `<td width="50%" valign="top" style="font-family:${F.family}">
       <div style="font-size:${F.tiny};font-weight:700;letter-spacing:.6px;text-transform:uppercase;color:${C.inkFaint}">${label}</div>
       <div style="font-size:${F.body};font-weight:700;color:${C.ink};margin-top:3px">${esc(value)}</div></td>` : "";
  const dCell = dt("Pickup Date", prettyDate(bk.pickupDate));
  const tCell = dt("Pickup Time", bk.pickupTime);
  const schedule = (dCell || tCell)
    ? `<tr><td colspan="2" style="padding-top:14px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid ${C.line}"><tr><td style="height:12px;font-size:0">&nbsp;</td></tr><tr>${dCell}${tCell}</tr></table></td></tr>`
    : "";
  return CardOpen() + SectionLabel("Journey") +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
       ${row(C.primary, "Pickup", bk.pickupLocation)}
       ${connector}
       ${row(C.accent, "Drop", bk.dropLocation)}
       ${schedule}
     </table>` + CardClose();
}

/* ------------------------------------------------------------- vehicle card */
function VehicleCard(bk) {
  if (!has(bk.vehicleType) && !has(bk.vehicleModel) && !has(bk.vehicleImage)) return "";
  const key = keyFor(bk.vehicleType);
  const label = esc(bk.vehicleType || key.toUpperCase());
  const m = VEHICLE_META[key] || {};
  const cap = has(bk.capacity) ? esc(bk.capacity) : DEFAULT_CAPACITY[key];
  // Prefer the real, branded vehicle photo. SVG icon is only the last resort.
  const imgUrl = has(bk.vehicleImage) ? bk.vehicleImage : (B.vehicleImages && B.vehicleImages[key]);
  const visual = has(imgUrl)
    ? `<img src="${esc(imgUrl)}" width="136" alt="${label} cab" style="display:block;height:auto;max-width:136px"/>`
    : vehicleIconSvg(bk.vehicleType, { size: 100 });
  const descriptor = has(bk.vehicleTagline) ? esc(bk.vehicleTagline) : (m.tagline || "");
  // feature chips: real attributes only
  const chip = (t) => `<span style="display:inline-block;background:${C.card};border:1px solid ${C.line};border-radius:6px;padding:3px 9px;margin:0 6px 6px 0;font-family:${F.family};font-size:${F.tiny};font-weight:600;color:${C.inkSoft}">${esc(t)}</span>`;
  const chips = [
    cap ? `${cap} Seater` : null,
    bk.ac ? "AC" : null,
    m.bags ? `${m.bags} Bags` : null,
    "Verified Driver",
  ].filter(Boolean).map(chip).join("");
  return CardOpen() + SectionLabel("Your Vehicle") +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
       <td width="150" valign="top" align="center" style="padding-right:10px">${visual}</td>
       <td valign="top" style="font-family:${F.family}">
         <div style="font-size:${F.h1};font-weight:800;color:${C.ink};line-height:1.1">${label}</div>
         ${has(bk.vehicleModel) ? `<div style="font-size:${F.body};color:${C.inkSoft};margin-top:3px">${esc(bk.vehicleModel)}</div>` : ""}
         ${descriptor ? `<div style="font-size:${F.small};color:${C.inkFaint};margin-top:5px;line-height:1.45">${descriptor}</div>` : ""}
         <div style="margin-top:10px">${chips}</div>
       </td>
     </tr></table>` + CardClose();
}

/* ------------------------------------------------------------- fare summary */
function fareRow(label, value, { strong = false, accent = false } = {}) {
  if (!has(value)) return "";
  const col = accent ? C.accent : (strong ? C.ink : C.inkSoft);
  return `<tr>
    <td style="font-family:${F.family};font-size:${F.body};color:${C.inkSoft};padding:7px 0">${esc(label)}</td>
    <td align="right" class="amt" style="font-family:${F.family};font-size:${strong ? "17px" : F.body};font-weight:${strong ? 800 : 600};color:${col};padding:7px 0;white-space:nowrap">${esc(value)}</td>
  </tr>`;
}
function FareSummary(bk, { title = "Fare Summary", estimated = false } = {}) {
  // ---- distance: what's included vs what's extra (chargeable) ----
  const distRows = [
    fareRow("Included Distance", km(bk.includedKm)),
    fareRow(estimated ? "Estimated Distance" : "Trip Distance", km(bk.actualKm || bk.totalKm)),
    has(bk.extraKm) && bk.extraKm > 0
      ? fareRow("Extra Distance", `${km(bk.extraKm)}${has(bk.extraKmRate) ? ` @ ${inr(bk.extraKmRate)}/km` : ""}`, { accent: true })
      : "",
  ].filter(Boolean);
  const inclusionNote = (has(bk.includedKm) && has(bk.extraKmRate))
    ? `<tr><td colspan="2" style="font-family:${F.family};font-size:${F.tiny};color:${C.inkFaint};padding-top:6px;line-height:1.5">Your fare includes ${esc(km(bk.includedKm))}. Distance beyond this is charged at ${esc(inr(bk.extraKmRate))}/km.</td></tr>`
    : "";
  // ---- money ----
  const moneyRows = [
    fareRow(estimated ? "Estimated Fare" : "Total Fare", inr(bk.totalFare || bk.estimatedFare), { strong: true }),
    fareRow("Advance Paid", inr(bk.amountPaid)),
  ].filter(Boolean);
  const balance = fareRow("Remaining Amount", inr(bk.amountPending), { strong: true, accent: (bk.amountPending || 0) > 0 });
  if (!distRows.length && !moneyRows.length && !balance) return "";
  const sep = `<tr><td colspan="2" style="border-top:1px solid ${C.line};font-size:0;line-height:0;height:10px">&nbsp;</td></tr>`;
  return CardOpen() + SectionLabel(title) +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
       ${distRows.join("")}${inclusionNote}
       ${distRows.length && moneyRows.length ? sep : ""}
       ${moneyRows.join("")}
       ${balance ? sep.replace("10px", "6px") + balance : ""}
     </table>` + CardClose();
}

/* ------------------------------------------------------------ payment summary */
// Clean amount breakdown: Total booking amount, what's paid, what's unpaid.
// No progress bar (it added clutter without saying anything the numbers don't).
function PaymentProgress(bk) {
  if (!has(bk.totalFare)) return "";
  return CardOpen() + SectionLabel("Payment") +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
       ${fareRow("Total Booking Amount", inr(bk.totalFare), { strong: true })}
       ${fareRow("Paid", inr(bk.amountPaid != null ? bk.amountPaid : 0))}
       ${fareRow("Remaining (to pay)", inr(bk.amountPending), { strong: true, accent: true })}
     </table>` + CardClose();
}

/* -------------------------------------------------------------- driver card */
function DriverCard(bk, { showMobile = true } = {}) {
  if (!has(bk.driverName)) return "";
  const photo = has(bk.driverPhoto)
    ? `<img src="${esc(bk.driverPhoto)}" width="56" height="56" alt="${esc(bk.driverName)}" style="display:block;border-radius:50%;height:56px;width:56px;object-fit:cover"/>`
    : `<table role="presentation" cellpadding="0" cellspacing="0"><tr><td width="56" height="56" align="center" valign="middle" style="width:56px;height:56px;background:${C.infoBg};border-radius:50%;font-family:${F.family};font-size:20px;font-weight:800;color:${C.primaryDark}">${esc((bk.driverName[0] || "D").toUpperCase())}</td></tr></table>`;
  const rating = has(bk.driverRating) ? `<span style="color:${C.inkSoft};font-size:${F.small}">★ ${esc(bk.driverRating)}</span>` : "";
  const line = (l, v) => has(v) ? `<tr><td style="font-family:${F.family};font-size:${F.small};color:${C.inkFaint};padding:2px 0">${esc(l)}</td><td align="right" style="font-family:${F.family};font-size:${F.small};font-weight:700;color:${C.ink}">${esc(v)}</td></tr>` : "";
  return CardOpen() + SectionLabel("Your Driver") +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
       <td width="68" valign="top">${photo}</td>
       <td valign="middle" style="font-family:${F.family}">
         <div style="font-size:${F.h2};font-weight:800;color:${C.ink}">${esc(bk.driverName)}</div>
         <div style="margin-top:3px">${rating}</div>
       </td>
     </tr></table>
     <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:12px;border-top:1px solid ${C.line};padding-top:8px">
       <tr><td style="height:8px;font-size:0">&nbsp;</td></tr>
       ${line("Vehicle", bk.vehicleModel || bk.vehicleType)}
       ${line("Vehicle Number", bk.vehicleNumber)}
       ${showMobile ? line("Mobile", bk.driverMobile) : ""}
     </table>` + CardClose();
}

/* -------------------------------------------------------------- CTA buttons */
function PrimaryButton(label, href) {
  if (!has(href)) return "";
  return `<tr><td class="px" align="center" style="padding-top:26px">
    <table role="presentation" cellpadding="0" cellspacing="0" class="btn"><tr><td align="center" bgcolor="${C.primary}" style="border-radius:10px">
      <!--[if mso]><v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" href="${esc(href)}" style="height:50px;v-text-anchor:middle;width:300px" arcsize="20%" fillcolor="${C.primary}" stroke="f"><center style="color:#ffffff;font-family:Arial,sans-serif;font-size:16px;font-weight:bold">${esc(label)}</center></v:roundrect><![endif]-->
      <!--[if !mso]><!-- --><a href="${esc(href)}" style="display:inline-block;padding:15px 40px;font-family:${F.family};font-size:16px;font-weight:800;color:#ffffff;background:${C.primary};border-radius:10px;letter-spacing:.2px">${esc(label)}</a><!--<![endif]-->
    </td></tr></table>
  </td></tr>`;
}
function SecondaryLink(label, href) {
  if (!has(href)) return "";
  return `<tr><td class="px" align="center" style="padding-top:14px">
    <a href="${esc(href)}" style="font-family:${F.family};font-size:${F.small};font-weight:700;color:${C.primaryDark}">${esc(label)} →</a>
  </td></tr>`;
}
const SecureNote = (t = "Secure payment powered by Pulpit Cabs") =>
  `<tr><td class="px" align="center" style="padding-top:10px"><div style="font-family:${B.font.family};font-size:${B.font.tiny};color:${C.inkFaint}">🔒&nbsp;${esc(t)}</div></td></tr>`;

/* -------------------------------------------------------------- OTP / code */
function OtpBlock(code, opts = {}) {
  if (!has(code)) return "";
  const label = opts.label || "Your verification code";
  return `<tr><td class="px" align="center" style="padding-top:20px">
    <table role="presentation" cellpadding="0" cellspacing="0" style="background:${C.infoBg};border:1px solid ${C.infoLine};border-radius:${B.radius}"><tr><td align="center" style="padding:20px 44px">
      <div style="font-family:${F.family};font-size:${F.small};color:${C.inkSoft}">${esc(label)}</div>
      <div style="font-family:${F.family};font-size:34px;font-weight:800;letter-spacing:8px;color:${C.primaryDark};margin-top:8px">${esc(code)}</div>
      ${has(opts.minutes) ? `<div style="font-family:${F.family};font-size:${F.tiny};color:${C.inkFaint};margin-top:8px">Valid for ${esc(opts.minutes)} minutes</div>` : ""}
    </td></tr></table>
  </td></tr>`;
}

/* -------------------------------------------------------------- rating stars */
function RatingStars(link) {
  const href = has(link) ? link : "#";
  const star = (n) => `<a href="${esc(href)}" style="text-decoration:none;font-size:30px;color:#F4B740;padding:0 3px">★</a>`;
  return `<tr><td class="px" align="center" style="padding-top:16px">
    <div>${[1, 2, 3, 4, 5].map(star).join("")}</div>
    <div style="font-family:${F.family};font-size:${F.tiny};color:${C.inkFaint};margin-top:6px">Tap a star to rate your ride</div>
  </td></tr>`;
}

/* ---------------------------------------------------------- invoice table */
function InvoiceTable(bk) {
  const row = (l, v, strong) => has(v) ? `<tr>
    <td style="font-family:${F.family};font-size:${F.small};color:${strong ? C.ink : C.inkSoft};padding:8px 0;${strong ? "font-weight:800" : ""}">${esc(l)}</td>
    <td align="right" style="font-family:${F.family};font-size:${F.small};color:${strong ? C.ink : C.ink};padding:8px 0;${strong ? "font-weight:800" : "font-weight:600"};white-space:nowrap">${esc(v)}</td></tr>` : "";
  const body = [
    row("Base Fare", inr(bk.baseFare)),
    row(`Included Distance`, km(bk.includedKm)),
    row(`Extra Distance`, km(bk.extraKm)),
    row("Extra Distance Charges", inr(bk.extraKmCharges)),
    row("Other Charges", inr(bk.otherCharges)),
  ].filter(Boolean).join("");
  const tax = [
    row("Subtotal", inr(bk.subtotal)),
    row("CGST", inr(bk.cgst)),
    row("SGST", inr(bk.sgst)),
  ].filter(Boolean).join("");
  return CardOpen() + SectionLabel("Billing") +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
       ${body}
       ${tax ? `<tr><td colspan="2" style="border-top:1px solid ${C.line};height:6px;font-size:0">&nbsp;</td></tr>${tax}` : ""}
       <tr><td colspan="2" style="border-top:2px solid ${C.line};height:8px;font-size:0">&nbsp;</td></tr>
       ${row("Total", inr(bk.totalFare), true)}
       ${row("Amount Paid", inr(bk.amountPaid))}
       ${row("Balance", inr(bk.amountPending), true)}
     </table>` + CardClose();
}

/* -------------------------------------------------------------- before/after */
function BeforeAfter(changes) {
  if (!Array.isArray(changes) || !changes.length) return "";
  const side = (title, rows) => `<td class="stack" width="50%" valign="top" style="font-family:${F.family}">
     <div style="font-size:${F.tiny};font-weight:700;letter-spacing:.6px;text-transform:uppercase;color:${C.inkFaint};margin-bottom:8px">${title}</div>
     ${rows}</td>`;
  const fmt = (c, k) => c[k] == null ? "" : `<div style="font-size:${F.small};color:${C.inkSoft};margin-bottom:6px"><span style="color:${C.inkFaint}">${esc(c.label)}:</span> <span style="color:${C.ink};font-weight:700">${esc(c[k])}</span></div>`;
  const before = changes.map((c) => fmt(c, "from")).join("");
  const after = changes.map((c) => fmt(c, "to")).join("");
  return CardOpen() + SectionLabel("What changed") +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
       ${side("Before", before)}
       <td width="14" class="hideM" align="center" valign="middle" style="color:${C.inkFaint};font-size:18px">→</td>
       ${side("After", after)}
     </tr></table>` + CardClose();
}

/* ----------------------------------------------------------------- support */
function SupportSection(bk) {
  const phone = bk.companyPhone || B.company.phone;
  const tel = has(phone) ? String(phone).replace(/\s/g, "") : null;
  const supportHref = has(bk.supportLink) ? bk.supportLink : `mailto:${B.company.email}`;
  return `<tr><td class="px" style="padding-top:26px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.infoBg};border:1px solid ${C.infoLine};border-radius:${B.radius}"><tr>
      <td style="padding:16px 18px" align="center">
        <div style="font-family:${F.family};font-size:${F.small};color:${C.inkSoft}">Need help with your booking?</div>
        ${tel ? `<div style="font-family:${F.family};font-size:20px;font-weight:800;color:${C.primaryDark};margin-top:6px"><a href="tel:${esc(tel)}" style="color:${C.primaryDark}">📞&nbsp;${esc(phone)}</a></div>` : ""}
        <div style="font-family:${F.family};font-size:${F.small};margin-top:6px"><a href="${esc(supportHref)}" style="color:${C.primaryDark};font-weight:700">Contact Support</a>${has(B.company.email) ? ` &nbsp;·&nbsp; <a href="mailto:${esc(B.company.email)}" style="color:${C.primaryDark};font-weight:700">${esc(B.company.email)}</a>` : ""}</div>
      </td>
    </tr></table>
  </td></tr>`;
}

/* ------------------------------------------------------------------ footer */
function Footer() {
  const year = 2026; // stamped at build; avoids Date() in template
  const link = (label, href) => `<a href="${esc(href)}" style="color:${C.inkSoft};font-weight:600;text-decoration:none">${esc(label)}</a>`;
  return `<tr><td style="padding:26px 32px;border-top:1px solid ${C.line};background:${C.cardAlt}" align="center">
    <img src="${esc(B.company.logoUrl)}" width="120" alt="${esc(B.company.brand)}" style="display:block;height:auto;margin:0 auto"/>
    <div style="font-family:${F.family};font-size:${F.tiny};color:${C.inkFaint};margin-top:12px;line-height:1.6">
      ${esc(B.company.legal)}${has(B.company.address) ? `<br/>${esc(B.company.address)}` : ""}
    </div>
    <div style="font-family:${F.family};font-size:${F.small};margin-top:12px">
      ${link("Website", B.company.website)} &nbsp;·&nbsp; ${link("Help", `mailto:${B.company.email}`)} &nbsp;·&nbsp; ${link("Privacy", B.company.website + "/privacy")} &nbsp;·&nbsp; ${link("Terms", B.company.website + "/terms")}
    </div>
    ${has(B.company.phone) ? `<div style="font-family:${F.family};font-size:${F.tiny};color:${C.inkFaint};margin-top:10px">📞 ${esc(B.company.phone)} &nbsp;·&nbsp; ✉ ${esc(B.company.email)}</div>` : ""}
    <div style="font-family:${F.family};font-size:${F.tiny};color:${C.inkFaint};margin-top:12px">© ${year} ${esc(B.company.legal)}. All rights reserved.</div>
  </td></tr>`;
}

module.exports = {
  EmailLayout, Header, StatusBadge, Intro, SectionLabel, Gap,
  JourneyCard, VehicleCard, FareSummary, PaymentProgress, DriverCard,
  PrimaryButton, SecondaryLink, SecureNote, OtpBlock, RatingStars,
  InvoiceTable, BeforeAfter, SupportSection, Footer,
};
