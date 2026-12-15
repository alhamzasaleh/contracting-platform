import { getTranslations } from "next-intl/server";
import { ProjectsTabs } from "@/components/projects/project-views";
import { PageHeader } from "@/components/shell/app-shell";
import { SubList } from "@/components/subcontractors/sub-list";
import { previewNoop } from "../../../preview-actions";
import { SAMPLE_SUB_LIST as SAMPLE_SUBS } from "../../../sample-subs";

export default async function P() {
  const t = await getTranslations("subs");
  return (
    <div className="min-w-0">
      <PageHeader title={t("listTitle")} description={t("listSub")} />
      <ProjectsTabs base="/dev/preview" subs />
      <SubList data={SAMPLE_SUBS} base="/dev/preview" actions={{ saveSub: previewNoop as never }} />
    </div>
  );
}
