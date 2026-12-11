import { pictureWidth, picturesIn, roomForPicture, textAndPictures, type SignaturePicture } from "@terno/client/signature-choice";
import { SIGNATURE_IMAGES_PER, type Signature, type SignatureFields } from "@terno/core";
import { t } from "@terno/i18n";
import { Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { AccessibilityInfo, Alert, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useClient } from "../../client-context";
import { pickSignaturePicture, PictureError } from "../../host/pick-picture";
import { useSignaturePictures } from "../../lib/signature-pictures";
import { useWatched, useWriting } from "../../lib/use-writing";
import { signatureEdit, type SignatureView } from "../../lib/writing-edit";
import { usePalette } from "../../theme";
import { FieldRow } from "../../ui/field-row";
import { Row, Section } from "../../ui/grouped";
import { Icon } from "../../ui/icon";
import { ripple } from "../../ui/kit";
import { useListEditor } from "../../ui/list-editor";
import { SaveStatusRows } from "../../ui/save-status";
import { SignatureImage } from "../../ui/signature-image";

/**
 * Settings → Signatures → a signature (plan 382 §4): its name and its text, saved as you type (the desktop's editor
 * writes plain lines the same way: `plainSignatureHtml`). Plan 385 §5: its pictures under the text, added from the photo
 * library (made ready on the phone, kept by the backend) and removed one by one; one with formatting, or pictures the
 * phone can't place (beside its text, linked), is shown, not edited, its pictures as thumbnails, and a new name keeps it
 * as it is. Delete after the system's confirm, with an Undo that brings it back where it was used.
 */
export default function SignaturePage() {
  const p = usePalette();
  const client = useClient();
  const lists = useWriting();
  const items = useWatched(lists.signatureCells.list);
  const status = useWatched(lists.signatureCells.status);
  const { id: param } = useLocalSearchParams<{ id?: string }>();
  const e = useListEditor<Signature, SignatureFields, SignatureView>({
    list: lists.signatures,
    items,
    param,
    prefix: "g_",
    ...signatureEdit,
  });
  const rich = e.stored !== null && textAndPictures(e.stored) === null && e.value.text === e.stored.text;
  const shown: SignaturePicture[] = rich ? picturesIn(e.stored!.html) : e.value.pictures;
  // read only while this page is open, let go with it
  const pictures = useSignaturePictures(shown.map((x) => x.hash));
  const [adding, setAdding] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const name = e.value.name || t("signatures.untitled");
  const say = (text: string) => {
    setProblem(text);
    AccessibilityInfo.announceForAccessibility(text);
  };

  /**
   * One picture from the photo library, under the text. Six different ones at most, checked before the picker opens and
   * again before it's kept (Astra's review 5); it goes into the value as it is when it's ready, and only while this page
   * is still the one that asked (3).
   */
  const addPicture = async () => {
    if (adding) return;
    const tooMany = t("signatures.picture.tooMany", { max: SIGNATURE_IMAGES_PER });
    if (!roomForPicture(e.now().pictures)) return say(tooMany);
    const apply = e.later();
    setAdding(true);
    setProblem(null);
    try {
      const ready = await pickSignaturePicture();
      if (!ready) return;
      if (!roomForPicture(e.now().pictures)) return say(tooMany);
      const kept = await client.call("signatures.putImage", { dataBase64: ready.base64 });
      pictures.seed(kept.hash, kept.mime, ready.base64);
      let room = true;
      apply((now) => {
        room = roomForPicture(now.pictures, kept.hash);
        return room ? { pictures: [...now.pictures, { hash: kept.hash, width: pictureWidth(ready.width) }] } : {};
      });
      if (!room) say(tooMany);
    } catch (error) {
      // its own words (too large, not a picture), or the backend's as they are (no room left for pictures)
      const said = error instanceof Error ? error.message : String(error);
      say(error instanceof PictureError || (error as { code?: string } | null)?.code ? said : [t("signatures.picture.failed"), said].filter(Boolean).join(" "));
    } finally {
      setAdding(false);
    }
  };
  const removePicture = (i: number) => {
    setProblem(null);
    e.change({ pictures: e.now().pictures.filter((_, j) => j !== i) });
  };

  const remove = () =>
    Alert.alert(t("signatures.deleteNamed", { name }), undefined, [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("signatures.delete"), style: "destructive", onPress: () => void e.remove(t("signatures.deleted", { name })) },
    ]);
  return (
    <>
      <Stack.Screen options={{ title: e.stored ? name : t("signatures.new") }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" contentContainerStyle={styles.page}>
        <Section title={t("signatures.name")}>
          <FieldRow first value={e.value.name} placeholder={t("signatures.namePlaceholder")} onChangeText={(v) => e.change({ name: v })} returnKeyType="done" accessibilityLabel={t("signatures.name")} />
        </Section>
        <Section title={t("signatures.body")} note={rich ? t("mobile.signatures.rich") : items?.length === 0 && !e.stored ? t("signatures.firstDefault") : undefined}>
          {rich ? (
            <Row first label={e.value.text} />
          ) : (
            <FieldRow first multiline value={e.value.text} placeholder={t("signatures.bodyPlaceholder")} onChangeText={(v) => e.change({ text: v })} accessibilityLabel={t("signatures.body")} style={styles.body} />
          )}
          {shown.length ? (
            <View style={styles.pictures}>
              <View style={[styles.hair, { backgroundColor: p.hair }]} />
              {shown.map((x, i) => (
                <View key={`${x.hash}-${i}`} style={styles.picture}>
                  <SignatureImage uri={pictures.uri(x.hash)} width={x.width} max={THUMB} label={t("mobile.signatures.picture", { n: i + 1 })} />
                  {rich ? null : (
                    <Pressable {...ripple(p)} accessibilityRole="button" accessibilityLabel={t("mobile.signatures.removePicture", { n: i + 1 })} hitSlop={10} onPress={() => removePicture(i)} style={[styles.remove, { backgroundColor: p.fill }]}>
                      <Icon name="close" size={11} color={p.ink} />
                    </Pressable>
                  )}
                </View>
              ))}
            </View>
          ) : null}
          {rich ? null : (
            <Row
              first={false}
              icon="photo"
              label={t("signatures.addPicture")}
              tone="accent"
              disabled={adding}
              lines={problem ? [{ text: problem, danger: true }] : adding ? [{ text: t("mobile.signatures.adding") }] : []}
              onPress={() => void addPicture()}
            />
          )}
        </Section>
        <Section>
          <SaveStatusRows status={status[e.id]} conflict={t("mobile.signatures.conflict")} retry={() => lists.signatures.retrySave(e.id)} keepMine={() => lists.signatures.keepMine(e.id)} loadTheirs={() => void e.loadTheirs()} discard={e.discard} />
        </Section>
        {e.stored && (
          <Section>
            <Row first label={t("signatures.delete")} tone="danger" onPress={remove} />
          </Section>
        )}
      </ScrollView>
    </>
  );
}

/** a thumbnail's widest */
const THUMB = 120;

const styles = StyleSheet.create({
  page: { paddingBottom: 40 },
  body: { minHeight: 120, textAlignVertical: "top" },
  pictures: { flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start", gap: 16, paddingHorizontal: 16, paddingVertical: 14 },
  hair: { position: "absolute", top: 0, left: 16, right: 0, height: StyleSheet.hairlineWidth },
  // the remove button sits on the thumbnail's corner, clear of it
  picture: { paddingTop: 8, paddingRight: 8 },
  remove: { position: "absolute", top: 0, right: 0, width: 22, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center" },
});
