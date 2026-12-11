import { renderToStaticMarkup } from "react-dom/server";
import { COPY, type SiteCopy } from "../src/copy";
import { GITHUB, pathIn, type Lang } from "../src/site";
import { DownloadLinux, DownloadMac, DownloadWindows, PhoneGet } from "../src/parts/download";
import { Faq } from "../src/parts/faq";
import { ArrowDown, Check, Sun } from "../src/parts/icons";
import { Lightbox } from "../src/parts/lightbox";
import { Logo } from "../src/parts/logo";
import { PricingPlans } from "../src/parts/pricing";
import { Shot, type ShotName } from "../src/parts/shot";
import { Window } from "../src/parts/window";
import { concepts, words, type Concept } from "./copy";
import priya from "../../../packages/mock-data/demo-corpus/faces/priya@acme.example.jpg";
import martin from "../../../packages/mock-data/demo-corpus/faces/martin@halenavarino.example.jpg";
import chiara from "../../../packages/mock-data/demo-corpus/faces/chiara@tandemcity.example.jpg";
import duncan from "../../../packages/mock-data/demo-corpus/faces/duncan.shaw@harlowsearch.example.jpg";
import sofia from "../../../packages/mock-data/demo-corpus/faces/sofia@casaocotillo.example.jpg";
import daniela from "../../../packages/mock-data/demo-corpus/faces/daniela.cordero@outlook.com.jpg";

const pictures = {
  search: "search-detail", people: "ai-people", replies: "ai-draft",
  promises: "ai-followups", archive: "archive-detail", ask: "ai-ask",
} as const satisfies Record<string, ShotName>;
const stories = {
  Horizon: ["search", "archive", "people"],
  Postmark: ["promises", "replies", "search"],
  Signal: ["archive", "ask", "promises"],
  Focus: ["replies", "promises", "archive"],
  Circle: ["people", "replies", "search"],
} as const satisfies Record<Concept, readonly (keyof typeof pictures)[]>;

function Envelope({ lang }: { lang: Lang }) {
  const w = words[lang];
  return <div className="stationery">
    <div className="paper">
      <strong><Sun size="1.15em" />{w.note}</strong>
      {w.tasks.map(task => <div key={task}><Check size="1em" />{task}</div>)}
    </div>
    <div className="fold"><span><Logo size={42} /></span></div>
  </div>;
}

function HeroArt({ name, copy }: { name: Concept; copy: SiteCopy }) {
  if (name === "Postmark") return <Envelope lang={copy.lang} />;
  if (name === "Circle") return <div className="portraits" aria-hidden="true">
    {[priya, martin, chiara, duncan, sofia, daniela].map(src => <img key={src} alt="" src={src} width="112" height="112" />)}
  </div>;
  if (name === "Signal") return <div className="result"><Shot name="search-detail" show="dark" copy={copy} sizes="440px" eager /></div>;
  if (name === "Focus") return <div className="comparison"><Shot name="hero" copy={copy} eager /></div>;
  return <Window className="panorama"><Shot name="inbox" copy={copy} eager /></Window>;
}

const url = (lang: Lang, name: Concept) => `/concepts/${lang}/${name.toLowerCase()}/`;

function Page({ name, lang }: { name: Concept; lang: Lang }) {
  const copy = COPY[lang];
  const w = words[lang];
  const [first, last, lead] = w[name];
  const { nav, footer, calm } = copy;
  const mode = name === "Signal" ? "dark" : "light";
  const trust = calm.trust;
  return <div className={`proposal ${name}`}>
    <a href="#main" className="site-skip">{copy.skip}</a>
    <header>
      <a href={url(lang, name)} className="brand"><Logo size={30} />Terno</a>
      <nav>
        <a href="#features">{nav.features}</a><a href="#pricing">{nav.pricing}</a>
        <a href="#faq">{nav.faq}</a><a href={pathIn(lang, "privacy")}>{nav.privacy}</a>
      </nav>
      <a className="mini" href="#download">{nav.download}</a>
    </header>
    <main id="main">
      <section className="opening">
        <div className="intro">
          <h1>{first} <em>{last}</em></h1>
          <p>{lead}</p>
          <div className="actions"><a className="primary" href="#download"><ArrowDown size={18} />{w.get}</a>
            <a href="#features">{w.tour}</a></div>
        </div>
        <HeroArt name={name} copy={copy} />
      </section>
      <div id="features">
        {stories[name].map((key, i) => <section key={key} className="story">
          <div>
            <small>0{i+1} &nbsp; / &nbsp; {["archive", "search"].includes(key) ? "Terno" : "Terno Pro"}</small>
            <h2>{w[key]}</h2><p>{calm.reasons[key].body}</p>
          </div>
          <figure><Shot name={pictures[key]} copy={copy} sizes="(max-width: 760px) 94vw, 720px" show={mode} /></figure>
        </section>)}
      </div>
      <section className="trust">
        <h2>{w.trust}</h2>
        <div>{Object.values(trust.rows).map(row => <p key={row.label}><b>{row.label}</b> {row.text}</p>)}
          <a href={pathIn(lang,"privacy")}>{trust.privacy}</a></div>
      </section>
      <section className="letter-plans" id="pricing">
        <h2>{copy.pricing.title}</h2>
        <p>{copy.pricing.body}</p>
        <PricingPlans copy={copy} buttons={{ free: "plan-action", pro: "letter-blue" }} />
      </section>
      <section id="faq">
        <h2>{copy.faq.title}</h2>
        <Faq copy={copy} classes={{ list: "questions", item: "question", summary: "prompt", answer: "answer" }} />
      </section>
      <section id="download" data-downloads>
        <h2>{calm.closing.title}</h2>
        <p>{calm.closing.body}</p>
        <PhoneGet copy={copy} buttonClassName="primary" />
        <div className="site-desktop-get">
          <DownloadMac copy={copy} className="primary" subClassName="platform" menuClassName="site-mac-center" />
          <DownloadWindows copy={copy} className="primary" subClassName="platform" />
          <DownloadLinux copy={copy} className="primary" subClassName="platform" />
        </div>
      </section>
    </main>
    <footer><span>{footer.copyright}</span><a href="/blog/">{footer.blog}</a>
      <a href={pathIn(lang,"privacy")}>{footer.privacy}</a><a href={pathIn(lang,"terms")}>{footer.terms}</a>
      <a href={GITHUB}>{footer.source}</a>
      <a href={url(lang === "en" ? "es" : "en", name)}>{nav.language}</a>
    </footer>
    <nav className="chooser" aria-label={copy.preview.label}>
      {concepts.map((c,i) => <a key={c} aria-label={c} aria-current={name === c ? "page" : undefined} href={url(lang,c)}>{i+1}<span> {c}</span></a>)}
    </nav>
    <Lightbox copy={copy} />
  </div>;
}

export function proposal(path: string) {
  const lang = path.startsWith("/concepts/es/") ? "es" : "en";
  const name = concepts.find(c => url(lang,c) === path);
  if (!name) return;
  return {
    lang, design: "letter", scheme: "light",
    head: `<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Terno · ${name}</title><link rel="stylesheet" href="/proposals/style.css">`,
    body: renderToStaticMarkup(<Page name={name} lang={lang} />),
  };
}
