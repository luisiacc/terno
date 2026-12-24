import { DESIGN_PALETTE } from "@terno/core";
import type { AppSettings, PreviewLines } from "@terno/core/rpc";
import { Button } from "@terno/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@terno/ui/components/dialog";
import { RadioCard, RadioGroup } from "@terno/ui/components/radio-group";
import { Switch } from "@terno/ui/components/switch";
import { ToggleGroup, ToggleGroupItem } from "@terno/ui/components/toggle-group";
import { DawnMark } from "@terno/ui/brand/dawn";
import { DESIGNS, designById, fontPaint, withFont, type DesignDefinition } from "@terno/ui/designs/index";
import { builtinTheme, CHRISTMAS_THEMES, everydayThemes, resolveCustomTheme, themeName } from "@terno/ui/themes/registry";
import { cn } from "@terno/ui/lib/utils";
import { t } from "@terno/i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import { getApp, useApp } from "~/state/app";
import type { ConnectAttempt } from "~/lib/connect-attempt";
import { aiHidden } from "~/lib/ai";
import { confirmsPurchase, endOpening, leaveOffer, PREVIEW_STEPS, passOffer, setClickSounds, SETUP_STEPS, moveSetup, useClickSounds, useSetup, type SetupStep } from "~/lib/first-run";
import { setupMove } from "~/lib/setup-motion";
import type { ProInterval } from "~/lib/pro-offer";
import { checkout } from "~/lib/pro-offer";
import { ProChoices, ProBuy, ProFreeNote, PRO_FEATURES, type ProFeature } from "./first-run-pro";
import { SetupNext } from "./first-run-next";
import { modePaints, SetupTile } from "./first-run-tiles";
import { SetupSoundTrial, SetupTour } from "./first-run-tour";
import { useTall, useWide } from "~/lib/wide";
import { askReachable } from "~/lib/palette-open";
import { ProPreview } from "./first-run-pro-preview";
import { SetupConfirm } from "./setup-confirm";
import { SetupOpening } from "./setup-opening";
import { baseId, motionMs, resolveTheme, updateAppearance, useAppearance } from "~/lib/appearance";
import { designDescription, designName } from "~/lib/design";
import { OnboardingNudge } from "~/lib/web-parts";
import { AddAccountForm, EMPTY_ACCOUNT_DRAFT } from "./add-account-dialog";
import { FirstRunPreview } from "./first-run-preview";
import { ThemeSwatch } from "./settings/appearance-cards";
import { previewChoices } from "./settings/list-settings";
import { sampleMailbox } from "@terno/client/first-run-sample";
import type { Price } from "@terno/core";

type Step = SetupStep;

/** the browser connects Gmail alone and keeps its mailbox in itself: its own words, and the picture beside the account */
const WEB = import.meta.env.VITE_TARGET === "web";

/**
 * What's typed for the account while the setup is away (unmounted, as behind
 * Settings): it comes back with this. Memory only (a password may be in it),
 * dropped when the setup ends.
 */
const kept = { draft: EMPTY_ACCOUNT_DRAFT };

/** One thing a step says: its point, then what it means, as one paragraph. */
function Point({ lead, children }: { lead: string; children: React.ReactNode }) {
  return (
    <p className="text-sm text-pretty">
      <span className="font-medium">{lead}</span> <span className="text-muted-foreground">{children}</span>
    </p>
  );
}

/** What's free and what's paid, said once at a step's end. */
function Note({ children }: { children: React.ReactNode }) {
  return <p className="hairline-t mt-5 pt-3 text-xs text-pretty text-muted-foreground">{children}</p>;
}

/**
 * Plan 98: a fresh install's setup, which is the window (plan 541: it opens on the dawn, and what a step shares with the next
 * travels to its place there). Plan 501: what Terno is, on a sample morning that can be tried, then
 * "What matters" on the same one; then the look, with the whole app previewed; Pro's offer; the first account. Every pick
 * applies at once (the app behind repaints too); Skip keeps what's picked. The step survives a reload; what's typed for
 * the account survives Back (memory only).
 */
export function FirstRun() {
  const settings = useApp((s) => s.settings);
  const systemMode = useAppearance((s) => s.mode);
  const [open, setOpen] = useState(true);
  // plan 297 (Codex code review #4, #5): the store's, so a remount and another window carry on from it
  const place = useSetup((s) => s.place);
  /** ended, it closes on the step it ended on */
  const [last, setLast] = useState<Step>("welcome");
  if (place !== "done" && place !== last) setLast(place);
  const step: Step = place === "done" ? last : place;
  /** which way the last step change went: the new step slides in from that side */
  const [forward, setForward] = useState(true);
  /** the last step change was between the first step and the next: the picture came over, so it doesn't fade in too */
  const [travelled, setTravelled] = useState(false);
  /** plan 544: the step a slide brought (lib/setup-motion.ts): it doesn't fade in on its own as well. One another window
   * moves to didn't slide here, so it does (Codex) */
  const [slidTo, setSlidTo] = useState<Step | null>(null);
  /** plan 543: from the first step to "What matters", the picture on its way: once it's there, its three emails become the lines */
  const [arriving, setArriving] = useState<Promise<boolean> | null>(null);
  const [draft, setDraft] = useState(() => kept.draft);
  /** the account's connection: while one is in flight, Back, Skip and Esc wait for it */
  const attempt = useSetup((s) => s.attempt);
  const busy = attempt.busy !== null;
  /** Help → Show Setup Again… on a local build: the steps to look at, nothing saved */
  const preview = useSetup((s) => s.preview);
  const wide = useWide();
  /** the first step's picture sits under its words, so it takes a tall enough window too */
  const pictured = useTall() && wide;
  const setAttempt = (next: ConnectAttempt) => useSetup.setState({ attempt: next });
  /** plan 297: the Pro step's example in view (the first until another is picked; nothing moves by itself) */
  const [feature, setFeature] = useState<ProFeature>(PRO_FEATURES[0]);
  /** plan 306: the pictures setup's moves are scoped to (the Pro example's: beside the six, or under them when narrow) */
  const appScope = useRef<HTMLDivElement>(null);
  /** plan 541: the whole of setup, which a step's parts travel across */
  const whole = useRef<HTMLDivElement>(null);
  const proScope = useRef<HTMLDivElement>(null);
  const showFeature = (f: ProFeature) => setupMove(proScope.current, "pro", () => setFeature(f));
  /** plan 297: the offer's step is counted only where this build can sell Pro (the account isn't known yet) */
  const sells = useApp((s) => s.plan.offer.available && !aiHidden(s) && !s.demo && !(s.devAi && s.settings?.devAi));
  /** plan 298: Get Pro was pressed: after the account, the purchase is confirmed and Pro starts */
  const withoutPro = useSetup((s) => s.withoutPro);
  const buying = useApp((s) => confirmsPurchase(s.plan, withoutPro));
  /** Pro started and Terno AI said yes to: the purchase's step is done (before the yes, it can be finished later) */
  const proOn = useApp((s) => s.plan.plan.tier === "pro" && s.plan.purchase?.aiConsent === true);
  const paid = useApp((s) => s.plan.purchase?.claim === "paid");
  const sounds = useClickSounds();
  /** the picture's Ask row, as the sidebar will have it once the setup is over */
  const ask = useApp((s) => askReachable(s, false));
  const sample = useMemo(() => sampleMailbox(), []);
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);

  useEffect(() => {
    kept.draft = draft;
  }, [draft]);

  // plan 297 rev. 1: up until it ends, whatever the account's arrival does to "fresh"
  // (plan 498, Codex's critique #1: mounted on a setup that ended while it was away, its account connected behind Settings,
  // there's no dialog to close, so nothing would let go of it)
  useEffect(() => {
    useSetup.setState({ open: useSetup.getState().place !== "done" });
  }, []);

  // a reload on one of Pro's two steps when the build no longer sells it: on to the next (a preview shows them anyway)
  useEffect(() => leaveOffer(sells));

  // plan 541: the opening is the first step's, seen or not at all (motion off, a step resumed)
  const opening = useSetup((s) => s.opening);
  const still = useAppearance(() => motionMs() === 0);
  const opens = opening && step === "welcome" && !still;
  useEffect(() => {
    if (opening && !opens) endOpening();
  }, [opening, opens]);

  // a new step is announced by its heading (focused without a ring: it isn't Tab's)
  useEffect(() => {
    if (moved.current) heading.current?.focus({ preventScroll: true });
  }, [step]);

  // the confirmation stays counted once it's reached (Pro starting ends the purchase that put it there)
  const STEPS: readonly Step[] = preview ? PREVIEW_STEPS : SETUP_STEPS.filter((s) => ((s !== "pro" && s !== "matters") || sells) && (s !== "confirm" || buying || step === "confirm"));

  // (it stays mounted while it closes: the store lets go of it when the dialog has finished closing)
  function done() {
    kept.draft = EMPTY_ACCOUNT_DRAFT;
    moveSetup("done");
    setOpen(false);
  }

  if (!settings) return null;

  const go = (next: Step) => {
    moved.current = true;
    let landed: (there: boolean) => void;
    const travel = new Promise<boolean>((resolve) => (landed = resolve));
    const forth = STEPS.indexOf(next) > STEPS.indexOf(step);
    const travels = step === "welcome" || next === "welcome";
    const change = () => {
      // (without motion it's never the Inbox there, not even for a frame)
      setArriving(step === "welcome" && next === "matters" && wide && motionMs() > 0 ? travel : null);
      setForward(forth);
      setTravelled(step === "welcome" && pictured && motionMs() > 0);
      setSlidTo(!travels && motionMs() > 0 ? next : null);
      moveSetup(next);
    };
    // plan 541: from or to the first step, what both have travels to its place; plan 544: two steps with the same column
    // have the same things in the same places, so each side's step slides, Continue's way or Back's
    if (travels) void setupMove(whole.current, "step", change).then((there) => landed(there));
    else void setupMove(whole.current, forth ? "next" : "back", change);
  };
  /** past the offer, either way: the account (a preview ends there) */
  const pastOffer = () => {
    const next = STEPS[STEPS.indexOf("pro") + 1];
    if (next) go(next);
    else done();
  };
  /**
   * Get Pro: the checkout opens in the browser and the setup goes on to the account, which the purchase is matched to
   * when it connects (plan 50); a refusal keeps the offer up, with both choices
   */
  const buy = async (interval: ProInterval, tier: string, revision: number | null, price: Price | null) => {
    // a late answer moves only the setup that asked (the Codex code review: never a preview begun since, or ended)
    const asked = useSetup.getState().preview;
    passOffer(false);
    const error = await checkout(interval, tier, revision, price);
    const now = useSetup.getState();
    if (!error && now.preview === asked && now.place === "pro") pastOffer();
    return error;
  };
  /** plan 498: the offer passed over: a checkout left open in the browser isn't waited for */
  const withoutIt = () => {
    passOffer(true);
    pastOffer();
  };
  /** Esc does what the step's own quiet button does (plan 498: on Pro, which has no Skip, it ended the setup for good) */
  const leave = step === "pro" ? withoutIt : done;
  /**
   * the account connected: a purchase begun here is confirmed next, else the setup is done (read as the answer comes: the
   * window that asked may have gone since). One already started for it has Pro's welcome instead, as the setup closes; one
   * ended in another window meanwhile stays ended
   */
  const accountDone = () => {
    if (useSetup.getState().place === "done") return;
    if (!confirmsPurchase(getApp().plan, useSetup.getState().withoutPro)) return done();
    moved.current = true;
    kept.draft = EMPTY_ACCOUNT_DRAFT;
    void setupMove(whole.current, "next", () => {
      setForward(true);
      setSlidTo(motionMs() > 0 ? "confirm" : null);
      moveSetup("confirm");
    });
  };
  const index = STEPS.indexOf(step);
  const slid = slidTo === step;
  const stepOf = t("firstRun.step", { n: index + 1, total: STEPS.length });
  // in the font the style was given (plan 245)
  const design = withFont(designById(settings.design), settings.designFonts[settings.design]);
  /** a style's specimen in the font it was given (plan 248: an installed family too) */
  const paint = (d: DesignDefinition) => fontPaint(withFont(d, settings.designFonts[d.id]));
  const theme = resolveTheme(settings, systemMode);
  const look = { design, theme, base: baseId(theme, settings), mode: systemMode };
  /** the two palettes the look step's small windows are drawn in */
  const paintOf = (mode: "light" | "dark") => { const own = resolveTheme(settings, mode); return { theme: own, base: baseId(own, settings) }; };
  const paints = { light: paintOf("light"), dark: paintOf("dark") };
  const pick = (patch: Partial<AppSettings>) => void updateAppearance(patch);
  const bought = buying && step === "account";
  /** the colors offered are the ones in view: the mode chosen, or the one the system is in (the other's are a press away) */
  const slot = systemMode === "light" ? "lightTheme" : "darkTheme";
  const palette = settings[slot] === DESIGN_PALETTE ? DESIGN_PALETTE : theme.id;
  const ownColors = builtinTheme(design.palette[systemMode])!;
  // plan 465: no Christmas palettes in any month; a new user meets them through the sidebar's card and its snowfall. One
  // already chosen (in Settings, during setup) stays, last, so what's set is still shown (Codex)
  const palettes = [
    ...everydayThemes(systemMode),
    ...settings.customThemes.filter((c) => c.mode === systemMode).map(resolveCustomTheme),
    ...(CHRISTMAS_THEMES.includes(palette) ? [theme] : []),
  ];
  const colors = t(systemMode === "light" ? "settings.appearance.lightTheme" : "settings.appearance.darkTheme");
  const pickColors = (id: unknown) => pick({ [slot]: id as string });
  /** the preview under a subject is Split's, and a Compact row has no room for one (plan 187) */
  const listed = settings.layout === "list";
  const noLines = listed || settings.density === "compact";

  const titles: Record<Step, [string, string]> = {
    welcome: [t(sells || preview ? "firstRun.welcome.title" : "firstRun.welcome.titlePlain"), t(WEB ? "firstRun.welcome.descriptionWeb" : "firstRun.welcome.description")],
    matters: [t("firstRun.matters.title"), t("firstRun.matters.description")],
    look: [t("firstRun.look.title"), t("firstRun.look.description")],
    account: [t("firstRun.account.title"), t(WEB ? "firstRun.account.descriptionWeb" : "firstRun.account.description")],
    pro: [t("firstRun.pro.title"), t("firstRun.pro.description")],
    confirm: [t("pro.setup.title"), t("pro.setup.description")],
  };

  const body = {
    // centred, with no column (below)
    welcome: null,
    matters: (
      <div className="grid gap-3.5">
        <Point lead={t("firstRun.matters.each")}>{t("firstRun.matters.eachText")}</Point>
        <Point lead={t("firstRun.matters.rest")}>{t("firstRun.matters.restText")}</Point>
        {/* (no picture to press in a narrow window) */}
        {wide && <Point lead={t("firstRun.matters.try")}>{t("firstRun.matters.tryText")}</Point>}
        <Note>{t("firstRun.matters.note")}</Note>
      </div>
    ),
    look: (
      <div className="grid gap-4">
        {/* plan 541: chosen by picture, a small window in the person's own two palettes */}
        <div className="grid grid-cols-[3fr_2fr] gap-4">
          <section>
            <h3 className="type-section-label mb-1.5 text-muted-foreground">{t("firstRun.look.mode")}</h3>
            {/* the appearance itself (Settings' Mode): System follows the Mac, Light and Dark stay put */}
            <RadioGroup aria-label={t("firstRun.look.mode")} value={settings.theme} onValueChange={(v) => pick({ theme: v as AppSettings["theme"] })} className="grid grid-cols-3 gap-1.5" data-testid="first-run-look-mode">
              <SetupTile value="system" testId="first-run-look-system" label={t("settings.appearance.system")} {...modePaints("system", paints)} />
              <SetupTile value="light" testId="first-run-look-light" label={t("settings.appearance.light")} {...modePaints("light", paints)} />
              <SetupTile value="dark" testId="first-run-look-dark" label={t("settings.appearance.dark")} {...modePaints("dark", paints)} />
            </RadioGroup>
          </section>
          <section>
            <h3 className="type-section-label mb-1.5 text-muted-foreground">{t("firstRun.layout.label")}</h3>
            {/* plan 306: the picture moves to the choice (the list widens, the reader slides) */}
            <RadioGroup aria-label={t("firstRun.layout.label")} value={settings.layout} onValueChange={(layout) => setupMove(appScope.current, "layout", () => pick({ layout: layout as AppSettings["layout"] }))} className="grid grid-cols-2 gap-1.5">
              <SetupTile testId="first-run-layout-split" value="split" label={t("settings.appearance.layout.split")} says={t("firstRun.layout.split.body")} paint={paints[systemMode]} />
              <SetupTile testId="first-run-layout-list" value="list" label={t("settings.appearance.layout.list")} says={t("firstRun.layout.list.body")} paint={paints[systemMode]} layout="list" />
            </RadioGroup>
          </section>
        </div>
        {/* plan 187: how much of a message its row shows, at once in the picture. Always here, so nothing below it jumps:
            where it changes nothing it's off, and says why */}
        <section data-testid="first-run-preview-lines">
          <div className="flex items-center justify-between gap-2">
            <h3 id="first-run-preview-label" className="type-section-label text-muted-foreground">{t("settings.appearance.preview")}</h3>
            <ToggleGroup
              aria-labelledby="first-run-preview-label"
              aria-describedby="first-run-preview-hint"
              variant="segmented"
              disabled={noLines}
              value={[String(settings.previewLines)]}
              // plan 306: the rows grow or close over their preview's line
              onValueChange={(v: string[]) => v[0] && setupMove(appScope.current, "lines", () => pick({ previewLines: Number(v[0]) as PreviewLines }))}
              data-testid="first-run-preview-toggle"
            >
              {previewChoices().map((c) => (
                <ToggleGroupItem key={c.value} value={String(c.value)} data-testid={`first-run-preview-${c.value}`}>
                  {c.label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
          <p id="first-run-preview-hint" className="mt-1 text-xs text-muted-foreground">{t(listed ? "firstRun.layout.preview.listHint" : noLines ? "settings.appearance.preview.compactHint" : "settings.appearance.preview.hint")}</p>
        </section>
        <section>
          <h3 className="type-section-label mb-1.5 text-muted-foreground">{t("firstRun.look.style")}</h3>
          <RadioGroup
            aria-label={t("firstRun.look.style")}
            aria-describedby="first-run-design-description"
            value={settings.design}
            onValueChange={(design) => pick({ design: design as AppSettings["design"] })}
            // the chosen style chosen again (clicked, or arrowed back onto) cancels a switch still waiting for its faces
            // (Codex code review #2, second pass #3)
            onReselect={(design) => pick({ design: design as AppSettings["design"] })}
            // plan 208: two rows of three, as six don't fit one row with their names whole, and fewer would leave one alone
            className="grid grid-cols-3 gap-2"
          >
            {DESIGNS.map((d) => (
              <RadioCard key={d.id} value={d.id} data-testid={`first-run-design-${d.id}`} className="h-16 min-w-0 flex-col items-center justify-center gap-1.5 px-1">
                {/* the style's own type, in its own design: the line outside it sets one size and one baseline for all, so only the type differs */}
                <span aria-hidden className="block h-5.5 text-[22px] leading-none">
                  {/* no line height of its own: a font's taller ascent would push the shared baseline down */}
                  <span data-design={d.id} data-font={paint(d)["data-font"]} className="leading-0" style={{ ...paint(d).style, fontFamily: "var(--type-list-title-family)", fontWeight: "var(--type-list-title-weight)", fontStyle: "var(--type-list-title-style)" }}>
                    {/* i18n-ignore: aria-hidden typography specimen, identical in every language */}
                    Aa
                  </span>
                </span>
                <span className="max-w-full truncate text-xs font-medium">{designName(d.id)}</span>
              </RadioCard>
            ))}
          </RadioGroup>
          <p id="first-run-design-description" className="mt-2 min-h-8 text-xs text-muted-foreground">
            {designDescription(design.id)}
          </p>
        </section>
        <section data-testid="first-run-palettes">
          <h3 className="mb-1.5 flex justify-between gap-2">
            <span className="type-section-label text-muted-foreground">{t("firstRun.look.colors")}</span>
            <span className="min-w-0 truncate text-xs text-foreground" data-testid="first-run-palette-name">{palette === DESIGN_PALETTE ? t("settings.appearance.styleColors") : themeName(theme)}</span>
          </h3>
          {/* keyed: a group whose choice changed from outside keeps Tab on the one it had (Codex) */}
          <RadioGroup key={`${systemMode} ${settings.design}`} aria-label={colors} value={palette} onValueChange={pickColors} onReselect={pickColors} className="grid grid-cols-7 gap-1.5" data-testid={`first-run-palettes-${systemMode}`}>
            <ThemeSwatch theme={ownColors} base={ownColors.id} name={t("settings.appearance.styleColors")} testId={`theme-card-design-${systemMode}`} value={DESIGN_PALETTE} />
            {palettes.map((p) => <ThemeSwatch key={p.id} theme={p} base={baseId(p, settings)} value={p.id} />)}
          </RadioGroup>
        </section>
        {/* plan 501 (the owner): the interface's taps, felt on the picture beside it */}
        <section className="hairline-t flex items-start justify-between gap-3 pt-4">
          <div>
            <h3 id="first-run-sounds-label" className="text-sm font-medium">{t("settings.general.uiSounds")}</h3>
            <p id="first-run-sounds-hint" className="mt-0.5 text-xs text-muted-foreground">{t(!sounds ? "firstRun.look.sounds" : wide ? "firstRun.look.soundsOn" : "firstRun.look.soundsOnPlain")}</p>
          </div>
          <Switch aria-labelledby="first-run-sounds-label" aria-describedby="first-run-sounds-hint" className="mt-0.5" checked={sounds} onCheckedChange={setClickSounds} data-testid="first-run-sounds" />
        </section>
      </div>
    ),
    account: (
      <div className="grid gap-4">
        {/* Get Pro left for the browser: what's open there, and that nothing is charged yet; paid already, what it waits for */}
        {bought && (
          <div role="status" className="rounded-lg bg-tint px-3.5 py-3" data-testid="first-run-checkout">
            <p className="text-sm font-medium">{t(paid ? "firstRun.checkout.paid" : "firstRun.checkout.title")}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">{t(paid ? "firstRun.checkout.paidText" : "firstRun.checkout.text")}</p>
          </div>
        )}
        <AddAccountForm draft={draft} onDraft={setDraft} attempt={attempt} onAttempt={setAttempt} onDone={accountDone} />
        {OnboardingNudge && (
          <OnboardingNudge />
        )}
        {!wide && !WEB && <SetupNext pro={bought} />}
      </div>
    ),
    pro: (
      <div className="flex min-h-full flex-col">
        <ProChoices value={feature} onValueChange={showFeature} joined={wide} compact="short" />
        {/* the Codex code review #9: too narrow for the preview beside it, the example sits under the six (tall enough that
            the example, its notes under it since plan 297's Gemini round, still reads at about half size) */}
        {!wide && (
          <div className="mt-3 h-112 shrink-0 rounded-xl bg-tint p-3" data-testid="first-run-pro-narrow">
            {/* the example moves, not its card (Codex code review #9) */}
            <div ref={proScope} className="relative size-full">
              <ProPreview feature={feature} {...look} caption={t("firstRun.pro.sampleNote")} />
            </div>
          </div>
        )}
        <ProBuy onBuy={buy} />
        <ProFreeNote />
      </div>
    ),
    confirm: <SetupConfirm />,
  } satisfies Record<Step, React.ReactNode>;

  return (
    // plan 498: a click outside never ends it (nothing said it would, and it doesn't come back)
    <Dialog open={open && place !== "done"} disablePointerDismissal 
      // (an Esc still held down is the one that ended the opening)
      onOpenChange={(o, { event }) => !o && !busy && !(event instanceof KeyboardEvent && event.repeat) && leave()}
      onOpenChangeComplete={(o) => !o && useSetup.setState({ open: false })}>
      <DialogContent
        ref={whole}
        showCloseButton={false}
        initialFocus={heading}
        data-testid="first-run"
        data-step={step}
        // plan 541: setup is the window, not a card over an empty Inbox; it's there at once, and fades as it ends
        className="inset-0 block h-full max-w-none translate-x-0 translate-y-0 overflow-clip rounded-none bg-background p-0 shadow-none data-open:animate-none data-closed:duration-slow sm:max-w-none"
      >
        {/* the title bar: the window is dragged by it, its own controls at either end, the steps in the middle */}
        <div className="drag-region absolute inset-x-0 top-0 z-1 flex h-12 items-center justify-center gap-1" aria-hidden data-testid="first-run-dots">
          {STEPS.map((s, i) => (
            <span key={s} className={cn("h-1.5 rounded-full transition-[width,background-color] duration-base ease-motion", i === index ? "w-4 bg-foreground" : "w-1.5 bg-muted-foreground/40")} />
          ))}
        </div>
        {step === "welcome" ? (
          // (a window too short even for its words, or zoomed until it is, scrolls them)
          <div key="welcome" className={cn("absolute inset-0 top-12 flex flex-col items-center pt-2", !pictured && "overflow-y-auto")}>
            {/* one thing said: what Terno is; the app itself comes up from the window's edge under it */}
            <div data-setup-leaves="" className={cn("relative z-1 flex w-full max-w-2xl shrink-0 flex-col items-center px-6 text-center", !pictured && "my-auto pb-14")}>
              <DawnMark className="size-18" data-testid="first-run-mark" data-setup-glide="mark" />
              <p className="sr-only">{stepOf}</p>
              <DialogTitle ref={heading} tabIndex={-1} className="mt-3 text-2xl font-semibold tracking-tight text-balance outline-none">
                {titles.welcome[0]}
              </DialogTitle>
              <DialogDescription className="mt-2 text-base text-balance">{titles.welcome[1]}</DialogDescription>
              {/* the size it has on every step: it goes to its next place as it is */}
              <Button className="mt-5" onClick={() => go(STEPS[1]!)} data-testid="first-run-continue" data-setup-glide="continue">
                {t("common.continue")}
              </Button>
              <Button variant="ghost" size="sm" className="mt-1.5 text-muted-foreground" onClick={done} data-testid="first-run-skip">
                {t("firstRun.skip")}
              </Button>
              <p className="mt-3 max-w-lg text-xs text-balance text-muted-foreground">{t(WEB ? "firstRun.welcome.noteWeb" : sells || preview ? "firstRun.welcome.note" : "firstRun.welcome.notePlain")}</p>
            </div>
            {/* hidden, not gone, in a window too small for it: what was opened in it is there when the window grows again */}
            <div data-setup-rise="" className={cn("mt-6 min-h-0 w-full flex-1 px-6", !pictured && "hidden")}>
              <div className="size-full" data-setup-glide="picture">
                <SetupTour ai={false} lead={t("firstRun.welcome.morning")} {...look} density={settings.density} previewLines={settings.previewLines} sample={sample} ask={ask} />
              </div>
            </div>
          </div>
        ) : (
          <div key="steps" className="grid size-full grid-cols-[400px_minmax(0,1fr)] grid-rows-1 max-[761px]:grid-cols-1">
            {/* over the pane beside it: the mark and Continue cross it on their way */}
            <div data-setup-leaves="" className="relative z-1 flex min-h-0 flex-col pt-12">
              <div className="shrink-0 px-6">
                {/* decorative: the title names the step */}
                <DawnMark className="size-8" data-testid="first-run-mark" data-setup-glide="mark" />
              </div>
              {/* keyed by step: the new one slides in as the old slides out (plan 544); from the first step, or resumed elsewhere, it
                  comes in with one --motion-base fade and a 6 px slide from the side it came from */}
              <div key={step} data-setup-slide="" className={cn("flex min-h-0 flex-1 flex-col", !slid && "animate-in fade-in-0 duration-base ease-motion", !slid && (forward ? "slide-in-from-right-1.5" : "slide-in-from-left-1.5"))}>
                <div className="shrink-0 px-6 pt-3 pb-1">
                  <p className="sr-only">{stepOf}</p>
                  <DialogTitle ref={heading} tabIndex={-1} className="text-lg font-semibold tracking-tight outline-none">
                    {titles[step][0]}
                  </DialogTitle>
                  <DialogDescription className="mt-1.5">{titles[step][1]}</DialogDescription>
                </div>
                <div className={cn("min-h-0 flex-1 px-6 pt-4 pb-5", "overflow-y-auto", step === "pro" && "flex flex-col")}>{body[step]}</div>
              </div>
              {/* (its own element: it comes in with the step, as Continue travels to the row under it) */}
              <div aria-hidden className="hairline-t shrink-0" />
              <div className="flex shrink-0 items-center gap-2 px-6 pt-4 pb-6">
                {/* plan 297: the offer's step has one way on besides Get Pro, where Continue sits; plan 298: the confirmation its own end */}
                {step !== "pro" && step !== "confirm" && (
                  <Button variant="ghost" className="-ml-2.5 text-muted-foreground" disabled={busy} onClick={done} data-testid="first-run-skip">
                    {t("firstRun.skip")}
                  </Button>
                )}
                <span className="flex-1" />
                {/* the account, once connected, isn't gone back to (plan 297 rev. 2) */}
                {step !== "confirm" && (
                  <Button variant="ghost" disabled={busy} onClick={() => go(STEPS[index - 1]!)} data-testid="first-run-back">
                    {t("firstRun.back")}
                  </Button>
                )}
                {step === "pro" && (
                  // quiet, still plainly there: the outline drew the eye to the way out, where Continue sat a step before
                  // (Gemini's and Claude's review, 2026-12-07)
                  <Button variant="ghost" onClick={withoutIt} data-testid="first-run-free">
                    {t("firstRun.pro.continueFree")}
                  </Button>
                )}
                {step === "confirm" && (
                  <Button variant={proOn ? "default" : "outline"} onClick={done} data-testid="first-run-finish">
                    {t(proOn ? "pro.setup.done" : "pro.setup.later")}
                  </Button>
                )}
                {/* the account step goes on by connecting (it keeps no Continue, plan 297 rev. 2) */}
                {index < STEPS.length - 1 && step !== "pro" && step !== "account" && (
                  <Button onClick={() => go(STEPS[index + 1]!)} data-testid="first-run-continue" data-setup-glide="continue">
                    {t("common.continue")}
                  </Button>
                )}
              </div>
            </div>
            <div className="relative min-h-0 px-6 pt-12 pb-6 max-[761px]:hidden">
              <div data-setup-leaves="ground" data-testid="first-run-pane" className="absolute inset-0 bg-tint" />
              {/* plan 306: the picture comes in with its step (one --motion-base fade) and then stays: a choice moves inside it
                  (lib/setup-motion.ts) or repaints it in the window's own frame, never remounting it (a flash) */}
              {step === "pro" ? (
                wide && (
                  <div key="pro" data-setup-slide="" className={cn("relative size-full", !slid && "animate-in fade-in-0 duration-base ease-motion")}>
                    <div ref={proScope} className="relative size-full">
                      <ProPreview feature={feature} {...look} caption={t("firstRun.pro.sampleNote")} />
                    </div>
                  </div>
                )
              ) : (step === "account" || step === "confirm") && !WEB ? (
                // nothing more to try: what connecting does, in words
                <div key="next" data-setup-slide="" className={cn("relative size-full", !slid && "animate-in fade-in-0 duration-base ease-motion")}>
                  <SetupNext pro={buying || step === "confirm"} />
                </div>
              ) : (
                <div key={step} data-setup-slide="" className={cn("relative size-full", !travelled && !slid && "animate-in fade-in-0 duration-base ease-motion")} data-setup-glide="picture">
                  {step === "matters" ? (
                    <SetupTour ai arriving={arriving} {...look} density={settings.density} previewLines={settings.previewLines} sample={sample} ask={ask} />
                  ) : (
                    <SetupSoundTrial on={sounds}>
                      <FirstRunPreview scope={appScope} {...look} layout={settings.layout} density={settings.density} previewLines={settings.previewLines} sample={sample} ask={ask} />
                    </SetupSoundTrial>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
        {opens && <SetupOpening />}
      </DialogContent>
    </Dialog>
  );
}
