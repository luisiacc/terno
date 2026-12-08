import type { SiteCopy } from "../copy";
import { AgentsArt } from "../parts/agents-art";
import { AnnotatedShot } from "./annotated-shot";
import { clusterOf, type BlogHero, type BlogPost } from "./types";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function formatDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return `${MONTHS[(m ?? 1) - 1]} ${d}, ${y}`;
}

/** Real visual stage below an editorial article headline (Concept A · Editorial Paper, plan 361). */
function HeroStage({ hero, copy }: { hero: BlogHero; copy: SiteCopy }) {
  if (hero.type === "shot") {
    return (
      <div className="blog-stage mt-7">
        <AnnotatedShot name={hero.name} copy={copy} caption={hero.caption} callouts={hero.callouts} staged />
      </div>
    );
  }
  if (hero.type === "agents-art") {
    return (
      <div className="blog-stage mt-7">
        <AgentsArt copy={copy} bare />
        <p className="mt-3 text-[13.5px] leading-[1.5] text-(--plain-muted) text-pretty">{hero.caption}</p>
      </div>
    );
  }
  return (
    <figure className="blog-stage mt-7">
      <div className="blog-spec">
        <div className="blog-spec-head">
          <p className="text-[14px] font-semibold text-(--plain-fg)">{hero.title}</p>
          <p className="text-[13px] text-(--plain-muted)">{hero.subtitle}</p>
        </div>
        <dl className="blog-spec-rows">
          {hero.rows.map((row) => (
            <div key={row.label}>
              <dt>{row.label}</dt>
              <dd>
                <code>{row.value}</code>
                <span>{row.note}</span>
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </figure>
  );
}

/**
 * Editorial Paper header for an article (Concept A, plan 361): starts right below the breadcrumb hairline, plain
 * typographic metadata (no pills), full-width SF Pro display headline, concise standfirst, and a wide real-app
 * stage breaking cleanly out of the reading column on desktop.
 */
export function BlogPostHeader({ post, copy }: { post: BlogPost; copy: SiteCopy }) {
  const cluster = clusterOf(post.cluster);
  return (
    <header className="mt-6">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13.5px] text-(--plain-muted)">
        <a href={`/blog/#topic-${post.cluster}`} className="font-medium text-[#2449d8] transition-colors duration-100 hover:underline hover:underline-offset-4">
          {cluster.name}
        </a>
        <span aria-hidden="true" className="text-(--plain-line)">
          ·
        </span>
        <time dateTime={post.updatedAt}>{formatDate(post.updatedAt)}</time>
        <span aria-hidden="true" className="text-(--plain-line)">
          ·
        </span>
        <span>{post.readMinutes} min read</span>
        {post.requiresAi && (
          <>
            <span aria-hidden="true" className="text-(--plain-line)">
              ·
            </span>
            <span className="text-(--plain-fg)">Requires AI</span>
          </>
        )}
      </div>
      <h1 className="mt-3 text-[2.125rem] leading-[1.08] font-semibold tracking-[-0.035em] text-(--plain-fg) text-balance sm:text-[2.75rem]">{post.title}</h1>
      <p className="mt-4 text-[1.125rem] leading-[1.56] text-(--l-soft) text-pretty sm:text-[1.1875rem]">{post.description}</p>
      <HeroStage hero={post.hero} copy={copy} />
    </header>
  );
}

/** Editorial Paper masthead for /blog/: crisp typographic header directly under the nav bar, no box or pills. */
export function BlogIndexMasthead({ count }: { count: number }) {
  return (
    <header className="border-b border-(--plain-line) pb-7">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13.5px] text-(--plain-muted)">
        <span className="font-medium text-[#2449d8]">Terno Blog</span>
        <span aria-hidden="true" className="text-(--plain-line)">
          ·
        </span>
        <span>{count} guides</span>
        <span aria-hidden="true" className="text-(--plain-line)">
          ·
        </span>
        <a href="/llms.txt" className="font-mono text-[12.5px] text-(--plain-muted) underline decoration-(--plain-line) underline-offset-4 transition-colors duration-100 hover:text-(--plain-fg)">
          llms.txt
        </a>
      </div>
      <h1 className="mt-3 text-[2.25rem] leading-[1.06] font-semibold tracking-[-0.035em] text-(--plain-fg) text-balance sm:text-[3rem]">
        Plain guides to faster, private email.
      </h1>
      <p className="mt-4 text-[1.125rem] leading-[1.56] text-(--l-soft) text-pretty">
        Practical walkthroughs on triage, instant search, follow-ups, local-first privacy, IMAP setup, and connecting AI agents over MCP.
      </p>
    </header>
  );
}
