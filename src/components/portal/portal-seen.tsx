"use client";
import * as React from "react";

/**
 * Tells the server the client opened his page (once per page load, from the browser only —
 * a link preview never runs it). Nothing is shown and a failure is ignored.
 */
export function PortalSeen({ number, token, path = "/api/portal/seen" }: { number: string; token: string; /** the client's own page uses /api/client-page/seen */ path?: string }) {
  React.useEffect(() => {
    void fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ number, token }), keepalive: true }).catch(() => {});
  }, [number, token, path]);
  return null;
}
