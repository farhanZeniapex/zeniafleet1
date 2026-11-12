import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { portal, inr, dt } from "../api.js";

/* Wallet — Pulpit credit ledger + this rider's coupons and public offers. */
export default function Invoices() {
  const nav = useNavigate();
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    Promise.all([
      portal("/credits").catch(() => ({ balance: 0, ledger: [] })),
      portal("/coupons").catch(() => ({ mine: [], offers: [] })),
    ])
      .then(([c, cp]) => setD({ balance: c.balance || 0, ledger: c.ledger || [], mine: cp.mine || [], offers: cp.offers || [] }))
      .catch((e) => setErr(e.message));
  }, []);

  return (
    <div style={{ maxWidth: 640, margin: "0 auto" }}>
      <div className="rise" style={{ margin: "20px 0 14px" }}>
        <div className="h1">Wallet</div>
        <div className="sub">Your Pulpit credit, coupons and offers.</div>
      </div>

      {err ? <div className="note note--bad">{err}</div> : null}

      {!d ? (
        <div className="grid"><div className="skeleton" style={{ height: 110 }} /><div className="skeleton" style={{ height: 90 }} /></div>
      ) : (
        <>
          <div className="card rise-1" style={{ marginBottom: 16, textAlign: "center", padding: 24, borderColor: "var(--teal)" }}>
            <div className="sub">Pulpit credit balance</div>
            <div style={{ fontSize: 34, fontWeight: 800, color: "var(--teal)", margin: "4px 0 10px" }}>{inr(d.balance)}</div>
            <button className="btn btn--orange" onClick={() => nav("/book")} disabled={d.balance <= 0}>
              {d.balance > 0 ? "Use on a booking" : "Book a cab"}
            </button>
          </div>

          {/* my coupons — the special-account codes */}
          {d.mine.length > 0 && (
            <div className="rise-2" style={{ marginBottom: 16 }}>
              <div className="h2" style={{ marginBottom: 8 }}>Your coupons</div>
              <div className="grid" style={{ gap: 10 }}>
                {d.mine.map((c, i) => (
                  <div className="card" key={i} style={{ borderStyle: "dashed", borderColor: "var(--orange)" }}>
                    <div className="spread">
                      <div>
                        <div style={{ fontWeight: 800, letterSpacing: 1 }}>{c.code}</div>
                        <div className="sub">{c.type === "amount" ? `${inr(c.value)} off` : c.value}{c.expiry_date ? ` · till ${dt(c.expiry_date)}` : ""}</div>
                      </div>
                      <span className="chip chip--good">Yours</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* public offers */}
          {d.offers.length > 0 && (
            <div className="rise-2" style={{ marginBottom: 16 }}>
              <div className="h2" style={{ marginBottom: 8 }}>Offers for everyone</div>
              <div className="grid" style={{ gap: 10 }}>
                {d.offers.map((o, i) => (
                  <div className="card" key={i}>
                    <div className="spread">
                      <div>
                        <div style={{ fontWeight: 800, letterSpacing: 1 }}>{o.code}</div>
                        <div className="sub">{o.description || (o.discount ? `${inr(o.discount)} off` : "")}</div>
                      </div>
                      <button className="btn btn--ghost btn--sm" onClick={() => nav("/book")}>Use</button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* credit history */}
          <div className="rise-3" style={{ marginBottom: 30 }}>
            <div className="h2" style={{ marginBottom: 8 }}>Credit history</div>
            {d.ledger.length === 0 ? (
              <div className="card"><div className="sub">No credit activity yet.</div></div>
            ) : (
              <div className="card" style={{ padding: "4px 16px" }}>
                {d.ledger.map((l) => (
                  <div className="spread" key={l.id} style={{ padding: "12px 0", borderBottom: "1px solid var(--line)" }}>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13.5 }}>{l.reason || (l.delta > 0 ? "Credit added" : "Credit used")}</div>
                      <div className="sub" style={{ fontSize: 12 }}>{dt(l.created_at, true)}{l.status === 0 ? " · reversed" : ""}</div>
                    </div>
                    <span style={{ fontWeight: 800, color: l.delta > 0 ? "var(--teal)" : "var(--orange)" }}>
                      {l.delta > 0 ? "+" : "−"} {inr(Math.abs(l.delta))}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
