import { SiteView } from "@/components/site/site-view";
import { updatePreferences } from "@/app/actions/preferences";
import { waHref } from "@/lib/whatsapp-link";
import { SAMPLE_BOOKING } from "../../sample-requests";
import { SAMPLE_LOGO } from "../../sample-logo";

/** The public site with every service hidden in the settings: no booking form, WhatsApp instead (preview). */
export default function PreviewSiteNoServices() {
  return (
    <SiteView
      base="/dev/preview"
      name="Last Coat"
      logoUrl={SAMPLE_LOGO}
      onLanguage={updatePreferences}
      company={{ name: "مؤسسة لاست كوت", cr: "7012345678", vat: null }}
      services={[]}
      booking={SAMPLE_BOOKING}
      whatsappHref={waHref("966552972200", "السلام عليكم، أبي أستفسر عن خدماتكم")}
      followHref={waHref("966552972200", "السلام عليكم، أبي رابط متابعة مشروعي")}
    />
  );
}
