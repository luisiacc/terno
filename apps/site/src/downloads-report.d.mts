export interface CountRow {
  file: string;
  dimension: string;
  value: string;
  count: number;
}
export const MAX_DAYS: number;
export function sinceDay(days: number, now?: number): string;
export function downloadsQuery(since: string, until: string): string;
export const GITHUB_JQ: string;
export function githubCounts(tsv: string): Map<string, number>;
export function formatReport(rows: CountRow[], o: { days: number; since: string; today: string; github: Map<string, number> | null }): string;
