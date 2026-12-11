import type { SiteCopy } from "../copy";
import { Logo } from "./logo";

function Words({ text }: { text: string }) {
  return text.split(" ").map((word, i) => <span key={i}>{i ? " " : ""}{word}</span>);
}

export function DraftDemo({ copy }: { copy: SiteCopy }) {
  const d = copy.horizon.drafting;
  return (
    <figure data-illustration="draft" className="draft-demo">
      <div className="draft-row">
        <strong>{d.sender}</strong>
        <small>{d.date}</small>
      </div>
      <p className="text-(--l-soft)">{d.message}</p>
      <div className="draft-request">
        <div className="draft-row">
          <Logo size={18} />
          {d.label}
          <kbd>{d.enter}</kbd>
        </div>
        <p><Words text={d.prompt} /></p>
      </div>
      <div className="draft-row">
        {d.draft}
        <button type="button" hidden>{d.replay}</button>
      </div>
      <div className="draft-response">
        <p><Words text={d.greeting} /></p>
        <p><Words text={d.reply} /></p>
      </div>
    </figure>
  );
}
