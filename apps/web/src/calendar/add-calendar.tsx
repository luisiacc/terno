/**
 * Plan 532: Add calendars. Each account with one press that brings in all of its calendars, nothing to type; a new
 * calendar or a subscription is a step beside it, already named.
 */
import type { Account } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@terno/ui/components/dialog";
import { Input } from "@terno/ui/components/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@terno/ui/components/select";
import { Spinner } from "@terno/ui/components/spinner";
import { Check, ExternalLink } from "@terno/ui/icons";
import { cn } from "@terno/ui/lib/utils";
import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { openLink } from "~/lib/open-link";
import { DrawnTick } from "~/components/drawn-tick";
import { openedByKey } from "~/lib/input-way";
import { snack } from "~/lib/snack";
import { client } from "~/rpc/connection";
import { useApp } from "~/state/app";
import { actWhile } from "./calendar-act";
import type { DisplayCalendar } from "./calendar-groups";
import { accountCalendars, calendarsOffered, connectionHint, useCalendarConnection } from "./connect";
import { useCalendar } from "./state";

export const ownerName = (c: DisplayCalendar) => c.accountName ?? t("calendar.manage.local");
export const failure = (e: unknown) => e instanceof Error ? e.message : t("calendar.preferenceFailed");

type Step = "accounts" | "create" | "subscribe";

export function AddCalendars({ first, parent, parents, accounts, close, finalFocus }: {
  first: "accounts" | "create";
  /** the account a new calendar or a subscription begins in */
  parent: DisplayCalendar | undefined; parents: readonly DisplayCalendar[]; accounts: readonly Account[];
  close: () => void; finalFocus: () => HTMLElement | null;
}) {
  const [step, setStep] = useState<Step>(first);
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const start = parent ?? parents[0];
  const offered = useApp(calendarsOffered);
  // the provider's question is said before it's asked, where there's one to ask
  const asks = useCalendar((s) => accounts.some((a) => accountCalendars(a.id, s.state, offered, a.syncState?.authRequired).kind === "add"));
  const pressable = useCalendar((s) => accounts.some((a) => ["add", "signIn"].includes(accountCalendars(a.id, s.state, offered, a.syncState?.authRequired).kind)));
  const shared = { start: start!, parents, busy, setBusy, field, close, back: first === "accounts" ? () => setStep("accounts") : null };
  const title = useId();
  // where the list was scrolled, for Back from a step
  const scrolled = useRef(0);
  // within the window however many accounts there are: the title, its close and the steps stay, the accounts scroll;
  // over Settings it brings its own scrim, so a click beside it closes it
  return <Dialog open onOpenChange={(open) => { if (!open && !busy) close(); }}>
    <DialogContent nestedBackdrop className="flex max-h-[calc(100dvh-2rem-2*var(--dialog-shift,0px))] flex-col overflow-y-auto sm:max-w-sm" data-testid="calendar-add-dialog" initialFocus={first === "create" ? () => field.current ?? true : undefined} finalFocus={finalFocus}>
      {step === "accounts" || !start ? <>
        <DialogHeader>
          <DialogTitle id={title}>{t("calendar.manage.add")}</DialogTitle>
          {accounts.length > 0 && <DialogDescription>{t("calendar.manage.addHint")}{asks && ` ${t("calendar.manage.addAsks")}`}</DialogDescription>}
        </DialogHeader>
        {/* with no button in it, the list itself takes Tab so the keys can scroll it (plan 52: never a ring around a list) */}
        {accounts.length > 0 && <ul ref={(el) => { if (el) el.scrollTop = scrolled.current; }} onScroll={(e) => { scrolled.current = e.currentTarget.scrollTop; }}
          tabIndex={pressable ? undefined : 0} aria-labelledby={title} className="-mx-6 flex min-h-0 flex-col divide-y divide-border overflow-y-auto overscroll-contain px-6 outline-none" data-testid="calendar-add-accounts">
          {accounts.map((a) => <AccountRow key={a.id} account={a} />)}
        </ul>}
        {start && <div className="flex flex-wrap gap-x-4 gap-y-1">
          <Button variant="link" size="sm" className="px-0" onClick={() => setStep("create")}>{t("calendar.manage.new")}</Button>
          <Button variant="link" size="sm" className="px-0" onClick={() => setStep("subscribe")}>{t("calendar.subscribe")}</Button>
        </div>}
      </> : step === "create" ? <NewCalendar {...shared} /> : <Subscribe {...shared} />}
    </DialogContent>
  </Dialog>;
}

function AccountRow({ account }: { account: Account }) {
  const state = useCalendar((s) => s.state);
  const offered = useApp(calendarsOffered);
  const connection = state.connections.find((c) => c.accountId === account.id);
  const has = accountCalendars(account.id, state, offered, account.syncState?.authRequired);
  const { busy, connect } = useCalendarConnection(account.id);
  const [error, setError] = useState("");
  // brought in from here, by the pointer: said as it's done (plan 536)
  const [pressed, setPressed] = useState(false);
  const name = account.displayName.trim() || account.email;
  const email = name.toLowerCase() === account.email.toLowerCase() ? null : account.email;
  const says = busy ? t("settings.calendar.connect.waiting")
    : connection && has.kind !== "signIn" && (connection.trouble || (has.kind === "add" && connection.grant === "refused")) ? connectionHint(connection) : null;
  const id = useId();
  const add = async () => {
    setError("");
    setPressed(!openedByKey());
    try {
      await connect();
    } catch (e) {
      setError(failure(e));
    }
  };
  const button = has.kind === "signIn" ? "account.signInAgain" : error || connection?.grant === "refused" ? "settings.calendar.connect.again" : "calendar.manage.addAccount";
  return <li className="flex min-h-13 shrink-0 items-center gap-3 py-2" data-testid={`calendar-add-account-${account.id}`}>
    <div className="flex min-w-0 flex-1 flex-col">
      <div id={id} className="flex flex-col">
        <span className="truncate text-sm font-medium" title={name}>{name}</span>
        {email && <span className="truncate text-xs text-muted-foreground" title={email}>{email}</span>}
      </div>
      {error ? <span role="alert" className="text-xs text-destructive">{error}</span>
        : says && <span className="text-xs wrap-anywhere text-muted-foreground">{says}</span>}
    </div>
    {has.kind === "add" || has.kind === "signIn" ? <Button size="sm" variant="outline" loading={busy} aria-describedby={id} onClick={() => void add()}>
      {t(button)}
    </Button> : <span role="status" className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground [&_svg]:size-[1.15em]">
      {has.kind === "here" ? <>
        {pressed ? <DrawnTick className="text-success-ink" /> : <Check aria-hidden />}
        <span className={cn(pressed && "transition-opacity duration-base ease-motion starting:opacity-0")}>{t("calendar.manage.count", { count: has.count })}</span>
      </>
        : has.kind === "reading" ? <><Spinner aria-hidden />{t("calendar.manage.reading")}</>
        : has.kind !== "waiting" && t(has.kind === "later" ? "calendar.manage.later" : "calendar.manage.local")}
    </span>}
  </li>;
}

interface StepProps {
  start: DisplayCalendar; parents: readonly DisplayCalendar[];
  busy: boolean; setBusy: (busy: boolean) => void;
  field: React.RefObject<HTMLInputElement | null>;
  close: () => void;
  /** to the accounts; none when it was opened on its own */
  back: (() => void) | null;
}

function StepForm({ title, busy, close, back, error, submit, action, ready, children }: Pick<StepProps, "busy" | "close" | "back"> & {
  title: string; error: string; submit: () => void; action: ReactNode; ready: boolean; children: ReactNode;
}) {
  return <>
    <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
    <form className="flex flex-col gap-4" onSubmit={(e: FormEvent) => { e.preventDefault(); if (ready && !busy) submit(); }}>
      {children}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <DialogFooter>
        <Button type="button" variant="outline" disabled={busy} onClick={back ?? close}>{t(back ? "menu.back" : "common.cancel")}</Button>
        <Button type="submit" disabled={busy || !ready}>{action}</Button>
      </DialogFooter>
    </form>
  </>;
}

/** Empty, in the account picked: Terno's or Outlook's made here, Google's on its own page (Terno asks for no right to make one). */
function NewCalendar({ start, parents, field, setBusy, close, ...form }: StepProps) {
  const accounts = useApp((s) => s.accounts);
  const [id, setId] = useState(start.id);
  const [name, setName] = useState(() => t("calendar.manage.new"));
  const [error, setError] = useState("");
  const parent = parents.find((c) => c.id === id);
  const google = parent?.sharing?.provider === "google";
  const submit = async () => {
    if (!parent) return;
    if (google) {
      const account = accounts.find((a) => a.id === parent.accountId);
      if (account) openLink(`https://calendar.google.com/calendar/r/settings/createcalendar?authuser=${encodeURIComponent(account.email)}`);
      return close();
    }
    if (!parent.createKey) return;
    setBusy(true);
    try {
      const result = await client.call("calendar.createCalendar", { id, key: parent.createKey, name });
      if (!result.refreshed) snack(t("calendar.manage.refresh"));
      close();
    } catch (e) {
      setBusy(false);
      setError(failure(e));
    }
  };
  return <StepForm {...form} close={close} title={t("calendar.manage.new")} error={error} submit={() => void submit()} ready={!!parent && (google || !!name.trim())}
    action={google ? <><ExternalLink />{t("calendar.manage.google")}</> : t("calendar.manage.create")}>
    {!google && <label className="flex flex-col gap-1.5 text-sm font-medium">{t("calendar.manage.name")}
      <Input ref={field} autoFocus maxLength={200} disabled={form.busy} value={name} onFocus={(e) => e.currentTarget.select()} onChange={(e) => { setName(e.target.value); setError(""); }} />
    </label>}
    <AccountPicker parents={parents} id={id} busy={form.busy} pick={(next) => { setId(next); setError(""); }} />
  </StepForm>;
}

/** A calendar file on the web, kept up to date: named as it names itself. */
function Subscribe({ start, parents, field, setBusy, close, ...form }: StepProps) {
  const [id, setId] = useState(start.id);
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const submit = async () => {
    setBusy(true);
    try {
      await actWhile(client.call("calendar.subscribe", { parentId: id, url }));
      close();
    } catch (e) {
      setBusy(false);
      setError(failure(e));
    }
  };
  return <StepForm {...form} close={close} title={t("calendar.subscribe")} error={error} submit={() => void submit()} ready={!!url.trim()} action={t("calendar.subscribeButton")}>
    <label className="flex flex-col gap-1.5 text-sm font-medium">{t("calendar.feedUrl")}
      <Input ref={field} autoFocus type="url" autoComplete="off" spellCheck={false} maxLength={2048} required value={url} placeholder="https://…" disabled={form.busy} onChange={(e) => { setUrl(e.target.value); setError(""); }} />
      <span className="text-xs font-normal text-muted-foreground">{t("calendar.feedHint")}</span>
    </label>
    <AccountPicker parents={parents} id={id} busy={form.busy} pick={(next) => { setId(next); setError(""); }} />
  </StepForm>;
}

function AccountPicker({ parents, id, busy, pick }: { parents: readonly DisplayCalendar[]; id: number; busy: boolean; pick: (id: number) => void }) {
  const accounts = useApp((s) => s.accounts);
  const emails = new Map(accounts.map((account) => [account.id, account.email.trim()]));
  const items = parents.map((c) => {
    const name = ownerName(c);
    const email = c.accountId === null ? undefined : emails.get(c.accountId);
    const showEmail = email && email.toLowerCase() !== name.trim().toLowerCase();
    const label = <span className="flex min-w-0 flex-1 items-baseline justify-between gap-2">
      <span className="truncate" title={name}>{name}</span>
      {showEmail && <span className="max-w-2/3 shrink-0 truncate text-xs font-normal text-muted-foreground" title={email}>{email}</span>}
    </span>;
    return { value: c.id, name, label };
  });
  return <div className="flex flex-col gap-1.5">
    <span id="calendar-parent-label" className="text-sm font-medium">{t("calendar.manage.account")}</span>
    <Select items={items} value={id} disabled={busy || items.length < 2} onValueChange={(v) => { if (v !== null) pick(v); }}>
      <SelectTrigger className="w-full" aria-labelledby="calendar-parent-label"><SelectValue className="truncate" /></SelectTrigger>
      <SelectContent className="w-(--anchor-width)">
        {items.map((item) => <SelectItem key={item.value} value={item.value} label={item.name} className="*:min-w-0">{item.label}</SelectItem>)}
      </SelectContent>
    </Select>
  </div>;
}
