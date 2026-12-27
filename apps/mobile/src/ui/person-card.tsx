import { initials, listDate } from "@terno/client/format";
import { itemParts, itemWhen } from "@terno/client/people";
import type { ListPlace } from "@terno/client/thread-actions";
import { personItemId, personItemThread, type MessageDetail, type PeopleFilter, type PersonPage, type ThreadSummary } from "@terno/core";
import { t } from "@terno/i18n";
import { useRouter, type Href } from "expo-router";
import { createContext, useContext, type ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { useClient } from "../client-context";
import { aiFeaturesOffered } from "@terno/client/ai-offer";
import { useBoot } from "../lib/boot";
import { aiOffer } from "../lib/offer";
import { composer } from "../lib/composer";
import { copyText } from "../lib/copy";
import { haptic } from "../lib/haptics";
import { useSpace } from "../lib/space";
import { useRpc } from "../lib/use-rpc";
import { personHref, readerHref, type ListTab } from "../routes";
import { metrics, usePalette } from "../theme";
import { useMenuSheetClose } from "./action-sheet";
import { Avatar, colorOf } from "./avatar";
import { CardRecipients, deliveredOf, type Delivered } from "./card-recipients";
import { ripple, showsPressed } from "./kit";
import { useOwnedMenu } from "./menu-store";
import { snack } from "./snack-store";
import { type } from "./type";

/** what's open between you, at most (their page has the rest, as the desktop's card) */
export const CARD_OPEN = 2;
/** their conversations, at most, never the one open */
export const CARD_CONVERSATIONS = 3;

/** where the card's conversations open from: every place, as their page's (`screens/person.tsx`) */
const PEOPLE_PLACE: ListPlace = { view: "all", query: "", folder: null, categoryId: null, reviewCategoryId: null };

/** what the card shows of a person's page: the open items, the conversations other than `except`, the summary's one */
export function cardParts(page: PersonPage, except: number | null, now: number) {
  const open = page.items.filter((i) => !itemWhen(i, now).later);
  const conversations = page.conversations.filter((c) => c.id !== except).slice(0, CARD_CONVERSATIONS);
  // the stored summary is of the newest conversation other than the open one: said under that one alone
  const summaryOf = page.lastSummary && page.lastSummaryOf === conversations[0]?.id ? page.lastSummaryOf : null;
  return { open: open.slice(0, CARD_OPEN), more: Math.max(0, open.length - CARD_OPEN), conversations, summaryOf };
}

/**
 * Plan 436 (Astra's code review, 7): who owns the cards opened inside it (the reader's conversation), so the card closes
 * when the conversation goes, never when a sender's header moves (a reply arriving takes the one message off the top).
 */
export const PersonMenuOwner = createContext<ReturnType<typeof useOwnedMenu> | null>(null);

/**
 * Plan 422: a message's sender, held (or their face pressed): their card in the menu sheet, the desktop's chip menu, never
 * a push; New message (from the account it came to) and, where People is offered, Open in People under it, each once the
 * sheet has gone. Without People (AI not offered: the backend has no page for anyone) the card is who they are alone and
 * reads nothing (Astra's review, 1). None for your own messages (`mine`: the conversation's identities, aliases you send
 * as among them; a message sent from here), nor where nothing opens (`tab` null: a preview). The sheet closes if the
 * message goes (in the reader, its conversation: `PersonMenuOwner`); what it keeps of the message is its address, name, account and conversation (Astra's review, 6), and who it went to (plan 577: To,
 * Cc and the account it came to, drawn under who they are: `deliveredOf`).
 */
export function usePersonMenu(message: Pick<MessageDetail, "id" | "threadId" | "accountId" | "isSent" | "from" | "to" | "cc">, tab: ListTab | null, mine: (email: string) => boolean): ((felt?: unknown) => void) | undefined {
  const client = useClient();
  const boot = useBoot();
  const { ids, people } = useSpace();
  const router = useRouter();
  const own = useOwnedMenu(message.id);
  const openMenu = useContext(PersonMenuOwner) ?? own;
  const { email, name: given } = message.from;
  const { accountId, threadId } = message;
  if (!tab || !email || message.isSent || mine(email)) return undefined;
  const name = given || email;
  const accounts = boot?.accounts ?? [];
  const offered = !!boot && aiFeaturesOffered(aiOffer(boot));
  // read here, never inside the opener: its closure keeps what it names, and the message's body isn't for the menu to hold
  // (Codex's code review, 3)
  const delivered = deliveredOf({ accountId, to: message.to, cc: message.cc }, accounts);
  // a long press is felt; a plain tap (`felt` false: plan 436, Neon's critique, 2) isn't, as iOS's own menus
  return (felt?: unknown) => {
    if (felt !== false) haptic.held();
    openMenu(
      [
        { key: "write", label: t("people.newMessage", { name }), icon: "compose", after: true, onPress: () => void composer.open(client, { kind: "new", accountId, to: email }, accounts, ids) },
        // plan 436 (Codex's critique, 8): the address copies from the card too, so a sender with no name (whose address is
        // the card's way in) can still copy it; the card has gone by then, so a failure is a snack (Astra's code review, 12)
        { key: "copy", label: t("people.copyAddress"), icon: "copy", after: true, onPress: () => void copyText(email, snack.error) },
        ...(offered ? [{ key: "page", label: t("people.openIn"), icon: "person" as const, after: true, onPress: () => router.push(personHref(email, given, tab)) }] : []),
      ],
      undefined,
      <PersonCard email={email} name={given} filter={people} except={threadId} tab={tab} reads={offered} delivered={delivered} />,
    );
  };
}

/**
 * Plan 422: a person, in the head of the menu sheet a sender's long press opens (the desktop's chip menu card, plan 281):
 * who they are, what's open between you (each opening its conversation; more opens their page), and your last
 * conversations (each its subject and day; the newest its stored summary's first sentence, the others their newest words). Read while
 * it's shown, in People's scope (`filter`), and never the conversation open (`except`). A press closes the sheet first.
 */
export function PersonCard({ email, name, filter, except, tab, reads = true, delivered }: { email: string; name: string; filter: PeopleFilter; except: number | null; tab: ListTab; reads?: boolean; /** plan 577: who the message went to */ delivered?: Delivered }) {
  const p = usePalette();
  const router = useRouter();
  const closeThen = useMenuSheetClose();
  // one more than shown: the open conversation may be among them
  const { data, error } = useRpc("people.person", !reads ? null : { email, conversations: CARD_CONVERSATIONS + 1, ...(except !== null ? { except } : {}), filter }, ["todayChanged", "changed", "personRules"]);
  const shown = data?.name || name || email;
  const go = (href: Href) => closeThen(() => router.push(href));
  // the conversation open already: the card closes onto it, never a second reader over it (Codex's critique, 10)
  const open = (id: number) => (id === except ? closeThen(() => {}) : go(readerHref(tab, String(id), PEOPLE_PLACE) as Href));
  const parts = data ? cardParts(data, except, Date.now()) : null;
  return (
    <View style={styles.card}>
      <View style={styles.who}>
        <Avatar initials={initials(shown)} color={colorOf(email || shown)} size={44} />
        <View style={styles.words}>
          {/* an address alone is the heading, and selectable there (Astra's review, 4) */}
          <Text accessibilityRole="header" selectable={shown === email} numberOfLines={1} style={[type.headline, { color: p.ink }]}>
            {shown}
          </Text>
          {shown !== email && (
            <Text selectable numberOfLines={1} style={[type.subhead, { color: p.ink2 }]}>
              {email}
            </Text>
          )}
        </View>
      </View>
      {delivered && <CardRecipients {...delivered} />}
      {reads && data === undefined && !error && (
        <View style={styles.wait}>
          <ActivityIndicator accessibilityLabel={t("mobile.loading")} />
        </View>
      )}
      {/* what's shown stays when a refresh fails; it says so (the page's rule) */}
      {error && <Text style={[type.subhead, styles.line, { color: p.danger }]}>{t("people.pageFailed")}</Text>}
      {parts && parts.open.length > 0 && (
        <>
          <Heading text={t("people.between")} />
          {parts.open.map((item) => {
            const words = itemParts(item);
            const when = itemWhen(item, Date.now());
            return (
              <Row key={personItemId(item)} label={[words.label, words.text, when.text].filter(Boolean).join(", ")} onPress={() => open(personItemThread(item).id)}>
                <Text numberOfLines={2} style={[type.callout, { color: p.sentence }]}>
                  <Text style={[styles.kind, { color: p.ink }]}>{words.label}</Text> · {words.text}
                </Text>
                {when.text ? <Text style={[type.footnote, { color: when.late ? p.danger : p.ink2 }]}>{when.text}</Text> : null}
              </Row>
            );
          })}
          {parts.more > 0 && (
            <Row label={t("people.moreInPeople", { count: parts.more })} onPress={() => go(personHref(email, shown, tab) as Href)}>
              <Text style={[type.callout, { color: p.ink2 }]}>{t("people.moreInPeople", { count: parts.more })}</Text>
            </Row>
          )}
        </>
      )}
      {parts && parts.conversations.length > 0 && (
        <>
          <Heading text={t("people.recent")} />
          {parts.conversations.map((c) => (
            <Conversation key={c.id} thread={c} summary={c.id === parts.summaryOf ? (data!.lastSummary ?? null) : null} onPress={() => open(c.id)} />
          ))}
        </>
      )}
      <View style={[styles.hair, { backgroundColor: p.hair }]} />
    </View>
  );
}

/**
 * One conversation: its subject and day, then the stored summary's first sentence where the page has one (the newest), else
 * its newest words. Never who wrote last: a summary's sender is the newest one received, not a reply you sent (Codex's
 * critique, 8).
 */
function Conversation({ thread, summary, onPress }: { thread: ThreadSummary; summary: string | null; onPress: () => void }) {
  const p = usePalette();
  const subject = thread.subject || t("common.noSubject");
  const date = listDate(thread.lastDate);
  // one run of words: a summary or a snippet may hold line breaks (a letter's "Dear Luis,")
  const line = (summary ?? thread.snippet).replace(/\s+/g, " ").trim();
  return (
    <Row label={[subject, date, line].filter(Boolean).join(", ")} onPress={onPress}>
      <View style={styles.l1}>
        <Text numberOfLines={1} style={[type.callout, styles.subject, { color: p.ink }]}>
          {subject}
        </Text>
        <Text style={[type.footnote, { color: p.ink2 }]}>{date}</Text>
      </View>
      {line ? (
        <Text numberOfLines={summary ? 2 : 1} style={[type.footnote, { color: p.ink2 }]}>
          {line}
        </Text>
      ) : null}
    </Row>
  );
}

function Heading({ text }: { text: string }) {
  const p = usePalette();
  return (
    <Text accessibilityRole="header" style={[type.footnote, styles.heading, { color: p.ink2 }]}>
      {text}
    </Text>
  );
}

function Row({ label, onPress, children }: { label: string; onPress: () => void; children: ReactNode }) {
  const p = usePalette();
  return (
    <Pressable {...ripple(p)} accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [styles.row, showsPressed(pressed) && { backgroundColor: p.fill }]}>
      {children}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { paddingBottom: 4 },
  who: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: metrics.gutter, paddingTop: 4, paddingBottom: 10 },
  words: { flex: 1, minWidth: 0 },
  wait: { height: 56, justifyContent: "center" },
  line: { paddingHorizontal: metrics.gutter, paddingVertical: 10 },
  heading: { paddingHorizontal: metrics.gutter, paddingTop: 12, paddingBottom: 4, textTransform: "uppercase" },
  row: { paddingHorizontal: metrics.gutter, paddingVertical: 9, gap: 2, minHeight: 44, justifyContent: "center" },
  kind: { fontWeight: "500" },
  l1: { flexDirection: "row", alignItems: "baseline", gap: 12 },
  subject: { flex: 1, minWidth: 0, fontWeight: "500" },
  hair: { height: StyleSheet.hairlineWidth, marginTop: 8, marginHorizontal: metrics.gutter },
});
