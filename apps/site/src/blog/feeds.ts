import { PRO_PRICE_SHORT } from "../pro-price.mjs";
import { GITHUB, ORIGIN, type Route } from "../site";
import { BLOG_POSTS, blogMarkdownPath, blogPath } from "./posts";
import { clusterOf, type BlogBlock, type BlogHero, type BlogPost } from "./types";
import { WINDOWS_STORE } from "../windows";

function heroToMarkdown(hero: BlogHero): string {
  if (hero.type === "shot") {
    const lines = [`![${hero.caption}](${ORIGIN}/shots/${hero.name}-light@2x.webp)`];
    if (hero.callouts?.length) {
      lines.push("", ...hero.callouts.map((c) => `${c.n}. ${c.label}`));
    }
    return lines.join("\n");
  }
  if (hero.type === "agents-art") return `> *Diagram:* ${hero.caption}`;
  return [
    `**${hero.title}** — ${hero.subtitle}`,
    "",
    ...hero.rows.map((r) => `- **${r.label}:** \`${r.value}\` (${r.note})`),
  ].join("\n");
}

/** Convert a structured BlogBlock into clean, zero-boilerplate Markdown for AI agents and readers. */
function blockToMarkdown(block: BlogBlock): string {
  switch (block.type) {
    case "p":
      return block.text;
    case "ul":
      return block.items.map((i) => `- ${i}`).join("\n");
    case "ol":
      return block.items.map((i, idx) => `${idx + 1}. ${i}`).join("\n");
    case "callout":
      return `> **${block.title}**\n> ${block.text}`;
    case "table": {
      const head = `| ${block.headers.join(" | ")} |`;
      const sep = `| ${block.headers.map(() => "---").join(" | ")} |`;
      const rows = block.rows.map((r) => `| ${r.join(" | ")} |`).join("\n");
      return `${block.caption ? `*${block.caption}*\n\n` : ""}${head}\n${sep}\n${rows}`;
    }
    case "code":
      return `${block.label ? `**${block.label}**\n\n` : ""}\`\`\`text\n${block.code}\n\`\`\``;
    case "keys":
      return block.items
        .map((i) => {
          const combo = i.join === "or" ? i.keys.map((k) => `\`${k}\``).join(" or ") : `\`${i.keys.join(" + ")}\``;
          return `- ${combo} — ${i.label}`;
        })
        .join("\n");
    case "shot": {
      const lines = [`![${block.caption}](${ORIGIN}/shots/${block.name}-light@2x.webp)`];
      if (block.callouts?.length) {
        lines.push("", ...block.callouts.map((c) => `${c.n}. ${c.label}`));
      }
      return lines.join("\n");
    }
    case "agents-art":
      return `> *Diagram:* ${block.caption}`;
  }
}

/** Deterministic Markdown mirror served at `/blog/<slug>.md` (plan 361). */
export function renderPostMarkdown(post: BlogPost): string {
  const cluster = clusterOf(post.cluster);
  const url = `${ORIGIN}${blogPath(post.slug)}`;
  const out: string[] = [
    `# ${post.title}`,
    "",
    `> ${post.description}`,
    "",
    `- URL: ${url}`,
    `- Category: ${cluster.name}`,
    `- Updated: ${post.updatedAt}`,
    `- Reading time: ${post.readMinutes} min`,
    ...(post.requiresAi ? ["- Availability: Requires AI (Terno Pro at " + PRO_PRICE_SHORT + ", or your own Claude/OpenAI key or local model in Settings -> AI)"] : ["- Availability: Included in the free Terno email app"]),
    "",
    "## Summary",
    "",
    post.tldr,
    "",
    heroToMarkdown(post.hero),
  ];
  for (const section of post.sections) {
    out.push("", `## ${section.heading}`);
    for (const block of section.blocks) {
      out.push("", blockToMarkdown(block));
    }
  }
  if (post.faq.length) {
    out.push("", "## Frequently asked questions");
    for (const item of post.faq) {
      out.push("", `### ${item.q}`, "", item.a);
    }
  }
  return `${out.join("\n")}\n`;
}

/** `/llms.txt`: concise machine-readable map of terno.app for AI agents and search tools. */
export function renderLlmsTxt(): string {
  const lines: string[] = [
    "# Terno",
    "",
    `> Terno is a fast, local-first desktop email client for Mac (Apple chip and Intel)${WINDOWS_STORE ? ", Windows" : ""} and Linux. All your accounts (Gmail, Outlook, iCloud, IMAP/SMTP) live in one inbox on your computer, searchable as you type, even offline.`,
    "",
    "## Key facts",
    "",
    // plan 367: Windows from the Microsoft Store once it ships
    WINDOWS_STORE
      ? "- **Platforms:** macOS 13+ (Apple chip and Intel), Windows 10+ (from the Microsoft Store) and Linux (.deb and .rpm, x86-64 and arm64)."
      : "- **Platforms:** macOS 13+ (Apple chip and Intel) and Linux (.deb and .rpm, x86-64 and arm64). Windows is waitlist only.",
    "- **Pricing:** The email app is free for personal and work use at an organization of any size, with no Terno account and no card. Terno Pro (" + PRO_PRICE_SHORT + ") adds Terno AI (What matters, promises, Follow-ups, People, summaries, drafted replies, Ask your mail, newsletter digest). Without Pro, you can use your own Claude or OpenAI key, or a compatible local model on your computer, in Settings -> AI.",
    "- **Privacy:** Your mail syncs directly between your computer and your mail servers, never through Terno servers (0 Terno servers storing mail). With Terno Pro, each AI feature sends only the text it needs to Anthropic, OpenAI, or TypeSafe AI through Terno's relay, which keeps none of it; Anthropic and OpenAI do not train on API data. You can exclude any account in Settings -> Accounts (`Use AI with this account`).",
    "- **Measured performance (M-series Mac, docs/PERFORMANCE.md):** Backend search RPC ~0.7 ms typical (p95 target <= 5 ms) across 50,000+ messages in 8 accounts; keystroke to results rendered ~9 ms p50 / ~20 ms p95 (3,000 threads); warm start to first mail painted ~0.5 s.",
    "- **AI agents (MCP):** Built-in local MCP server connects Claude Code, Codex, and Claude Desktop in one click via Settings -> Agents -> Connect. Starts Read only by default and works only while Terno is running.",
    `- **Source code:** Source-available on GitHub (${GITHUB}) under the Business Source License 1.1 (transitions to GNU AGPL-3.0 three years after each release).`,
    "",
    "## Core pages",
    "",
    `- [Home](${ORIGIN}/): Overview, pricing, downloads, and FAQ`,
    `- [Linux downloads](${ORIGIN}/download/linux/): .deb and .rpm packages for x86-64 and arm64`,
    `- [Privacy policy](${ORIGIN}/privacy/): Direct sync, Terno Pro relay, and local MCP agent boundaries`,
    `- [Terms of service](${ORIGIN}/terms/): Usage grant, Pro billing, and 14-day refund policy`,
    `- [Blog](${ORIGIN}/blog/): Practical email, search, privacy, MCP, and IMAP guides`,
    `- [Full LLM reference](${ORIGIN}/llms-full.txt): Complete plain-text documentation and all blog guides`,
    "",
    "## Blog guides (Markdown mirrors)",
    "",
    ...BLOG_POSTS.map((p) => `- [${p.title}](${ORIGIN}${blogMarkdownPath(p.slug)}): ${p.description}`),
    "",
  ];
  return lines.join("\n");
}

/** `/llms-full.txt`: full plain-text reference combining llms.txt and every published blog article. */
export function renderLlmsFullTxt(): string {
  const parts = [renderLlmsTxt().trimEnd(), "", "---", ""];
  for (const post of BLOG_POSTS) {
    parts.push(renderPostMarkdown(post).trimEnd(), "", "---", "");
  }
  return `${parts.join("\n").trimEnd()}\n`;
}

/** `sitemap.xml` covering every indexable route, with `<lastmod>` on blog pages. */
export function renderSitemapXml(allRoutes: readonly Route[]): string {
  const latestBlog = BLOG_POSTS.reduce((best, p) => (p.updatedAt > best ? p.updatedAt : best), "2026-12-07");
  const indexed = allRoutes.filter((r) => !r.noindex);
  const urls = indexed.map((r) => {
    const post = r.page === "blog-post" && r.slug ? BLOG_POSTS.find((p) => p.slug === r.slug) : undefined;
    const lastmod = post ? `<lastmod>${post.updatedAt}</lastmod>` : r.page === "blog-index" ? `<lastmod>${latestBlog}</lastmod>` : "";
    const alt = r.alternate ? `<xhtml:link rel="alternate" hreflang="${r.lang === "en" ? "es" : "en"}" href="${ORIGIN}${r.alternate}"/>` : "";
    return `  <url><loc>${ORIGIN}${r.path}</loc>${lastmod}${alt}</url>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls.join("\n")}\n</urlset>\n`;
}

/** `robots.txt`: wildcard allows all standard and AI search crawlers while keeping `/api/` disallowed (Codex #4). */
export function renderRobotsTxt(): string {
  return `User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: ${ORIGIN}/sitemap.xml\n`;
}

export interface StaticTextFile {
  path: string;
  file: string;
  contentType: string;
  body: string;
}

/** Every non-HTML machine-readable file emitted at build time and served in dev mode. */
export function staticTextFiles(allRoutes: readonly Route[]): readonly StaticTextFile[] {
  return [
    { path: "/sitemap.xml", file: "sitemap.xml", contentType: "application/xml; charset=utf-8", body: renderSitemapXml(allRoutes) },
    { path: "/robots.txt", file: "robots.txt", contentType: "text/plain; charset=utf-8", body: renderRobotsTxt() },
    { path: "/llms.txt", file: "llms.txt", contentType: "text/plain; charset=utf-8", body: renderLlmsTxt() },
    { path: "/llms-full.txt", file: "llms-full.txt", contentType: "text/plain; charset=utf-8", body: renderLlmsFullTxt() },
    ...BLOG_POSTS.map((post) => ({
      path: blogMarkdownPath(post.slug),
      file: `blog/${post.slug}.md`,
      contentType: "text/markdown; charset=utf-8",
      body: renderPostMarkdown(post),
    })),
  ];
}
