import type { MessageDetail } from "@terno/core";
import { View, type LayoutChangeEvent } from "react-native";
import type { ListTab } from "../routes";
import { MessageHeader } from "./message-header";
import { Byline } from "./reader-byline";
import { Subject } from "./reader-subject";

/**
 * The top of the reader's page. A conversation of one message (`lead`) opens like its row, its sender over its subject
 * (plan 436); a newsletter's (`article`, plan 440) as an article, its serif title over its byline. Of several, the subject
 * alone leads and each message keeps its own header. The subject keeps one place in the tree in every look, so a subject
 * shown whole stays whole when a reply turns the page into a conversation (Codex's critique of plan 440, 10). `placed`:
 * where Ask's jump to the one message lands, its sender (plan 436, Codex's critique 5; plan 440, 9).
 */
export function ReaderTop({ subject, lead, article, placed, personTab, mine, inert, icon = false }: { subject: string; lead: MessageDetail | null; article: boolean; placed?: (y: number) => void; personTab: ListTab | null; mine: (email: string) => boolean; inert: boolean; icon?: boolean }) {
  const onLayout = placed ? (e: LayoutChangeEvent) => placed(e.nativeEvent.layout.y) : undefined;
  return (
    <>
      {lead && !article && (
        <View onLayout={onLayout}>
          <MessageHeader message={lead} open toggle={null} personTab={personTab} mine={mine} inert={inert} icon={icon} />
        </View>
      )}
      <Subject subject={subject} inert={inert} lead={lead !== null} serif={article && lead !== null} />
      {lead && article && (
        <View onLayout={onLayout}>
          <Byline message={lead} personTab={personTab} mine={mine} inert={inert} icon={icon} />
        </View>
      )}
    </>
  );
}
