/**
 * What the login form says when Face ID / fingerprint sign-in fails (owner, Nov 2026: it used to
 * stay silent for anything that looked like a cancellation). Every failure says something, with a
 * short technical code — the browser's error name and the library's code, never the message text.
 */
export type PasskeyFailure = { key: "auth.passkeyCancelled" | "auth.passkeyNone" | "auth.passkeyFailed"; detail: string };

export function passkeyFailure(e: unknown): PasskeyFailure {
  if (!(e instanceof Error)) return { key: "auth.passkeyFailed", detail: "unknown" };
  const raw = (e as Error & { code?: unknown }).code;
  const code = typeof raw === "string" ? raw : "";
  const cause = (e as { cause?: unknown }).cause;
  const name = cause instanceof Error ? cause.name : e.name;
  const shownCode = code && code !== "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY" ? code : "";
  const detail = [name, shownCode].filter(Boolean).join(" · ") || "unknown";
  if (code === "ERROR_CEREMONY_ABORTED" || name === "NotAllowedError" || name === "AbortError") return { key: "auth.passkeyCancelled", detail };
  if (/not.?found/i.test(`${code} ${e.message}`)) return { key: "auth.passkeyNone", detail };
  return { key: "auth.passkeyFailed", detail };
}
