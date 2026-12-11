import { PROVIDER, proRouting } from "@terno/client/pro-routing";
import { localeTag, t } from "@terno/i18n";
import { richT } from "~/lib/i18n";

export { proRouting } from "@terno/client/pro-routing";

const strong = (chunk: React.ReactNode) => <strong className="font-medium text-foreground">{chunk}</strong>;

/** The lines, one per company, as the setup's "How your data is handled" and the "Terno AI is ready" card say them. */
export function ProRouting({ className }: { className?: string }) {
  const list = new Intl.ListFormat(localeTag(), { type: "conjunction" });
  return (
    <ul className={className} data-testid="pro-routing">
      {proRouting().map(({ provider, jobs }) => (
        <li key={provider} data-provider={provider}>
          {richT("pro.ai.route", { provider: t(PROVIDER[provider]), jobs: list.format(jobs), b: strong })}
        </li>
      ))}
    </ul>
  );
}
