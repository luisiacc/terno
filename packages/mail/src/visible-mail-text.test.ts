import { expect, it, vi } from "vitest";
import PostalMime from "postal-mime";
import { parseRaw } from "./mime";
import { iterateBodyTokens, withoutQuotes } from "@terno/core";
import { prepareBodySnippet } from "@terno/store";
import { htmlToText, messageText, plainTokens, withoutConditionalComments } from "./visible-mail-text";
import { visiblePolicyCases, visibleReviewCases } from "./test/visible-review-cases";
import { visibleSource } from "./test/visible-store";

it("excludes hidden descendants and keeps useful decoded HTML-only text", async () => {
  const parsed = await parseRaw(visibleSource('<div hidden><b>secret</b></div><div style="display:none">secret</div><p>VISible&nbsp; phrase &amp; caf&#233;</p>'));
  expect(parsed.text).toBe("VISible phrase & café");
});

it("retains visible text after valid inline overrides and ignores invalid trailing declarations", async () => {
  const html = [
    '<div style="display:none;display:bogus!important">secret</div>',
    '<div hidden style="display:block">Shown</div>',
    '<div style="max-height:0;max-height:50%;overflow:hidden">height reset</div>',
    '<div style="max-height:0;max-height:-1px;overflow:hidden">secret</div>',
    '<div style="max-height:0;overflow-y:hidden;overflow:visible">overflow reset</div>',
    '<div style="font-size:0"><span style="font-size:14px">font reset</span></div>',
  ].join("");
  expect((await parseRaw(visibleSource(html))).text).toBe("Shown height reset overflow reset font reset");
});

for (const [name, html, expected] of [
  ["inline word joins and block boundaries", '<p>un<b>broken</b> &amp;lt; &#x1F600;</p><table><tr><td>two</td><td>words</td></tr></table><div>next<br>line</div>', 'unbroken &lt; 😀 two words next line'],
  ["metadata and inert subtrees", '<head><title>secret</title><style>.x{content:"secret"}</style></head><body><!--secret--><script>secret</script><template>secret</template><iframe src="https://invalid.test">secret</iframe><object>secret</object><p>Useful</p></body>', 'secret Useful'],
  ["reader ignores stylesheet class and media hiding", '<style>.hidden{display:none}@media screen{p{visibility:hidden}}</style><p class="hidden">Still visible</p>', 'Still visible'],
  ["inherited visibility with visible descendant", '<div style="visibility:hidden">secret<span style="visibility:visible">Shown</span><b>secret</b></div><p>Tail</p>', 'Shown Tail'],
  ["ancestor display cannot be undone", '<div style="display:none"><span style="display:block;visibility:visible">secret</span></div><p>Tail</p>', 'Tail'],
  ["case, decoded attributes, CSS escapes and comments", '<div style="D&#73;SPLAY: n&#111;ne">secret</div><div style="d\\69splay: n\\6f ne/**/!important;display:block">secret</div><p>Useful</p>', 'Useful'],
  ["email preheaders with opacity or clipped height", '<div style="opacity:0"><span style="opacity:1">secret</span></div><div style="max-height:0px;overflow:hidden">secret</div><p>Useful</p>', 'Useful'],
  ["malformed nesting", '<div hidden><b>secret</div>Useful</b><p>tail', 'Useful tail'],
  ["malformed head reparenting and noscript", '<head><p>Useful</p></head><noscript><b>Fallback</b></noscript><p>tail</p>', 'Useful tail'],
  ["unsupported foreign namespace text is excluded", '<svg><text>secret</text><foreignObject><p>secret</p></foreignObject></svg><math><mtext>secret</mtext></math><p>Useful</p>', 'Useful'],
] as const) it(name, async () => {
  expect((await parseRaw(visibleSource(html))).text).toBe(expected);
});

const alternative = (plain: string, html: string) => `MIME-Version: 1.0\r\nContent-Type: multipart/alternative; boundary=b\r\n\r\n--b\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${plain}\r\n--b\r\nContent-Type: text/html; charset=utf-8\r\n\r\n${html}\r\n--b--`;
it("preserves public plain text precedence and the parser's omitted-empty alternative behavior", async () => {
  expect((await parseRaw(alternative("Author's Plain TEXT", '<p>Different HTML</p>'))).text).toBe("Author's Plain TEXT");
  expect((await parseRaw(alternative("", '<span hidden>secret</span><p>Useful fallback</p>'))).text).toBe("Useful fallback");
  expect((await parseRaw(visibleSource('<div hidden>secret</div>'))).text).toBe("");
});

it("does not recursively parse irrelevant deeply nested CSS functions", async () => {
  const css = `color:${"f(".repeat(10000)}red${")".repeat(10000)};display:none`;
  expect((await parseRaw(visibleSource(`<div style="${css}">secret</div><p>Useful</p>`))).text).toBe("Useful");
});


it("preserves an explicitly supplied empty public plain result", async () => {
  const source = visibleSource("<p>HTML fallback</p>");
  const parsed = await PostalMime.parse(source);
  const spy = vi.spyOn(PostalMime, "parse").mockResolvedValueOnce({ ...parsed, text: "" });
  try { expect((await parseRaw(source)).text).toBe(""); }
  finally { spy.mockRestore(); }
});

it("never fetches or activates resources while extracting hostile HTML", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("no network"));
  try {
    const source = '<link rel="stylesheet" href="https://invalid.test/style"><img src="https://invalid.test/pixel" onerror="fetch(1)"><script>fetch(2)</script><style>@import "https://invalid.test/x";</style><p style="background:url(https://invalid.test/y)">Useful</p>';
    expect((await parseRaw(visibleSource(source))).text).toBe("Useful");
    expect(fetch).not.toHaveBeenCalled();
  } finally { fetch.mockRestore(); }
});

it("excludes title metadata even when malformed mail places it inside the body", async () => {
  expect((await parseRaw(visibleSource('<body><p>Useful</p><title>secret title</title><p>tail</p></body>'))).text).toBe("Useful tail");
});

for (const fixture of [...visibleReviewCases, ...visiblePolicyCases]) it(fixture.name, async () => {
  expect((await parseRaw(visibleSource(fixture.html))).text).toBe(fixture.text);
});

for (const [name, html, expected] of [
  ["visibility block descendants can restore text", '<div style="visibility:hidden">secret<span style="visibility:visible">Shown</span></div>', "Shown"],
  ["visibility atomic descendants can restore text", '<span style="visibility:hidden;display:inline-block"><div style="visibility:visible">Shown</div></span>', "Shown"],
  ["opacity block descendants cannot restore text", '<div style="opacity:0">secret<span style="opacity:1;visibility:visible">secret</span></div><p>Shown</p>', "Shown"],
  ["clipped block descendants cannot restore text", '<div style="max-height:0;overflow:hidden">secret<span style="visibility:visible">secret</span></div><p>Shown</p>', "Shown"],
] as const) it(`R3-F2 ${name}`, async () => {
  expect((await parseRaw(visibleSource(html))).text).toBe(expected);
});

it("in lines: a line per block and cell, inline runs joined, quoted lines marked, hidden still out (plan 322)", async () => {
  const html = '<div hidden>secret</div><p>Hello <b>there</b>,<br>second&nbsp; line</p><table><tr><td>Qué</td><td>Demo</td></tr></table><blockquote><p>quoted</p><blockquote>deeper</blockquote>back</blockquote><p>after</p>';
  expect(await htmlToText(html, { lines: true })).toBe("Hello there,\nsecond line\nQué\nDemo\n> quoted\n> deeper\n> back\nafter");
  expect(await htmlToText(html)).toBe("Hello there, second line Qué Demo quoted deeper back after");
});

it("in lines, whitespace alone never makes a quoted line the sender's, so the reply under it survives (plan 322)", async () => {
  const lines = await htmlToText('<div>On Friday, Ana wrote:</div><span>&emsp;</span><blockquote style="display:inline">What day?</blockquote><div>Meet Thursday 3 December</div>', { lines: true });
  expect(lines).toBe("On Friday, Ana wrote:\n> What day?\nMeet Thursday 3 December");
  expect(withoutQuotes(lines)).toBe("Meet Thursday 3 December");
});

it("in lines, a <pre>'s line breaks are lines, so a reply written under a quote in it survives (plan 322)", async () => {
  const text = await messageText("> Old date?\nConfirmed for Friday", "<pre>&gt; Old date?\nConfirmed for Friday at ten AM</pre>");
  expect(text).toBe("> Old date?\nConfirmed for Friday at ten AM");
  expect(withoutQuotes(text!)).toBe("Confirmed for Friday at ten AM");
});

it("in lines, the quote under a forward's introduction is the forward itself, as the reader keeps it (plan 322)", async () => {
  const html = '<div>Begin forwarded message:</div><blockquote type="cite"><p>Booking confirmed</p><p>Thursday 3 December</p></blockquote>';
  const text = await messageText("Begin forwarded message:\nBooking confirmed", html);
  expect(text).toBe("Begin forwarded message:\nBooking confirmed\nThursday 3 December");
  expect(withoutQuotes(text!)).toBe(text);
  expect(await htmlToText(`<p>See below</p>${html}<blockquote>Reply history</blockquote>`, { lines: true })).toBe("See below\nBegin forwarded message:\nBooking confirmed\nThursday 3 December\nReply history");
  expect(await htmlToText('<p>Ana wrote:</p><blockquote>Old</blockquote>', { lines: true })).toBe("Ana wrote:\n> Old");
});

it("a plain part's Outlook conditional comments never reach the text, and the snippet made from it (plan 327)", async () => {
  // Google's account mail: openers with no closers, between real lines
  const google = "Keep track of your Google Account data\n\n<!--[if !mso]><!-->\n\n<!--[if false]><!-->\nYou're receiving this email\n<!--[if mso]>\n<v:roundrect href=\"https://example.com\" fillcolor=\"#0b57d0\">\n<w:anchorlock/>\n<![endif]-->\nGo to your Google Account";
  const text = await messageText(google, "<p>Keep track of your Google Account data</p><p>You're receiving this email</p><p>Go to your Google Account</p>");
  expect(text).toBe("Keep track of your Google Account data\n\n\n\n\nYou're receiving this email\n\nGo to your Google Account");
  expect(await prepareBodySnippet(text, async () => {})).toBe("Keep track of your Google Account data You're receiving this email Go to your Google Account");
  // every marker form, in any case; a block for everyone else keeps its text
  expect(withoutConditionalComments('A<!--[IF (gte mso 9)|(IE)]><table><tr><td><![ENDIF]-->B<!--[if !mso]><!-->C<!--<![endif]-->D<![if !vml]>E<![endif]>F')).toBe("ABCDEF");
  // an Outlook-only block with no end loses only its marker; an ordinary comment and the text around stay
  expect(withoutConditionalComments("Hi <!--[if mso]> there <!-- note --> <a> b")).toBe("Hi  there <!-- note --> <a> b");
  expect(withoutConditionalComments("plain <!-- note --> text")).toBe("plain <!-- note --> text");
  // many unclosed blocks: one search for an end, not one per block
  const unclosed = "<!--[if mso]>x".repeat(20_000);
  expect(withoutConditionalComments(unclosed)).toBe("x".repeat(20_000));
});

it("Outlook-only blocks pair with their own closers, never a revealed block's (plan 327, Codex review)", async () => {
  // an unclosed Outlook-only block keeps its text; a revealed block's closer doesn't end it
  expect(withoutConditionalComments("A<!--[if mso]>Keep<!--[if !mso]><!-->Visible<!--<![endif]-->Z")).toBe("AKeepVisibleZ");
  // nested Outlook-only blocks go whole, the outer one's tail too
  expect(withoutConditionalComments("A<!--[if mso]>x<!--[if gte mso 9]>y<![endif]-->tail<![endif]-->Z")).toBe("AZ");
  // a revealed opener written `<!-- -->` keeps its block
  expect(withoutConditionalComments("A<!--[if !mso]><!-- -->Visible<!--<![endif]-->Z")).toBe("AVisibleZ");
  // `if` is a word: a comment that only starts like an opener hides nothing (the stray closer still goes)
  expect(withoutConditionalComments("A<!--[iffy]>literal<![endif]-->Z")).toBe("A<!--[iffy]>literalZ");
  // a plain part that was only Outlook's markup gives way to the HTML's text
  expect(await messageText("<!--[if mso]>\n<v:roundrect/>\n<![endif]-->\n", "<p>Open settings</p>")).toBe("Open settings");
  expect(await messageText("", "<p>Open settings</p>")).toBe("");
});

it("the plain part's words, a segment at a time, are exactly the words folded whole (plan 322)", () => {
  const text = "  Café crème e\u0301te\u0301 \ud83d\ude00 São\tPaulo\r\nsupercalifragilisticexpialidocious 42 x  ";
  const whole = [...iterateBodyTokens(text)];
  for (const size of [1, 2, 3, 5, 8, 13, 64]) expect([...plainTokens(text, size)], `segments of ${size}`).toEqual(whole);
});

it("in lines, a line holding any unquoted text is the sender's, so a quote inside an inline box can't swallow it (plan 322)", async () => {
  const lines = await htmlToText('<div>Before<span style="display:inline-block"><blockquote>Old</blockquote></span>After</div><blockquote>Earlier</blockquote>', { lines: true });
  expect(lines).toBe("BeforeOldAfter\n> Earlier");
  expect(withoutQuotes(lines)).toBe("BeforeOldAfter");
});

for (const fixture of [...visibleReviewCases, ...visiblePolicyCases]) it(`in lines, the same visible text: ${fixture.name}`, async () => {
  const lines = await htmlToText(fixture.html, { lines: true });
  expect(lines.split("\n").map((line) => line.replace(/^(> )+/, "")).join(" ")).toBe(fixture.text);
});
