import { useEffect, useRef, useState } from "react";
import { sameSender, validSenderAddress, type Account, type NativeSender } from "@terno/core";
import { serversFor, smtpImplicitTls } from "@terno/mail/mail-servers";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@terno/ui/components/dialog";
import { Input } from "@terno/ui/components/input";
import { Label } from "@terno/ui/components/label";
import { NumberField } from "@terno/ui/components/number-field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@terno/ui/components/select";
import { client } from "~/rpc/connection";

export function SenderSetup({ account, describedBy }: { account: Account; describedBy?: string }) {
  const [open, setOpen] = useState(false);
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger render={<Button variant="link-secondary" aria-describedby={describedBy} data-testid="smtp-add" />}>{t("smtpSender.add")}</DialogTrigger>
    <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md" data-testid="smtp-setup">
      {open && <SenderForm account={account} close={() => setOpen(false)} />}
    </DialogContent>
  </Dialog>;
}

function SenderForm({ account, close }: { account: Account; close(): void }) {
  const id = account.id;
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [host, setHost] = useState("");
  const [user, setUser] = useState("");
  const [password, setPassword] = useState("");
  const [port, setPort] = useState<number | null>(465);
  const [secure, setSecure] = useState(true);
  const [challenge, setChallenge] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const alive = useRef(false);
  const pending = useRef("");
  const field = useRef<HTMLInputElement>(null);
  const custom = useRef(false);
  const address = email.trim();
  const same = sameSender(address, account.email);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (pending.current) void client.call("accounts.cancelSender", { id, challenge: pending.current }).catch(() => {});
    };
  }, [id]);
  useEffect(() => { if (challenge) field.current?.focus(); }, [challenge]);

  function changePort(value: number | null) {
    setPort(value);
    if (value === 465 || value === 587) setSecure(smtpImplicitTls(value));
  }
  function changeEmail(value: string) {
    if (!user || user === address) setUser(value.trim());
    if (!custom.current) {
      const server = serversFor(value.trim())?.servers.smtp;
      setHost(server?.host ?? "");
      changePort(server?.port ?? 465);
    }
    setEmail(value);
    setError("");
  }
  function editDetails() {
    void client.call("accounts.cancelSender", { id, challenge }).catch(() => {});
    pending.current = "";
    setError("");
    setChallenge("");
    setCode("");
  }

  async function submit() {
    if (!port || busy) return;
    setBusy(true);
    setError("");
    try {
      if (challenge) {
        await client.call("accounts.confirmSender", { id, challenge, code });
        pending.current = "";
        if (alive.current) close();
      } else {
        pending.current = crypto.randomUUID();
        const result = await client.call("accounts.testSender", { id, requestId: pending.current, name, email: address, user, host, password, port, secure });
        if (!alive.current) return;
        setPassword("");
        setChallenge(result.challenge);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : t("smtpSender.temporary"));
    } finally { setBusy(false); }
  }
  const ready = challenge ? !!code.trim() : validSenderAddress(address) && !same && host.trim() && user.trim() && port && password;
  const connections = [{ value: "tls", label: t("smtpSender.implicit") }, { value: "starttls", label: t("smtpSender.starttls") }];
  return <>
    <DialogHeader>
      <DialogTitle className="wrap-anywhere">{challenge ? t("smtpSender.check", { email: address }) : t("smtpSender.add")}</DialogTitle>
      <DialogDescription>{t(challenge ? "smtpSender.sent" : "smtpSender.intro")}</DialogDescription>
    </DialogHeader>
    <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); if (ready) void submit(); }}>
      {challenge ? <div className="space-y-1">
        <Label htmlFor="sending-code">{t("smtpSender.code")}</Label>
        <Input id="sending-code" ref={field} autoComplete="one-time-code" maxLength={16} value={code} disabled={busy} onChange={(e) => setCode(e.target.value)} />
      </div> : <fieldset disabled={busy} className="grid min-w-0 grid-cols-2 gap-3">
        <div className="col-span-2 space-y-1">
          <Label htmlFor="sending-address">{t("account.email")}</Label>
          <Input id="sending-address" type="email" autoComplete="off" required maxLength={320} value={email} onChange={(e) => changeEmail(e.target.value)} />
        </div>
        <div className="col-span-2 space-y-1">
          <Label htmlFor="sending-name">{t("account.yourName")}</Label>
          <Input id="sending-name" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="col-span-2 space-y-1">
          <Label htmlFor="sending-host">{t("account.smtpServer")}</Label>
          <div className="flex gap-2">
            <Input id="sending-host" required autoComplete="off" maxLength={253} value={host} onChange={(e) => { custom.current = true; setHost(e.target.value); }} />
            <NumberField className="w-16 shrink-0" aria-label={t("account.smtpPort")} format={{ useGrouping: false }} steppers={false} min={1} max={65535} value={port} onValueChange={(v) => { custom.current = true; changePort(v); }} />
            <Select items={connections} disabled={busy} value={secure ? "tls" : "starttls"} onValueChange={(v) => { custom.current = true; setSecure(v === "tls"); if (port === 465 || port === 587) setPort(v === "tls" ? 465 : 587); }}>
              <SelectTrigger aria-label={t("smtpSender.tls")} className="w-auto shrink-0"><SelectValue /></SelectTrigger>
              <SelectContent>{connections.map((c) => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        </div>
        <div className="space-y-1">
          <Label htmlFor="sending-user">{t("smtpSender.username")}</Label>
          <Input id="sending-user" required autoComplete="off" maxLength={320} value={user} onChange={(e) => setUser(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="sending-pass">{t("smtpSender.password")}</Label>
          <Input id="sending-pass" required type="password" autoComplete="new-password" maxLength={1000} value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        {host && validSenderAddress(address) && !same && <p className="col-span-2 text-xs wrap-anywhere text-muted-foreground">{t("smtpSender.login", { host, email: address })}</p>}
      </fieldset>}
      {(error || same) && <p role="alert" className="text-sm text-destructive-ink">{same ? t("smtpSender.same") : error}</p>}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {challenge && <Button type="button" variant="link-secondary" className="mr-auto" disabled={busy} onClick={editDetails}>{t("smtpSender.edit")}</Button>}
        <Button type="button" variant="ghost" onClick={close}>{t("common.cancel")}</Button>
        <Button type="submit" loading={busy} disabled={!ready || busy}>{t(challenge ? "smtpSender.confirm" : "smtpSender.send")}</Button>
      </div>
    </form>
  </>;
}

export function RemoveSender({ account, sender }: { account: Account; sender: NativeSender }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const title = t("smtpSender.remove", { email: sender.email });
  async function remove() {
    setBusy(true);
    try { await client.call("accounts.removeSender", { id: account.id, senderId: sender.id }); setOpen(false); }
    catch (e) { setError(e instanceof Error ? e.message : t("smtpSender.gone")); }
    finally { setBusy(false); }
  }
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger render={<Button variant="link-secondary" aria-label={title} />}>{t("common.remove")}</DialogTrigger>
    <DialogContent className="sm:max-w-sm">
      <DialogHeader><DialogTitle className="wrap-anywhere">{title}</DialogTitle><DialogDescription>{t("smtpSender.removeHint")}</DialogDescription></DialogHeader>
      {error && <p role="alert" className="text-sm text-destructive-ink">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={() => setOpen(false)}>{t("common.cancel")}</Button>
        <Button loading={busy} disabled={busy} onClick={() => void remove()}>{t("common.remove")}</Button>
      </div>
    </DialogContent>
  </Dialog>;
}
