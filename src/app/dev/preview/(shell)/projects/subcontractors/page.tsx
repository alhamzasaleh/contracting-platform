import { getTranslations } from "next-intl/server";
import { ProjectsTabs } from "@/components/projects/project-views";
import { PageHeader } from "@/components/shell/app-shell";
import { SubList } from "@/components/subcontractors/sub-list";
import { previewFindSubPhone, previewNoop } from "../../../preview-actions";
import { subsWithPhones } from "../../../sample-subs";

/** `?view=owed` = the payday notice's link (piece 4d). `?phone=none`: a running subcontractor without a phone and one with an old landline (piece 4a). */
export default async function P({ searchParams }: { searchParams: Promise<{ phone?: string; view?: string }> }) {
  const sp = await searchParams;
  const SAMPLE_SUBS = subsWithPhones(sp.phone);
  const view = sp.view === "owed" || sp.view === "review" || sp.view === "stopped" ? sp.view : "all";
  const t = await getTranslations("subs");
  return (
    <div className="min-w-0">
      <PageHeader title={t("listTitle")} description={t("listSub")} />
      <ProjectsTabs base="/dev/preview" subs />
      <SubList data={SAMPLE_SUBS} base="/dev/preview" actions={{ saveSub: previewNoop as never, findPhone: previewFindSubPhone }} initialView={view} />
    </div>
  );
}
