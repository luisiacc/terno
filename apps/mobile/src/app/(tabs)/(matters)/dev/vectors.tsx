import { t } from "@terno/i18n";
import { checkInWords, checkSharedRequests, sharedRequestVectors, VECTORS_ZONE, wallFieldsIn, wordsOf } from "@terno/backend/vectors";
import { checkJoinVectors, type JoinVectors } from "@terno/sync/join-vectors";
import { Directory, Paths } from "expo-file-system";
import { gunzipSync, strFromU8 } from "fflate";
import { Redirect, Stack } from "expo-router";
import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text } from "react-native";
import { TernoSqlite } from "terno-sqlite";
import { devTools } from "../../../../host/dev-tools";
import { mobilePlatform } from "../../../../host/expo";
import { jsiSqliteDriver } from "../../../../host/sqlite-driver";
import { VECTORS_GZ } from "../../../../lib/vectors-data";
import { metrics, usePalette } from "../../../../theme";

type Vectors = { requests: Record<string, string>; inWords: string; join: JoinVectors };
type Check = { name: string; problems: string[] | null; note?: string };

/** each check's problems (none: it passes), or a reason it can't run here */
async function checks(): Promise<Check[]> {
  const v = JSON.parse(strFromU8(gunzipSync(Uint8Array.from(atob(VECTORS_GZ), (c) => c.charCodeAt(0))))) as Vectors;
  const out: Check[] = [];
  const run = async (name: string, work: () => Promise<string[]> | string[]) => {
    try {
      out.push({ name, problems: await work() });
    } catch (error) {
      out.push({ name, problems: [`throws ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`] });
    }
  };
  await run("formatter (inWords, 960)", () => checkInWords(v.inWords, (ms, zone, language) => wordsOf(wallFieldsIn(ms, zone), language)));
  await run("join (join-v1.json)", () => checkJoinVectors(v.join));
  const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (zone !== VECTORS_ZONE) {
    out.push({ name: "shared requests", problems: null, note: `needs the device in ${VECTORS_ZONE} (it's in ${zone})` });
  } else {
    await run("shared requests (plan 320)", async () => {
      const dir = new Directory(Paths.cache, `terno-vectors-${Date.now()}`);
      dir.create({ intermediates: true, idempotent: true });
      const base = decodeURI(dir.uri.replace(/^file:\/\//, "")).replace(/\/$/, "");
      try {
        const problems: string[] = [];
        for (const reversed of [false, true]) {
          const got = await sharedRequestVectors({ driver: jsiSqliteDriver(TernoSqlite), path: `${base}/${reversed ? "b" : "a"}.db`, platform: mobilePlatform(), reversed });
          problems.push(...checkSharedRequests(got, v.requests).map((p) => `${reversed ? "reversed" : "in order"}: ${p}`));
        }
        return problems;
      } finally {
        dir.delete();
      }
    });
  }
  return out;
}

/**
 * Plan 384 §3: the vectors a client must reproduce, in this engine (`terno://dev/vectors`, development builds only): the
 * prompts' dates, the join's, and plan 320's shared jobs' first requests on the phone's SQLite. A line the device tools
 * read, then a line per check. Developer-only, so its text is English, never in the catalog.
 */
export default function VectorsCheck() {
  const p = usePalette();
  const [results, setResults] = useState<Check[] | null>(null);
  useEffect(() => {
    if (devTools()) void checks().then(setResults);
  }, []);
  if (!devTools()) return <Redirect href="/" />;
  const ran = results?.filter((r) => r.problems) ?? [];
  const passed = ran.filter((r) => r.problems!.length === 0).length;
  const summary = results ? `${passed === ran.length ? "PASS" : "FAIL"} ${passed}/${ran.length}${ran.length < results.length ? ` · ${results.length - ran.length} skipped` : ""}` : "…";
  return (
    <>
      <Stack.Screen options={{ title: t("mobile.dev.vectors") }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.body}>
        <Text accessibilityLabel={`vectors ${summary}`} style={[styles.summary, { color: p.ink }]}>{summary}</Text>
        {results?.map((r) => (
          <Text key={r.name} style={[styles.line, { color: r.problems?.length ? p.danger : p.ink2 }]}>
            {!r.problems ? "–" : r.problems.length ? "✗" : "✓"} {r.name}
            {r.note ? `\n   ${r.note}` : ""}
            {r.problems?.slice(0, 5).map((x) => `\n   ${x}`).join("")}
          </Text>
        ))}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: metrics.gutter, paddingVertical: 16, gap: 8 },
  summary: { fontSize: 17, fontWeight: "600" },
  line: { fontSize: 15 },
});
