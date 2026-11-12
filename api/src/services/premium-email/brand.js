"use strict";
/**
 * Pulpit Cabs: brand tokens for the transactional email system.
 * One source of truth for colour, type, spacing and company identity so every
 * template stays visually consistent with the app.
 *
 * Colours are taken from the Pulpit "P" logo: teal primary + coral accent.
 */
module.exports = {
  company: {
    brand: "Pulpit Cabs",
    legal: "Pulpit Mobility Private Limited",
    phone: "+91 80520 80501",
    email: "support@pulpitcabs.com",
    address: "", // removed from email footers per brand preference
    website: "https://pulpitcabs.com",
    // Host the full logo lockup (P mark + "PulPit" + "#Supermarket of Rides") as a
    // PNG. Gmail/Outlook strip inline SVG, so the header logo is always an <img>.
    logoUrl: "https://rider.pulpitcabs.com/email/logo.png",
    logoWidth: 150, // display width in px
  },

  // Real, branded vehicle photos per category, hosted over HTTPS (Gmail/Outlook
  // strip data: URIs, so these MUST be real URLs). Served from the rider box.
  vehicleImages: {
    hatchback: "https://rider.pulpitcabs.com/email/hatchback.png",
    sedan: "https://rider.pulpitcabs.com/email/sedan.png",
    premium: "https://rider.pulpitcabs.com/email/sedan.png",
    suv: "https://rider.pulpitcabs.com/email/suv.png",
    muv: "https://rider.pulpitcabs.com/email/suv.png",
  },

  color: {
    // brand
    primary: "#1CA39A",      // Pulpit teal
    primaryDark: "#127E77",
    accent: "#E15B4C",       // Pulpit coral
    // neutrals (slight warm-neutral bias, not pure grey)
    ink: "#1F2A2E",          // charcoal body text
    inkSoft: "#54636A",      // secondary text
    inkFaint: "#8A979D",     // meta / captions
    line: "#E4EBEA",         // subtle borders
    bg: "#F2F5F5",           // email background
    card: "#FFFFFF",
    cardAlt: "#F7FAFA",      // very light grey fills
    // semantic: used ONLY for status, never decoration
    success: "#0E9F6E",
    successBg: "#E6F6EF",
    successLine: "#B7E4CE",
    warning: "#C2410C",
    warningBg: "#FCEEE6",
    warningLine: "#F3CBB4",
    danger: "#C0392B",
    dangerBg: "#FBEBE9",
    dangerLine: "#F1C4BE",
    info: "#127E77",
    infoBg: "#E6F4F2",
    infoLine: "#BFE3DF",
  },

  font: {
    // email-safe system stack: no webfont dependency
    family: "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif",
    // sizes
    h1: "22px",
    h2: "17px",
    body: "15px",
    small: "13px",
    tiny: "11.5px",
  },

  radius: "12px",
  maxWidth: 640, // email content width in px
};
