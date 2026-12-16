import { getTranslations } from "next-intl/server";
import { ProjectsTabs } from "@/components/projects/project-views";
import { PageHeader } from "@/components/shell/app-shell";
import { SubList } from "@/components/subcontractors/sub-list";
import { previewFindSubPhone, previewNoop } from "../../../preview-actions";
import { subsWithPhones } from "../../../sample-subs";

/** `?phone=none`: a running subcontractor without a phone and one with an old landline (piece 4a). */
export default async function P({ searchParams }: { searchParams: Promise<{ phone?: string }> }) {
  const SAMPLE_SUBS = subsWithPhones((await searchParams).phone);
  const t = await getTranslations("subs");
  return (
    <div className="min-w-0">
      <PageHeader title={t("listTitle")} description={t("listSub")} />
      <ProjectsTabs base="/dev/preview" subs />
      <SubList data={SAMPLE_SUBS} base="/dev/preview" actions={{ saveSub: previewNoop as never, findPhone: previewFindSubPhone }} />
    </div>
  );
}
