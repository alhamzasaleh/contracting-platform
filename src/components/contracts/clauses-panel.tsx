"use client";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";
import { toast } from "sonner";
import { Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import type { ActionResult } from "@/lib/actions";
import type { ContractTermsConfig } from "@/lib/contracts/terms";
import { ClausesEditor } from "./clauses-editor";
import { settle } from "@/lib/client/action";
import { useFailureText } from "@/lib/client/failure-text";

/** Settings → contract clauses (company template), or one contract's clauses before acceptance. */
export function ClausesPanel({
  initial, save, template, mode, dialog = false, warranty,
}: {
  /** the contract's warranty months (contract mode): without one its value isn't offered */
  warranty?: number;
  initial: ContractTermsConfig;
  save?: (terms: ContractTermsConfig) => Promise<ActionResult>;
  /** company template, offered as a starting point on a contract */
  template?: ContractTermsConfig | null;
  mode: "template" | "contract";
  /** the project file: one line with «تعديل البنود», the editor opens in a dialog (Sara, Dec 2026) */
  dialog?: boolean;
}) {
  const t = useTranslations("clauses");
  const tc = useTranslations("common");
  const failure = useFailureText();
  const router = useRouter();
  const [terms, setTerms] = React.useState<ContractTermsConfig>(initial);
  const [pending, start] = React.useTransition();
  const [open, setOpen] = React.useState(false);
  const saveButton = (
    <Button
      loading={pending}
      onClick={() =>
        start(async () => {
          if (!save) {
            setOpen(false);
            return void toast(t("saved"));
          }
          const r = await settle(() => save(terms));
          if (r.ok) {
            toast.success(t("saved"));
            setOpen(false);
            router.refresh();
          } else toast.error(failure(r.error) ?? tc("error"));
        })
      }
    >
      {t("save")}
    </Button>
  );
  const fromTemplate = template && mode === "contract" && (
    <Button variant="secondary" onClick={() => setTerms(template)}>
      {t("fromTemplate")}
    </Button>
  );
  if (dialog)
    return (
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-border bg-surface p-4" data-testid="clauses-line">
        <p className="grid gap-0.5 text-[13px]">
          <span className="text-[15px] font-bold">{t("contractTitle")}</span>
          <span className="text-muted-foreground">{t("contractHint")}</span>
        </p>
        <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (o) setTerms(initial); }}>
          <DialogTrigger asChild>
            <Button variant="secondary" data-testid="edit-clauses">
              <Pencil /> {t("editClauses")}
            </Button>
          </DialogTrigger>
          {/* «حفظ» stays at hand on a phone: the footer is pinned, the values bar sits above it (Sara, Dec 2026) */}
          <DialogContent className="max-w-3xl [--clause-footer:4.75rem]">
            <DialogHeader>
              <DialogTitle>{t("contractTitle")}</DialogTitle>
              <DialogDescription>{t("contractHint")}</DialogDescription>
            </DialogHeader>
            <DialogBody>
              <ClausesEditor value={terms} onChange={setTerms} warranty={mode === "contract" ? warranty : undefined} />
            </DialogBody>
            <DialogFooter className="sticky bottom-0 z-20 flex flex-row flex-wrap gap-2 bg-surface" data-testid="clauses-footer">
              {saveButton}
              {fromTemplate}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </section>
    );
  return (
    <Card className="[--clause-footer:4.25rem]">
      <CardHeader>
        <CardTitle>{mode === "template" ? t("pageTitle") : t("contractTitle")}</CardTitle>
        <CardDescription>{mode === "template" ? t("pageHint") : t("contractHint")}</CardDescription>
      </CardHeader>
      <CardContent>
        <ClausesEditor value={terms} onChange={setTerms} warranty={mode === "contract" ? warranty : undefined} />
      </CardContent>
      <CardFooter className="sticky bottom-0 z-20 flex flex-wrap gap-2 bg-surface" data-testid="clauses-footer">
        {saveButton}
        {fromTemplate}
      </CardFooter>
    </Card>
  );
}
