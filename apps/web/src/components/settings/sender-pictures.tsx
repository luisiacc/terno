import type { AppSettings, ContactsAccess } from "@terno/core/rpc";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Switch } from "@terno/ui/components/switch";
import { useState } from "react";
import { reconcileSettings } from "~/lib/appearance";
import { snack } from "~/lib/snack";
import { client } from "~/rpc/connection";
import { setApp, useApp } from "~/state/app";
import { findAttrs, SettingsRow, type SettingsUpdate } from "./parts";

/**
 * Plan 22, Settings → Appearance: website icons (on by default in either mode, one tap to turn
 * off) and forgetting what’s saved. Plan 258 removed each Gmail account’s photos from Google.
 * Plan 294: rows of the Messages group, whose footer says where the icons are kept. Plan 328:
 * Photos from Contacts, where a source is installed (the Mac app).
 */
export function SenderPictureRows({ settings, update }: { settings: AppSettings; update: SettingsUpdate }) {
  const canFetch = useApp((s) => s.host?.capabilities.siteIcons === true);
  const hint = !canFetch ? t("settings.appearance.siteIcons.hintWeb") : t("settings.appearance.siteIcons.hint");
  return (
    <>
      <SettingsRow find="appearance.siteIcons" testId="site-icons-row" label={t("settings.appearance.siteIcons")} hint={hint}>
        {(a) => <Switch {...a} data-testid="site-icons-switch" disabled={!canFetch} checked={canFetch && settings.senderIcons} onCheckedChange={(on) => void update({ senderIcons: on })} />}
      </SettingsRow>
      <ContactPhotosRow settings={settings} update={update} />
      <div className="py-2.5">
        <Button
          variant="outline"
          size="sm"
          data-testid="forget-icons"
          {...findAttrs("appearance.forgetIcons")}
          onClick={() =>
            void client.call("icons.forget", {}).then(
              () => snack.success(t("settings.appearance.forgetIcons.done")),
              (error: unknown) => snack.error(error instanceof Error ? error.message : String(error)),
            )
          }
        >
          {t("settings.appearance.forgetIcons")}
        </Button>
      </div>
    </>
  );
}

type Problem = "denied" | "restricted" | "failed";

/** what the row says when the switch couldn't go on, and what to do next */
const PROBLEM = {
  denied: () => t("settings.appearance.contactPhotos.denied"),
  restricted: () => t("settings.appearance.contactPhotos.restricted"),
  failed: () => t("settings.appearance.contactPhotos.failed"),
} satisfies Record<Problem, () => string>;

/** macOS said no: the person turns it on in System Settings (asked once, macOS never shows its prompt again) */
const problemOf = (access: ContactsAccess): Problem | null => (access === "authorized" ? null : access === "restricted" ? "restricted" : "denied");

/**
 * Plan 328: the contacts' photos from the Mac's Contacts. Turning it on asks macOS first (`contactPhotos.enable`): the
 * switch goes on only when access is granted; a denial stays in the row, with the one place to change it.
 */
export function ContactPhotosRow({ settings, update }: { settings: AppSettings; update: SettingsUpdate }) {
  const available = useApp((s) => s.host?.capabilities.contactPhotos === true);
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  if (!available) return null;
  const turn = async (on: boolean) => {
    setProblem(null);
    if (!on) return void update({ contactPhotos: false });
    setAsking(true);
    try {
      const answer = await client.call("contactPhotos.enable", {});
      setApp({ settings: reconcileSettings(answer.settings) });
      setProblem(problemOf(answer.access));
    } catch {
      setProblem("failed");
    } finally {
      setAsking(false);
    }
  };
  const open = window.ternoDesktop?.openContactsSettings;
  return (
    <SettingsRow
      find="appearance.contactPhotos"
      testId="contact-photos-row"
      label={t("settings.appearance.contactPhotos")}
      hint={t("settings.appearance.contactPhotos.hint")}
      error={problem ? PROBLEM[problem]() : null}
      // macOS said no: the switch is fine, it just can't go on (no red ring on it)
      errorMarksControl={false}
      errorAction={
        problem === "denied" && open ? (
          <Button variant="link" size="sm" className="text-xs" data-testid="contact-photos-open" onClick={() => void open()}>
            {t("settings.appearance.contactPhotos.open")}
          </Button>
        ) : null
      }
    >
      {(a) => <Switch {...a} data-testid="contact-photos-switch" disabled={asking} checked={settings.contactPhotos} onCheckedChange={(on) => void turn(on)} />}
    </SettingsRow>
  );
}
