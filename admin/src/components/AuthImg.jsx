import React, { useEffect, useState } from "react";
import { getToken } from "../api.js";

/**
 * An <img> for files behind the admin API. Every /admin/v1 route needs the
 * bearer token and a plain <img src> cannot send a header, so the bytes are
 * fetched with the token and shown from a blob URL (revoked on unmount).
 * `src` is the API path as the server returns it, e.g. /admin/v1/docs/12/file.
 */
export default function AuthImg({ src, alt = "", style, className, onClick }) {
  const [url, setUrl] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!src) return undefined;
    let live = true, made = null;
    setFailed(false);
    fetch(src, { headers: getToken() ? { Authorization: `Bearer ${getToken()}` } : {} })
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
      .then((b) => { if (!live) return; made = URL.createObjectURL(b); setUrl(made); })
      .catch(() => live && setFailed(true));
    return () => { live = false; if (made) URL.revokeObjectURL(made); };
  }, [src]);
  if (failed) return <div className={className} style={{ ...style, display: "grid", placeItems: "center", background: "var(--surface-3)", color: "var(--text-4)", fontSize: 11 }}>no image</div>;
  if (!url) return <div className={className} style={{ ...style, background: "var(--surface-3)" }} aria-busy="true" />;
  return <img src={url} alt={alt} style={style} className={className} onClick={onClick} />;
}
