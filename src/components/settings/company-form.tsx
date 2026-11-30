"use client";
import { useTranslations } from "next-intl";
import * as React from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import type { ActionResult } from "@/lib/actions";
import type { CompanyInput } from "@/lib/validation/company";
import { settle } from "@/lib/client/action";
import { useFailureText } from "@/lib/client/failure-text";

export type CompanyValues = {
  name: string;
  legal_name: string | null;
  legal_name_en?: string | null;
  cr_number: string | null;
  vat_number: string | null;
  phone: string | null;
  whatsapp: string | null;
  email: string | null;
  city: string | null;
  address: string | null;
  signatory_name: string | null;
  signatory_title: string | null;
  bank_name?: string | null;
  bank_account_name?: string | null;
  bank_iban?: string | null;
};

const LABELS: Partial<Record<keyof CompanyValues, string>> = {
  legal_name: "legalName",
  legal_name_en: "legalNameEn",
  cr_number: "crNumber",
  vat_number: "vatNumber",
  signatory_name: "signatoryName",
  signatory_title: "signatoryTitle",
  bank_name: "bankName",
  bank_account_name: "bankAccountName",
  bank_iban: "bankIban",
};

export function CompanyForm({
  values,
  canEdit,
  onSave,
}: {
  values: CompanyValues;
  canEdit: boolean;
  onSave?: (input: CompanyInput) => Promise<ActionResult>;
}) {
  const t = useTranslations();
  const failure = useFailureText();
  const [pending, startTransition] = React.useTransition();
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [dirty, setDirty] = React.useState(false);

  const msg = (key?: string) => {
    if (!key) return undefined;
    if (key === "required") return t("common.required");
    if (key === "phoneInvalid") return t("auth.phoneInvalid");
    return t(`settings.${key}` as "settings.crInvalid");
  };

  const submit = (fd: FormData) => {
    if (!onSave) {
      toast(t("preview.banner"));
      return;
    }
    const input = Object.fromEntries(
      ["name", "legal_name", "legal_name_en", "cr_number", "vat_number", "phone", "whatsapp", "email", "city", "address", "signatory_name", "signatory_title", "bank_name", "bank_account_name", "bank_iban"].map((k) => [k, String(fd.get(k) ?? "")]),
    ) as CompanyInput;
    startTransition(async () => {
      const r = await settle(() => onSave(input));
      if (r.ok) {
        setErrors({});
        setDirty(false);
        toast.success(t("common.saved"));
      } else {
        setErrors(r.fieldErrors ?? {});
        if (!r.fieldErrors) toast.error(failure(r.error) ?? (r.error === "noAccess" ? t("common.noAccess") : t.has(`errors.${r.error}`) ? t(`errors.${r.error}`) : t("common.error")));
      }
    });
  };

  const field = (name: keyof CompanyValues, opts: { ltr?: boolean; inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"]; optional?: boolean; autoComplete?: string; hint?: string } = {}) => (
    <Field id={`company-${name}`} label={t(`settings.${LABELS[name] ?? name}` as "settings.name")} error={msg(errors[name])} hint={opts.hint} optional={opts.optional ? t("common.optional") : undefined}>
      <Input
        name={name}
        defaultValue={values[name] ?? ""}
        disabled={!canEdit}
        dir={opts.ltr ? "ltr" : undefined}
        inputMode={opts.inputMode}
        autoComplete={opts.autoComplete ?? "off"}
        className={opts.ltr ? "font-latin rtl:text-right" : undefined}
      />
    </Field>
  );

  // onSubmit, not a form action: React resets a form after its action, which would wipe what was typed when saving fails
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit(new FormData(e.currentTarget));
      }}
      onChange={() => setDirty(true)}
      noValidate
    >
      <Card className="@container">
        <CardHeader>
          <CardTitle>{t("settings.companyTitle")}</CardTitle>
          <CardDescription>{t("settings.companyHint")}</CardDescription>
        </CardHeader>
        <CardContent className="field-row gap-x-5 gap-y-5 @xl:grid-cols-2">
          {field("name", { autoComplete: "organization" })}
          {field("legal_name", { optional: true })}
          {field("legal_name_en", { ltr: true, optional: true, hint: t("settings.legalNameEnHint") })}
          {field("cr_number", { ltr: true, inputMode: "numeric" })}
          {field("vat_number", { ltr: true, inputMode: "numeric", optional: true, hint: t("settings.vatHint") })}
          {field("phone", { ltr: true, inputMode: "tel", optional: true })}
          {field("whatsapp", { ltr: true, inputMode: "tel", optional: true, hint: t("settings.whatsappHint") })}
          {field("email", { ltr: true, inputMode: "email", optional: true })}
          {field("city", { optional: true })}
          <Field id="company-address" label={t("settings.address")} optional={t("common.optional")} className="@xl:col-span-2" error={msg(errors.address)}>
            <Textarea name="address" defaultValue={values.address ?? ""} disabled={!canEdit} rows={2} />
          </Field>
          {field("signatory_name", { optional: true, hint: t("settings.signatoryHint") })}
          {field("signatory_title", { optional: true })}
          <div className="@xl:col-span-2 border-t border-border pt-4">
            <p className="text-[15px] font-bold">{t("settings.bankTitle")}</p>
            <p className="mt-1 text-[13px] text-muted-foreground">{t("settings.bankHint")}</p>
          </div>
          {field("bank_name", { optional: true })}
          {field("bank_account_name", { optional: true, hint: t("settings.bankAccountNameHint") })}
          {field("bank_iban", { ltr: true, optional: true, hint: t("settings.bankIbanHint") })}
        </CardContent>
        {canEdit && (
          <CardFooter>
            <Button type="submit" loading={pending} disabled={!dirty}>
              {pending ? t("common.saving") : t("common.save")}
            </Button>
          </CardFooter>
        )}
      </Card>
    </form>
  );
}
