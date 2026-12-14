import { formatAddressList, type ThreadDetail } from "@terno/core";
import { t } from "@terno/i18n";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from "@terno/ui/components/dropdown-menu";
import { Copy, Ellipsis, Reply, Search, SquarePen, Users } from "@terno/ui/icons";
import { cn } from "@terno/ui/lib/utils";
import { isQuiet, uiFeedback } from "@terno/ui/lib/ui-feedback";
import { keyboardOpened } from "@terno/ui/lib/still-popup";
import { useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { composeLanding, type ComposeLanding } from "~/lib/compose";
import type { ThreadPerson } from "~/lib/thread-overview";
import { aiFeaturesOffered } from "~/lib/ai";
import { cardOf, cardWithin, openInPeople, prefetchCard, searchConversationsWith } from "~/lib/people";
import { iconsAllowedForThread } from "~/lib/sender-icons";
import { setApp, useApp } from "~/state/app";
import { PersonCardHead } from "./people/person-card";
import { SenderAvatar } from "./sender-avatar";
import { copyAddress, SenderItems, type MenuParts } from "./sender-menu-items";

const PARTS: PersonParts = { Item: DropdownMenuItem, Separator: DropdownMenuSeparator, Sub: DropdownMenuSub, SubTrigger: DropdownMenuSubTrigger, SubContent: DropdownMenuSubContent, RadioGroup: DropdownMenuRadioGroup, RadioItem: DropdownMenuRadioItem };

/** A menu's parts, a dropdown's or a right-click's */
export type PersonParts = MenuParts & { Separator: ComponentType };

/**
 * What's done about one person (plan 180), wherever a menu offers it: their chip's menu, and (plan 194) the ⋯ of a
 * message they wrote, the way to them once a one-to-one conversation shows no chip. `compose` opens a draft and hands it
 * focus (each menu keeps its own way of giving focus back when that's refused).
 */
export function PersonItems({ person, detail, offerReplyOnly, compose, parts }: { person: ThreadPerson; detail: ThreadDetail; offerReplyOnly: boolean; compose: (open: () => Promise<ComposeLanding>) => void; parts: PersonParts }) {
  const { Item, Separator, Sub, SubTrigger, SubContent } = parts;
  const categories = useApp((s) => s.categories);
  const peopleOn = useApp(aiFeaturesOffered);
  const filedIn = categories.filter((c) => detail.thread.categoryIds.includes(c.id));
  const address = { name: person.name === person.email ? "" : person.name, email: person.email };
  return (
    <>
      <Item data-testid="person-new-message" onClick={() => compose(() => composeLanding("new", null, 0, () => ({ toText: formatAddressList([address]) }), detail.thread.accountId))}>
        <SquarePen />
        <span className="min-w-0 flex-1 truncate">{t("people.newMessage", { name: person.short })}</span>
      </Item>
      {offerReplyOnly && (
        <Item
          data-testid="person-reply-only"
          // their newest message is what it answers; someone only written to: the reply's usual one
          onClick={() => compose(() => composeLanding("reply", detail.thread.id, 0, undefined, undefined, { only: address, ...(person.lastSent ? { sourceId: person.lastSent.id } : {}) }))}
        >
          <Reply />
          <span className="min-w-0 flex-1 truncate">{t("people.replyOnly", { name: person.short })}</span>
        </Item>
      )}
      <Separator />
      {/* plan 140: an address is mail they sent or were sent, everywhere (plan 64) */}
      <Item data-testid="person-conversations" onClick={() => searchConversationsWith(person.email)}>
        <Search />
        <span className="min-w-0 flex-1 truncate">{t("people.conversations", { name: person.short })}</span>
      </Item>
      {/* plan 281: their page in People, where AI features are offered */}
      {peopleOn && (
        <Item data-testid="person-open-people" onClick={() => openInPeople(person.email)}>
          <Users />
          <span className="min-w-0 flex-1 truncate">{t("people.openIn")}</span>
        </Item>
      )}
      <Item data-testid="person-copy" onClick={() => copyAddress(person.email)}>
        <Copy />
        <span className="min-w-0 flex-1 truncate">{t("threadMenu.copyAddress")}</span>
      </Item>
      {/* about mail from them: only someone who wrote here; folded under More (owner, after the QA panel: the card above
          is what the menu is for) */}
      {person.wrote && (
        <>
          <Separator />
          <Sub>
            <SubTrigger data-testid="person-more">
              <Ellipsis />
              <span className="min-w-0 flex-1 truncate">{t("people.moreActions")}</span>
            </SubTrigger>
            <SubContent className="w-max max-w-96 min-w-60" data-testid="person-more-menu">
              <SenderItems sender={{ email: person.email, name: person.name }} accountId={detail.thread.accountId} categories={categories} filedIn={filedIn} parts={parts} />
            </SubContent>
          </Sub>
        </>
      )}
    </>
  );
}

/** Who a menu is about, above its words: their face, their name, their address (the chip's menu, a message's ⋯) */
export function PersonWho({ person, thread }: { person: ThreadPerson; thread: ThreadDetail["thread"] }) {
  return (
    <div className="flex items-center gap-2.5 px-2 pt-1.5 pb-2" data-testid="person-menu-who">
      <SenderAvatar name={person.name} email={person.email} person icon={iconsAllowedForThread(thread)} className="size-8 text-xs" />
      <div className="min-w-0">
        <p className="truncate text-base font-semibold">{person.name}</p>
        {person.name !== person.email && <p data-testid="person-menu-address" className="truncate text-xs text-muted-foreground select-text">{person.email}</p>}
      </div>
    </div>
  );
}

/** plan 281: how long a pointer rests on a chip before its card is read */
const HOVER_INTENT_MS = 120;

/** The person's full name and address as one line: what their chip stands for. */
export const fullName = (p: ThreadPerson) => (p.name === p.email ? p.email : `${p.name} <${p.email}>`);

/**
 * Plan 180: a person's menu, on their chip under the subject: write to them, reply to them alone, their conversations, what's
 * done with their mail, their address. A click, Enter, Space or ↓ opens it under the chip; so do a right-click (only this
 * menu, not the conversation's around it) and ⇧F10 (`data-context-menu`, plan 106).
 */
export function PersonMenu({ person, detail, offerReplyOnly, className, children }: { person: ThreadPerson; detail: ThreadDetail; offerReplyOnly: boolean; className?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  /** plan 460: the keyboard opened it (⇧F10 on the chip, Enter or ↓): there at once and gone at once */
  const [still, setStill] = useState(false);
  // plan 281: the card as it was when the menu opened: nothing is inserted into an open menu (keys never move under focus)
  const [card, setCard] = useState<ReturnType<typeof cardOf>>(null);
  const peopleOn = useApp(aiFeaturesOffered);
  const asked = useRef(0);
  const intent = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(intent.current), []);
  const trigger = useRef<HTMLButtonElement>(null);
  // an item that opens a draft hands focus to it: the closing menu gives none back (message-menu's useRespond)
  const handedOff = useRef(false);
  // shortcuts wait while a menu is open; a menu that goes while open (a new message takes the reader) never leaves them waiting
  const shown = useRef(false);
  useEffect(() => () => {
    // (an open still waiting for its card opens nothing once the chip has gone)
    asked.current++;
    if (shown.current) setApp({ menuOpen: false });
  }, []);
  const show = (next: boolean) => {
    if (next) handedOff.current = false;
    shown.current = next;
    setOpen(next);
    setApp({ menuOpen: next });
  };
  // `pointer`: opened by a right-click, heard when it opens (plan 444; after its card, if it waits for one)
  const change = (next: boolean, pointer = false) => {
    asked.current++;
    const opened = () => {
      if (pointer) uiFeedback("menu");
      show(true);
    };
    if (!next) return show(false);
    if (!peopleOn) {
      setCard(null);
      return opened();
    }
    const threadId = detail.thread.id;
    const ready = cardOf(person.email, threadId);
    if (ready) {
      setCard(ready);
      return opened();
    }
    // (asked on the click alone: a moment's wait for it, then the menu either way, while the chip is still there)
    const mine = asked.current;
    void cardWithin(person.email, threadId).then((page) => {
      if (mine !== asked.current || !trigger.current?.isConnected) return;
      setCard(page);
      opened();
    });
  };
  // refused or failed: focus comes back to the chip while it's still here
  const compose = (open: () => Promise<ComposeLanding>) => {
    handedOff.current = true;
    void open().then((landing) => {
      if (landing.kind !== "none") return;
      handedOff.current = false;
      if (document.activeElement === document.body && trigger.current?.isConnected) trigger.current.focus();
    });
  };
  return (
    <DropdownMenu
      open={open}
      onOpenChange={(next, details) => {
        // plan 460: Enter, Space or ↓ on the chip
        if (next) setStill(keyboardOpened(details.event));
        change(next);
      }}
    >
      <DropdownMenuTrigger
        ref={trigger}
        data-testid="thread-person"
        data-context-menu
        title={fullName(person)}
        // (a pointer that rests on the chip, not one crossing a row of them; focus asks at once)
        onPointerEnter={() => {
          if (!peopleOn) return;
          clearTimeout(intent.current);
          intent.current = setTimeout(() => void prefetchCard(person.email, detail.thread.id), HOVER_INTENT_MS);
        }}
        onPointerLeave={() => clearTimeout(intent.current)}
        onFocus={() => peopleOn && void prefetchCard(person.email, detail.thread.id)}
        className={cn("group/person flex max-w-full min-w-0 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring", className)}
        onContextMenu={(e) => {
          // this menu, not the conversation's (MessageMenu's trigger is around the header) nor the system's
          e.preventDefault();
          e.stopPropagation();
          setStill(keyboardOpened(e.nativeEvent));
          change(true, !isQuiet(e.nativeEvent));
        }}
      >
        {children}
      </DropdownMenuTrigger>
      {/* as wide as what it says, not as the chip (a first name is narrower than "Conversations with …") */}
      {/* plan 281: with their card, as wide as its lines need (a subject is longer than an action's words) */}
      <DropdownMenuContent still={still} className={cn("w-auto min-w-56", peopleOn && card ? "max-w-96" : "max-w-80")} data-testid="person-menu" aria-label={fullName(person)} finalFocus={() => !handedOff.current}>
        {/* plan 281: who, as the person's page and People's rows show them: their face, then the name above the menu's words */}
        <PersonWho person={person} thread={detail.thread} />
        {peopleOn && card && <PersonCardHead page={card} threadId={detail.thread.id} />}
        <DropdownMenuSeparator />
        <PersonItems person={person} detail={detail} offerReplyOnly={offerReplyOnly} compose={compose} parts={PARTS} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
