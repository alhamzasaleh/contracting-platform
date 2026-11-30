import QRCode from "qrcode";
import { useTranslations } from "next-intl";

/**
 * A QR holding the company's IBAN itself (owner, Nov 2026) — no link: scanning it copies the IBAN,
 * to paste into any bank's app. Drawn here (no external service), so it prints in documents and PDFs.
 */
export function ibanQrPath(iban: string): { size: number; path: string } {
  const m = QRCode.create(iban, { errorCorrectionLevel: "M" }).modules;
  let path = "";
  for (let y = 0; y < m.size; y++) for (let x = 0; x < m.size; x++) if (m.data[y * m.size + x]) path += `M${x} ${y}h1v1h-1z`;
  return { size: m.size, path };
}

export function IbanQr({ iban, className }: { iban: string; className?: string }) {
  const t = useTranslations("invoice");
  const { size, path } = ibanQrPath(iban);
  return (
    <figure className={`grid justify-items-center gap-1 ${className ?? ""}`} data-testid="iban-qr">
      <svg viewBox={`-4 -4 ${size + 8} ${size + 8}`} className="size-28 bg-white" role="img" aria-label={t("ibanQr")} shapeRendering="crispEdges">
        <path d={path} fill="#22262A" />
      </svg>
      <figcaption className="text-[10px] text-doc-muted">{t("ibanQr")}</figcaption>
    </figure>
  );
}
