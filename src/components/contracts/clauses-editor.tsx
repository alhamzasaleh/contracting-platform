"use client";
import { Braces, ChevronDown, Eye, EyeOff, Plus, RotateCcw, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { CLAUSE_KEYS, PLACEHOLDERS, clauseShown, clauseStored, type ClauseKey, type ContractTermsConfig } from "@/lib/contracts/terms";
import { cn } from "@/lib/utils";
import { IconButton } from "@/components/ui/icon-action";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

/** Message keys that make up each standard clause's text (raw, with {placeholders}). */
const SOURCES: Partial<Record<ClauseKey, string[]>> = {
  annex: ["s_annexBody"], scope: ["s_scope_full"], specs: ["s_specsBody"], value: ["s_valueNoVat", "s_valueUnit"], payments: ["s_paymentsBody", "s_paymentsLate"],
  duration: ["s_durationBody"], first: ["o1_execute", "o1_supply", "o1_safety", "o1_clean", "o1_warranty"], second: ["o2_site", "o2_utilities", "o2_approve", "o2_pay"],
  handover: ["s_handoverBody"], additional: ["s_additionalBody"], warranty: ["s_warrantyBody"], termination: ["s_terminationBody"], force: ["s_forceBody"],
  notices: ["s_noticesBody"], law: ["s_lawBody"], signing: ["s_signingBody"],
};
const LISTS: ClauseKey[] = ["first", "second"];
/** a clause's text as saved (with its codes): the schema's limit */
const MAX_TEXT = 4000;
const EDITABLE = CLAUSE_KEYS.filter((k) => k !== "extra");

/**
 * Owner's control over the contract text: hide a clause, rename it, replace its
 * text, and add his own clauses after any clause. Tables stay automatic.
 */
export function ClausesEditor({ value, onChange, warranty }: {
  value: ContractTermsConfig;
  onChange: (v: ContractTermsConfig) => void;
  /** one contract's warranty months (0 = none: its value isn't offered); undefined = the company template */
  warranty?: number;
}) {
  const t = useTranslations("contract");
  const tc = useTranslations("clauses");
  const [open, setOpen] = React.useState<ClauseKey | null>(null);
  const [draft, setDraft] = React.useState({ title: "", body: "", after: "second" as ClauseKey });
  const overrides = value.overrides ?? {};
  // values are shown as Arabic tags «[أشهر الضمان]», saved as their codes {warranty} (Sara, Dec 2026)
  const tags = Object.fromEntries(PLACEHOLDERS.map((p) => [p, tc(`tag_${p}`)]));
  const shown = (s: string) => clauseShown(s, tags);
  const stored = (s: string) => clauseStored(s, tags);
  // the text field last used: a value chip goes in at its cursor (Sara, Dec 2026)
  // which text it is, not a saved setter: the write uses this render's state (a title typed since stays)
  type Aim = { kind: "clause"; key: ClauseKey } | { kind: "custom"; id: string } | { kind: "draft" };
  const target = React.useRef<{ el: HTMLTextAreaElement; aim: Aim } | null>(null);
  const [hasTarget, setHasTarget] = React.useState(false);
  // one focus handler for every text field: which text it is comes from its data-aim
  const onAim = (e: React.FocusEvent<HTMLTextAreaElement>) => {
    const [kind, id] = (e.currentTarget.dataset.aim ?? "").split(":");
    const a: Aim | null = kind === "clause" ? { kind, key: id as ClauseKey } : kind === "custom" ? { kind, id } : kind === "draft" ? { kind } : null;
    if (!a) return;
    target.current = { el: e.currentTarget, aim: a };
    setHasTarget(true);
  };
  const write = (a: Aim, v: string) => {
    if (a.kind === "clause") setOverride(a.key, { body: v === defaultText(a.key) ? null : v });
    else if (a.kind === "custom") onChange({ ...value, custom: custom.map((x) => (x.id === a.id ? { ...x, body: v } : x)) });
    else setDraft((d) => ({ ...d, body: v }));
  };
  const insert = (p: string) => {
    const at = target.current;
    if (!at || !at.el.isConnected) {
      // its clause was folded or removed: nothing to write into until another text is tapped
      target.current = null;
      setHasTarget(false);
      return;
    }
    const { el } = at;
    const token = `[${tags[p]}]`;
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? start;
    const next = stored(el.value.slice(0, start) + token + el.value.slice(end));
    // over the limit nothing goes in: never cut the text's end (nor a code in two)
    if (next.length > MAX_TEXT) return;
    write(at.aim, next);
    requestAnimationFrame(() => {
      // never scroll: the text stays where the owner was writing
      el.focus({ preventScroll: true });
      el.setSelectionRange(start + token.length, start + token.length);
    });
  };
  const custom = value.custom ?? [];
  // a contract without a warranty has no «أشهر الضمان» to put in (Sara, Dec 2026)
  const values = PLACEHOLDERS.filter((p) => !(warranty === 0 && p === "warranty"));
  // the note on texts using the warranty only where it can matter: a text uses it, and the contract may have none
  const usesWarranty = [...custom.map((c) => c.body), ...Object.values(overrides).map((o) => o?.body ?? "")].some((s) => s.includes("{warranty}"));
  const warrantyNote = usesWarranty && !warranty;

  const defaultText = (key: ClauseKey) =>
    (SOURCES[key] ?? [])
      .map((m) => (t.raw(m) as string).replace(/\{n\}/g, "{warranty}"))
      .map((s) => (LISTS.includes(key) ? `- ${s}` : s))
      .join("\n");
  const setOverride = (key: ClauseKey, patch: { title?: string | null; body?: string | null; hidden?: boolean }) => {
    const next = { ...overrides, [key]: { ...overrides[key], ...patch } };
    const o = next[key]!;
    if (!o.hidden && !o.title && !o.body) delete next[key];
    onChange({ ...value, overrides: next });
  };

  return (
    // data-editor: the floating assistant steps aside on phones / iPad (Sara, Dec 2026)
    <div className="grid gap-4" data-editor>
      <div className="grid gap-1.5 text-[13px] text-muted-foreground">
        <p>{tc("hint")}</p>
        {warrantyNote && <p data-testid="clause-warranty-note">{tc("warrantyNote", { warranty: `[${tags.warranty}]` })}</p>}
      </div>
      <ol className="grid gap-2">
        {EDITABLE.filter((k) => !(warranty === 0 && k === "warranty" && !custom.some((c) => c.after === k))).map((key, i) => {
          const o = overrides[key];
          const changed = !!(o?.title || o?.body);
          return (
            <li key={key} className={cn("rounded-2xl border bg-surface", o?.hidden ? "border-dashed border-border opacity-60" : "border-border")}>
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                <button type="button" onClick={() => setOpen(open === key ? null : key)} className="flex min-h-11 min-w-0 items-center gap-2 text-start font-semibold" aria-expanded={open === key}>
                  <span className="text-muted-foreground tabular-nums">{i + 1}.</span>
                  <span className="truncate">{o?.title || t(`s_${key}`)}</span>
                  {changed && <span className="rounded-full bg-primary-soft px-2 py-0.5 text-[11px] text-primary">{tc("edited")}</span>}
                  <ChevronDown className={cn("size-4 shrink-0 transition-transform", open === key && "rotate-180")} />
                </button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setOverride(key, { hidden: !o?.hidden })}>
                  {o?.hidden ? <Eye /> : <EyeOff />} {o?.hidden ? tc("show") : tc("hide")}
                </Button>
              </div>
              {open === key && (
                <div className="grid gap-3 border-t border-border p-4">
                  <Field id={`t-${key}`} label={tc("title")}>
                    <Input value={o?.title ?? ""} placeholder={t(`s_${key}`)} maxLength={120} onChange={(e) => setOverride(key, { title: e.target.value || null })} />
                  </Field>
                  <Field id={`b-${key}`} label={tc("text")} hint={key === "scope" || key === "specs" || key === "payments" ? tc("tableStays") : undefined}>
                    <GrowArea rows={5} value={shown(o?.body ?? defaultText(key))} data-aim={`clause:${key}`} onFocus={onAim} onChange={(e) => { const v = stored(e.target.value); if (v.length > MAX_TEXT) return; setOverride(key, { body: v === defaultText(key) ? null : v }); }} />
                  </Field>
                  {/* the system applies the period (two working days): an own text without it may say something else */}
                  {key === "handover" && o?.body && !o.body.includes("{period}") && (
                    <p className="rounded-2xl bg-warning-soft px-3 py-2 text-[12px]">{t("handoverNoPeriod", { period: `[${tags.period}]` })}</p>
                  )}
                  {changed && (
                    <Button type="button" size="sm" variant="secondary" className="justify-self-start" onClick={() => setOverride(key, { title: null, body: null })}>
                      <RotateCcw /> {tc("reset")}
                    </Button>
                  )}
                </div>
              )}
              {custom.filter((c) => c.after === key).map((c) => (
                <div key={c.id} className="grid gap-2 border-t border-border bg-primary-soft/30 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-full bg-primary-soft px-2 py-0.5 text-[12px] font-semibold text-primary">{tc("added")}</span>
                    <IconButton label={tc("remove")} onClick={() => onChange({ ...value, custom: custom.filter((x) => x.id !== c.id) })}>
                      <Trash2 />
                    </IconButton>
                  </div>
                  <Input value={c.title} maxLength={120} aria-label={tc("title")} onChange={(e) => onChange({ ...value, custom: custom.map((x) => (x.id === c.id ? { ...x, title: e.target.value } : x)) })} />
                  <GrowArea rows={3} value={shown(c.body)} aria-label={tc("text")} data-aim={`custom:${c.id}`} onFocus={onAim} onChange={(e) => { const v = stored(e.target.value); if (v.length > MAX_TEXT) return; onChange({ ...value, custom: custom.map((x) => (x.id === c.id ? { ...x, body: v } : x)) }); }} />
                </div>
              ))}
            </li>
          );
        })}
      </ol>

      <div className="grid gap-3 rounded-2xl border border-dashed border-border p-4">
        <p className="font-semibold">{tc("addTitle")}</p>
        <Field id="new-title" label={tc("title")}>
          <Input value={draft.title} maxLength={120} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
        </Field>
        <Field id="new-body" label={tc("text")}>
          <GrowArea rows={3} value={shown(draft.body)} data-aim="draft" onFocus={onAim} onChange={(e) => { const v = stored(e.target.value); if (v.length <= MAX_TEXT) setDraft({ ...draft, body: v }); }} />
        </Field>
        <Field id="new-after" label={tc("after")}>
          <NativeSelect value={draft.after} onChange={(e) => setDraft({ ...draft, after: e.target.value as ClauseKey })}>
            {/* a contract without a warranty has no warranty clause to add after (Sara, Dec 2026) */}
            {EDITABLE.filter((k) => !(warranty === 0 && k === "warranty")).map((k) => (
              <option key={k} value={k}>{overrides[k]?.title || t(`s_${k}`)}</option>
            ))}
          </NativeSelect>
        </Field>
        <Button
          type="button"
          className="justify-self-start"
          disabled={!draft.title.trim() || !draft.body.trim() || custom.length >= 30}
          onClick={() => {
            onChange({ ...value, custom: [...custom, { id: newClauseId(), title: draft.title.trim(), body: draft.body.trim(), after: draft.after }] });
            setDraft({ title: "", body: "", after: draft.after });
          }}
        >
          <Plus /> {tc("add")}
        </Button>
      </div>

      {/* the values stay under the thumb while a text is being written: each goes in at its cursor, the page never moves */}
      {hasTarget && (
        <div className="sticky bottom-[var(--clause-footer,0px)] z-10 -mx-1 grid gap-1.5 border-t border-border bg-surface px-1 pt-2 pb-[calc(env(safe-area-inset-bottom)+0.5rem)]" data-testid="clause-values-bar">
          <p className="text-[12px] text-muted-foreground max-sm:hidden">{tc("valuesBar")}</p>
          {/* phones: one button opens every value (a row showed 3 of 10 — Sara, Dec 2026); wider screens: all as chips */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="secondary" className="justify-self-start sm:hidden" data-testid="clause-values-menu">
                <Braces /> {tc("insertValue")}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" side="top" onCloseAutoFocus={(e) => e.preventDefault()}>
              {values.map((p) => (
                <DropdownMenuItem key={p} onSelect={() => insert(p)}>{tags[p]}</DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <ul className="flex flex-wrap gap-1.5 max-sm:hidden" data-testid="clause-values">
            {values.map((p) => (
              <li key={p}>
                <button
                  type="button"
                  title={tc(`ph_${p}`)}
                  // keep the text field's cursor: the chip never takes the focus
                  onPointerDown={(e) => e.preventDefault()}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => insert(p)}
                  className="min-h-11 rounded-full border border-border bg-surface px-3 text-[13px] whitespace-nowrap text-foreground transition-colors hover:border-primary/40"
                >
                  {tags[p]}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** A new own clause's id (outside render). */
function newClauseId() {
  return `c-${Date.now().toString(36)}`;
}

/** A text box that grows with its text (a long clause shows whole, no inner scrolling). */
function GrowArea(props: React.ComponentProps<typeof Textarea>) {
  const ref = React.useRef<HTMLTextAreaElement>(null);
  const fit = React.useCallback(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, []);
  React.useLayoutEffect(fit, [props.value, fit]);
  // a turned iPad or a late font changes the lines: fit again when the width changes
  React.useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let width = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth !== width) {
        width = el.clientWidth;
        fit();
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fit]);
  return <Textarea {...props} ref={ref} className="min-h-28 resize-none overflow-hidden" />;
}
