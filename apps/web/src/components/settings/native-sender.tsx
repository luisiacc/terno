import { openLink } from "~/lib/open-link";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@terno/ui/components/collapsible";
import { Check, Plus } from "@terno/ui/icons";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { connectionMembers, sameSender, senderConnection, SMTP_PRESETS, validSenderAddress, type Account, type NativeSender, type SmtpPreset } from "@terno/core";
import { serversFor, smtpImplicitTls } from "@terno/mail/mail-servers";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@terno/ui/components/dialog";
import { Input } from "@terno/ui/components/input";
import { Label } from "@terno/ui/components/label";
import { NumberField } from "@terno/ui/components/number-field";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from "@terno/ui/components/select";
import { client } from "~/rpc/connection";

export function providerName(preset?: SmtpPreset) {
  return t(preset === "cloudflare" ? "smtpSender.cloudflare" : preset === "smtp2go" ? "smtpSender.smtp2go" : "smtpSender.custom");
}

interface SenderSetupProps {
  account: Account;
  describedBy?: string;
  existing?: NativeSender;
}

const setupId = (id: number, connection?: string) => "smtp-setup-" + id + (connection ? "-" + connection : "");

export function SenderSetup({ account, describedBy, existing }: SenderSetupProps) {
  const [open, setOpen] = useState(false);
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger render={<Button id={setupId(account.id, existing && senderConnection(existing))} variant="link" aria-describedby={describedBy} aria-label={existing && t("smtpSender.addFor", { email: existing.email })} data-testid={existing ? "smtp-add-alias" : "smtp-add"} />}>
      {!existing && <Plus aria-hidden className="size-[1.15em]" />}
      {t(existing ? "smtpSender.addAlias" : "smtpSender.add")}
    </DialogTrigger>
    <DialogContent nestedBackdrop initialFocus={existing ? () => document.getElementById("sending-address") : undefined} className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md" data-testid="smtp-setup">
      {open && <SenderForm account={account} existing={existing} close={() => setOpen(false)} />}
    </DialogContent>
  </Dialog>;
}

function ProviderPicker({ account, value, busy, onChange }: { account: Account; value: string; busy: boolean; onChange(value: string): void }) {
  const saved = (account.nativeSenders ?? []).filter((s, i, all) =>
    all.findIndex((other) => senderConnection(other) === senderConnection(s)) === i,
  ).map((s) => ({ value: senderConnection(s), label: t("smtpSender.saved", { provider: providerName(s.preset), email: s.email }) }));
  const fresh = [
    { value: "custom", label: providerName() },
    { value: "smtp2go", label: providerName("smtp2go") },
    { value: "cloudflare", label: providerName("cloudflare") },
  ];
  const providers = [...saved, ...fresh];
  const current = providers.find((p) => p.value === value);
  const preset = value === "smtp2go" || value === "cloudflare";
  const marker = <Check aria-hidden className="ml-auto size-[1.15em] shrink-0" />;
  return <Select items={providers} disabled={busy} value={value} onValueChange={(v) => { if (v) onChange(v); }}>
    <SelectTrigger id="sending-provider" aria-describedby={preset ? "sending-endpoint" : undefined} className="w-full min-w-0 data-[size=default]:h-auto data-[size=default]:min-h-8 py-1">
      <SelectValue className="min-w-0"><span className="min-w-0 wrap-anywhere whitespace-normal">{current?.label}</span></SelectValue>
    </SelectTrigger>
    <SelectContent className="w-(--anchor-width)">
      {!!saved.length && <>
        <SelectGroup>
          <SelectLabel>{t("smtpSender.savedGroup")}</SelectLabel>
          {saved.map((p) => <SelectItem key={p.value} value={p.value} className="h-auto min-h-7 py-1 [&>span]:min-w-0">
            <span className="min-w-0 wrap-anywhere whitespace-normal">{p.label}</span>{value === p.value && marker}
          </SelectItem>)}
        </SelectGroup>
        <SelectSeparator />
      </>}
      <SelectGroup>
        {!!saved.length && <SelectLabel>{t("smtpSender.newGroup")}</SelectLabel>}
        {fresh.map((p) => <SelectItem key={p.value} value={p.value}>{p.label}{value === p.value && marker}</SelectItem>)}
      </SelectGroup>
    </SelectContent>
  </Select>;
}

function SenderForm({ account, existing, close }: SenderSetupProps & { close(): void }) {
  const id = account.id;
  const [provider, setProvider] = useState(existing ? senderConnection(existing) : "custom");
  const preset = provider === "cloudflare" || provider === "smtp2go" ? provider : undefined;
  const saved = !preset && provider !== "custom";
  const missing = saved && !account.nativeSenders?.some((s) => senderConnection(s) === provider);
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

  function changeProvider(value: string) {
    if (value === provider) return;
    setProvider(value);
    setError("");
    setPassword("");
    setUser(value === "custom" ? address : "");
    if (value === "custom") suggestServer(address);
  }
  function changePort(value: number | null) {
    if (port !== value) setPassword("");
    setPort(value);
    if (value === 465 || value === 587) setSecure(smtpImplicitTls(value));
  }
  function suggestServer(email: string) {
    if (custom.current) return;
    const server = serversFor(email)?.servers.smtp;
    if ((server?.host ?? "") !== host) setPassword("");
    setHost(server?.host ?? "");
    const suggestedPort = server?.port ?? 465;
    setPort(suggestedPort);
    setSecure(smtpImplicitTls(suggestedPort));
  }
  function changeEmail(value: string) {
    if (provider === "custom") {
      if (!user || user === address) setUser(value.trim());
      suggestServer(value.trim());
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
    if (busy || missing) return;
    setBusy(true);
    setError("");
    try {
      if (challenge) {
        await client.call("accounts.confirmSender", { id, challenge, code });
        pending.current = "";
        if (alive.current) close();
      } else {
        pending.current = crypto.randomUUID();
        const common = { id, requestId: pending.current, name, email: address };
        const result = await client.call("accounts.testSender",
          saved ? { ...common, connectionId: provider }
            : preset === "cloudflare" ? { ...common, preset, password }
            : preset === "smtp2go" ? { ...common, preset, user, password }
            : { ...common, user, host, password, port: port!, secure },
        );
        if (!alive.current) return;
        setPassword("");
        setChallenge(result.challenge);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : t("smtpSender.temporary"));
    } finally { setBusy(false); }
  }
  function nextStep() {
    if (!validSenderAddress(address)) return t("smtpSender.needAddress");
    if (saved) return;
    if (!preset && (!host.trim() || !port)) return t("smtpSender.needServer");
    if (preset !== "cloudflare" && !user.trim()) return t("smtpSender.needUser");
    if (!password) return t(preset === "cloudflare" ? "smtpSender.needToken" : "smtpSender.needPassword");
  }
  const next = challenge ? undefined : nextStep();
  const ready = !missing && (challenge ? !!code.trim() : !same && !next);
  const connections = [{ value: "tls", label: t("smtpSender.implicit") }, { value: "starttls", label: t("smtpSender.starttls") }];
  return <>
    <DialogHeader>
      <DialogTitle className="wrap-anywhere">{challenge ? t("smtpSender.check", { email: address }) : t(saved ? "smtpSender.addAlias" : "smtpSender.add")}</DialogTitle>
      <DialogDescription>{t(challenge ? "smtpSender.sent" : saved ? "smtpSender.aliasIntro" : "smtpSender.intro")}</DialogDescription>
    </DialogHeader>
    <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); if (ready) void submit(); }}>
      {challenge ? <div className="space-y-1">
        <Label htmlFor="sending-code">{t("smtpSender.code")}</Label>
        <Input id="sending-code" ref={field} autoComplete="one-time-code" maxLength={16} value={code} disabled={busy} onChange={(e) => setCode(e.target.value)} />
      </div> : <fieldset disabled={busy} className="grid min-w-0 grid-cols-2 gap-3">
        <div className="col-span-2 space-y-1">
          <Label htmlFor="sending-provider">{t("smtpSender.provider")}</Label>
          <ProviderPicker account={account} value={provider} busy={busy} onChange={changeProvider} />
          {preset && <p id="sending-endpoint" className="text-xs text-muted-foreground">{t("smtpSender.endpoint", { host: SMTP_PRESETS[preset].host, port: SMTP_PRESETS[preset].port })}</p>}
          {preset === "cloudflare" && <p className="pt-1 text-sm">{t("smtpSender.cfScope")}</p>}
        </div>
        <div className="col-span-2 space-y-1">
          <Label htmlFor="sending-address">{t("account.email")}</Label>
          <Input id="sending-address" type="email" autoComplete="off" required maxLength={320} value={email} onChange={(e) => changeEmail(e.target.value)} />
        </div>
        <div className="col-span-2 space-y-1">
          <Label htmlFor="sending-name">{t("smtpSender.optionalName")}</Label>
          <Input id="sending-name" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        {provider === "custom" && <div className="col-span-2 flex items-end gap-2">
          <div className="min-w-0 flex-1 space-y-1">
            <Label htmlFor="sending-host">{t("account.smtpServer")}</Label>
            <Input id="sending-host" required autoComplete="off" maxLength={253} value={host} onChange={(e) => { custom.current = true; setPassword(""); setHost(e.target.value); }} />
          </div>
          <div className="w-16 shrink-0 space-y-1">
            <Label htmlFor="sending-port">{t("smtpSender.port")}</Label>
            <NumberField id="sending-port" aria-label={t("account.smtpPort")} format={{ useGrouping: false }} steppers={false} min={1} max={65535} value={port} onValueChange={(v) => { custom.current = true; changePort(v); }} />
          </div>
          <div className="flex shrink-0 flex-col gap-1">
            <Label htmlFor="sending-connection">{t("smtpSender.tls")}</Label>
            <Select items={connections} disabled={busy} value={secure ? "tls" : "starttls"} onValueChange={(v) => { custom.current = true; setPassword(""); setSecure(v === "tls"); if (port === 465 || port === 587) setPort(v === "tls" ? 465 : 587); }}>
              <SelectTrigger id="sending-connection" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{connections.map((c) => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        </div>}
        {!saved && preset !== "cloudflare" && <div className="space-y-1">
          <Label htmlFor="sending-user">{t("smtpSender.username")}</Label>
          <Input id="sending-user" aria-describedby={preset ? "sending-help" : undefined} required autoComplete="off" maxLength={320} value={user} onChange={(e) => setUser(e.target.value)} />
        </div>}
        {!saved && <div className={preset === "cloudflare" ? "col-span-2 space-y-1" : "space-y-1"}>
          <Label htmlFor="sending-pass">{t(preset === "cloudflare" ? "smtpSender.token" : "smtpSender.password")}</Label>
          <Input id="sending-pass" aria-describedby={preset ? "sending-help" : undefined} required type="password" autoComplete="new-password" maxLength={1000} value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>}
        {preset && <div className="col-span-2 text-xs text-muted-foreground">
          <span id="sending-help">{t(preset === "cloudflare" ? "smtpSender.cloudflareHelp" : "smtpSender.smtp2goHelp")}</span>{" "}
          <Button type="button" variant="link" className="text-xs" onClick={() => openLink(preset === "cloudflare"
            ? "https://developers.cloudflare.com/email-service/api/send-emails/smtp/"
            : "https://support.smtp2go.com/hc/en-gb/articles/223087627-SMTP-Settings")}>{t("smtpSender.guide")}</Button>
        </div>}
        {provider === "custom" && host && validSenderAddress(address) && !same && <p className="col-span-2 text-xs wrap-anywhere text-muted-foreground">{t("smtpSender.login", { host, email: address })}</p>}
      </fieldset>}
      {(error || same || missing) && <p role="alert" className="text-sm text-destructive-ink">{missing ? t("smtpSender.changed") : same ? t("smtpSender.same") : error}</p>}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {next && !same && !missing && !error && <p id="sending-next" className="mr-auto min-w-32 flex-1 text-xs text-muted-foreground">{next}</p>}
        {challenge && <Button type="button" variant="link-secondary" className="mr-auto" disabled={busy} onClick={editDetails}>{t("smtpSender.edit")}</Button>}
        <Button type="button" variant="ghost" onClick={close}>{t("common.cancel")}</Button>
        <Button type="submit" aria-describedby={next && !same && !missing && !error ? "sending-next" : undefined} loading={busy} disabled={!ready || busy}>{t(challenge ? "smtpSender.confirm" : "smtpSender.send")}</Button>
      </div>
    </form>
  </>;
}

export function SenderDetails({ account, sender, error, children }: {
  account: Account; sender: NativeSender; error?: string | null; children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const errorId = useId();
  return <Collapsible open={open} onOpenChange={setOpen} className="border-b border-border last:border-b-0">
    <CollapsibleTrigger className="rounded-md py-2" aria-label={t("smtpSender.manage", { email: sender.email })} aria-describedby={!open && error ? errorId : undefined}>
      <span className="min-w-0 flex-1 text-sm wrap-anywhere">{sender.email}</span>
      <span className="text-xs text-muted-foreground">{t("smtpSender.manageAction")}</span>
    </CollapsibleTrigger>
    {!open && error && <p id={errorId} role="alert" className="pb-2 text-xs text-destructive-ink">{error}</p>}
    <CollapsiblePanel role="group" aria-label={sender.email}>
      {children}
      <div className="flex justify-end pb-3 pt-1"><RemoveSender account={account} sender={sender} /></div>
    </CollapsiblePanel>
  </Collapsible>;
}

function RemoveSender({ account, sender }: { account: Account; sender: NativeSender }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const title = t("smtpSender.remove", { email: sender.email });
  async function remove() {
    setBusy(true);
    try { await client.call("accounts.removeSender", { id: account.id, senderId: sender.id }); setOpen(false); }
    catch (e) { setError(e instanceof Error ? e.message : t("smtpSender.gone")); }
    finally { setBusy(false); }
  }
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger render={<Button ref={trigger} variant="link-secondary" aria-label={title} />}>{t("smtpSender.removeAddress")}</DialogTrigger>
    <DialogContent nestedBackdrop className="sm:max-w-sm" finalFocus={() => trigger.current
      ?? document.getElementById(setupId(account.id, senderConnection(sender)))
      ?? document.getElementById(setupId(account.id))}>
      <DialogHeader><DialogTitle className="wrap-anywhere">{title}</DialogTitle><DialogDescription>{t(connectionMembers(account, senderConnection(sender)).length > 1 ? "smtpSender.removeAliasHint" : "smtpSender.removeHint")}</DialogDescription></DialogHeader>
      {error && <p role="alert" className="text-sm text-destructive-ink">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={() => setOpen(false)}>{t("common.cancel")}</Button>
        <Button loading={busy} disabled={busy} onClick={() => void remove()}>{t("common.remove")}</Button>
      </div>
    </DialogContent>
  </Dialog>;
}
