import { createHash } from "node:crypto";

export type TransferFileType = "image/jpeg" | "image/png" | "application/pdf";

/** a transfer receipt the server keeps: ≤ 4 MB (the bucket allows 5) */
export const MAX_TRANSFER_FILE = 4 * 1024 * 1024;

/** the file's own bytes decide its type (never the name or the browser's claim) */
export function transferFileType(b: Uint8Array): TransferFileType | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d) return "application/pdf";
  return null;
}

/** the receipt in a form: its bytes, checked type and SHA-256 (the same file twice is flagged) */
export async function transferFile(f: FormDataEntryValue | null): Promise<{ ok: true; bytes: Uint8Array; type: TransferFileType; hash: string } | { ok: false; error: "invalid" | "fileTooLarge" | "fileType" }> {
  if (!(f instanceof File) || f.size === 0) return { ok: false, error: "invalid" };
  if (f.size > MAX_TRANSFER_FILE) return { ok: false, error: "fileTooLarge" };
  const bytes = new Uint8Array(await f.arrayBuffer());
  const type = transferFileType(bytes);
  if (!type) return { ok: false, error: "fileType" };
  return { ok: true, bytes, type, hash: createHash("sha256").update(bytes).digest("hex") };
}

export const transferFileExt = (t: TransferFileType) => (t === "application/pdf" ? "pdf" : t === "image/png" ? "png" : "jpg");
