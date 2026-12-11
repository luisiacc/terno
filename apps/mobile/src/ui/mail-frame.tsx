import { joinBytes, readAttachment } from "@terno/client/attachment-bytes";
import { dataUrl, resolveCidSources } from "@terno/client/cid";
import type { MessageDetail } from "@terno/core";
import { t } from "@terno/i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import { Linking, Modal, Platform, Pressable, StyleSheet, Text, View, useColorScheme } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import { useClient } from "../client-context";
import { mailColors } from "../lib/mail-colors";
import { allowRemoteFor, useRemoteAllowed } from "../lib/remote-consent";
import type { ReaderConfig, ReaderEvent, ReaderLink } from "../lib/reader-protocol";
import { allowsLoad, pageKey, picturesCall, readerInjection, readerShell } from "../lib/reader-shell";
import { metrics, usePalette } from "../theme";
import { Pill, ripple } from "./kit";
import { ModalPage } from "./modal-page";
import { useReduceMotion } from "./reduce-motion";

/** the reader's type, as the native text beside it (17/24, the system face) */
const FONT = "17px/24px -apple-system, system-ui, sans-serif";
/**
 * how tall a frame is before its page measures itself: a line of its text, so the conversation under it moves less as
 * it does (plan 400, Astra's review, 13); its height then jumps to the page's, never animated (newsletters are huge)
 */
const LINE = 24;
// (the package's class defaults its extra props to `undefined`, which leaves `WebViewProps & undefined`: none at all)
type NoProps = Record<never, never>;
const Web = WebView<NoProps>;
const yieldTo = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
/** a page the system took away this often is shown as its text instead */
const MAX_CRASHES = 2;

type Ready = Extract<ReaderEvent, { kind: "ready" }>;

export interface MailFrameProps {
  message: MessageDetail;
  /** the conversation holds spam (`inSpam || hasSpam`, the desktop's): nothing loads on its own */
  spam: boolean;
  remoteImages: "ask" | "always";
  /** the setting's "HTML mail": Match theme, or Always paper */
  appearance: "auto" | "paper";
  onLink: (link: ReaderLink) => void;
}

/**
 * Plan 397 §3: one message's HTML, in a WebView closed down to a picture of the mail: no script of the mail's own (the
 * shell's CSP), no navigation (every one refused, a tapped link handed here), no file access, no windows, no cookies
 * kept, nothing remote until "Load content" (plan 37) or the setting allows it, never in Spam on its own (plan 154). It
 * is as tall as its mail and never scrolls inside (the screen scrolls); what can't be seen that way (past the height
 * cap, a box of its own that scrolls) opens whole in the full view. Its quoted history starts folded (plan 318); its own
 * pictures (cid:) come from the engine (plan 351: they show on their own, unless it's in Spam).
 */
export function MailFrame({ message, spam, remoteImages, appearance, onLink }: MailFrameProps) {
  const p = usePalette();
  const client = useClient();
  const dark = useColorScheme() === "dark";
  const allowed = useRemoteAllowed(message.id, { remoteImages, spam });
  const [folded, setFolded] = useState(true);
  const [original, setOriginal] = useState(false);
  const [inlineClicked, setInlineClicked] = useState(false);
  const [crashes, setCrashes] = useState(0);
  const [full, setFull] = useState(false);
  // what the current page said: a page's word counts only for that page (Astra's step 3 review, 9)
  const [ready, setReady] = useState<(Ready & { key: string }) | null>(null);
  const [height, setHeight] = useState(0);
  const [clipped, setClipped] = useState(false);
  const web = useRef<WebView<NoProps>>(null);
  const html = message.bodyHtml ?? "";
  const cidAllowed = message.isSent || !spam || inlineClicked;
  const key = useMemo(() => pageKey({ messageId: message.id, html, remote: allowed, inline: cidAllowed, folded, original, dark, appearance, crashes }), [message.id, html, allowed, cidAllowed, folded, original, dark, appearance, crashes]);
  const colors = useMemo(() => mailColors(p, dark), [p, dark]);
  const config = useMemo((): ReaderConfig => ({ html, folded, appearance, dark, original, colors, font: FONT, gutter: metrics.gutter, full: false }), [html, folded, appearance, dark, original, colors]);
  const current = ready?.key === key ? ready : null;
  const cids = current?.cids;

  useEffect(() => {
    if (!cids?.length || !cidAllowed) return;
    // the page that asked: a newer one (the quote, the look) asks again for itself
    const target = web.current;
    let live = true;
    const read = async (part: { assetId: string; filename: string; mime: string; size: number }) => joinBytes(await readAttachment(client, message.accountId, part));
    void resolveCidSources(cids, message.attachments, read, () => live, yieldTo).then((sources) => {
      if (live && sources && web.current === target) target?.injectJavaScript(picturesCall(sources.map((s) => (s ? dataUrl(s) : null))));
    });
    return () => {
      live = false;
    };
  }, [cids, cidAllowed, client, message.accountId, message.attachments]);

  const onEvent = (data: ReaderEvent) => {
    if (data.kind === "ready") setReady({ ...data, key });
    else if (data.kind === "height" && Number.isFinite(data.height)) {
      setHeight(Math.max(1, Math.round(data.height)));
      setClipped(data.clipped === true);
    } else if (data.kind === "link") onLink(data.link);
  };

  // the system took the page away (memory, in the background): another, or its words after that
  if (crashes > MAX_CRASHES) {
    return (
      <Text selectable style={[styles.fallback, { color: p.inkRead }]}>
        {(message.bodyText ?? message.snippet).trim()}
      </Text>
    );
  }
  // the controls follow the last page's word, so they don't blink while a new one loads
  const said = current ?? ready;
  // Show original and Match theme only where there's a conversion to take back: in dark
  const looks = dark && appearance === "auto" && (said?.darkened === true || original);
  const blockedRemote = said?.remote === true && !allowed;
  const blockedInline = (said?.cids.length ?? 0) > 0 && !cidAllowed;
  return (
    <View>
      <MailWeb
        key={key}
        ref={web}
        allowed={allowed}
        config={config}
        full={false}
        onEvent={onEvent}
        onGone={() => setCrashes((c) => c + 1)}
        style={{ height: height || LINE }}
      />
      {said && (blockedRemote || said.quote || looks || blockedInline || clipped) ? (
        <View style={styles.controls}>
          {blockedRemote ? (
            <View style={styles.remote}>
              <Text style={[styles.note, { color: p.ink2 }]}>{t("reader.remote.blocked")}</Text>
              <Pill label={t("reader.remote.load")} onPress={() => allowRemoteFor(message.id)} />
            </View>
          ) : null}
          <View style={styles.pills}>
            {clipped ? <Pill label={t("reader.full.show")} onPress={() => setFull(true)} /> : null}
            {blockedInline ? <Pill label={t("attachments.loadInline")} onPress={() => setInlineClicked(true)} /> : null}
            {said.quote ? <Pill label={folded ? t("reader.quote.show") : t("reader.quote.hide")} expanded={!folded} onPress={() => setFolded((f) => !f)} /> : null}
            {looks ? <Pill label={original ? t("reader.mail.matchTheme") : t("reader.mail.showOriginal")} onPress={() => setOriginal((o) => !o)} /> : null}
          </View>
        </View>
      ) : null}
      {full && <FullMessage allowed={allowed} config={{ ...config, folded: false, full: true }} onLink={onLink} onClose={() => setFull(false)} />}
    </View>
  );
}

/**
 * One page of mail: the shell, the page's script put in before it, every load but the shell's refused (the package's
 * own whitelist would hand a refused URL to the system: `["*"]` gives every one to `allowsLoad`), no new windows. No
 * cookies kept: iOS gives the page its own store that's never written (`incognito`); Android's `incognito` would clear
 * the app's shared cookie jar, so there third-party cookies are refused (Astra's step 3 review, 3).
 */
function MailWeb({ ref, allowed, config, full, onEvent, onGone, style }: { ref?: React.Ref<WebView<NoProps>>; allowed: boolean; config: ReaderConfig; full: boolean; onEvent: (e: ReaderEvent) => void; onGone?: () => void; style: object }) {
  const shell = useMemo(() => readerShell(allowed, FONT, full), [allowed, full]);
  const injection = useMemo(() => readerInjection(config), [config]);
  const onMessage = (event: WebViewMessageEvent) => {
    try {
      onEvent(JSON.parse(event.nativeEvent.data) as ReaderEvent);
    } catch {
      // (not the page's)
    }
  };
  return (
    <Web
      ref={ref}
      source={{ html: shell, baseUrl: "about:blank" }}
      injectedJavaScriptBeforeContentLoaded={injection}
      onMessage={onMessage}
      originWhitelist={["*"]}
      onShouldStartLoadWithRequest={(r: { url: string }) => allowsLoad(r.url)}
      onOpenWindow={() => {}}
      setSupportMultipleWindows={false}
      javaScriptCanOpenWindowsAutomatically={false}
      allowFileAccess={false}
      allowFileAccessFromFileURLs={false}
      allowUniversalAccessFromFileURLs={false}
      mixedContentMode="never"
      incognito={Platform.OS === "ios"}
      thirdPartyCookiesEnabled={false}
      sharedCookiesEnabled={false}
      domStorageEnabled={false}
      cacheEnabled={false}
      dataDetectorTypes="none"
      allowsLinkPreview={false}
      scrollEnabled={full}
      bounces={full}
      overScrollMode={full ? "always" : "never"}
      showsVerticalScrollIndicator={full}
      showsHorizontalScrollIndicator={false}
      textInteractionEnabled
      onContentProcessDidTerminate={onGone}
      onRenderProcessGone={onGone}
      accessibilityLabel={t("reader.mailContent")}
      style={[style, { backgroundColor: "transparent" }]}
      containerStyle={full ? styles.fullFrame : styles.frame}
    />
  );
}

/** The whole mail in a sheet of its own, scrolling: what the conversation's frame cuts (the desktop's full view) */
function FullMessage({ allowed, config, onLink, onClose }: { allowed: boolean; config: ReaderConfig; onLink: (link: ReaderLink) => void; onClose: () => void }) {
  const p = usePalette();
  const { bottom } = useSafeAreaInsets();
  const [crashes, setCrashes] = useState(0);
  const reduced = useReduceMotion();
  return (
    <Modal visible presentationStyle="pageSheet" animationType={reduced ? "none" : "slide"} allowSwipeDismissal onRequestClose={onClose}>
      <ModalPage>
        <View style={[styles.sheetBar, { borderBottomColor: p.hair }]}>
          <Text accessibilityRole="header" style={[styles.sheetTitle, { color: p.ink }]}>
            {t("reader.full.title")}
          </Text>
          <Pressable {...ripple(p)} accessibilityRole="button" hitSlop={10} onPress={onClose}>
            <Text style={[styles.done, { color: p.accent }]}>{t("reader.find.done")}</Text>
          </Pressable>
        </View>
        <MailWeb key={crashes} allowed={allowed} config={config} full onEvent={(e) => e.kind === "link" && onLink(e.link)} onGone={() => setCrashes((c) => c + 1)} style={{ flex: 1, marginBottom: Platform.OS === "ios" ? bottom : 0 }} />
      </ModalPage>
    </Modal>
  );
}

/** A tapped web link opens outside, in the browser; only http(s) (the page hands nothing else, this checks again) */
export function openWebLink(href: string): void {
  if (/^https?:/i.test(href)) Linking.openURL(href).catch(() => {});
}

const styles = StyleSheet.create({
  frame: { marginHorizontal: -metrics.gutter, flexGrow: 0 },
  fullFrame: { flex: 1 },
  controls: { marginTop: 12, gap: 10 },
  remote: { gap: 8, alignItems: "flex-start" },
  note: { fontSize: 15, lineHeight: 20 },
  pills: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  fallback: { fontSize: 17, lineHeight: 24 },
  sheetBar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: metrics.gutter, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth },
  sheetTitle: { fontSize: 17, fontWeight: "600" },
  done: { fontSize: 17, fontWeight: "600" },
});
