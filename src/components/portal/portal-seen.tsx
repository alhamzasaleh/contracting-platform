"use client";
import * as React from "react";

/**
 * Tells the server the client opened his page (once per page load, from the browser only —
 * a link preview never runs it). Nothing is shown and a failure is ignored.
 */
export function PortalSeen({ number, token }: { number: string; token: string }) {
  React.useEffect(() => {
    void fetch("/api/portal/seen", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ number, token }), keepalive: true }).catch(() => {});
  }, [number, token]);
  return null;
}
