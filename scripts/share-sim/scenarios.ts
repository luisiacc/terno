// The worlds: ordinary days, then the extremes plan 320 has to survive.
import { DAY, HOUR, MIN, SEC } from "./core.ts";
import type { DeviceConfig } from "./device.ts";
import type { WorldConfig } from "./world.ts";

const mac = (name: string, extra: Partial<DeviceConfig> = {}): DeviceConfig => ({ name, joinAt: 0, zoneHours: -6, ...extra });
const nights = (days: number, from = 23, to = 31): { from: number; to: number }[] => Array.from({ length: days }, (_, d) => ({ from: d * DAY + from * HOUR, to: d * DAY + to * HOUR }));
const everyHours = (days: number, hours: number, offset = 0): number[] => Array.from({ length: Math.floor((days * 24) / hours) }, (_, i) => offset + i * hours * HOUR);

const base = { days: 10, perDay: 80, newThreadRate: 0.6 };

export const WORLDS: WorldConfig[] = [
  {
    name: "dense",
    about: "the worst case for state: 70% of mail answers one of 40 busy conversations, a third of reads add an item",
    mail: { ...base, newThreadRate: 0.3 },
    devices: [mac("desktop"), mac("laptop")],
    model: { itemRate: 0.35, settleRate: 0.3 },
  },
  {
    name: "twins",
    about: "two Macs, always on, an ordinary 10 days",
    mail: base,
    devices: [mac("desktop"), mac("laptop")],
  },
  {
    name: "burst",
    about: "a 500-mail list blast at 9:00 and a 200-mail import with one timestamp",
    mail: { ...base, bursts: [{ at: 2 * DAY + 9 * HOUR, count: 500 }, { at: 5 * DAY + 10 * HOUR, count: 200, tied: true }] },
    devices: [mac("desktop"), mac("laptop")],
  },
  {
    name: "sleeper",
    about: "the laptop sleeps every night and for three whole days, then catches up",
    mail: base,
    devices: [mac("desktop"), mac("laptop", { sleeps: [...nights(10), { from: 3 * DAY, to: 6 * DAY }] })],
  },
  {
    name: "newcomer",
    about: "a third device added on day 20: its 14-day account check, after 200 tied imports on day 10",
    mail: { days: 24, perDay: 50, newThreadRate: 0.6, bursts: [{ at: 10 * DAY + 9 * HOUR, count: 200, tied: true }] },
    devices: [mac("desktop"), mac("laptop"), mac("new-mac", { joinAt: 20 * DAY })],
  },
  {
    name: "flaky",
    about: "10% packet loss, slow links, five 20-minute outages and a deploy every 30 minutes",
    mail: base,
    devices: [mac("desktop"), mac("laptop")],
    net: { dropRate: 0.1, latencyMs: 400, jitter: 1.0, outages: [1, 3, 5, 7, 9].map((d) => ({ from: d * DAY + 11 * HOUR, to: d * DAY + 11 * HOUR + 20 * MIN })), deploys: everyHours(10, 0.5) },
  },
  {
    name: "slow-model",
    about: "the provider is slow: 20 s median, 10% of calls take 90 s",
    mail: base,
    devices: [mac("desktop"), mac("laptop")],
    model: { medianMs: 20 * SEC, tailRate: 0.1, tailMs: 90 * SEC },
  },
  {
    name: "crashy-holder",
    about: "the desktop crashes every 2 hours, mid-call, holding leases",
    mail: base,
    devices: [mac("desktop", { crashes: everyHours(10, 2, 17 * MIN) }), mac("laptop")],
  },
  {
    name: "clear-storm",
    about: "Clear AI data on the desktop during bursts, while the laptop is mid-call",
    mail: { ...base, bursts: [2, 4, 6].map((d) => ({ at: d * DAY + 9 * HOUR, count: 150 })) },
    devices: [mac("desktop"), mac("laptop")],
    clears: [2, 4, 6].map((d) => ({ at: d * DAY + 9 * HOUR + 2 * MIN, by: "desktop" })),
  },
  {
    name: "pro-lapse",
    about: "Pro lapses for three days mid-run, then comes back",
    mail: base,
    devices: [mac("desktop"), mac("laptop")],
    pro: [{ from: 0, to: 4 * DAY }, { from: 7 * DAY, to: Number.POSITIVE_INFINITY }],
  },
  {
    name: "lost-laptop",
    about: "the laptop is lost on day 4 and removed from the desktop; the tablet pairs again an hour later; the lost laptop keeps running",
    mail: base,
    devices: [mac("desktop"), mac("laptop"), mac("tablet", { sleeps: nights(10) })],
    removals: [{ at: 4 * DAY + 12 * HOUR, by: "desktop", removed: "laptop", repairAfter: HOUR }],
  },
  {
    name: "evil-server",
    about: "the server swaps answers between keys, serves garbage and replays an old epoch (5% each)",
    mail: base,
    devices: [mac("desktop"), mac("laptop"), mac("tablet")],
    evil: { swapRate: 0.05, garbageRate: 0.05, oldEpochRate: 0.05 },
    removals: [{ at: 3 * DAY, by: "desktop", removed: "tablet", repairAfter: 10 * MIN }],
  },
  {
    name: "dos-server",
    about: "the server (or a bug) answers \"held\" to everything",
    mail: { ...base, days: 4 },
    devices: [mac("desktop"), mac("laptop")],
    evil: { holdForever: true },
  },
  {
    name: "clock-chaos",
    about: "the laptop flies to Tokyo for 5 days, its clock is a day ahead, and the two update their prompts two days apart",
    mail: base,
    devices: [mac("desktop", { versions: [[6 * DAY, 2]] }), mac("laptop", { skewMs: DAY, travel: [[3 * DAY, 8 * DAY, 9]], versions: [[4 * DAY, 2]] })],
  },
  {
    name: "many-devices",
    about: "eight devices on one account, three of them sleeping web tabs",
    mail: base,
    devices: [mac("d1"), mac("d2"), mac("d3"), mac("d4"), mac("d5"), mac("w1", { sleeps: nights(10, 18, 33) }), mac("w2", { sleeps: nights(10, 20, 30) }), mac("w3", { sleeps: nights(10, 1, 12) })],
  },
  {
    name: "promoted",
    about: "half the laptop's summaries have a person waiting; 5% of hits refused at the last moment",
    mail: base,
    devices: [mac("desktop"), mac("laptop", { promoteRate: 0.5, mayApplyFail: 0.05 })],
  },
  {
    name: "share-off",
    about: "sharing switched off on the laptop",
    mail: base,
    devices: [mac("desktop"), mac("laptop", { shareOff: true })],
  },
  {
    name: "lockstep-defer",
    about: "twins, but a held claim defers the task instead of waiting",
    mail: { ...base, bursts: [{ at: 2 * DAY + 9 * HOUR, count: 500 }] },
    devices: [mac("desktop"), mac("laptop")],
    knobs: { onHeld: "defer" },
  },
  {
    name: "dense-newcomer",
    about: "a new device joins an account whose conversations are busy with open items (backfill's worst case)",
    mail: { days: 24, perDay: 50, newThreadRate: 0.3 },
    devices: [mac("desktop"), mac("laptop"), mac("new-mac", { joinAt: 20 * DAY })],
    model: { itemRate: 0.35, settleRate: 0.3 },
  },
  {
    name: "out-of-order",
    about: "a fifth of mail reaches each device up to 10 minutes late, so the two see a conversation in different orders",
    mail: { ...base, newThreadRate: 0.3 },
    devices: [mac("desktop"), mac("laptop")],
    model: { itemRate: 0.35, settleRate: 0.3 },
    knobs: { reorderMs: 10 * MIN },
  },
  {
    name: "firehose",
    about: "a support inbox: 12,000 mails a day for two days, past the object's 20,000 puts a day",
    mail: { days: 2, perDay: 12_000, newThreadRate: 0.8 },
    devices: [mac("desktop"), mac("laptop")],
    tailMs: 30 * HOUR,
  },
  {
    name: "cloudflare-down",
    about: "the server is unreachable for a whole day",
    mail: base,
    devices: [mac("desktop"), mac("laptop")],
    net: { outages: [{ from: 3 * DAY, to: 4 * DAY }] },
  },
  {
    name: "chaos",
    about: "everything at once: flaky links, deploys, crashes, sleeps, a burst, a clear, a removal, a slow tail, Pro lapsing a day",
    mail: { ...base, newThreadRate: 0.4, bursts: [{ at: 3 * DAY + 9 * HOUR, count: 400 }] },
    devices: [
      mac("desktop", { crashes: everyHours(10, 5, 41 * MIN) }),
      mac("laptop", { sleeps: [...nights(10), { from: 5 * DAY, to: 6 * DAY }], promoteRate: 0.2 }),
      mac("web", { sleeps: nights(10, 19, 32), mayApplyFail: 0.05 }),
      mac("old-mac", { versions: [[2 * DAY, 2]] }),
    ],
    model: { tailRate: 0.05, tailMs: 80 * SEC, itemRate: 0.25 },
    net: { dropRate: 0.03, latencyMs: 150, jitter: 0.9, deploys: everyHours(10, 3), outages: [{ from: 7 * DAY, to: 7 * DAY + 2 * HOUR }] },
    pro: [{ from: 0, to: 8 * DAY }, { from: 9 * DAY, to: Number.POSITIVE_INFINITY }],
    clears: [{ at: 3 * DAY + 9 * HOUR + 30 * SEC, by: "desktop" }],
    removals: [{ at: 6 * DAY, by: "laptop", removed: "old-mac", repairAfter: 2 * HOUR }],
    knobs: { reorderMs: 3 * MIN },
  },
  // ---- mail accounts on different devices (§4.6)
  {
    name: "acct-disjoint",
    about: "account X only on the desktop, account Y only on the laptop: nothing to share",
    mail: { ...base, accounts: ["X", "Y"] },
    devices: [mac("desktop", { accounts: [{ id: "X" }] }), mac("laptop", { accounts: [{ id: "Y" }] })],
  },
  {
    name: "acct-partial",
    about: "desktop has X and Y, laptop has Y and Z: only Y is on both",
    mail: { ...base, accounts: ["X", "Y", "Z"] },
    devices: [mac("desktop", { accounts: [{ id: "X" }, { id: "Y" }] }), mac("laptop", { accounts: [{ id: "Y" }, { id: "Z" }] })],
  },
  {
    name: "acct-cross-own",
    about: "desktop has X and Y, laptop only Y, and 15% of mail is between the person's own accounts",
    mail: { ...base, accounts: ["X", "Y"], crossOwnRate: 0.15 },
    devices: [mac("desktop", { accounts: [{ id: "X" }, { id: "Y" }] }), mac("laptop", { accounts: [{ id: "Y" }] })],
  },
  {
    name: "acct-added-later",
    about: "the laptop adds account X on day 6 (its 14-day check), which the desktop has had all along alone",
    mail: { ...base, accounts: ["X", "Y"] },
    devices: [mac("desktop", { accounts: [{ id: "X" }, { id: "Y" }] }), mac("laptop", { accounts: [{ id: "Y" }, { id: "X", from: 6 * DAY }] })],
  },
  {
    name: "acct-removed",
    about: "both have X and Y; the laptop removes Y on day 5",
    mail: { ...base, accounts: ["X", "Y"] },
    devices: [mac("desktop", { accounts: [{ id: "X" }, { id: "Y" }] }), mac("laptop", { accounts: [{ id: "X" }, { id: "Y", to: 5 * DAY }] })],
  },
  {
    name: "acct-three-mixed",
    about: "desktop X+Y+Z, laptop X, tablet Y+Z (sleeping nights): every account on two devices, none on all three",
    mail: { ...base, accounts: ["X", "Y", "Z"], crossOwnRate: 0.05 },
    devices: [mac("desktop", { accounts: [{ id: "X" }, { id: "Y" }, { id: "Z" }] }), mac("laptop", { accounts: [{ id: "X" }] }), mac("tablet", { accounts: [{ id: "Y" }, { id: "Z" }], sleeps: nights(10) })],
  },
  {
    name: "idle-expiry",
    about: "10 days of mail, then the account goes quiet for 50 days",
    mail: base,
    devices: [mac("desktop"), mac("laptop")],
    idleDays: 50,
  },
];
