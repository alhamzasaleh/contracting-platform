import { ProjectView } from "@/components/projects/project-views";
import { SAMPLE_PROJECT } from "../../../sample-projects";

/** A project whose contract has no warranty: «الضمان: بدون ضمان», no maintenance button. */
export default function P() {
  return (
    <ProjectView
      data={{ ...SAMPLE_PROJECT, contract: { ...SAMPLE_PROJECT.contract, warranty_months: 0 }, dates: { ...SAMPLE_PROJECT.dates!, warrantyEnd: null } }}
      base="/dev/preview"
    />
  );
}
