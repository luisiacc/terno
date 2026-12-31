import { formatList, formatNumber, getLocale, t } from "@terno/i18n";
import { speechPack, type SpeechPack } from "@terno/core/speech";
import { Button } from "@terno/ui/components/button";
import { CloseButton } from "@terno/ui/components/close-button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@terno/ui/components/dropdown-menu";
import { Progress } from "@terno/ui/components/progress";
import { Radio, RadioGroup } from "@terno/ui/components/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@terno/ui/components/select";
import { Ellipsis, Trash2 } from "@terno/ui/icons";
import { useEffect, useId, useState } from "react";
import { APPLE, cancelPack, choiceOf, getPack, languagesOf, loadSpeech, offeredPacks, pickModel, pickSpeech, removePack, useSpeech } from "~/speech/models";
import { SettingsGroup, SettingsNote, SettingsRow } from "./parts";

/**
 * Plan 587: the speech models on this computer, the one that listens and its language, and the ones to get. Nothing here
 * is a provider: every model runs on the computer.
 */
const SUGGESTED = 3;

const languageName = (tag: string) => new Intl.DisplayNames([getLocale()], { type: "language" }).of(tag) ?? tag;
const packName = (p: SpeechPack) => formatList(p.languages.map((l) => languageName(l.tag)));
const megabytes = (bytes: number) => `${formatNumber(bytes / 1e6, { maximumFractionDigits: 1 })} MB`;
/** 40 regions are 25 languages */
const countLanguages = (tags: readonly string[]) => t("speech.languages", { count: new Set(tags.map((l) => l.split("-")[0])).size });

function Model({ value, name, hint, facts, onRemove }: { value: string; name: string; hint: string; facts: string; onRemove?: () => void }) {
  const id = useId();
  return (
    <div className="flex min-h-14 items-center gap-3 py-2.5" data-testid="speech-model" data-model={value}>
      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
        <Radio value={value} aria-labelledby={`${id}-name`} aria-describedby={`${id}-hint`} />
        <span className="min-w-0">
          <span id={`${id}-name`} className="block text-sm font-medium">{name}</span>
          <span id={`${id}-hint`} className="mt-0.5 block text-xs text-muted-foreground">{hint}</span>
        </span>
      </label>
      <span className="shrink-0 text-xs text-muted-foreground tabular">{facts}</span>
      {onRemove ? (
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" className="-me-1.5 text-muted-foreground hover:text-foreground" aria-label={t("speech.more", { name: `${name} (${hint})` })} data-testid="speech-more" />}>
            <Ellipsis />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem variant="destructive" onClick={onRemove} data-testid="speech-remove">
              <Trash2 /> {t("speech.remove")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <span aria-hidden className="-me-1.5 w-7 shrink-0" />
      )}
    </div>
  );
}

function Offer({ pack }: { pack: SpeechPack }) {
  const received = useSpeech((s) => s.downloading[pack.id]);
  const failed = useSpeech((s) => s.failed[pack.id]);
  const name = packName(pack);
  const busy = received !== undefined;
  return (
    <div className="flex min-h-14 items-center gap-3 py-2.5" data-testid="speech-offer" data-pack={pack.id}>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{name}</p>
        {busy ? (
          <Progress className="mt-2 max-w-64" value={(received / pack.bytes) * 100} aria-label={t("speech.getting", { name })} aria-valuetext={t("speech.progress", { done: megabytes(received), total: megabytes(pack.bytes) })} />
        ) : failed ? (
          <p role="alert" className="mt-0.5 text-xs text-destructive-ink" data-testid="speech-failed">{t(`speech.failed.${failed}`)}</p>
        ) : (
          <p className="mt-0.5 text-xs text-muted-foreground tabular">{`${countLanguages(pack.languages.map((l) => l.tag))} · ${megabytes(pack.bytes)}`}</p>
        )}
      </div>
      {busy && <span className="shrink-0 text-xs text-muted-foreground tabular">{t("speech.progress", { done: megabytes(received), total: megabytes(pack.bytes) })}</span>}
      {busy ? (
        <CloseButton label={t("speech.cancelNamed", { name })} onClick={() => cancelPack(pack.id)} data-testid="speech-cancel" className="-me-1.5" />
      ) : (
        <Button variant="outline" size="sm" aria-label={t("speech.getNamed", { name })} onClick={() => void getPack(pack.id)} data-testid="speech-get">
          {t("speech.get")}
        </Button>
      )}
    </div>
  );
}

export function SpeechTab() {
  useEffect(() => void loadSpeech(true), []);
  const { installed, apple, picked } = useSpeech();
  const [all, setAll] = useState(false);
  const [removeFailed, setRemoveFailed] = useState(false);
  if (!installed) return null;

  const choice = choiceOf({ installed, apple, picked });
  const languages = choice ? [...languagesOf(choice.model, apple)].sort((a, b) => languageName(a).localeCompare(languageName(b), getLocale())) : [];
  const { packs, suggested } = offeredPacks(installed);
  const short = Math.min(SUGGESTED, Math.max(1, suggested));
  const shown = all ? packs : packs.slice(0, short);
  const remove = async (id: string) => setRemoveFailed(!(await removePack(id)));
  const fetched = choice?.model === APPLE && apple.find((l) => l.tag === choice.language)?.ready === false;

  return (
    <div data-testid="speech-tab">
      <SettingsGroup title={t("speech.installed")} find="speech.model" footer={t("speech.local")} testId="speech-installed">
        {choice ? (
          <RadioGroup value={choice.model} onValueChange={(model) => pickModel(model as string)} aria-label={t("speech.installed")} className="hairline-divide gap-0">
            {apple.length > 0 && <Model value={APPLE} name={t("speech.apple")} hint={t("speech.apple.hint")} facts={countLanguages(apple.map((l) => l.tag))} />}
            {installed.map((id) => {
              const pack = speechPack(id)!;
              return <Model key={id} value={id} name="TinyASR" hint={packName(pack)} facts={`${countLanguages(pack.languages.map((l) => l.tag))} · ${megabytes(pack.bytes)}`} onRemove={() => void remove(id)} />;
            })}
          </RadioGroup>
        ) : (
          <SettingsNote testId="speech-none">{t("speech.none")}</SettingsNote>
        )}
        {removeFailed && <p role="alert" className="py-2 text-xs text-destructive-ink">{t("speech.removeFailed")}</p>}
      </SettingsGroup>

      {choice && (
        <SettingsGroup footer={fetched ? t("speech.language.download") : undefined}>
          <SettingsRow label={t("speech.language")} hint={t("speech.language.hint")} find="speech.language">
            {(a) => (
              <Select value={choice.language} onValueChange={(language) => language && pickSpeech({ model: choice.model, language })} items={languages.map((l) => ({ value: l, label: languageName(l) }))}>
                <SelectTrigger {...a} size="sm" className="w-52" data-testid="speech-language">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {languages.map((l) => (
                    <SelectItem key={l} value={l}>{languageName(l)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </SettingsRow>
        </SettingsGroup>
      )}

      {packs.length > 0 && (
        <SettingsGroup
          title={t(installed.length ? "speech.available.more" : "speech.available")}
          find="speech.available"
          testId="speech-available"
          footer={
            packs.length > short && (
              <Button variant="link-secondary" className="text-xs" aria-expanded={all} onClick={() => setAll(!all)} data-testid="speech-all">
                {all ? t("speech.showLess") : t("speech.showAll", { count: packs.length })}
              </Button>
            )
          }
        >
          <SettingsNote>{t("speech.available.hint")}</SettingsNote>
          {shown.map((p) => <Offer key={p.id} pack={p} />)}
        </SettingsGroup>
      )}
    </div>
  );
}
