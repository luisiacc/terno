import { aiHidden } from "@terno/client/ai-offer";
import { appleOfferView } from "@terno/client/apple-purchase";
import { deviceName, deviceWhen, devicesShown, groupedCode, notAddedLines, orderedDevices, pairingFailureLine, seenLine } from "@terno/client/devices";
import { dayDate } from "@terno/client/format";
import { proLine, proStanding, type DevicesAccount, type DevicesOutcome } from "@terno/client/pro";
import { PROVIDER, proRouting } from "@terno/client/pro-routing";
import type { DevicesState, DeviceView } from "@terno/core";
import type { ManagedAi } from "@terno/core/rpc";
import { PAIR_CODE_DIGITS } from "@terno/core";
import { localeTag, t } from "@terno/i18n";
import { Stack, useNavigation, useRouter, type Href } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, View } from "react-native";
import { appStore } from "../../../modules/terno-iap";
import { useBoot } from "../../lib/boot";
import { useMailbox } from "../../lib/mailbox-context";
import { appleAct, APPLE_OUTCOME_LINE } from "../../lib/apple-purchase";
import { codeHandoff } from "../../lib/code-handoff";
import { devicesStore } from "../../lib/devices-store";
import { useDevicesCommands, useDevicesState, usePro } from "../../lib/pro";
import { useApplePurchase } from "../../lib/use-apple-purchase";
import { useClient } from "../../client-context";
import { usePalette } from "../../theme";
import { FieldRow } from "../../ui/field-row";
import { Row, Section } from "../../ui/grouped";
import { Loading } from "../../ui/kit";
import { snack } from "../../ui/snack-store";
import { type } from "../../ui/type";

const longDate = (ms: number) => new Intl.DateTimeFormat(localeTag(), { day: "numeric", month: "long" }).format(ms);

/**
 * Settings → My Account (plan 380 §3, design 13): Terno Pro, then the account's devices. Pro says its plan and renewal,
 * asks for Terno AI's yes where it's waiting for one, and signs out; on Free, Sign in to Terno Pro sends the code, and
 * Pro is offered through the App Store (plan 372). A purchase is managed where it was made: iOS's own sheet for one
 * bought here, never a website named for one bought on terno.app (App Store 3.1.1). Devices is the desktop's (plan 320): the list with Remove, this phone's own join, the code another device
 * types, and the two switches; an act that needs a code to the Terno account first asks for it, then runs.
 *
 * Plan 385 §4, plan 421: whether Pro is offered is `appleOfferView`'s. Where it is (the sample mail too, where it isn't
 * sold, plan 347), the Free row opens the offer's own page (`settings/pro`); elsewhere it says in one line why there's
 * none (an empty catalog, no in-app purchase on this device). The sample mail reads nothing from Terno's server here.
 *
 * Plan 505: with AI hidden the plan, its management and the devices stay, and nothing offers Pro or speaks of its AI: the
 * Free row opens nothing, and Restore Purchases, otherwise on the offer's page, is a row here.
 */
export default function MyAccount() {
  const boot = useBoot();
  const router = useRouter();
  const navigation = useNavigation();
  const pro = usePro();
  const devices = useDevicesCommands();
  // the sample mail is the mailbox that's open, never the boot's `demo`: the phone starts both mailboxes alike and its
  // sample's boot says false (Astra's review of §1–4, 1)
  const sample = useMailbox().which === "demo";
  const reads = !!boot && !sample;
  // Terno's plans, read as this opens (the backend reads at most hourly); the devices' list from the server, likewise
  useEffect(() => {
    if (reads) pro.readPlans();
  }, [pro, reads]);
  useEffect(() => {
    if (reads) void devices.read();
  }, [devices, reads]);
  if (!boot) {
    return (
      <>
        <Stack.Screen options={{ title: t("settings.tab.account") }} />
        <Loading label={t("settings.tab.account")} />
      </>
    );
  }
  const standing = proStanding(boot.plan, !!boot.owner);
  const code = (purpose: "signIn" | "again" | "stepUp", op?: string) => router.push({ pathname: "/settings/pro-code", params: { for: purpose, ...(op ? { op } : {}) } } as unknown as Href);
  /**
   * a code to the account before an act, and the act once it checks out: only while this page is in front, so a refusal
   * that comes after it was left never opens a code page (Astra's review, 1); `then` absent, the backend resumes by itself
   */
  const stepUp = (then?: () => Promise<unknown>) => {
    if (!navigation.isFocused()) return;
    code("stepUp", then ? codeHandoff.wait(then) : undefined);
  };
  // plan 421: the offer is its own page, the sample mail's too (StoreKit's price is read there, not here)
  const view = appleOfferView(boot.plan, { demo: sample, storeKit: !!appStore }, null);
  const offered = view.kind === "sample" || view.kind === "sell";
  const noAi = aiHidden(boot);
  const free: FreeOffer = noAi ? { line: null } : { line: view.kind === "closed" ? t("mobile.pro.closed") : view.kind === "noStore" ? t("mobile.pro.noStore") : null, onPress: offered ? () => router.push("/settings/pro" as Href) : undefined };
  return (
    <>
      <Stack.Screen options={{ title: t("settings.tab.account") }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
        <ProSection standing={standing} owner={boot.owner?.email ?? null} managed={boot.settings.ai.managed ?? null} onCode={code} free={free} noAi={noAi} restores={noAi && !sample && !!appStore} />
        {standing.kind !== "unavailable" && <DevicesSection onStepUp={stepUp} noAi={noAi} />}
      </ScrollView>
    </>
  );
}

/** Terno AI as it stands now: on, waiting for the person's yes, or paused until a date (Astra's review, 8) */
function aiLine(managed: ManagedAi | null, consent: boolean): string {
  if (managed?.state === "paused" && managed.pausedUntil) return t("pro.paused.title", { date: longDate(managed.pausedUntil) });
  return consent && managed?.state !== "needsConsent" ? t("pro.plan.pro.hint") : t("pro.plan.pro.waiting");
}

/** Plan 385 §4: the Free row, opening the offer where there's one, or saying why there's none */
interface FreeOffer {
  line: string | null;
  onPress?: () => void;
}

function FreeRow({ hint, offer }: { hint: string; offer: FreeOffer }) {
  return <Row first label={t("pro.plan.free")} lines={[{ text: hint }, ...(offer.line ? [{ text: offer.line }] : [])]} accessory={offer.onPress ? { kind: "next" } : undefined} hint={offer.onPress ? t("mobile.pro.free.offer") : undefined} onPress={offer.onPress} />;
}

/** Plan 505: a purchase made before brought back, while the offer's page that has it isn't shown; what it came to is said */
function RestoreRow() {
  const { flow, state } = useApplePurchase(true);
  const restore = async () => {
    if (!flow) return;
    const result = await appleAct(flow, "restore");
    if (result?.outcome === "pro") snack.show(t("mobile.pro.apple.bought"));
    else if (result?.outcome) snack.show(t(APPLE_OUTCOME_LINE[result.outcome]));
    else if (result?.error) snack.error(result.error);
  };
  const busy = !flow || !!state?.busy;
  return <Row first={false} tone="accent" label={t(state?.busy === "restore" ? "mobile.pro.apple.restoring" : "mobile.pro.apple.restore")} disabled={busy} onPress={busy ? undefined : () => void restore()} />;
}

function ProSection({ standing, owner, managed, onCode, free, noAi, restores }: { standing: ReturnType<typeof proStanding>; owner: string | null; managed: ManagedAi | null; onCode: (purpose: "signIn" | "again") => void; free: FreeOffer; noAi: boolean; restores: boolean }) {
  const p = usePalette();
  const pro = usePro();
  const [consenting, setConsenting] = useState(false);
  const consent = async () => {
    setConsenting(true);
    const why = await pro.consentAi(true);
    setConsenting(false);
    if (why) snack.error(why);
  };
  const signOut = () =>
    Alert.alert(t("pro.signOut.title"), t("mobile.pro.signOut.body"), [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("pro.signOut"),
        style: "destructive",
        onPress: () =>
          void pro.signOut().then((why) => {
            if (why) snack.error(t("mobile.pro.signOutFailed", { error: why }));
          }),
      },
    ]);

  const manage = () => void appStore?.showManageSubscriptions().catch((error: unknown) => snack.error(t("mobile.pro.apple.manageFailed", { error: error instanceof Error ? error.message : String(error) })));

  const freeHint = t(noAi ? "mobile.pro.free.hintNoAi" : "mobile.pro.free.hint");
  switch (standing.kind) {
    case "unavailable":
      return (
        <Section title={t("pro.plan.title")}>
          <FreeRow hint={freeHint} offer={free} />
          {restores && <RestoreRow />}
        </Section>
      );
    case "free":
      // signed in to a Terno account without Pro: said, with Sign out (Astra's review, 5)
      return standing.account ? (
        <Section title={t("pro.plan.title")}>
          <FreeRow hint={t("pro.linked", { email: standing.account })} offer={free} />
          {restores && <RestoreRow />}
          <Row first={false} tone="danger" label={t("pro.signOut")} onPress={signOut} />
        </Section>
      ) : (
        <Section title={t("pro.plan.title")} note={standing.canSignIn ? t("mobile.pro.signIn.hint") : t("pro.confirm.noOwner")}>
          <FreeRow hint={freeHint} offer={free} />
          {restores && <RestoreRow />}
          {standing.canSignIn && <Row first={false} tone="accent" label={t("mobile.pro.signIn")} accessory={{ kind: "next" }} onPress={() => onCode("signIn")} />}
        </Section>
      );
    case "starting":
      return (
        <Section title={t("pro.plan.title")}>
          <Row first lead={<ActivityIndicator />} label={t("pro.starting.title")} lines={[{ text: t(noAi ? "pro.starting.bodyNoAi" : "pro.starting.body") }]} />
        </Section>
      );
    case "signInAgain":
      return (
        <Section title={t("pro.plan.title")} note={t("pro.confirm.again.body")}>
          <Row first tone="accent" label={t("mobile.pro.confirmAgain")} lines={[{ text: t("pro.linked", { email: standing.account }) }]} accessory={{ kind: "next" }} onPress={() => onCode("again")} />
        </Section>
      );
    case "pro": {
      const apple = standing.plan.store === "apple" && !!appStore;
      const other = standing.account && standing.account.trim().toLowerCase() !== owner?.trim().toLowerCase() ? standing.account : null;
      return (
        <>
          {/* plan 372: bought here, it's managed in iOS's own sheet; bought on terno.app, no website is named (3.1.1) */}
          <Section title={t("pro.plan.title")} note={apple ? undefined : t("mobile.pro.managed")}>
            <Row first label={proLine(standing.plan)} lines={[{ text: noAi ? t("errors.ai.hidden") : aiLine(managed, standing.aiConsent) }, ...(other ? [{ text: t("pro.linked", { email: other }) }] : [])]} />
            {apple && <Row first={false} tone="accent" label={t("pro.manage")} onPress={manage} />}
            <Row first={false} tone="danger" label={t("pro.signOut")} onPress={signOut} />
          </Section>
          {!noAi && (!standing.aiConsent || managed?.state === "needsConsent") && (
            <Section title={t("pro.ai.title")} note={`${t("firstRun.pro.data.relay")} ${t("mobile.pro.dataLocal")}`}>
              <View accessible style={styles.block}>
                <Text style={[type.subhead, { color: p.ink2 }]}>{t("pro.ai.body")}</Text>
                {proRouting().map(({ provider, jobs }) => (
                  <Text key={provider} style={[type.subhead, { color: p.ink2 }]}>
                    <Text style={{ color: p.ink, fontWeight: "600" }}>{t(PROVIDER[provider])}</Text>
                    {`: ${new Intl.ListFormat(localeTag(), { type: "conjunction" }).format(jobs)}.`}
                  </Text>
                ))}
              </View>
              <Row first={false} tone="accent" label={consenting ? t("mobile.pro.confirming") : t("pro.ai.use")} onPress={consenting ? undefined : () => void consent()} />
            </Section>
          )}
        </>
      );
    }
  }
}

/** Plan 320 on the phone: what the desktop's Devices group shows, in grouped rows */
function DevicesSection({ onStepUp, noAi }: { onStepUp: (then?: () => Promise<unknown>) => void; noAi: boolean }) {
  const client = useClient();
  const { state, notMe } = useDevicesState();
  const devices = useDevicesCommands();
  const [busy, setBusy] = useState<string | null>(null);
  if (!state || !devicesShown(state)) return null;

  /** runs an act; a refusal is said, or a code to the Terno account comes first and the act runs again after it */
  const act = async (name: string, work: () => Promise<DevicesOutcome>): Promise<void> => {
    setBusy(name);
    const done = await work();
    setBusy(null);
    if (done.ok) return;
    if (done.stepUp) onStepUp(() => act(name, work));
    else snack.error(done.error);
  };
  const remove = (d: DeviceView) => {
    const name = deviceName(d, t("mobile.devices.thisPhone"));
    Alert.alert(t("devices.remove.title", { device: name }), `${t("devices.remove.body")}\n\n${t("devices.remove.lost.hint")}`, [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("devices.remove"), style: "destructive", onPress: () => void act("remove", () => devices.remove(d.installId!, false)) },
      { text: t("mobile.devices.removeLost"), style: "destructive", onPress: () => void act("remove", () => devices.remove(d.installId!, true)) },
    ]);
  };

  const { status, pairing, joining } = state;
  const member = status === "paired" || status === "lapsed";
  const stopped = status === "lapsed" || status === "gone";
  const note = [stopped ? t("devices.stopped") : null, status === "paired" && state.aloneUntil !== null ? t("devices.alone") : null, t("devices.footer")].filter(Boolean).join("\n\n");
  /** That's not me: the join ends, and Sign out all other devices is offered (Astra's review, 3) */
  const rejectJoin = () =>
    void act("notMe", async () => {
      const done = await devices.notMe();
      if (done.ok) devicesStore.setNotMe(client, true);
      return done;
    });
  const signOutAll = () =>
    void act("signOutOthers", async () => {
      const done = await signOutOthers(devices);
      if (done.ok) {
        devicesStore.setNotMe(client, false);
        if (state.pairing?.role === "opener") void devices.cancelPairing();
      }
      return done;
    });

  return (
    <>
      {pairing?.role === "opener" && <OpenerCard state={state} onDone={() => void act("cancel", devices.cancelPairing)} onNotMe={rejectJoin} onSignOutOthers={signOutAll} />}
      {(joining || pairing?.role === "joiner") && <Joining state={state} devices={devices} busy={busy} act={act} onStepUp={onStepUp} />}
      <Notices state={state} notMe={notMe} devices={devices} busy={busy} act={act} onNotYou={(d) => remove(d)} onSignOutOthers={signOutAll} onDismissNotMe={() => devicesStore.setNotMe(client, false)} />
      <Section title={t("devices.title")} note={note}>
        {status === "off" && !joining && <Row first label={t("mobile.devices.off.title")} lines={[{ text: t("devices.off.hint") }]} />}
        {(status === "setUpElsewhere" || status === "removed") && <Row first label={status === "removed" ? t("mobile.devices.removed") : t("devices.setUpElsewhere")} />}
        {member && <DeviceRows state={state} onRemove={remove} />}
        {status === "paired" && (
          <>
            {!noAi && <Row first={false} label={t("devices.shareAi")} accessory={{ kind: "switch", on: state.switches.shareAiWork, disabled: busy === "switch", onChange: (on) => void act("switch", () => devices.setSwitch("shareAiWork", on)) }} />}
            <Row first={false} label={t("devices.syncSettings")} lines={[{ text: t("mobile.devices.syncSettings.hint") }]} accessory={{ kind: "switch", on: state.switches.syncSettings, disabled: busy === "switch", onChange: (on) => void act("switch", () => devices.setSwitch("syncSettings", on)) }} />
            {/* a first join took the account's settings: what it left out, and this phone's own back while they're kept (Astra's review, 4) */}
            {state.restoreUntil !== null && (
              <Row
                first={false}
                tone="accent"
                label={t("mobile.devices.restore")}
                lines={[t("mobile.devices.joined"), ...notAddedLines(state.notAdded)].map((text) => ({ text }))}
                onPress={busy ? undefined : () => void act("restore", async () => {
                  const done = await devices.restoreOwnSettings();
                  if (done.ok) snack.show(t("mobile.devices.restored"));
                  return done;
                })}
              />
            )}
          </>
        )}
      </Section>
    </>
  );
}

type Act = (name: string, work: () => Promise<DevicesOutcome>) => Promise<void>;

/**
 * What the desktop says above its list (§4.7 items 5 and 7): the code showing on another device, with Show code here; a
 * device added since this phone last looked, with Not you? (Remove, lost or stolen); one Terno couldn't confirm
 */
function Notices({ state, notMe, devices, busy, act, onNotYou, onSignOutOthers, onDismissNotMe }: { state: DevicesState; notMe: boolean; devices: DevicesAccount; busy: string | null; act: Act; onNotYou: (d: DeviceView) => void; onSignOutOthers: () => void; onDismissNotMe: () => void }) {
  const shown = state.codeShownOn && state.pairing?.role !== "opener";
  if (!shown && !state.added.length && !state.suspected && !notMe) return null;
  const named = (installId: string, name: string | null) => name ?? state.devices.find((d) => d.installId === installId)?.name ?? null;
  return (
    <Section>
      {shown && (
        <>
          <Row first label={state.codeShownOn!.name ? t("devices.codeShownOn", { device: state.codeShownOn!.name }) : t("devices.codeShownOn.unnamed")} />
          <Row first={false} tone="accent" label={t("devices.showCodeHere")} onPress={busy ? undefined : () => void act("showHere", devices.showCodeHere)} />
        </>
      )}
      {state.added.map((a, i) => {
        const name = named(a.installId, a.name);
        const when = deviceWhen(a.at);
        const device: DeviceView = state.devices.find((d) => d.installId === a.installId) ?? { installId: a.installId, name, addedAt: a.at, seenAt: null, self: false };
        return (
          <View key={a.installId}>
            <Row first={!shown && i === 0} label={name ? t("devices.addedNotice", { device: name, when }) : t("devices.addedNotice.unnamed", { when })} />
            <Row first={false} tone="danger" label={t("devices.addedNotice.notYou")} onPress={() => onNotYou(device)} />
            <Row first={false} tone="accent" label={t("devices.addedNotice.dismiss")} onPress={() => void act("dismiss", () => devices.dismissAdded(a.installId))} />
          </View>
        );
      })}
      {state.suspected && (
        <>
          <Row first={!shown && !state.added.length} label={t("devices.suspected")} />
          <Row first={false} tone="danger" label={t("devices.signOutOthers")} onPress={busy ? undefined : onSignOutOthers} />
          <Row first={false} tone="accent" label={t("devices.addedNotice.dismiss")} onPress={() => void act("dismiss", () => devices.dismissNotice("suspected"))} />
        </>
      )}
      {notMe && (
        <>
          <Row first={!shown && !state.added.length && !state.suspected} label={t("devices.notMe.done")} />
          <Row first={false} tone="danger" label={t("devices.signOutOthers")} onPress={busy ? undefined : onSignOutOthers} />
          <Row first={false} tone="accent" label={t("devices.addedNotice.dismiss")} onPress={onDismissNotMe} />
        </>
      )}
    </Section>
  );
}

/** every other session of the account ends (a code to the account first, when asked); how many is said */
async function signOutOthers(devices: DevicesAccount): Promise<DevicesOutcome> {
  const done = await devices.signOutOthers();
  if (!done.ok) return done;
  snack.show(t("devices.signedOutOthers", { count: done.ended }));
  return { ok: true };
}

/** this phone first, then the others: when each was added and last seen; another opens Remove */
function DeviceRows({ state, onRemove }: { state: DevicesState; onRemove: (d: DeviceView) => void }) {
  const listed = orderedDevices(state.devices);
  // the server's list not read yet (or unreachable): this phone still shows
  const rows = listed.some((d) => d.self) ? listed : [{ installId: state.self.installId, name: state.self.name, addedAt: 0, seenAt: null, self: true }, ...listed];
  const fresh = new Set(state.added.map((a) => a.installId));
  return rows.map((d, i) => {
    const added = d.addedAt ? t("devices.addedOn", { date: dayDate(d.addedAt) }) : null;
    const lines = d.self ? [state.self.name || null, added] : [d.installId && fresh.has(d.installId) ? t("devices.new") : null, added, seenLine(d.seenAt)];
    const name = deviceName(d, t("mobile.devices.thisPhone"));
    return (
      <Row
        key={d.installId ?? i}
        first={i === 0}
        label={name}
        lines={lines.filter((l): l is string => !!l).map((text) => ({ text }))}
        hint={!d.self && d.installId ? t("devices.remove.label", { device: name }) : undefined}
        onPress={!d.self && d.installId ? () => onRemove(d) : undefined}
      />
    );
  });
}

/**
 * Another device joining by a code this phone shows (§4.7 item 5): the code in large figures with when it was asked,
 * then each step until it's added, or why not; Cancel ends this side, That's not me ends the join
 */
function OpenerCard({ state, onDone, onNotMe, onSignOutOthers }: { state: DevicesState; onDone: () => void; onNotMe: () => void; onSignOutOthers: () => void }) {
  const p = usePalette();
  const pairing = state.pairing!;
  if (pairing.phase === "showing" && pairing.code) {
    const title = pairing.asked !== undefined ? t(pairing.signIn ? "devices.code.signIn" : "devices.code.asked", { when: deviceWhen(pairing.asked) }) : t("devices.code.howTo");
    return (
      <Section title={t("mobile.devices.addCode")} note={t("devices.code.warning")}>
        <View accessible accessibilityLabel={`${title} ${pairing.code.split("").join(" ")}`} style={styles.block}>
          <Text style={[type.subhead, { color: p.ink2 }]}>{title}</Text>
          <Text selectable style={[styles.code, { color: p.ink }]}>
            {groupedCode(pairing.code)}
          </Text>
        </View>
        <Row first={false} tone="accent" label={t("common.cancel")} onPress={onDone} />
        <Row first={false} tone="danger" label={t("devices.notMe")} onPress={onNotMe} />
      </Section>
    );
  }
  if (pairing.phase === "added")
    return (
      <Section>
        <Row first label={t("devices.added", { device: pairing.added ?? t("devices.otherDevice") })} />
        <Row first={false} tone="accent" label={t("devices.done")} onPress={onDone} />
      </Section>
    );
  if (pairing.phase === "failed")
    return (
      <Section>
        <Row first label={pairingFailureLine(pairing.failure)} />
        {pairing.failure === "tryFailed" && <Row first={false} tone="danger" label={t("devices.signOutOthers")} onPress={onSignOutOthers} />}
        <Row first={false} tone="accent" label={t("devices.done")} onPress={onDone} />
      </Section>
    );
  return (
    <Section>
      <Row first lead={<ActivityIndicator />} label={t(pairing.phase === "entering" ? "devices.entering" : "devices.adding")} />
      {pairing.phase !== "adding" && <Row first={false} tone="accent" label={pairing.phase === "entering" ? t("common.cancel") : t("devices.done")} onPress={onDone} />}
    </Section>
  );
}

/** this phone joining the account's devices: by itself, or with the code another device shows (§4.7) */
function Joining({ state, devices, busy, act, onStepUp }: { state: DevicesState; devices: DevicesAccount; busy: string | null; act: Act; onStepUp: (then?: () => Promise<unknown>) => void }) {
  const joining = state.joining;
  const pairing = state.pairing?.role === "joiner" ? state.pairing : null;
  if (pairing?.phase === "added")
    return (
      <Section>
        <Row first label={t("devices.joining.done")} />
        <Row first={false} tone="accent" label={t("devices.done")} onPress={() => void act("done", devices.cancelPairing)} />
      </Section>
    );
  if (pairing || joining?.phase === "code") return <JoinCode codeShowing={joining?.codeShowing ?? true} mailboxFailed={joining?.failure === "mailbox"} working={pairing?.phase === "joining"} enterCode={devices.enterCode} />;
  if (!joining) return null;
  const codeInstead = joining.offerCode ? <Row first={false} tone="accent" label={t("devices.joining.useCode")} onPress={busy ? undefined : () => void act("useCode", devices.switchToCode)} /> : null;
  if (joining.phase === "stepUp")
    return (
      // the code's check resumes the join itself: nothing is asked again after it (Astra's review, 6)
      <Section note={t("devices.joining.stepUp.body")}>
        <Row first tone="accent" label={t("devices.stepUp.title")} accessory={{ kind: "next" }} onPress={() => onStepUp()} />
      </Section>
    );
  if (joining.phase === "failed") {
    const mailbox = joining.failure === "mailbox";
    return (
      <Section>
        <Row first label={t(mailbox ? "devices.joining.mailbox" : joining.failure === "ended" ? "devices.joining.ended" : "devices.joining.expired")} />
        {!mailbox && <Row first={false} tone="accent" label={t("devices.joining.tryAgain")} onPress={busy ? undefined : () => void act("joinAgain", devices.joinAgain)} />}
        {codeInstead}
      </Section>
    );
  }
  return (
    <Section>
      <Row first lead={<ActivityIndicator />} label={t(joining.phase === "adding" ? "devices.joining.adding" : "devices.joining.waiting")} />
      {codeInstead}
    </Section>
  );
}

/** the code another device shows, typed here: sent as the eighth digit goes in; refused, the field empties for the next */
function JoinCode({ codeShowing, mailboxFailed, working, enterCode }: { codeShowing: boolean; mailboxFailed: boolean; working: boolean; enterCode: DevicesAccount["enterCode"] }) {
  const p = usePalette();
  const [code, setCode] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const join = async (digits: string) => {
    if (sending) return;
    setSending(true);
    setError(null);
    const done = await enterCode(digits);
    setSending(false);
    if (done.ok) return;
    // the code is spent on both devices: the other shows a new one
    setError(done.error);
    setCode("");
  };
  const busy = sending || working;
  return (
    <>
      {mailboxFailed && <Text style={[type.footnote, styles.lead, { color: p.danger }]}>{t("devices.joining.mailbox")}</Text>}
      <Section title={t("devices.join.label")} note={codeShowing ? t("devices.join.hint") : `${t("devices.join.hint")} ${t("devices.join.hintNoMailbox")}`}>
        <FieldRow
          first
          code
          autoFocus
          value={code}
          editable={!busy}
          keyboardType="number-pad"
          accessibilityLabel={t("devices.join.label")}
          placeholder="········"
          onChangeText={(text) => {
            const digits = text.replace(/\D/g, "").slice(0, PAIR_CODE_DIGITS);
            setCode(digits);
            if (digits.length === PAIR_CODE_DIGITS) void join(digits);
          }}
        />
        {busy && <Row first={false} lead={<ActivityIndicator />} label={t("mobile.devices.joining")} />}
      </Section>
      {error ? (
        <Text accessibilityRole="alert" style={[type.footnote, styles.lead, { color: p.danger }]}>
          {error}
        </Text>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  page: { paddingBottom: 40 },
  block: { paddingHorizontal: 16, paddingVertical: 12, gap: 4 },
  lead: { marginHorizontal: 32, marginTop: 12 },
  code: { fontSize: 34, lineHeight: 41, fontWeight: "700", letterSpacing: 2, fontVariant: ["tabular-nums"], marginTop: 6 },
});
