import type { Account } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@terno/ui/components/dialog";
import { Input } from "@terno/ui/components/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@terno/ui/components/select";
import { ExternalLink } from "@terno/ui/icons";
import { useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "~/components/settings/parts";
import { openLink } from "~/lib/open-link";
import { snack } from "~/lib/snack";
import { spaceKey } from "~/lib/spaces";
import { client } from "~/rpc/connection";
import { useApp } from "~/state/app";
import type { DisplayCalendar } from "./calendar-groups";
import { editingCalendar } from "./state";

export type CalendarAction = { action: "add" | "delete"; calendar: DisplayCalendar };

export function canAdd(c: DisplayCalendar, accounts: readonly Account[]) {
  if (!c.primary) return false;
  if (c.source === "local" || c.simulated) return !!c.createKey;
  return (!!c.createKey || c.sharing?.provider === "google") && accounts.some((a) => a.id === c.accountId && !a.syncState.authRequired);
}

const accountName = (c: DisplayCalendar) => c.accountName ?? t("calendar.manage.local");
const failure = (e: unknown) => e instanceof Error ? e.message : t("calendar.preferenceFailed");

export function CalendarManagement({ request, parents, close, finalFocus }: {
  request: CalendarAction; parents: DisplayCalendar[]; close: () => void;
  /** what asked for it, still there once it's done */
  finalFocus: () => HTMLElement | null;
}) {
  const [id, setId] = useState(request.calendar.id);
  const [name, setName] = useState("");
  const [subscribe, setSubscribe] = useState(false);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const accounts = useApp((s) => s.accounts);
  const parent = parents.find((c) => c.id === id);
  const google = !subscribe && parent?.sharing?.provider === "google";
  useEffect(() => useApp.subscribe((s, prev) => {
    if (s.spaceId !== prev.spaceId || spaceKey(s) !== spaceKey(prev)) close();
  }), [close]);

  if (request.action === "delete") {
    const c = request.calendar;
    return <ConfirmDialog open onOpenChange={(open) => { if (!open) close(); }} finalFocus={finalFocus} testId="calendar-delete-dialog"
      title={t("calendar.manage.confirm", { name: c.rowName, account: accountName(c) })}
      description={t(c.source === "feed" ? "calendar.feedRemove" : "calendar.manage.warning")} confirm={t(c.source === "feed" ? "calendar.unsubscribe" : "calendar.manage.delete")}
      onConfirm={async () => {
        if (!c.deleteKey || editingCalendar(c.id)) {
          snack.error(t("calendar.manage.editing"));
          return;
        }
        try {
          const result = await client.call("calendar.deleteCalendar", { id: c.id, key: c.deleteKey, name: c.name });
          if (!result.refreshed) snack(t("calendar.manage.refresh"));
        } catch (e) { snack.error(failure(e)); }
      }} />;
  }

  async function submit() {
    if (!parent || busy) return;
    if (google) {
      const account = accounts.find((a) => a.id === parent.accountId);
      if (account) openLink(`https://calendar.google.com/calendar/r/settings/createcalendar?authuser=${encodeURIComponent(account.email)}`);
      close();
      return;
    }
    if ((!subscribe && !parent.createKey) || !name.trim()) return;
    setBusy(true);
    try {
      if (subscribe) {
        await client.call("calendar.subscribe", { parentId: parent.id, name, url });
        close();
        return;
      }
      const result = await client.call("calendar.createCalendar", { id, key: parent.createKey!, name });
      if (!result.refreshed) snack(t("calendar.manage.refresh"));
      close();
    } catch (e) {
      setBusy(false);
      setError(failure(e));
    }
  }

  const emails = new Map(accounts.map((account) => [account.id, account.email.trim()]));
  const items = parents.map((c) => {
    const name = accountName(c);
    const email = c.accountId === null ? undefined : emails.get(c.accountId);
    const showEmail = email && email.toLowerCase() !== name.trim().toLowerCase();
    const label = <span className="flex min-w-0 flex-1 items-baseline justify-between gap-2">
      <span className="truncate" title={name}>{name}</span>
      {showEmail && <span className="max-w-2/3 shrink-0 truncate text-xs font-normal text-muted-foreground" title={email}>{email}</span>}
    </span>;
    return { value: c.id, name, label };
  });
  return <Dialog open onOpenChange={(open) => { if (!open && !busy) close(); }}>
    <DialogContent className="sm:max-w-sm" data-testid="calendar-add-dialog" initialFocus={google ? undefined : input} finalFocus={finalFocus}>
      <DialogHeader><DialogTitle>{t("calendar.manage.add")}</DialogTitle></DialogHeader>
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <div className="flex flex-col gap-1.5">
          <span id="calendar-parent-label" className="text-sm font-medium">{t("calendar.manage.account")}</span>
          <Select items={items} value={id} disabled={busy || items.length < 2} onValueChange={(v) => { if (v !== null) setId(v); setError(""); }}>
            <SelectTrigger className="w-full" aria-labelledby="calendar-parent-label"><SelectValue className="truncate" /></SelectTrigger>
            <SelectContent className="w-(--anchor-width)">
              {items.map((item) => <SelectItem key={item.value} value={item.value} label={item.name} className="*:min-w-0">{item.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        {!google && <label className="flex flex-col gap-1.5 text-sm font-medium">{t("calendar.manage.name")}
          <Input ref={input} maxLength={200} disabled={busy} value={name} onChange={(e) => { setName(e.target.value); setError(""); }} />
        </label>}
        {subscribe && <label className="flex flex-col gap-1.5 text-sm font-medium">{t("calendar.feedUrl")}
          <Input type="url" autoComplete="off" spellCheck={false} maxLength={2048} required value={url} placeholder="https://…" disabled={busy} onChange={(e) => setUrl(e.target.value)} />
          <span className="text-xs font-normal text-muted-foreground">{t("calendar.feedHint")}</span>
        </label>}
        <Button type="button" variant="link" className="self-start px-0" size="sm" disabled={busy}
          onClick={() => { setSubscribe(!subscribe); setError(""); }}>{t(subscribe ? "calendar.manage.add" : "calendar.subscribe")}</Button>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={close}>{t("common.cancel")}</Button>
          <Button type="submit" disabled={busy || !parent || (!google && !name.trim()) || (subscribe && !url.trim())}>
            {subscribe ? t("calendar.subscribe") : google ? <><ExternalLink />{t("calendar.manage.google")}</> : t("calendar.manage.add")}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
