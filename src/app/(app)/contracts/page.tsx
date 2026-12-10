import { permanentRedirect } from "next/navigation";

/** Contracts live in the projects list (owner, Dec 2026: one file per project). */
export default function ContractsPage() {
  permanentRedirect("/projects");
}
