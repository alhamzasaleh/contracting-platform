import { describe, expect, it } from "vitest";
import { passkeyFailure } from "@/lib/client/passkey-error";

/**
 * Face ID «did nothing» on the iPad and on Android (owner, Nov 2026): the login form stayed silent
 * for any error whose text said "abort" / "NotAllowed", treating it as the user cancelling. Now every
 * failure says something and carries a short technical code the owner can read out (and the server logs).
 */
const err = (name: string, message: string, code?: string) => Object.assign(new Error(message), { code, cause: Object.assign(new Error(message), { name }) });

describe("passkeyFailure", () => {
  it("never stays silent, whatever the browser said", () => {
    for (const e of [
      err("AbortError", "Authentication ceremony was sent an abort signal", "ERROR_CEREMONY_ABORTED"),
      err("NotAllowedError", "The operation either timed out or was not allowed.", "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY"),
      err("NotAllowedError", "This request has been cancelled by the user.", "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY"),
      err("SecurityError", 'The RP ID "lastcoat.sa" is invalid for this domain', "ERROR_INVALID_RP_ID"),
      new Error("Load failed"),
    ]) {
      const f = passkeyFailure(e);
      expect(f.key).toMatch(/^auth\.passkey/);
      expect(f.detail.length).toBeGreaterThan(0);
    }
  });

  it("the technical code names the browser's error and the library's code, nothing personal", () => {
    expect(passkeyFailure(err("SecurityError", "x", "ERROR_INVALID_RP_ID")).detail).toBe("SecurityError · ERROR_INVALID_RP_ID");
    expect(passkeyFailure(err("NotAllowedError", "x", "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY")).detail).toBe("NotAllowedError");
    expect(passkeyFailure(new Error("Load failed")).detail).toBe("Error");
    expect(passkeyFailure("boom").detail).toBe("unknown");
  });

  it("a cancelled or timed-out sheet says how to try again, not that something broke", () => {
    expect(passkeyFailure(err("NotAllowedError", "x", "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY")).key).toBe("auth.passkeyCancelled");
    expect(passkeyFailure(err("AbortError", "x", "ERROR_CEREMONY_ABORTED")).key).toBe("auth.passkeyCancelled");
  });

  it("no key for this site on the device → enable it after a code sign-in", () => {
    expect(passkeyFailure(Object.assign(new Error("passkey not found"), { code: "passkey_not_found" })).key).toBe("auth.passkeyNone");
  });

  it("anything else → failed, try again or use the code", () => {
    expect(passkeyFailure(err("SecurityError", "x", "ERROR_INVALID_RP_ID")).key).toBe("auth.passkeyFailed");
    expect(passkeyFailure(new Error("Load failed")).key).toBe("auth.passkeyFailed");
  });
});
