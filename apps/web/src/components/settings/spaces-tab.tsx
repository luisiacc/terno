/**
 * Plan 326: Settings → Spaces. Use spaces (off by default), and while on: each space (its name, its accounts, its place in
 * the order, delete with an Undo) and a new one. Every change is one edit by id on the backend (lib/spaces).
 */
import { cleanMark, SPACES_MAX, spaceMark, type Account, type CategoryColor, type Space } from "@terno/core";
import type { AppSettings } from "@terno/core/rpc";
import { t } from "@terno/i18n";
import { Button, GHOST_DANGER_PRESS } from "@terno/ui/components/button";
import { AccountMark } from "@terno/ui/components/category-dot";
import { Checkbox } from "@terno/ui/components/checkbox";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@terno/ui/components/collapsible";
import { Input } from "@terno/ui/components/input";
import { Switch } from "@terno/ui/components/switch";
import { ChevronDown, ChevronUp, Plus, Trash2 } from "@terno/ui/icons";
import { cn } from "@terno/ui/lib/utils";
import { useId, useRef, useState } from "react";
import { announce } from "~/lib/announce";
import { deleteSpace, editSpace, switchableSpaces } from "~/lib/spaces";
import { useApp } from "~/state/app";
import { CommitInput, findAttrs, SettingsGroup, SettingsNote, SettingsRow, type SettingsUpdate } from "./parts";

export function SpacesTab({ settings, update }: { settings: AppSettings; update: SettingsUpdate }) {
  const accounts = useApp((s) => s.accounts);
  // (the window's newest snapshot, never the settings reply's: plan 326)
  const spaces = useApp((s) => s.spaces);
  // its ⌃ key is its place among those the sidebar shows (one with no account isn't there)
  const shown = useApp(switchableSpaces);
  return (
    <div data-testid="spaces-tab">
      <SettingsGroup>
        <SettingsRow find="spaces.use" label={t("settings.spaces.use")} hint={t("settings.spaces.hint")} testId="spaces-use-row">
          {(a) => <Switch {...a} data-testid="spaces-use" checked={settings.useSpaces} onCheckedChange={(on) => void update({ useSpaces: on })} />}
        </SettingsRow>
      </SettingsGroup>
      {settings.useSpaces && (
        <SettingsGroup title={t("settings.spaces.title")} find="spaces.list" testId="spaces-list" footer={spaces.length >= SPACES_MAX ? t("settings.spaces.max", { max: SPACES_MAX }) : undefined}>
          {spaces.length === 0 && <SettingsNote testId="spaces-none">{t("settings.spaces.none")}</SettingsNote>}
          {spaces.map((space, i) => (
            <SpaceItem key={space.id} space={space} index={i} count={spaces.length} shortcut={shown.findIndex((x) => x.id === space.id)} accounts={accounts} />
          ))}
          {spaces.length < SPACES_MAX && <NewSpace accounts={accounts} first={spaces.length === 0} />}
        </SettingsGroup>
      )}
    </div>
  );
}

/** Its accounts as a line ("work@… · side@…"), or that it has none. */
function membersLine(space: Space, accounts: readonly Account[]): string {
  const names = accounts.filter((a) => space.accounts.includes(a.id)).map((a) => a.displayName || a.email);
  return names.length ? names.join(" · ") : t("settings.spaces.empty");
}

function AccountChecks({ accounts, chosen, onChange, label, testId }: { accounts: readonly Account[]; chosen: readonly number[]; onChange: (id: number, on: boolean) => void; label: string; testId: string }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="flex flex-col gap-1.5 py-2" data-testid={testId}>
      <span id={id} className="text-sm">{label}</span>
      {accounts.map((a) => (
        <label key={a.id} className="flex min-w-0 items-center gap-2.5 text-sm">
          <Checkbox checked={chosen.includes(a.id)} onCheckedChange={(on) => onChange(a.id, on === true)} data-testid={`${testId}-${a.id}`} />
          <AccountMark color={a.color as CategoryColor} />
          <span className="min-w-0 truncate">{a.displayName || a.email}</span>
          {a.displayName && <span className="min-w-0 truncate text-xs text-muted-foreground">{a.email}</span>}
        </label>
      ))}
    </div>
  );
}

function SpaceItem({ space, index, count, shortcut, accounts }: { space: Space; index: number; count: number; shortcut: number; accounts: readonly Account[] }) {
  const name = space.name;
  const key = shortcut >= 0 && shortcut < 9 ? shortcut + 1 : null;
  const move = async (by: -1 | 1) => {
    const to = index + by;
    if (to < 0 || to >= count) return;
    const r = await editSpace({ kind: "move", id: space.id, to });
    if (r) announce(t("settings.spaces.moved", { name, position: to + 1, total: count }));
  };
  return (
    <Collapsible data-testid={`space-item-${space.id}`} data-setting-scope={`space:${space.id}`}>
      <CollapsibleTrigger data-testid="space-toggle" data-setting-open className="-ml-2 w-full min-w-0 rounded-md py-2.5 pl-2">
        <span aria-hidden className="flex size-5 shrink-0 items-center justify-center rounded-md border border-border text-2xs font-semibold text-muted-foreground">{spaceMark(space)}</span>
        <span className="min-w-0 flex-1 text-left">
          <span className="block truncate text-sm font-medium" data-testid="space-name">{name}</span>
          <span className="block truncate text-xs text-muted-foreground" data-testid="space-members">{membersLine(space, accounts)}</span>
        </span>
        {key !== null && <span className="text-xs text-muted-foreground tabular" aria-hidden>⌃{key}</span>}
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <div className="hairline-divide pb-1 pl-5" data-testid="space-editor">
          <SettingsRow find={false} labelFor label={t("settings.spaces.name")}>
            {(a) => (
              <CommitInput
                a11y={a}
                className="w-56"
                maxLength={40}
                data-testid="space-rename"
                value={name}
                validate={(v) => (v.trim() ? null : t("space.errors.nameEmpty"))}
                onCommit={async (v) => void (await editSpace({ kind: "rename", id: space.id, name: v }, { inline: true }))}
              />
            )}
          </SettingsRow>
          <SettingsRow find={false} labelFor label={t("settings.spaces.mark")} hint={t("settings.spaces.mark.hint")}>
            {(a) => (
              <CommitInput
                a11y={a}
                className="w-16 text-center"
                maxLength={64}
                data-testid="space-mark"
                placeholder={spaceMark({ name })}
                value={space.mark ?? ""}
                // what's kept is what's shown: more than two characters is said, never cut silently
                validate={(v) => (v.trim() && cleanMark(v) !== v.trim() ? t("settings.spaces.mark.tooLong") : null)}
                onCommit={async (v) => void (await editSpace({ kind: "mark", id: space.id, mark: v }, { inline: true }))}
              />
            )}
          </SettingsRow>
          <AccountChecks
            accounts={accounts}
            chosen={space.accounts}
            label={t("settings.spaces.accounts", { name })}
            testId="space-account"
            onChange={(accountId, on) => void editSpace({ kind: "account", id: space.id, accountId, on })}
          />
          <SettingsRow find={false} label={t("settings.categories.order")} hint={key !== null ? t("settings.spaces.order.hint", { position: index + 1, total: count, key }) : t("settings.spaces.order.hintHidden", { position: index + 1, total: count })}>
            {() => (
              <span className="flex gap-1">
                <Button variant="outline" size="sm" className="aria-disabled:opacity-50" aria-label={t("settings.spaces.moveUp", { name })} aria-disabled={index === 0 || undefined} data-testid="space-up" onClick={() => void move(-1)}>
                  <ChevronUp /> {t("settings.categories.moveUp")}
                </Button>
                <Button variant="outline" size="sm" className="aria-disabled:opacity-50" aria-label={t("settings.spaces.moveDown", { name })} aria-disabled={index === count - 1 || undefined} data-testid="space-down" onClick={() => void move(1)}>
                  <ChevronDown /> {t("settings.categories.moveDown")}
                </Button>
              </span>
            )}
          </SettingsRow>
          <SettingsRow find={false} label={t("settings.spaces.delete", { name })}>
            {({ id: _id, "aria-labelledby": _l, ...a }) => (
              <Button {...a} variant="ghost" size="sm" className={cn("text-destructive-ink", GHOST_DANGER_PRESS)} data-testid="space-delete" aria-label={t("settings.spaces.delete", { name })} onClick={() => void deleteSpace(space)}>
                <Trash2 /> {t("settings.spaces.deleteButton")}
              </Button>
            )}
          </SettingsRow>
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

/** A new space: its name and its accounts, made in one go (the first one starts open). */
function NewSpace({ accounts, first }: { accounts: readonly Account[]; first: boolean }) {
  const [open, setOpen] = useState(first);
  if (!open) {
    return (
      <div className="py-1.5">
        <Button variant="ghost" size="sm" className="-mx-2" data-testid="space-new" {...findAttrs("spaces.list")} onClick={() => setOpen(true)}>
          <Plus /> {t("settings.spaces.new")}
        </Button>
      </div>
    );
  }
  return <NewSpaceForm accounts={accounts} autoFocus={!first} onDone={() => setOpen(false)} onCancel={first ? undefined : () => setOpen(false)} />;
}

/**
 * Plan 326: a new space's name and accounts, made in one go: Settings' and the sidebar's + (`onDone` with the space made).
 */
export function NewSpaceForm({ accounts, autoFocus, onDone, onCancel }: { accounts: readonly Account[]; autoFocus?: boolean; onDone: (space: Space) => void; onCancel?: () => void }) {
  const [name, setName] = useState("");
  const [chosen, setChosen] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const nameId = useId();
  const create = async () => {
    if (busy) return;
    setBusy(true);
    const r = await editSpace({ kind: "create", name, accounts: chosen });
    setBusy(false);
    if (!r?.space) return field.current?.focus();
    setName("");
    setChosen([]);
    onDone(r.space);
  };
  return (
    <form
      data-testid="space-new-form"
      className="flex flex-col py-2"
      onSubmit={(e) => {
        e.preventDefault();
        void create();
      }}
    >
      <label htmlFor={nameId} className="text-sm">{t("settings.spaces.new")}</label>
      <Input ref={field} id={nameId} autoFocus={autoFocus} data-testid="space-new-name" className="mt-1.5 w-56" maxLength={40} placeholder={t("settings.spaces.namePlaceholder")} value={name} onChange={(e) => setName(e.currentTarget.value)} />
      <AccountChecks
        accounts={accounts}
        chosen={chosen}
        label={t("settings.spaces.accounts", { name: name.trim() || t("settings.spaces.namePlaceholder") })}
        testId="space-new-account"
        onChange={(id, on) => setChosen((c) => (on ? [...c, id] : c.filter((x) => x !== id)))}
      />
      <span className="flex gap-2">
        <Button type="submit" size="sm" data-testid="space-create" disabled={busy || !name.trim()}>
          {t("settings.spaces.create")}
        </Button>
        {onCancel && (
          <Button type="button" variant="ghost" size="sm" data-testid="space-new-cancel" onClick={onCancel}>
            {t("common.cancel")}
          </Button>
        )}
      </span>
    </form>
  );
}
