import { ScheduleView } from "@/components/schedule/schedule-view";
import { previewFindSubPhone, previewNoop } from "../../preview-actions";
import { SAMPLE_SCHEDULE, SAMPLE_TODAY } from "../../sample-schedule";

export default function P() {
  return <ScheduleView data={SAMPLE_SCHEDULE} today={SAMPLE_TODAY} base="/dev/preview" subPageLinks actions={{ saveTeam: previewNoop, saveEntry: previewNoop, deleteEntry: previewNoop, findSubPhone: previewFindSubPhone }} />;
}
