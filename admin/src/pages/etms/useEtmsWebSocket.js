import { useEffect, useRef, useState } from "react";

/**
 * Connects to the backend ETMS WebSocket telematics hub (/ws/etms).
 * Automatically reconnects on drop and exposes `wsConnected` status.
 */
export function useEtmsWebSocket({ enabled = true, onTelemetry, onEvent } = {}) {
  const [wsConnected, setWsConnected] = useState(false);
  const onTelemetryRef = useRef(onTelemetry);
  const onEventRef = useRef(onEvent);

  onTelemetryRef.current = onTelemetry;
  onEventRef.current = onEvent;

  useEffect(() => {
    if (!enabled || typeof window === "undefined" || !("WebSocket" in window)) return;

    let closed = false;
    let ws = null;
    let retryTimer = null;
    let backoffMs = 2000;

    const connect = () => {
      if (closed) return;
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      const url = `${proto}//${window.location.host}/ws/etms`;
      try {
        ws = new WebSocket(url);
      } catch (_) {
        scheduleReconnect();
        return;
      }

      ws.onopen = () => {
        if (closed) return;
        backoffMs = 2000;
        setWsConnected(true);
      };

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          if (msg?.type === "telemetry") {
            onTelemetryRef.current?.(msg);
          } else if (msg?.type && msg.type !== "connected" && msg.type !== "pong") {
            onEventRef.current?.(msg);
          }
        } catch (_) {}
      };

      ws.onclose = () => {
        if (closed) return;
        setWsConnected(false);
        scheduleReconnect();
      };

      ws.onerror = () => {
        try { ws?.close(); } catch (_) {}
      };
    };

    const scheduleReconnect = () => {
      if (closed) return;
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => {
        backoffMs = Math.min(backoffMs * 1.5, 10000);
        connect();
      }, backoffMs);
    };

    connect();

    return () => {
      closed = true;
      clearTimeout(retryTimer);
      try { ws?.close(); } catch (_) {}
      setWsConnected(false);
    };
  }, [enabled]);

  return { wsConnected };
}
