// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { hasRemoteContent, mailDesign, QUIET_ATTR } from "./mail";
import { MailPrepareCache, prepareMailHtml } from "./mail-prepare";
import { withoutTrailingQuote } from "./quote-html";

function parseBody(html: string): HTMLElement {
  return new DOMParser().parseFromString(`<!doctype html><body>${html}</body>`, "text/html").body;
}

describe("prepareMailHtml (plan 360)", () => {
  it("runs a single parse and matches multi-pass mailDesign, quote folding, and remote detection", () => {
    const html = `
      <style>.muted { color: #777777; } .pad { padding: 8px; }</style>
      <div><p>Hola Luis,</p><p class="muted pad">Sent from my phone</p></div>
      <div class="gmail_quote">
        <div class="gmail_attr">On Mon, Ana wrote:</div>
        <blockquote class="gmail_quote"><img src="https://tracker.example/p.png">Old text</blockquote>
      </div>
    `;
    let parses = 0;
    const cache = new MailPrepareCache();
    const res = prepareMailHtml(html, (raw) => { parses++; return parseBody(raw); }, { section: false, protocolRelative: false, cache });
    expect(parses).toBe(1);
    expect(res.designed).toBe(false);
    expect(res.clean).toContain(QUIET_ATTR);
    expect(res.styles.css).toContain("padding:8px");
    // Remote image is ONLY in the folded quote: remoteFull is true, remoteMain is false
    expect(res.remoteFull).toBe(true);
    expect(res.remoteMain).toBe(false);
    expect(res.main).not.toBeNull();
    expect(res.main).toContain("Hola Luis,");
    expect(res.main).not.toContain("Old text");
    expect(res.hasCidInClean).toBe(false);

    // Parity with standalone helpers
    expect(hasRemoteContent(res.clean, false)).toBe(res.remoteFull);
    expect(hasRemoteContent(res.main!, false)).toBe(res.remoteMain);
    expect(withoutTrailingQuote(res.clean)).toBe(res.main);

    // Second call hits the LRU cache with zero parses
    const res2 = prepareMailHtml(html, (raw) => { parses++; return parseBody(raw); }, { section: false, protocolRelative: false, cache });
    expect(parses).toBe(1);
    expect(res2).toBe(res);
  });

  it("defers quiet-text marking so a designed mail with an earlier grey element never leaks data-terno-quiet (Codex #5)", () => {
    const html = `<p style="color:#777777">Grey header</p><p style="color:#e11d48">Brand red CTA</p>`;
    const res = prepareMailHtml(html, parseBody, { section: false, protocolRelative: false, cache: null });
    expect(res.designed).toBe(true);
    expect(res.clean).not.toContain(QUIET_ATTR);
    // Standalone mailDesign also agrees
    const standalone = mailDesign(res.clean);
    expect(standalone.designed).toBe(true);
    expect(standalone.html).not.toContain(QUIET_ATTR);
  });

  it("judges the folded part's design on its own: a plain reply over a designed history is plain", () => {
    const history = `<div class="gmail_quote"><div class="gmail_attr">On Mon, Sentry wrote:</div><blockquote class="gmail_quote"><div style="background-color:#1d5bb0;color:#fff">Alert</div></blockquote></div>`;
    const plain = prepareMailHtml(`<p>Do you know what this is?</p><p style="color:#888">Sent from my phone</p>${history}`, parseBody, { section: false, protocolRelative: false, cache: null });
    expect(plain.designed).toBe(true);
    expect(plain.main).not.toBeNull();
    expect(plain.designedMain).toBe(false);
    // its grey signature is quiet, as in any plain mail (the whole mail, designed, marks none); a resolved picture's copy
    // folds to the same
    expect(plain.clean).not.toContain(QUIET_ATTR);
    expect(plain.main).toContain(QUIET_ATTR);
    expect(mailDesign(withoutTrailingQuote(plain.clean)!).html).toBe(plain.main);
    const own = prepareMailHtml(`<p style="color:#e11d48">Brand red</p>${history}`, parseBody, { section: false, protocolRelative: false, cache: null });
    expect(own.designedMain).toBe(true);
    const unfolded = prepareMailHtml(`<div style="background-color:#1d5bb0">x</div>`, parseBody, { section: false, protocolRelative: false, cache: null });
    expect(unfolded.main).toBeNull();
    expect(unfolded.designedMain).toBe(true);
  });

  it("classifies entity-encoded inline colors as designed (Codex code review #3)", () => {
    const html = `<p style="c&#111;lor:red">Brand red</p>`;
    const res = prepareMailHtml(html, parseBody, { section: false, protocolRelative: false, cache: null });
    expect(res.designed).toBe(true);
    const hexEntity = prepareMailHtml(`<p style="&#x62;ackground:#123456">Dark box</p>`, parseBody, { section: false, protocolRelative: false, cache: null });
    expect(hexEntity.designed).toBe(true);
  });

  it("detects cid: images including entity-encoded ones in sanitized DOM, and skips them when absent", () => {
    const plain = prepareMailHtml("<p>Hello world</p>", parseBody, { section: false, protocolRelative: false, cache: null });
    expect(plain.hasCidInClean).toBe(false);

    const encodedCid = prepareMailHtml('<p><img src="&#99;id:logo@acme"></p>', parseBody, { section: false, protocolRelative: false, cache: null });
    expect(encodedCid.hasCidInClean).toBe(true);
  });

  it("respects section mode (no quote folding and bypasses shared cache)", () => {
    const html = `<div>Reply</div><div class="gmail_quote"><div class="gmail_attr">On Mon, Ana wrote:</div><blockquote class="gmail_quote">Old</blockquote></div>`;
    let parses = 0;
    const cache = new MailPrepareCache();
    const sec = prepareMailHtml(html, (raw) => { parses++; return parseBody(raw); }, { section: true, protocolRelative: false, cache });
    expect(sec.main).toBeNull();
    expect(cache.size).toBe(0);
    expect(parses).toBe(1);
  });

  it("bounds MailPrepareCache by entry count and total retained characters including css and main (Codex #7)", () => {
    const cache = new MailPrepareCache(2, 500);
    const make = (tag: string, size: number) => prepareMailHtml(`<p>${tag}${"a".repeat(size)}</p>`, parseBody, { section: false, protocolRelative: false, cache });
    make("1", 40);
    make("2", 40);
    expect(cache.size).toBe(2);
    // Third entry evicts oldest (maxEntries = 2)
    make("3", 40);
    expect(cache.size).toBe(2);
    // Oversized entry (> maxChars = 500 counting key + clean) is not admitted
    make("huge", 300);
    expect(cache.size).toBe(2);
    expect(cache.bytesApprox).toBeLessThanOrEqual(500);
  });

  // plan 394: the reader compares a header's history with the mail it quotes, so it is kept with the prepared mail
  it("keeps the lines of a history folded at a header, and none for a quote", () => {
    const opts = { section: false, protocolRelative: false, cache: null };
    const header = prepareMailHtml("<p>Thanks.</p><div><p><b>From:</b> Ana<br><b>Sent:</b> Monday<br><b>Subject:</b> Review</p></div><p>Can you send it?</p><p>Yes.</p>", parseBody, opts);
    expect(header.main).toContain("Thanks.");
    expect(header.history?.map((l) => l.trim()).filter(Boolean)).toEqual(["From: Ana", "Sent: Monday", "Subject: Review", "Can you send it?", "Yes."]);
    const gmail = prepareMailHtml('<p>Thanks.</p><div class="gmail_quote"><div class="gmail_attr">On Mon, Ana wrote:</div><blockquote class="gmail_quote">Old</blockquote></div>', parseBody, opts);
    expect(gmail.main).toContain("Thanks.");
    expect(gmail.history).toBeNull();
  });
});

