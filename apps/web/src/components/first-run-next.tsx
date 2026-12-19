import { t } from "@terno/i18n";
import { cn } from "@terno/ui/lib/utils";

/** what connecting does, in the order it happens */
const ALWAYS = [
  ["firstRun.next.sign", "firstRun.next.signText"],
  ["firstRun.next.stay", "firstRun.next.stayText"],
  ["firstRun.next.direct", "firstRun.next.directText"],
  ["firstRun.next.first", "firstRun.next.firstText"],
] as const;

/**
 * Plan 501: beside the first account, where the app's picture was: what happens once it's connected, the questions people
 * trying setup stopped at (who sees the password, what's moved or deleted, whose servers, what AI reads).
 */
export function SetupNext({ pro, className }: { pro: boolean; className?: string }) {
  const lines = [...ALWAYS, pro ? (["firstRun.next.pro", "firstRun.next.proText"] as const) : (["firstRun.next.free", "firstRun.next.freeText"] as const)];
  return (
    <section className={cn("flex size-full flex-col justify-center", className)} data-testid="first-run-next">
      <div className="mx-auto w-full max-w-md">
        <h3 className="text-base font-semibold">{t("firstRun.next.title")}</h3>
        <dl className="mt-4 grid gap-4">
          {lines.map(([title, text]) => (
            <div key={title}>
              <dt className="text-sm font-medium">{t(title)}</dt>
              <dd className="mt-0.5 text-sm text-pretty text-muted-foreground">{t(text)}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
