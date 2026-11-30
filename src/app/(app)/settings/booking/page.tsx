import { BookingSettingsForm } from "@/components/settings/booking-settings";
import { can, requirePermission } from "@/lib/auth/session";
import { DEFAULT_BOOKING } from "@/lib/site";
import { createClient } from "@/lib/supabase/server";
import { saveBookingSettings } from "../actions";

/** Settings → «الحجز من الموقع»: service cities, survey days / hours and the gap between visits. */
export default async function BookingSettingsPage() {
  const session = await requirePermission("settings.manage");
  const { data } = await (await createClient())
    .from("booking_settings")
    .select("cities, work_days, day_start, day_end, slot_minutes, days_ahead")
    .eq("organization_id", session.organization.id)
    .maybeSingle();
  const values = data
    ? { ...data, day_start: data.day_start.slice(0, 5), day_end: data.day_end.slice(0, 5), work_days: data.work_days.map(Number) }
    : DEFAULT_BOOKING;
  return <BookingSettingsForm values={values} canEdit={can(session, "settings.manage")} onSave={saveBookingSettings} />;
}
