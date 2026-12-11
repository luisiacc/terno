import { joinBytes, readAttachment } from "@terno/client/attachment-bytes";
import { dataUrl, resolveCidSources } from "@terno/client/cid";
import type { MessageDetail } from "@terno/core";
import { t } from "@terno/i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import { Linking, StyleSheet, Text, View, useColorScheme } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import { useClient } from "../client-context";
import { mailColors } from "../lib/mail-colors";
import { allowRemoteFor, useRemoteAllowed } from "../lib/remote-consent";
import type { ReaderEvent, ReaderLink } from "../lib/reader-protocol";
import { picturesCall, readerInjection, readerShell } from "../lib/reader-shell";
import { metrics, usePalette } from "../theme";
import { Pill } from "./kit";

/** the reader's type, as the native text beside it (17/24, the system face) */
const FONT = "17px/24px -apple-system, system-ui, sans-serif";
// (the package's class defaults its extra props to `undefined`, which leaves `WebViewProps & undefined`: none at all)
type NoProps = Record<never, never>;
const Web = WebView<NoProps>;
const yieldTo = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

type Ready = Extract<ReaderEvent, { kind: "ready" }>;

/**
 * Plan 377 §3: one message's HTML, in a WebView closed down to a picture of the mail: no script of the mail's own (the
 * shell's CSP), no navigation (every link comes back here), no file access, no windows, nothing remote until "Load
 * content" (plan 37) or the setting allows it, never in Spam on its own (plan 154). It is as tall as its mail and never
 * scrolls inside (the screen scrolls); its quoted history starts folded (plan 318). Its own pictures (cid:) come from
 * the engine (plan 351: they show on their own, unless it's in Spam).
 */
export function MailFrame({ message, spam, remoteImages, onLink }: { message: MessageDetail; spam: boolean; remoteImages: "ask" | "always"; onLink: (link: ReaderLink) => void }) {
  const p = usePalette();
  const client = useClient();
  const dark = useColorScheme() === "dark";
  const allowed = useRemoteAllowed(message.id, { remoteImages, spam });
  const [folded, setFolded] = useState(true);
  const [original, setOriginal] = useState(false);
  const [ready, setReady] = useState<Ready | null>(null);
  const [height, setHeight] = useState(0);
  const [inlineClicked, setInlineClicked] = useState(false);
  const web = useRef<WebView<NoProps>>(null);
  const html = message.bodyHtml ?? "";
  const colors = useMemo(() => mailColors(p, dark), [p, dark]);
  const shell = useMemo(() => readerShell(allowed, FONT), [allowed]);
  const injection = useMemo(() => readerInjection({ html, folded, appearance: "auto", dark, original, colors, font: FONT, gutter: metrics.gutter }), [html, folded, dark, original, colors]);
  // a change the page can't take in place (a looser CSP, the quote, the look) loads it again; its height stays meanwhile
  const load = `${allowed}|${folded}|${original}|${dark}|${message.id}`;
  const cidAllowed = message.isSent || !spam || inlineClicked;
  const cids = ready?.cids;

  useEffect(() => {
    if (!cids?.length || !cidAllowed) return;
    let live = true;
    const read = async (part: { assetId: string; filename: string; mime: string; size: number }) => joinBytes(await readAttachment(client, message.accountId, part));
    void resolveCidSources(cids, message.attachments, read, () => live, yieldTo).then((sources) => {
      if (live && sources) web.current?.injectJavaScript(picturesCall(sources.map((s) => (s ? dataUrl(s) : null))));
    });
    return () => {
      live = false;
    };
  }, [cids, cidAllowed, client, message.accountId, message.attachments]);

  const onMessage = (event: WebViewMessageEvent) => {
    let data: ReaderEvent;
    try {
      data = JSON.parse(event.nativeEvent.data) as ReaderEvent;
    } catch {
      return;
    }
    if (data.kind === "ready") setReady(data);
    else if (data.kind === "height" && Number.isFinite(data.height)) setHeight(Math.max(1, Math.round(data.height)));
    else if (data.kind === "link") onLink(data.link);
  };

  // Show original and Match theme only where there's a conversion to take back: in dark
  const looks = dark && (ready?.darkened === true || original);
  const controls = ready && ((ready.remote && !allowed) || ready.quote || looks || (ready.cids.length > 0 && !cidAllowed));
  return (
    <View>
      <Web
        key={load}
        ref={web}
        source={{ html: shell }}
        injectedJavaScriptBeforeContentLoaded={injection}
        onMessage={onMessage}
        // the shell is the only page: the mail never navigates it, nor opens another
        originWhitelist={["about:blank"]}
        onShouldStartLoadWithRequest={(r: { url: string }) => r.url === "about:blank"}
        setSupportMultipleWindows={false}
        javaScriptCanOpenWindowsAutomatically={false}
        allowFileAccess={false}
        allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={false}
        mixedContentMode="never"
        incognito
        cacheEnabled={false}
        dataDetectorTypes="none"
        allowsLinkPreview={false}
        scrollEnabled={false}
        bounces={false}
        overScrollMode="never"
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        textInteractionEnabled
        accessibilityLabel={t("reader.mailContent")}
        style={{ height: height || 1, backgroundColor: "transparent" }}
        containerStyle={styles.frame}
      />
      {controls ? (
        <View style={styles.controls}>
          {ready.remote && !allowed ? (
            <View style={styles.remote}>
              <Text style={[styles.note, { color: p.ink2 }]}>{t("reader.remote.blocked")}</Text>
              <Pill label={t("reader.remote.load")} onPress={() => allowRemoteFor(message.id)} />
            </View>
          ) : null}
          <View style={styles.pills}>
            {ready.cids.length > 0 && !cidAllowed ? <Pill label={t("attachments.loadInline")} onPress={() => setInlineClicked(true)} /> : null}
            {ready.quote ? <Pill label={folded ? t("reader.quote.show") : t("reader.quote.hide")} onPress={() => setFolded((f) => !f)} /> : null}
            {looks ? <Pill label={original ? t("reader.mail.matchTheme") : t("reader.mail.showOriginal")} onPress={() => setOriginal((o) => !o)} /> : null}
          </View>
        </View>
      ) : null}
    </View>
  );
}

/** A tapped web link opens outside, in the browser; only http(s) (the page hands nothing else, this checks again) */
export function openWebLink(href: string): void {
  if (/^https?:/i.test(href)) Linking.openURL(href).catch(() => {});
}

const styles = StyleSheet.create({
  frame: { marginHorizontal: -metrics.gutter, flexGrow: 0 },
  controls: { marginTop: 12, gap: 10 },
  remote: { gap: 8, alignItems: "flex-start" },
  note: { fontSize: 15, lineHeight: 20 },
  pills: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
});
