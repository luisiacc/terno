import { t } from "@terno/i18n";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@terno/ui/components/dialog";
import { useState } from "react";
import { openedByKey } from "~/lib/input-way";
import { setApp, useApp } from "~/state/app";
import { RemindPicker } from "./remind-picker";

/** Plan 87: the picker where no reader holds it (the menu's "Pick date & time…", h on the list). */
export function RemindDialog() {
  const target = useApp((s) => s.remindTarget);
  const close = () => setApp({ dialog: null, remindTarget: null });
  // plan 460: mounted for each opening; h's is there at once, the selection bar's click still moves it in
  const [still] = useState(openedByKey);
  return (
    <Dialog open={target !== null} onOpenChange={(o) => !o && close()}>
      <DialogContent still={still} className="sm:max-w-xs" data-testid="remind-dialog">
        <DialogHeader>
          <DialogTitle>{t("remind.title")}</DialogTitle>
        </DialogHeader>
        {target && <RemindPicker threadIds={target.ids} initialKind={target.kind} custom={target.custom} {...(target.start !== undefined ? { start: target.start } : {})} done={close} />}
      </DialogContent>
    </Dialog>
  );
}
