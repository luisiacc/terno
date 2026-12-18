import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ASK_HISTORY_ROUTE, ASK_ROUTE, folderOfParam, folderParam, mailboxHref, messageOfParam, NEWSLETTERS_ROUTE, PEOPLE_ROUTE, PERSON_ROUTES, personHref, personOfParams, placeOfParam, READER_ROUTES, readerHref, SEARCH_ROUTE, TAB_DIRS, type ListTab } from "./routes";

/** the tabs live in a group under the root stack, so Settings can be a sheet over them (plan 397 §6) */
const APP = join(dirname(fileURLToPath(import.meta.url)), "app", "(tabs)");

describe("reader routes", () => {
  it("every list tab has its own reader in its own stack", () => {
    for (const [tab, route] of Object.entries(READER_ROUTES)) {
      expect(route.startsWith(`/${TAB_DIRS[tab as ListTab]}/`), tab).toBe(true);
      expect(existsSync(join(APP, `${route.slice(1)}.tsx`)), route).toBe(true);
    }
  });

  it("every list tab has a person's page in its own stack (a sender held in its reader opens there)", () => {
    for (const [tab, route] of Object.entries(PERSON_ROUTES)) {
      expect(route.startsWith(`/${TAB_DIRS[tab as ListTab]}/`), tab).toBe(true);
      expect(existsSync(join(APP, `${route.slice(1)}.tsx`)), route).toBe(true);
      expect(personHref("a@x.test", "A", tab as ListTab).pathname).toBe(route);
    }
  });

  it("plan 431: Ask is a tab with its history; Search and People are Mail's, and nothing opens the tabs they were", () => {
    expect(existsSync(join(APP, "ask", "index.tsx"))).toBe(true);
    expect(ASK_ROUTE).toBe("/ask");
    for (const route of [ASK_HISTORY_ROUTE, SEARCH_ROUTE, PEOPLE_ROUTE]) expect(existsSync(join(APP, `${route.slice(1)}.tsx`)), route).toBe(true);
    expect([SEARCH_ROUTE, PEOPLE_ROUTE].every((r) => r.startsWith("/mail/"))).toBe(true);
    expect(existsSync(join(APP, "search")) || existsSync(join(APP, "people"))).toBe(false);
    const src = join(APP, "..", "..");
    const stale: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const at = join(dir, e.name);
        if (e.isDirectory()) walk(at);
        else if (/\.tsx?$/.test(e.name) && !e.name.endsWith(".test.ts") && /"\/(search|people)(\/|")/.test(readFileSync(at, "utf8"))) stale.push(at);
      }
    };
    walk(src);
    expect(stale).toEqual([]);
  });

  it("plan 375: What matters' newsletters page is a screen of its stack", () => {
    expect(existsSync(join(APP, `${NEWSLETTERS_ROUTE.slice(1)}.tsx`))).toBe(true);
  });

  it("plan 431: an Ask source opens in the Ask tab, at its message", () => {
    expect(readerHref("ask", "7")).toEqual({ pathname: "/ask/[id]", params: { id: "7" } });
    // an Ask source opens at its message (Astra's review of plan 380 steps 5 and 6, 5)
    expect(messageOfParam(readerHref("ask", "7", undefined, 42).params.message)).toBe(42);
    expect([undefined, "", "x", "0", "1.5"].map(messageOfParam)).toEqual([null, null, null, null, null]);
  });

  it("Astra's step 2 review, 2: a folder's key goes through the route as it is, whatever URL encoding it holds", () => {
    const keys = ["Work%2FQ4", "Work/Q4", "INBOX.Ñandú 🦤", "a+b c&d=e?#", ""];
    for (const key of keys) {
      const param = mailboxHref({ view: "all", title: "x", folder: key }).params.folder!;
      expect(param).toMatch(/^[0-9a-f]*$/);
      expect(decodeURIComponent(param)).toBe(param);
      if (key) expect(folderOfParam(param)).toBe(key);
    }
    expect(folderParam("Work%2FQ4")).not.toBe(folderParam("Work/Q4"));
    expect(folderOfParam("Work")).toBeNull();
  });
});

// Astra's review of step 3, 5: the reader acts from the list it was opened from (a folder, a search), not a guess
describe("the list a reader was opened from", () => {
  it("goes through the route and back", () => {
    const place = { view: "all" as const, accountId: 2, categoryId: null, reviewCategoryId: null, folder: "Work/Q4 ñ", query: "from:ana \"x\"" };
    const href = readerHref("mail", "7", place);
    expect(href.params.id).toBe("7");
    expect(href.params.from).toMatch(/^[0-9a-f]+$/);
    expect(placeOfParam(href.params.from)).toEqual(place);
    const starred = { view: "starred" as const, categoryId: 3, reviewCategoryId: null, folder: null, query: "", followups: true };
    expect(placeOfParam(readerHref("mail", "7", starred).params.from)).toEqual(starred);
    // plan 419: the Inbox's pill it was opened from (Not a newsletter, from Newsletters)
    const news = { view: "inbox" as const, categoryId: null, reviewCategoryId: null, folder: null, query: "", inboxPart: "newsletters" as const };
    expect(placeOfParam(readerHref("mail", "7", news).params.from)).toEqual(news);
  });

  it("refuses a param that isn't one", () => {
    const hex = (s: string) => [...s].map((c) => c.charCodeAt(0).toString(16).padStart(4, "0")).join("");
    expect(placeOfParam(undefined)).toBeNull();
    expect(placeOfParam("zz")).toBeNull();
    expect(placeOfParam(hex("not json"))).toBeNull();
    expect(placeOfParam(hex("null"))).toBeNull();
    expect(placeOfParam(hex(JSON.stringify({ view: "inbox", query: "", folder: null, categoryId: -1, reviewCategoryId: null })))).toBeNull();
    expect(placeOfParam(hex(JSON.stringify({ view: "drafts", query: "", folder: null, categoryId: null, reviewCategoryId: null })))).toBeNull();
    expect(placeOfParam(hex(JSON.stringify({ view: 3, query: "", folder: null, categoryId: null, reviewCategoryId: null })))).toBeNull();
  });
});

describe("a person's route (Astra's step 5 review, 1)", () => {
  it("an address and a name go through as they are, whatever URL encoding they hold", () => {
    for (const [email, name] of [["sales%41@example.com", "Ana %20 Ruiz"], ["o'brien+x@x.test", "Ünal, Ayşe"]] as const) {
      const { params } = personHref(email, name, "mail");
      // the router decodes a param once more as it reads it
      const read = { email: decodeURIComponent(params.email), name: decodeURIComponent(params.name) };
      expect(personOfParams(read)).toEqual({ email, name });
    }
  });
  it("a route that isn't one is none", () => {
    expect(personOfParams({})).toBeNull();
    expect(personOfParams({ email: "zz" })).toBeNull();
  });
});

describe("the router's folder", () => {
  it("holds screens only: expo-router bundles every file under app/, so a test there pulls vitest into the app", () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), "app");
    const strays: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const at = join(dir, e.name);
        if (e.isDirectory()) walk(at);
        else if (/\.(test|spec)\.[jt]sx?$/.test(e.name)) strays.push(at.slice(root.length + 1));
      }
    };
    walk(root);
    expect(strays).toEqual([]);
  });
});

describe("Search's way out (plan 431, Astra's code review)", () => {
  const search = readFileSync(join(APP, "mail", "search.tsx"), "utf8");
  it("Android's Back leaves the page rather than only folding its search bar (5)", () => {
    expect(search).toMatch(/disableBackButtonOverride: true/);
  });
});

describe("Ask's question field (plan 431)", () => {
  it("stays the same field across conversations, so New Question's focus lands on it and the keyboard comes up", () => {
    const ask = readFileSync(join(APP, "ask", "index.tsx"), "utf8");
    expect(ask).toMatch(/<Composer\s+conversation=\{followUpKey\(/);
    expect(ask).not.toMatch(/<Composer\s+key=/);
  });

  it("wraps both iPhone Ask states in Back and keeps a pending focus off a hidden field", () => {
    const ask = readFileSync(join(APP, "ask", "index.tsx"), "utf8");
    expect(ask).toContain('const page = gate?.kind === "open" ? <AskPage /> : <AskClosed');
    expect(ask).toContain('Platform.OS === "ios" ? <AskBack>{page}</AskBack> : page');
    expect(ask).toContain("if (focus === wanted.current || full || !shown) return;");
  });
});

describe("Ask as a chat (plan 438)", () => {
  const ask = readFileSync(join(APP, "ask", "index.tsx"), "utf8");
  it("has no big title on either page, so the chat starts under the bar (5)", () => {
    expect(ask).not.toMatch(/LargeBarTitle/);
  });
  it("puts the past questions in the bar, never in a ⋯ (Neon's review), and an X at its start that closes the conversation (owner)", () => {
    expect(ask).toMatch(/<HeaderActions actions=\{actions\} \/>/);
    // no initials (Settings) anywhere in Ask's bar (owner)
    expect(ask).not.toMatch(/<HeaderActions[^>]*\bsettings\b/);
    expect(ask).not.toMatch(/more=/);
    expect(ask).toMatch(/\{!empty && <HeaderClose onPress=\{close\} \/>\}/);
    expect(ask).toMatch(/const close = useCallback\(\(\) => \{\n\s+Keyboard\.dismiss\(\);\n\s+session\.reset\(\);/);
    // the Ask button tapped again closes it too, only with the chat in front
    expect(ask).toMatch(/navigation\.getParent\(\)\?\.addListener\("tabPress" as never, \(\) => \{\n\s+if \(!navigation\.isFocused\(\)\) return;\n\s+close\(\);/);
    // the X is New Question's way: one control, not two
    expect(ask).not.toMatch(/mobile\.ask\.new/);
  });
  it("makes the room under the last turn a row FlashList scrolls to, read from its committed layout, at once (Astra's code review, 1, 6 and 7)", () => {
    expect(ask).not.toMatch(/ListFooterComponent/);
    expect(ask).toMatch(/\[\.\.\.items, ROOM\]/);
    expect(ask).toMatch(/onCommitLayoutEffect=\{place\}/);
    expect(ask).not.toMatch(/onLayout=\{\(e\) => measure/);
    expect(ask).toMatch(/const offset = row\.y \+ \(index === 0 \? 0 : LEAD\);/);
    expect(ask).toMatch(/if \(offset > l\.getChildContainerDimensions\(\)\.height - page \+ 1\) return;/);
    // FlashList's own scroll to the row, at once, never a bare scroll to an offset: that raced FlashList's anchoring in a long
    // conversation reopened (the question left under the page, or a blank page); one at a time, checked again once done
    expect(ask).toMatch(/scrollToRow\(l, index, \{ viewOffset: index === 0 \? 0 : LEAD \}\);/);
    expect(ask).toMatch(/void l\.scrollToIndex\(\{ index, animated: false, \.\.\.at \}\)\.finally\(\(\) => \{\n\s+moving\.current = false;\n\s+resized\.current = Math\.abs\(l\.getChildContainerDimensions\(\)\.height - height\) > 1;\n\s+if \(endNext\.current\) endNow\.current\(\);\n\s+else placeNow\.current\(\);/);
    // the rows grown or shrunk under the scroll: FlashList may have stopped short while its own offset reads the place it
    // was sent to, so the question is sent once more (Astra's code review of the fix, 1)
    expect(ask).toMatch(/if \(!resized\.current && Math\.abs\(l\.getAbsoluteLastScrollOffset\(\) - l\.getFirstItemOffset\(\) - offset\) <= 1\) return;/);
    // the turns end in the room's row, never padding FlashList doesn't count: the way to the end keeps its gap (3)
    expect(ask).toMatch(/<View style=\{\{ height: room \+ CONTENT_END \}\} \/>/);
    expect(ask).toMatch(/contentContainerStyle=\{items\.length \? styles\.turns : styles\.content\}/);
    expect(ask).toMatch(/const END_GAP = 16;/);
    expect(ask).toMatch(/const CONTENT_END = 24;/);
    expect(ask).toMatch(/if \(!want \|\| page === 0 \|\| moving\.current\) return;/);
    expect(ask).not.toMatch(/scrollToOffset/);
    // a conversation just opened is measured after its first, estimated layout, its earlier rows as they come near: the
    // scroll follows its question until a drag takes the page, read from where the page stands (FlashList stops short of
    // rows measured on its way), the same place asked for a few times at most
    expect(ask).toMatch(/const tries = want\.at !== undefined && Math\.abs\(want\.at - offset\) <= 1 \? \(want\.tries \?\? 0\) \+ 1 : 0;\n\s+if \(tries >= PLACE_TRIES\) return;\n\s+pending\.current = \{ \.\.\.want, at: offset, tries \};/);
    expect(ask).toMatch(/onScrollBeginDrag=\{leave\}/);
  });

  it("streams without drawing the turns above again, and the niceties of both councils (plan 438)", () => {
    const ask = readFileSync(join(APP, "ask", "index.tsx"), "utf8");
    // rows draw only when theirs changed, their handlers read the session as they're tapped
    expect(ask).toMatch(/\}, \(was, now\) => was\.top === now\.top && sameItem\(was\.item, now\.item\)\);/);
    expect(ask).toMatch(/const Composer = memo\(/);
    expect(ask).not.toMatch(/onRetry=\{\(\) =>|onStop=\{\(\) =>/);
    expect(ask).toMatch(/canAsk\(session\.state\(\), question\)/);
    // the way to the end drops the pending scroll and goes at once; the follow-up's placeholder as soon as one's sent
    expect(ask).toMatch(/if \(l && items\.length\) scrollToRow\(l, items\.length - 1, \{ viewPosition: 1, viewOffset: END_GAP \}\);/);
    // a tap while a question's being brought up waits for that scroll, and wins over the question (Astra's code review of the fix, 2)
    expect(ask).toMatch(/const goToEnd = \(\) => \{\n\s+pending\.current = null;\n\s+setToEnd\(false\);\n[^\n]*\n\s+if \(moving\.current\) endNext\.current = true;\n\s+else toTheEnd\(\);/);
    // where the page is, kept in a ref as it scrolls: a scroll never draws the page again
    expect(ask).toMatch(/const onScroll = \(e: NativeSyntheticEvent<NativeScrollEvent>\) => void \(scrolled\.current = e\.nativeEvent\.contentOffset\.y\);/);
    expect(ask).toMatch(/onScrollEndDrag=\{scrollEnded\}\n\s+onMomentumScrollEnd=\{scrollEnded\}/);
    // a commit before the page has drawn the question just sent keeps it to bring up
    expect(ask).toMatch(/if \(want\.kind === "last" \|\| session\.state\(\)\.running\?\.requestId !== want\.id\) pending\.current = null;/);
    // plan 448: a task's question back isn't a first question either
    expect(ask).toMatch(/first=\{state\.turns\.length === 0 && !state\.running && !state\.choice\}/);
    expect(ask).toMatch(/if \(view\?\.state === "gone" \|\| tapping\.current\) return;/);
    // an answer's Copied is its own, never a recycled cell's; Stop stays a button after it's tapped (Astra's code review, 6 and 2)
    expect(ask).toMatch(/<Answer key=\{item\.turn\.id\} turn=\{item\.turn\}/);
    expect(ask).toMatch(/disabled=\{!running && !can\}/);
  });
});

describe("Ask's tasks on the page (Codex's code review of plan 448)", () => {
  const ask = readFileSync(join(APP, "ask", "index.tsx"), "utf8");
  const notice = readFileSync(join(APP, "..", "..", "ui", "held-send.tsx"), "utf8");
  it("9: a reminder Ask set is said once it can be seen: the app in front, no composer over the snack, one at a time", () => {
    expect(ask).toMatch(/const sayReminded = useMemo\(\(\) => noticeQueue\(presentNotice\), \[\]\);/);
    expect(ask).toMatch(/void sayReminded\(\{ text: said\.text, error: false, undo: said\.undo \}\);/);
    expect(notice).toMatch(/const inFront = \(\) => AppState\.currentState === "active" && !composer\.current\(\);/);
    expect(notice).toMatch(/const offComposer = composer\.subscribe\(\(\) => void \(composer\.current\(\) && \(left = true\)\)\);/);
  });
  it("11: the X empties the field, a choice's typed words before anything was saved too", () => {
    expect(ask).toMatch(/session\.reset\(\);\n\s+setVisit\(\(v\) => v \+ 1\);/);
  });
  it("12: while any choice is open, Return does what Send does", () => {
    expect(ask).toMatch(/submitBehavior=\{choice \? "submit" : "newline"\}\n\s+onSubmitEditing=\{choice \? send : undefined\}/);
  });
});
