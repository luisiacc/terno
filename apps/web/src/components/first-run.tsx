import { DESIGN_PALETTE, type ThemeMode } from "@terno/core";
import type { AppSettings, PreviewLines } from "@terno/core/rpc";
import { Button } from "@terno/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@terno/ui/components/dialog";
import { RadioCard, RadioDot, RadioGroup } from "@terno/ui/components/radio-group";
import { ToggleGroup, ToggleGroupItem } from "@terno/ui/components/toggle-group";
import { TernoMark } from "@terno/ui/brand/terno-mark";
import { DESIGNS, designById, fontPaint, withFont, type DesignDefinition } from "@terno/ui/designs/index";
import { builtinTheme, CHRISTMAS_THEMES, everydayThemes } from "@terno/ui/themes/registry";
import { cn } from "@terno/ui/lib/utils";
import { Columns2, Laptop, Moon, Rows3, Sun } from "@terno/ui/icons";
import { t } from "@terno/i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import { getApp, useApp } from "~/state/app";
import type { ConnectAttempt } from "~/lib/connect-attempt";
import { confirmsPurchase, PREVIEW_STEPS, passOffer, SETUP_STEPS, moveSetup, useSetup, type SetupStep } from "~/lib/first-run";
import { setupMove } from "~/lib/setup-motion";
import type { ProInterval } from "~/lib/pro-offer";
import { checkout } from "~/lib/pro-offer";
import { ProChoices, ProBuy, ProFreeNote, PRO_FEATURES, type ProFeature } from "./first-run-pro";
import { useWide } from "~/lib/wide";
import { askReachable } from "~/lib/palette-open";
import { ProPreview } from "./first-run-pro-preview";
import { SetupConfirm } from "./setup-confirm";
import { baseId, resolveTheme, updateAppearance, useAppearance } from "~/lib/appearance";
import { designDescription, designName } from "~/lib/design";
import { OnboardingNudge } from "~/lib/web-parts";
import { AddAccountForm, EMPTY_ACCOUNT_DRAFT } from "./add-account-dialog";
import { ThemeCard } from "./settings/appearance-cards";
import { previewChoices } from "./settings/list-settings";
import { FirstRunPreview } from "./first-run-preview";
import { sampleMailbox } from "@terno/client/first-run-sample";
import type { Price } from "@terno/core";

type Step = SetupStep;


/**
 * What's typed for the account while the setup is away (unmounted, as behind
 * Settings): it comes back with this. Memory only (a password may be in it),
 * dropped when the setup ends.
 */
const kept = { draft: EMPTY_ACCOUNT_DRAFT };

function Choice({ value, mark, title, body, testId }: { value: string; mark: React.ReactNode; title: string; body: string; testId: string }) {
  return (
    <RadioCard value={value} data-testid={testId} className="w-full items-center gap-3 px-3 py-2.5">
      {mark}
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{title}</span>
        <span className="mt-0.5 block text-xs text-muted-foreground">{body}</span>
      </span>
      <RadioDot />
    </RadioCard>
  );
}

/**
 * Plan 98: a fresh install's setup, in one window: the layout, then the style
 * and colors, each with the whole app previewed in sample mail, then the
 * first account. Every pick applies at once (the app behind repaints too);
 * Skip keeps what's picked. The step survives a reload; what's typed for the
 * account survives Back (memory only).
 */
export function FirstRun() {
  const settings = useApp((s) => s.settings);
  const systemMode = useAppearance((s) => s.mode);
  const [open, setOpen] = useState(true);
  // plan 297 (Codex code review #4, #5): the store's, so a remount and another window carry on from it
  const place = useSetup((s) => s.place);
  const step: Step = place === "done" ? "layout" : place;
  /** which way the last step change went: the new step slides in from that side */
  const [forward, setForward] = useState(true);
  /** following the system, step 2 offers both modes' colors: the preview shows the one last picked in (the system's mode until then) */
  const [pickedMode, setPickedMode] = useState<ThemeMode | null>(null);
  const [draft, setDraft] = useState(() => kept.draft);
  /** the account's connection: while one is in flight, Back, Skip and Esc wait for it */
  const attempt = useSetup((s) => s.attempt);
  const busy = attempt.busy !== null;
  /** Help → Show Setup Again… on a local build: the steps to look at, nothing saved */
  const preview = useSetup((s) => s.preview);
  const wide = useWide();
  const setAttempt = (next: ConnectAttempt) => useSetup.setState({ attempt: next });
  /** plan 297: the Pro step's example in view (the first until another is picked; nothing moves by itself) */
  const [feature, setFeature] = useState<ProFeature>(PRO_FEATURES[0]);
  /** plan 306: the pictures setup's moves are scoped to (the Pro example's: beside the six, or under them when narrow) */
  const appScope = useRef<HTMLDivElement>(null);
  const proScope = useRef<HTMLDivElement>(null);
  const showFeature = (f: ProFeature) => setupMove(proScope.current, "pro", () => setFeature(f));
  /** plan 297: the offer's step is counted only where this build can sell Pro (the account isn't known yet) */
  const sells = useApp((s) => s.plan.offer.available && !s.demo && !(s.devAi && s.settings?.devAi));
  /** plan 298: Get Pro was pressed: after the account, the purchase is confirmed and Pro starts */
  const withoutPro = useSetup((s) => s.withoutPro);
  const buying = useApp((s) => confirmsPurchase(s.plan, withoutPro));
  /** Pro started and Terno AI said yes to: the purchase's step is done (before the yes, it can be finished later) */
  const proOn = useApp((s) => s.plan.plan.tier === "pro" && s.plan.purchase?.aiConsent === true);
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

  // a reload on the offer's step when the build no longer sells Pro: on to the account (a preview shows it anyway)
  useEffect(() => {
    if (step === "pro" && !preview && !sells) moveSetup("account");
  });

  // a new step is announced by its heading (focused without a ring: it isn't Tab's)
  useEffect(() => {
    if (moved.current) heading.current?.focus({ preventScroll: true });
  }, [step]);

  // the palette in use is in view (a palette picked partway down the list; a style brings back its own, plan 138): the one
  // the preview shows (plan 498: not always Light's, the first in the list)
  const shownMode = pickedMode ?? systemMode;
  useEffect(() => {
    if (step !== "look") return;
    const list = document.querySelector("[data-testid=first-run-palettes]");
    (list?.querySelector(`[data-testid=first-run-palettes-${shownMode}] [aria-checked=true]`) ?? list?.querySelector("[aria-checked=true]"))?.scrollIntoView({ block: "nearest" });
  }, [step, settings?.theme, settings?.design, shownMode]);

  // the confirmation stays counted once it's reached (Pro starting ends the purchase that put it there)
  const STEPS: readonly Step[] = preview ? PREVIEW_STEPS : SETUP_STEPS.filter((s) => (s !== "pro" || sells) && (s !== "confirm" || buying || step === "confirm"));

  // (it stays mounted while it closes: the store lets go of it when the dialog has finished closing)
  function done() {
    kept.draft = EMPTY_ACCOUNT_DRAFT;
    moveSetup("done");
    setOpen(false);
  }

  if (!settings) return null;

  const go = (next: Step) => {
    moved.current = true;
    setForward(STEPS.indexOf(next) > STEPS.indexOf(step));
    moveSetup(next);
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
    setForward(true);
    kept.draft = EMPTY_ACCOUNT_DRAFT;
    moveSetup("confirm");
  };
  const index = STEPS.indexOf(step);
  // in the font the style was given (plan 245)
  const design = withFont(designById(settings.design), settings.designFonts[settings.design]);
  /** a style's specimen in the font it was given (plan 248: an installed family too) */
  const paint = (d: DesignDefinition) => fontPaint(withFont(d, settings.designFonts[d.id]));
  const following = settings.theme === "system";
  const previewMode = step === "look" && following ? shownMode : systemMode;
  const theme = resolveTheme(settings, previewMode);
  /** the modes whose colors step 2 offers: both while following the system (the window's own first, plan 498), else the one chosen */
  const modes: ThemeMode[] = !following ? [settings.theme as ThemeMode] : systemMode === "dark" ? ["dark", "light"] : ["light", "dark"];
  const pick = (patch: Partial<AppSettings>) => void updateAppearance(patch);
  const compact = settings.density === "compact";

  const titles: Record<Step, [string, string]> = {
    layout: [t("firstRun.layout.title"), t("firstRun.layout.description")],
    look: [t("firstRun.look.title"), t("firstRun.look.description")],
    account: [t("firstRun.account.title"), import.meta.env.VITE_TARGET === "web" ? t("firstRun.account.descriptionWeb") : t("firstRun.account.description")],
    pro: [t("firstRun.pro.title"), t("firstRun.pro.description")],
    confirm: [t("pro.setup.title"), t("pro.setup.description")],
  };

  const body = {
    layout: (
      <>
        {/* plan 306: the picture moves to the choice (the list widens, the reader slides) */}
        <RadioGroup aria-label={t("firstRun.layout.label")} value={settings.layout} onValueChange={(layout) => setupMove(appScope.current, "layout", () => pick({ layout: layout as AppSettings["layout"] }))}>
          <Choice testId="first-run-layout-split" value="split" mark={<Columns2 className="size-5 shrink-0" />} title={t("settings.appearance.layout.split")} body={t("firstRun.layout.split.body")} />
          <Choice testId="first-run-layout-list" value="list" mark={<Rows3 className="size-5 shrink-0" />} title={t("settings.appearance.layout.list")} body={t("firstRun.layout.list.body")} />
        </RadioGroup>
        {/* plan 187: Split's rows show a preview under the subject: how much, drawn at once on the right (as the Look step's
            mode, a label and a segmented control on one line, the hint under them); off under Compact, which says why */}
        {settings.layout === "split" && (
          <div className="mt-5" data-testid="first-run-preview-lines">
            <div className="flex items-center justify-between gap-2">
              <h3 id="first-run-preview-label" className="type-section-label text-muted-foreground">{t("settings.appearance.preview")}</h3>
              <ToggleGroup
                aria-labelledby="first-run-preview-label"
                aria-describedby="first-run-preview-hint"
                variant="segmented"
                disabled={compact}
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
            <p id="first-run-preview-hint" className="mt-2 text-xs text-muted-foreground">{t(compact ? "settings.appearance.preview.compactHint" : "firstRun.layout.preview.hint")}</p>
          </div>
        )}
      </>
    ),
    look: (
      // the styles stay put and the palettes scroll (the one in use scrolled into view); a window too short for a row of them scrolls as a whole
      <div className="flex min-h-full flex-col">
        <h3 className="type-section-label mb-1.5 shrink-0 text-muted-foreground">{t("firstRun.look.style")}</h3>
        <RadioGroup
          aria-label={t("firstRun.look.style")}
          aria-describedby="first-run-design-description"
          value={settings.design}
          onValueChange={(design) => pick({ design: design as AppSettings["design"] })}
          // the chosen style chosen again (clicked, or arrowed back onto) cancels a switch still waiting for its faces
          // (Codex code review #2, second pass #3)
          onReselect={(design) => pick({ design: design as AppSettings["design"] })}
          // plan 208: two rows of three, as six don't fit one row with their names whole, and fewer would leave one alone
          className="grid shrink-0 grid-cols-3 gap-2"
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
        <p id="first-run-design-description" className="mt-2 min-h-8 shrink-0 text-xs text-muted-foreground">
          {designDescription(design.id)}
        </p>
        <div className="mt-4 mb-1 flex shrink-0 items-center justify-between gap-2">
          <h3 className="type-section-label text-muted-foreground">{t("firstRun.look.colors")}</h3>
          {/* the appearance itself (Settings' Mode): System follows the Mac, Light and Dark stay put */}
          <ToggleGroup aria-label={t("firstRun.look.mode")} variant="segmented" value={[settings.theme]} onValueChange={(v: string[]) => v[0] && pick({ theme: v[0] as AppSettings["theme"] })} data-testid="first-run-look-mode">
            <ToggleGroupItem value="system" data-testid="first-run-look-system" className="gap-1.5">
              <Laptop aria-hidden />
              {t("settings.appearance.system")}
            </ToggleGroupItem>
            <ToggleGroupItem value="light" data-testid="first-run-look-light" className="gap-1.5">
              <Sun aria-hidden />
              {t("settings.appearance.light")}
            </ToggleGroupItem>
            <ToggleGroupItem value="dark" data-testid="first-run-look-dark" className="gap-1.5">
              <Moon aria-hidden />
              {t("settings.appearance.dark")}
            </ToggleGroupItem>
          </ToggleGroup>
        </div>
        <p className="mb-2 shrink-0 text-xs text-muted-foreground">{t(following ? "firstRun.look.modeHint" : settings.theme === "light" ? "firstRun.look.modeHint.light" : "firstRun.look.modeHint.dark")}</p>
        {/* the cards' edges on the column's line, room around them for the chosen edge and the focus ring */}
        <div className="hairline-t -mx-1.5 min-h-32 flex-1 basis-0 overflow-y-auto px-1.5 pt-2 pb-1" data-testid="first-run-palettes">
          {modes.map((m) => {
            const slot = m === "light" ? "lightTheme" : "darkTheme";
            const chosen = settings[slot] === DESIGN_PALETTE ? DESIGN_PALETTE : resolveTheme(settings, m).id;
            const own = builtinTheme(design.palette[m])!;
            // plan 465: no Christmas palettes here in any month; a new user meets them through the card and its snowfall. One
            // already chosen (in Settings, during setup) stays, last, so the list still shows what's set (Codex)
            const palettes = CHRISTMAS_THEMES.includes(chosen) ? [...everydayThemes(m), builtinTheme(chosen)!] : everydayThemes(m);
            const choose = (id: string) => {
              setPickedMode(m);
              pick({ [slot]: id });
            };
            const label = t(m === "light" ? "settings.appearance.lightTheme" : "settings.appearance.darkTheme");
            return (
              <section key={m} aria-label={label} className="mb-3 last:mb-0">
                {following && <h4 className="mb-1 text-xs font-medium text-muted-foreground">{label}</h4>}
                <RadioGroup aria-label={label} value={chosen} onValueChange={(id) => choose(id as string)} onReselect={(id) => choose(id as string)} className="grid auto-rows-min grid-cols-3 gap-2" data-testid={`first-run-palettes-${m}`}>
                  {/* three to a row, as the styles above: two left a dozen palettes a long scroll */}
                  <ThemeCard compact theme={own} base={own.id} name={t("settings.appearance.styleColors")} testId={`theme-card-design-${m}`} value={DESIGN_PALETTE} />
                  {palettes.map((p) => (
                    <ThemeCard compact key={p.id} theme={p} base={p.id} value={p.id} />
                  ))}
                </RadioGroup>
              </section>
            );
          })}
        </div>
      </div>
    ),
    account: (
      <div className="grid gap-4">
        <AddAccountForm draft={draft} onDraft={setDraft} attempt={attempt} onAttempt={setAttempt} onDone={accountDone} />
        {OnboardingNudge && (
          <OnboardingNudge />
        )}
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
            <div ref={proScope} data-setup-scope className="size-full">
              <ProPreview feature={feature} design={design} theme={theme} base={baseId(theme, settings)} mode={previewMode} caption={t("firstRun.pro.sampleNote")} />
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
    <Dialog open={open && place !== "done"} disablePointerDismissal onOpenChange={(o) => !o && !busy && leave()} onOpenChangeComplete={(o) => !o && useSetup.setState({ open: false })}>
      <DialogContent
        showCloseButton={false}
        initialFocus={heading}
        data-testid="first-run"
        data-step={step}
        // plan 498: a window too short for the Pro step whole gives it more of itself (with its rows' names alone there)
        className="h-[min(860px,92vh)] [@media(max-height:889px)]:h-[96vh] w-[min(1360px,96vw)] max-w-none grid-cols-[380px_minmax(0,1fr)] grid-rows-1 gap-0 overflow-hidden p-0 sm:max-w-none max-[761px]:grid-cols-1"
      >
        <div className="flex min-h-0 flex-col">
          <div className="flex shrink-0 items-center justify-between px-6 pt-6">
            {/* decorative: the title names the step */}
            <TernoMark className="size-6 text-foreground" data-testid="first-run-mark" />
            <div className="flex items-center gap-1" aria-hidden data-testid="first-run-dots">
              {STEPS.map((s, i) => (
                <span key={s} className={cn("h-1.5 rounded-full transition-[width,background-color] duration-base ease-motion", i === index ? "w-4 bg-foreground" : "w-1.5 bg-muted-foreground/40")} />
              ))}
            </div>
          </div>
          {/* keyed by step: the new one comes in (one --motion-base fade and a 6 px slide from the side it came from); nothing fades out */}
          <div key={step} className={cn("flex min-h-0 flex-1 flex-col animate-in fade-in-0 duration-base ease-motion", forward ? "slide-in-from-right-1.5" : "slide-in-from-left-1.5")}>
            <div className="shrink-0 px-6 pt-5 pb-1">
              <p className="sr-only">{t("firstRun.step", { n: index + 1, total: STEPS.length })}</p>
              {index === 0 && <p className="mb-1 text-sm text-muted-foreground">{t("firstRun.welcome")}</p>}
              <DialogTitle ref={heading} tabIndex={-1} className="text-lg font-semibold tracking-tight outline-none">
                {titles[step][0]}
              </DialogTitle>
              <DialogDescription className="mt-1.5">{titles[step][1]}</DialogDescription>
            </div>
            <div className={cn("min-h-0 flex-1 px-6 pt-4 pb-5", step === "look" || step === "pro" ? "flex flex-col overflow-y-auto" : "overflow-y-auto")}>{body[step]}</div>
          </div>
          <div className="hairline-t flex shrink-0 items-center gap-2 px-6 pt-4 pb-6">
            {/* plan 297: the offer's step has one way on besides Get Pro, where Continue sits; plan 298: the confirmation its own end */}
            {step !== "pro" && step !== "confirm" && (
              <Button variant="ghost" className="-ml-2.5 text-muted-foreground" disabled={busy} onClick={done} data-testid="first-run-skip">
                {t("firstRun.skip")}
              </Button>
            )}
            <span className="flex-1" />
            {/* the account, once connected, isn't gone back to (plan 297 rev. 2) */}
            {index > 0 && step !== "confirm" && (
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
              <Button onClick={() => go(STEPS[index + 1]!)} data-testid="first-run-continue">
                {t("common.continue")}
              </Button>
            )}
          </div>
        </div>
        <div className="relative min-h-0 bg-tint p-6 max-[761px]:hidden">
          {/* plan 306: the picture comes in with its step (one --motion-base fade) and then stays: a choice moves inside it
              (lib/setup-motion.ts) or, on the Look step, repaints it in the window's own frame. It was keyed by every choice,
              and each remount faded in from transparent: the Look step's flash */}
          {step === "pro" ? (
            wide && (
              <div key="pro" className="size-full animate-in fade-in-0 duration-base ease-motion">
                <div ref={proScope} data-setup-scope className="size-full">
                  <ProPreview feature={feature} design={design} theme={theme} base={baseId(theme, settings)} mode={previewMode} caption={t("firstRun.pro.sampleNote")} />
                </div>
              </div>
            )
          ) : (
            // keyed by step: it comes in with each step (Back from Look's dark palette fades back, Codex code review #10)
            <div key={`app ${step}`} className="size-full animate-in fade-in-0 duration-base ease-motion">
              <FirstRunPreview scope={appScope} design={design} theme={theme} base={baseId(theme, settings)} mode={previewMode} layout={settings.layout} density={settings.density} previewLines={settings.previewLines} sample={sample} ask={ask} />
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
