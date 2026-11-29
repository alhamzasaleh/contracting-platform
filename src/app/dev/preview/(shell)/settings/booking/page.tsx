import { BookingSettingsForm } from "@/components/settings/booking-settings";
import { DEFAULT_BOOKING } from "@/lib/site";
import { previewNoop } from "../../../preview-actions";

export default function PreviewBookingSettings() {
  return <BookingSettingsForm canEdit values={{ ...DEFAULT_BOOKING, cities: ["الرياض", "الخرج", "الدرعية"] }} onSave={previewNoop} />;
}
