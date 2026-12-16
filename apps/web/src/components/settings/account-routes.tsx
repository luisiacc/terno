import { t } from "@terno/i18n";
import { Chip } from "@terno/ui/components/chip";
import { useEffect, useState } from "react";
import { registerUndo, snack } from "~/lib/snack";
import { client } from "~/rpc/connection";
import { SettingsRow } from "./parts";

/** The rows shown now, by account: an Undo reaches the one on screen, even after the row it came from was closed. */
const shown = new Set<{ accountId: number; load: () => void }>();
const changed = (accountId: number) => {
  for (const row of shown) if (row.accountId === accountId) row.load();
};

/**
 * Plan 484: the addresses learned to reach this account (a forward, an alias), each removable with an exact Undo. Nothing
 * to set: the row shows only once one is learned, so it isn't in Settings' search (`find={false}`).
 */
export function AccountRoutes({ accountId }: { accountId: number }) {
  const [routes, setRoutes] = useState<string[]>([]);
  useEffect(() => {
    let current = true;
    // a failed read leaves the row out: there's nothing here the user has to see
    const row = { accountId, load: () => void client.call("accounts.routes", { id: accountId }).then((next) => { if (current) setRoutes(next); }, () => undefined) };
    shown.add(row);
    row.load();
    return () => {
      current = false;
      shown.delete(row);
    };
  }, [accountId]);
  if (routes.length === 0) return null;
  const remove = async (address: string) => {
    setRoutes((list) => list.filter((r) => r !== address));
    try {
      await client.call("accounts.removeRoute", { id: accountId, address });
      snack.success(t("account.routes.removed", { address }), {
        action: { label: t("common.undo"), name: t("account.routes.undo", { address }), undo: registerUndo(() => client.call("accounts.restoreRoute", { id: accountId, address }).then(() => changed(accountId))) },
      });
    } catch {
      snack.error(t("account.routes.failed"));
      changed(accountId);
    }
  };
  return (
    <SettingsRow find={false} stacked label={t("account.routes")} hint={t("account.routes.hint")} testId="account-routes">
      {() => (
        <ul className="flex flex-wrap gap-1.5" aria-label={t("account.routes")}>
          {routes.map((address) => (
            <li key={address} className="min-w-0">
              <Chip data-testid="account-route" onRemove={() => void remove(address)} removeLabel={t("account.routes.remove", { address })}>{address}</Chip>
            </li>
          ))}
        </ul>
      )}
    </SettingsRow>
  );
}
