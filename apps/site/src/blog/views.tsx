import { Fragment } from "react";
import type { SiteCopy } from "../copy";
import { AgentsArt } from "../parts/agents-art";
import { plainAnswer } from "../parts/faq";
import { ArrowLeft, Check, ChevronDown, ChevronRight, Copy } from "../parts/icons";
import { Plain } from "../parts/pages";
import { Rich } from "../parts/rich";
import { ORIGIN, SOCIAL_IMAGE, type Route } from "../site";
import { AnnotatedShot } from "./annotated-shot";
import { BlogIndexMasthead, BlogPostHeader, formatDate } from "./banner";
import { BLOG_POSTS, blogMarkdownPath, blogPath, postBySlug } from "./posts";
import { BLOG_CLUSTERS, clusterOf, type BlogBlock, type BlogPost } from "./types";
import { WINDOWS_STORE } from "../windows";

const prose = "mt-4 text-[1.0625rem] leading-[1.68] text-(--l-soft) text-pretty";

/** the systems Terno runs on, in the blog's own commas (plan 367: Windows joins once the Store has it) */
const SYSTEMS_AND = WINDOWS_STORE ? "Mac, Windows, and Linux" : "Mac and Linux";
const SYSTEMS_OR = WINDOWS_STORE ? "Mac, Windows, or Linux" : "Mac or Linux";

/** JSON-LD for /blog/ (Blog schema listing published guides). */
export function blogIndexJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "Blog",
    name: "Terno Blog",
    description: "Practical guides to faster, private desktop email, local search, follow-ups, IMAP setup, and connecting AI agents over MCP.",
    url: `${ORIGIN}/blog/`,
    inLanguage: "en",
    publisher: { "@type": "Organization", name: "Luisiacc LLC", url: ORIGIN },
    blogPost: BLOG_POSTS.map((p) => ({
      "@type": "BlogPosting",
      headline: p.title,
      description: p.description,
      url: `${ORIGIN}${blogPath(p.slug)}`,
      datePublished: p.publishedAt,
      dateModified: p.updatedAt,
    })),
  };
}

/** JSON-LD array for /blog/<slug>/ (BlogPosting + BreadcrumbList + optional FAQPage). */
export function blogPostJsonLd(post: BlogPost): readonly Record<string, unknown>[] {
  const url = `${ORIGIN}${blogPath(post.slug)}`;
  const items: Record<string, unknown>[] = [
    {
      "@context": "https://schema.org",
      "@type": "BlogPosting",
      headline: post.title,
      description: post.description,
      inLanguage: "en",
      datePublished: post.publishedAt,
      dateModified: post.updatedAt,
      mainEntityOfPage: { "@type": "WebPage", "@id": url },
      url,
      image: SOCIAL_IMAGE,
      author: { "@type": "Organization", name: "Terno", url: ORIGIN },
      publisher: { "@type": "Organization", name: "Luisiacc LLC", url: ORIGIN },
      articleSection: clusterOf(post.cluster).name,
    },
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Terno", item: `${ORIGIN}/` },
        { "@type": "ListItem", position: 2, name: "Blog", item: `${ORIGIN}/blog/` },
        { "@type": "ListItem", position: 3, name: post.title, item: url },
      ],
    },
  ];
  if (post.faq.length > 0) {
    items.push({
      "@context": "https://schema.org",
      "@type": "FAQPage",
      inLanguage: "en",
      mainEntity: post.faq.map((i) => ({
        "@type": "Question",
        name: i.q,
        acceptedAnswer: { "@type": "Answer", text: plainAnswer(i.a) },
      })),
    });
  }
  return items;
}

function renderBlock(block: BlogBlock, copy: SiteCopy, key: number) {
  switch (block.type) {
    case "p":
      return (
        <p key={key} className={prose}>
          <Rich text={block.text} />
        </p>
      );
    case "ul":
      return (
        <ul key={key} className="mt-4 grid list-disc gap-2.5 pl-5 text-[1.03125rem] leading-[1.65] text-(--l-soft) marker:text-(--plain-line)">
          {block.items.map((item) => (
            <li key={item}>
              <Rich text={item} />
            </li>
          ))}
        </ul>
      );
    case "ol":
      return (
        <ol key={key} className="mt-4 grid list-decimal gap-2.5 pl-5 text-[1.03125rem] leading-[1.65] text-(--l-soft) marker:font-medium marker:text-(--plain-muted)">
          {block.items.map((item) => (
            <li key={item}>
              <Rich text={item} />
            </li>
          ))}
        </ol>
      );
    case "callout":
      return (
        <aside key={key} className="blog-callout mt-6">
          <p className="text-[14px] font-semibold text-(--plain-fg)">{block.title}</p>
          <p className="mt-1.5 text-[15px] leading-[1.6] text-(--l-soft) text-pretty">
            <Rich text={block.text} />
          </p>
        </aside>
      );
    case "table":
      return (
        <div key={key} className="blog-table-wrap mt-6" role="region" aria-label={block.caption ?? "Data table"} tabIndex={0}>
          <table className="blog-table">
            {block.caption && <caption>{block.caption}</caption>}
            <thead>
              <tr>
                {block.headers.map((h) => (
                  <th key={h} scope="col">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, rIdx) => (
                <tr key={rIdx}>
                  {row.map((cell, cIdx) => (
                    <td key={cIdx}>
                      <Rich text={cell} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "code":
      return (
        <div key={key} className="mt-5">
          {block.label && <p className="mb-1.5 text-[13px] font-medium text-(--plain-muted)">{block.label}</p>}
          <div className="site-cmd">
            <code className="min-w-0 flex-1 whitespace-pre-wrap break-words text-(--plain-fg)">{block.code}</code>
            {block.copyable && (
              <>
                <button type="button" className="site-copy" data-copy={block.code} data-copied-label="Copied" aria-label={`Copy ${block.label ?? "text"}`} title="Copy">
                  <Copy size={15} />
                  <Check size={15} />
                </button>
                <span role="status" className="sr-only" data-copy-status />
              </>
            )}
          </div>
        </div>
      );
    case "keys":
      return (
        <dl key={key} className="letter-keys mt-6">
          {block.items.map((item) => {
            const sep = item.join === "or" ? " or " : " + ";
            return (
              <div key={item.label}>
                <dt>
                  {item.keys.map((k, idx) => (
                    <Fragment key={k}>
                      {idx > 0 && <span className="sr-only">{sep}</span>}
                      <kbd className="letter-kbd">{k}</kbd>
                    </Fragment>
                  ))}
                </dt>
                <dd>{item.label}</dd>
              </div>
            );
          })}
        </dl>
      );
    case "shot":
      return <AnnotatedShot key={key} name={block.name} copy={copy} caption={block.caption} narrow={block.narrow} callouts={block.callouts} />;
    case "agents-art":
      return (
        <div key={key} className="mt-8">
          <AgentsArt copy={copy} />
          <p className="mt-2.5 text-[13.5px] leading-[1.5] text-(--plain-muted) text-pretty">{block.caption}</p>
        </div>
      );
  }
}

/** `/blog/` index page (Concept A · Editorial Paper): masthead, hairline topic nav, featured story, hairline list. */
export function BlogIndexPage({ copy, route }: { copy: SiteCopy; route: Route }) {
  const activeClusters = BLOG_CLUSTERS.filter((c) => BLOG_POSTS.some((p) => p.cluster === c.id));
  const featured = postBySlug("stop-forgetting-to-reply-to-emails") ?? BLOG_POSTS[0]!;
  return (
    <Plain copy={copy} route={route} tight>
      <BlogIndexMasthead count={BLOG_POSTS.length} />

      <nav aria-label="Blog topics" className="blog-tabs">
        {activeClusters.map((c) => {
          const n = BLOG_POSTS.filter((p) => p.cluster === c.id).length;
          return (
            <a key={c.id} href={`#topic-${c.id}`} className="blog-tab-link">
              {c.name} <span className="text-[12.5px] text-(--plain-muted)">({n})</span>
            </a>
          );
        })}
      </nav>

      {/* Featured lead article with real Atelier preview */}
      <section aria-label="Featured guide" className="blog-featured">
        <a href={blogPath(featured.slug)} className="blog-featured-link group">
          <div className="min-w-0">
            <p className="text-[13px] text-(--plain-muted)">
              <span className="font-medium text-[#2449d8]">{clusterOf(featured.cluster).name}</span>
              <span aria-hidden="true"> · </span>
              <span>{featured.readMinutes} min read</span>
              {featured.requiresAi && (
                <>
                  <span aria-hidden="true"> · </span>
                  <span>Requires AI</span>
                </>
              )}
            </p>
            <h2 className="mt-2 text-[1.45rem] leading-[1.18] font-semibold tracking-[-0.025em] text-(--plain-fg) transition-colors duration-100 group-hover:text-[#2449d8] sm:text-[1.65rem]">
              {featured.title}
            </h2>
            <p className="mt-2.5 text-[15px] leading-[1.58] text-(--l-soft) text-pretty">{featured.description}</p>
          </div>
          <div className="blog-featured-media">
            <img
              src="/shots/ai-what-matters-light.webp"
              srcSet="/shots/ai-what-matters-light.webp 1440w, /shots/ai-what-matters-light@2x.webp 2880w"
              sizes="(min-width: 640px) 280px, calc(100vw - 2.5rem)"
              width={1440}
              height={900}
              alt={copy.alt["ai-what-matters"]}
              loading="lazy"
              decoding="async"
            />
          </div>
        </a>
      </section>

      <div className="mt-10 grid gap-11">
        {activeClusters.map((cluster) => {
          const posts = BLOG_POSTS.filter((p) => p.cluster === cluster.id);
          return (
            <section key={cluster.id} id={`topic-${cluster.id}`} aria-labelledby={`topic-${cluster.id}-title`} className="scroll-mt-20">
              <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-(--plain-line) pb-2.5">
                <h2 id={`topic-${cluster.id}-title`} className="text-[13.5px] font-semibold tracking-[0.01em] text-(--plain-fg)">
                  {cluster.name}
                </h2>
                <p className="text-[13px] text-(--plain-muted)">{cluster.summary}</p>
              </div>
              <ul className="divide-y divide-(--plain-line)">
                {posts.map((post) => (
                  <li key={post.slug}>
                    <a href={blogPath(post.slug)} className="blog-row group">
                      <div className="min-w-0">
                        <h3 className="text-[1.0625rem] leading-[1.32] font-semibold tracking-[-0.015em] text-(--plain-fg) transition-colors duration-100 group-hover:text-[#2449d8]">
                          {post.title}
                        </h3>
                        <p className="mt-1 text-[14.5px] leading-[1.52] text-(--plain-muted) text-pretty">{post.description}</p>
                      </div>
                      <div className="blog-row-meta">
                        <span>{post.readMinutes} min</span>
                        {post.requiresAi && <span className="text-[#2449d8]">Requires AI</span>}
                        <time dateTime={post.updatedAt}>{formatDate(post.updatedAt)}</time>
                      </div>
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>

      <aside className="mt-14 border-t border-(--plain-line) pt-8">
        <p className="text-[1.25rem] leading-[1.2] font-semibold tracking-[-0.02em] text-(--plain-fg)">See what needs you. Then close it.</p>
        <p className="mt-2 text-[15px] leading-[1.6] text-(--l-soft)">
          The Terno email app is free for {SYSTEMS_AND}, with no account and no card. Terno Pro adds the AI behind What matters, Follow-ups, People, and Ask your mail.
        </p>
        <p className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-[14.5px] font-medium">
          <a href="/#download" className="text-[#2449d8] underline decoration-[#2449d8]/35 underline-offset-4 hover:decoration-[#2449d8]">
            Download Terno
          </a>
          <a href="/llms.txt" className="text-(--plain-muted) underline decoration-(--plain-line) underline-offset-4 hover:text-(--plain-fg)">
            Read llms.txt
          </a>
        </p>
      </aside>
    </Plain>
  );
}

/** `/blog/<slug>/` article page (Concept A · Editorial Paper): hairline breadcrumb, SF Pro header, wide real-app stage, left-rule lead. */
export function BlogPostPage({ copy, route, post }: { copy: SiteCopy; route: Route; post: BlogPost }) {
  const relatedPosts = post.related.map((slug) => postBySlug(slug)).filter((p): p is BlogPost => Boolean(p));
  return (
    <Plain copy={copy} route={route} tight>
      <nav aria-label="Breadcrumb" className="flex items-center justify-between gap-4 border-b border-(--plain-line) pb-3 text-[13.5px]">
        <a href="/blog/" className="inline-flex items-center gap-1 text-(--plain-muted) transition-colors duration-100 hover:text-(--plain-fg)">
          <ArrowLeft size="1.1em" aria-hidden="true" />
          <span>Blog</span>
        </a>
        <a href={blogMarkdownPath(post.slug)} className="font-mono text-[12px] text-(--plain-muted) underline decoration-(--plain-line) underline-offset-4 transition-colors duration-100 hover:text-(--plain-fg)">
          Markdown · .md
        </a>
      </nav>

      <article>
        <BlogPostHeader post={post} copy={copy} />

        {/* Answer-first standfirst: clean left accent rule instead of a boxed card */}
        <section aria-label="Short answer" className="blog-answer mt-9">
          <p className="text-[12.5px] font-semibold text-[#2449d8]">Short answer</p>
          <p className="mt-1.5 text-[1rem] leading-[1.64] text-(--plain-fg) text-pretty">
            <Rich text={post.tldr} />
          </p>
        </section>

        {post.sections.length >= 3 && (
          <nav aria-label="In this guide" className="mt-9 border-y border-(--plain-line) py-4">
            <h2 className="text-[12.5px] font-semibold text-(--plain-muted)">In this guide</h2>
            <ol className="mt-2.5 grid gap-1.5 text-[14.5px] sm:grid-cols-2 sm:gap-x-6">
              {post.sections.map((s) => (
                <li key={s.id}>
                  <a href={`#${s.id}`} className="text-(--l-soft) transition-colors duration-100 hover:text-(--plain-fg) hover:underline hover:underline-offset-4">
                    {s.heading}
                  </a>
                </li>
              ))}
            </ol>
          </nav>
        )}

        {post.sections.map((section) => (
          <section key={section.id} id={section.id} aria-labelledby={`${section.id}-title`} className="mt-12 scroll-mt-20">
            <h2 id={`${section.id}-title`} className="text-[1.375rem] leading-[1.22] font-semibold tracking-[-0.02em] text-(--plain-fg) text-balance">
              {section.heading}
            </h2>
            {section.blocks.map((block, idx) => renderBlock(block, copy, idx))}
          </section>
        ))}

        {post.faq.length > 0 && (
          <section id="faq" aria-labelledby="post-faq-title" className="mt-14 scroll-mt-20">
            <h2 id="post-faq-title" className="text-[1.375rem] leading-[1.22] font-semibold tracking-[-0.02em] text-(--plain-fg)">
              Frequently asked questions
            </h2>
            <ul className="mt-5 border-t border-(--plain-line)">
              {post.faq.map((item) => (
                <li key={item.q} className="border-b border-(--plain-line)">
                  <details className="group">
                    <summary className="flex cursor-pointer list-none items-start justify-between gap-4 py-4 text-[16px] leading-snug font-medium text-(--plain-fg) [&::-webkit-details-marker]:hidden">
                      <span>{item.q}</span>
                      <ChevronDown size="1.15em" aria-hidden="true" className="mt-[0.15em] shrink-0 opacity-60 transition-transform duration-100 group-open:rotate-180 motion-reduce:transition-none" />
                    </summary>
                    <p className="-mt-1 pb-4 text-[15.5px] leading-[1.62] text-(--l-soft) text-pretty">
                      <Rich text={item.a} />
                    </p>
                  </details>
                </li>
              ))}
            </ul>
          </section>
        )}

        <aside className="mt-14 border-t border-(--plain-line) pt-8">
          <p className="text-[1.25rem] leading-[1.2] font-semibold tracking-[-0.02em] text-(--plain-fg)">Try Terno beside your current email app.</p>
          <p className="mt-2 text-[15px] leading-[1.6] text-(--l-soft)">
            Add Gmail, Outlook, iCloud, or any IMAP account on {SYSTEMS_OR}. Your phone’s mail stays in sync. The email app is free, and Terno Pro adds Terno AI.
          </p>
          <p className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-[14.5px] font-medium">
            <a href="/#download" className="inline-flex items-center gap-1 text-[#2449d8] underline decoration-[#2449d8]/35 underline-offset-4 hover:decoration-[#2449d8]">
              Download for {SYSTEMS_OR}
              <ChevronRight size="1em" aria-hidden="true" />
            </a>
            <a href="/#pricing" className="text-(--plain-muted) underline decoration-(--plain-line) underline-offset-4 hover:text-(--plain-fg)">
              See Free vs. Pro
            </a>
          </p>
        </aside>

        {relatedPosts.length > 0 && (
          <nav aria-label="Related guides" className="mt-12 border-t border-(--plain-line) pt-7">
            <h2 className="text-[13px] font-semibold text-(--plain-muted)">Keep reading</h2>
            <ul className="mt-3 divide-y divide-(--plain-line)">
              {relatedPosts.map((rel) => (
                <li key={rel.slug}>
                  <a href={blogPath(rel.slug)} className="blog-related-link group">
                    <span className="font-medium text-(--plain-fg) transition-colors duration-100 group-hover:text-[#2449d8]">{rel.title}</span>
                    <ChevronRight size="1em" aria-hidden="true" className="shrink-0 text-(--plain-muted) transition-transform duration-100 group-hover:translate-x-0.5" />
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        )}
      </article>
    </Plain>
  );
}
