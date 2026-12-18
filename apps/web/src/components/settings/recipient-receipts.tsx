import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@terno/ui/components/dialog";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Pagination } from "@terno/ui/components/pagination";
import { useEffect, useRef, useState } from "react";
import type { ResultOf } from "@terno/core/rpc";
import { clearRecipientDetails } from "~/lib/send-warning";
import { client } from "~/rpc/connection";
import { SettingsRow } from "./parts";

type Receipt = ResultOf<"ops.recipientReceipts">[number];
type Entry = { role: "to" | "cc" | "bcc"; email: string; outcome: "accepted" | "rejected" | "unknown" };

export function RecipientReceipts({ accountId }: { accountId: number }) {
  const [discard, setDiscard] = useState<Receipt | null>(null);
  const [rows, setRows] = useState<Receipt[] | null>(null);
  const [selected, setSelected] = useState<{ row: Receipt; entries: Entry[] } | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(false), [page, setPage] = useState(0), [detailPage, setDetailPage] = useState(0);
  const generation = useRef(0), mounted = useRef(false);
  const refresh = async (version: number) => { const next = await client.call("ops.recipientReceipts", { accountId }); if (generation.current === version) setRows(next); };
  useEffect(() => {
    mounted.current = true;
    let active = true, inflight = 0, deferred = false;
    const load = (version: number) => {
      if (inflight >= 2) { deferred = true; return; }
      inflight++;
      void refresh(version).catch(() => { if (active && generation.current === version) setError(true); }).finally(() => {
        inflight--;
        if (active && deferred) { deferred = false; load(generation.current); }
      });
    };
    const reload = () => { setDiscard(null); const version = ++generation.current; setBusy(false); setSelected(null); setError(false); load(version); };
    reload();
    const off = client.on("recipientReceiptRetired", ({ opId }) => { generation.current++; setBusy(false); setSelected(null); setRows((current) => current?.filter((row) => row.opId !== opId) ?? null); });
    const close = client.onClose(() => { generation.current++; setBusy(false); setSelected(null); setRows(null); setError(true); });
    const attach = client.onAttach(reload);
    const accounts = client.on("accounts", reload);
    const ops = client.on("op", (op) => { if (op.accountId === accountId && op.kind === "send") reload(); });
    return () => { active = false; mounted.current = false; generation.current++; off(); close(); attach(); accounts(); ops(); };
  }, [accountId]);
  const details = async (row: Receipt) => {
    const version = ++generation.current, connection = client.connectionVersion; setBusy(true); setError(false); setSelected(null);
    try {
      const addresses: Omit<Entry, "outcome">[] = [], outcomes: Entry["outcome"][] = [];
      for (let index = 0; index < row.parts; index++) {
        const part = await client.call("ops.recipientReceiptPart", { opId: row.opId, kind: "envelope", index });
        if (generation.current !== version || connection !== client.connectionVersion) return;
        if (!part) throw new Error("Missing recipient details");
        const values: unknown = JSON.parse(part);
        if (!Array.isArray(values) || !values.every((value) => value && typeof value.email === "string" && ["to", "cc", "bcc"].includes(value.role))) throw new Error("Invalid recipient details");
        addresses.push(...values.map((value) => ({ role: value.role, email: value.email })));
      }
      for (let index = 0; index < Math.ceil(row.count / 128); index++) {
        const part = await client.call("ops.recipientReceiptPart", { opId: row.opId, kind: "outcomes", index });
        if (generation.current !== version || connection !== client.connectionVersion) return;
        if (!part) break;
        const values: unknown = JSON.parse(part);
        if (!Array.isArray(values) || !values.every((value) => ["accepted", "rejected", "unknown"].includes(value))) throw new Error("Invalid recipient outcomes");
        outcomes.push(...values);
      }
      if (addresses.length !== row.count) throw new Error("Incomplete recipient details");
      const complete = outcomes.length === addresses.length;
      setSelected({ row, entries: addresses.map((entry, index) => ({ ...entry, outcome: complete ? outcomes[index]! : "unknown" })) }); setDetailPage(0);
    } catch { if (generation.current === version) setError(true); }
    finally { if (generation.current === version) setBusy(false); }
  };
  const action = async (row: Receipt, kind: "recover" | "clear" | "markSent" | "discard") => {
    generation.current++; setBusy(true); setError(false); setSelected(null);
    try {
      if (kind === "clear") await clearRecipientDetails(row.opId);
      else if (kind === "recover") await client.call("ops.recoverRejectedRecipients", { opId: row.opId });
      else await client.call("ops.resolveUnknown", { opId: row.opId, resolution: kind });
      await refresh(generation.current);
    }
    catch { if (mounted.current) { setError(true); void refresh(generation.current).catch(() => {}); } }
    finally { if (mounted.current) setBusy(false); }
  };
  const current = Math.min(page, Math.max(0, Math.ceil((rows?.length ?? 0) / 25) - 1));
  const detailCurrent = Math.min(detailPage, Math.max(0, Math.ceil((selected?.entries.length ?? 0) / 25) - 1));
  return <SettingsRow find="account.recipientReceipts" busy={!rows && !error} label={t("account.recipientReceipts")} hint={t("account.recipientReceipts.hint")} stacked>{() => <div className="flex flex-col gap-2 pb-2 text-xs" data-testid="recipient-recovery">
    {error && <p role="alert" className="text-destructive-ink">{t("account.recipientReceipts.error")}</p>}
    {!rows && !error && <p role="status">{t("account.recipientReceipts.loading")}</p>}
    {rows?.length === 0 && <p>{t("account.recipientReceipts.empty")}</p>}
    {rows?.slice(current * 25, (current + 1) * 25).map((row) => <div key={row.opId} role="group" aria-label={new Date(row.createdAt).toLocaleString()} className="flex flex-wrap items-center justify-between gap-2" data-testid="recipient-receipt-row">
      <span>{new Date(row.createdAt).toLocaleString()}{row.outcomeUncertain ? ` · ${t("account.recipientReceipts.uncertain")}` : row.state === "pending" && !row.settled ? ` · ${t("account.recipientReceipts.pending")}` : ""}</span>
      <div className="flex flex-wrap gap-1">
        <Button variant="ghost" size="sm" disabled={busy || row.retired} onClick={() => void details(row)}>{t("account.recipientReceipts.details")}</Button>
        {row.nativeSmtp && row.outcomeUncertain ? <>
          <Button variant="secondary" size="sm" disabled={busy} onClick={() => void action(row, "markSent")}>{t("smtpSender.markSent")}</Button>
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => setDiscard(row)}>{t("smtpSender.discard")}</Button>
        </> : <Button variant="ghost" size="sm" disabled={busy} onClick={() => void action(row, "clear")}>{t("account.recipientReceipts.clear")}</Button>}
      </div>
      {row.nativeSmtp && row.outcomeUncertain && <p className="w-full text-muted-foreground">{t("smtpSender.unknown")}</p>}
    </div>)}
    <Dialog open={!!discard} onOpenChange={(open) => { if (!open) setDiscard(null); }}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{t("smtpSender.discard")}</DialogTitle>
          <DialogDescription>{t("smtpSender.discardHint")}</DialogDescription>
        </DialogHeader>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setDiscard(null)}>{t("common.cancel")}</Button>
          <Button disabled={!discard || busy} onClick={() => { if (discard) void action(discard, "discard"); setDiscard(null); }}>{t("smtpSender.discard")}</Button>
        </div>
      </DialogContent>
    </Dialog>
    {rows && <Pagination aria-label={t("account.recipientReceipts")} page={current} pageSize={25} total={rows.length} onPageChange={setPage} />}
    {selected && <div className="flex flex-col gap-2"><ul>{selected.entries.slice(detailCurrent * 25, (detailCurrent + 1) * 25).map((entry, index) => <li key={`${detailCurrent}:${index}`} className="break-all">{entry.role.toUpperCase()} · {entry.email} · {t(`account.recipientReceipts.${entry.outcome}`)}</li>)}</ul>
      <Pagination aria-label={t("account.recipientReceipts.recipients")} page={detailCurrent} pageSize={25} total={selected.entries.length} onPageChange={setDetailPage} />
      {selected.row.childOpId ? <p>{t("account.recipientReceipts.claimed")}</p> : selected.entries.some((entry) => entry.outcome === "rejected") && (selected.row.sourceAvailable ? <Button variant="ghost" size="sm" disabled={busy} onClick={() => void action(selected.row, "recover")}>{t("account.recipientReceipts.recover")}</Button> : <p>{t("account.recipientReceipts.unavailable")}</p>)}
    </div>}
  </div>}</SettingsRow>;
}
