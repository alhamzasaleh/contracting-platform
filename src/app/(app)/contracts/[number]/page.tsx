import { permanentRedirect } from "next/navigation";

/** The contract page is now the project file (owner, Dec 2026): old links (notifications, WhatsApp) keep working. */
export default async function ContractPage({ params }: { params: Promise<{ number: string }> }) {
  const { number } = await params;
  permanentRedirect(`/projects/${encodeURIComponent(decodeURIComponent(number))}`);
}
