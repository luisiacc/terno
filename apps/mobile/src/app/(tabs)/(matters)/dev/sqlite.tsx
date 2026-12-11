import { runDriverConformance, type DriverResult } from "@terno/db/conformance";
import { Directory, Paths } from "expo-file-system";
import { Redirect, Stack } from "expo-router";
import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text } from "react-native";
import { TernoSqlite } from "terno-sqlite";
import { devTools } from "../../../../host/dev-tools";
import { jsiSqliteDriver } from "../../../../host/sqlite-driver";
import { metrics, usePalette } from "../../../../theme";

/**
 * Plan 376 §2: the driver contract on the device's own SQLite (`terno://dev/sqlite`, development builds only). The
 * cases are `@terno/db`'s, the ones node:sqlite and SQLite-WASM pass under vitest; the result is one line the device
 * tools read, then a line per case. Developer-only, so its text is the cases' own (English), never in the catalog.
 */
export default function SqliteConformance() {
  const p = usePalette();
  const [results, setResults] = useState<DriverResult[] | null>(null);
  useEffect(() => {
    if (!devTools()) return;
    const dir = new Directory(Paths.cache, `terno-sqlite-conformance-${Date.now()}`);
    dir.create({ intermediates: true, idempotent: true });
    const base = decodeURI(dir.uri.replace(/^file:\/\//, "")).replace(/\/$/, "");
    try {
      setResults(runDriverConformance(jsiSqliteDriver(TernoSqlite), (name) => `${base}/${name}`));
    } finally {
      dir.delete();
    }
  }, []);
  if (!devTools()) return <Redirect href="/" />;
  const passed = results?.filter((r) => r.ok).length ?? 0;
  const summary = results ? `${passed === results.length ? "PASS" : "FAIL"} ${passed}/${results.length} · ${TernoSqlite.sourceId().slice(0, 19)}` : "…";
  return (
    <>
      <Stack.Screen options={{ title: "SQLite" }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.body}>
        <Text accessibilityLabel={`conformance ${summary}`} style={[styles.summary, { color: p.ink }]}>{summary}</Text>
        {results?.map((r) => (
          <Text key={r.name} style={[styles.line, { color: r.ok ? p.ink2 : p.danger }]}>
            {r.ok ? "✓" : "✗"} {r.name}
            {r.error ? `\n   ${r.error}` : ""}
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
