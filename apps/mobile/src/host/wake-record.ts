import { File, Paths } from "expo-file-system";
import { begun, ended, wakesOf, type Wake, type WakeKind } from "../lib/wake-log";
import { fileUrl, pathOf } from "./expo";
import type { LifecyclePort } from "./lifecycle-native";

/** Plan 540 stage 0: the wakes' log in the app's own Documents (this phone's, never synced), as notify.json */
const file = () => new File(fileUrl(`${pathOf(Paths.document.uri)}/wakes.json`));

/** read once a launch; one that can't be written is still there until the app ends */
let held: Wake[] | null = null;

function keep(next: Wake[]): void {
  held = next;
  try {
    file().write(JSON.stringify(next));
  } catch {
    // a report without this wake: never a failure the person sees
  }
}

export const wakeRecord = {
  read(): Wake[] {
    if (held) return held;
    try {
      const f = file();
      held = wakesOf(f.exists ? f.textSync() : null);
    } catch {
      held = [];
    }
    return held;
  },
  begin: (id: string, kind: WakeKind, at: number) => keep(begun(wakeRecord.read(), { id, kind, at })),
  end: (id: string, result: string) => keep(ended(wakeRecord.read(), id, result, Date.now())),
};

let posts = 0;
/** iOS's refreshes are numbered from 1 at each launch: the launch tells them apart in the file */
const launch = Date.now().toString(36);
export const refreshWake = (id: number) => `refresh-${launch}-${id}`;

/** the port's ends and posts, each noted on its way to iOS; the rules (`background.ts`, `push.ts`, `notices.ts`) don't know */
export function notedPort(port: LifecyclePort, record: Pick<typeof wakeRecord, "begin" | "end"> = wakeRecord) {
  return {
    schedule: (seconds: number) => port.schedule(seconds),
    cancel: () => port.cancel(),
    refreshDone(id: number, success: boolean) {
      // noted first: iOS may suspend the app the moment it hears
      record.end(refreshWake(id), success ? "finished" : "failed");
      port.refreshDone(id, success);
    },
    pushDone(id: string, result: "updated" | "idle" | "failed") {
      record.end(id, result);
      port.pushDone(id, result);
    },
    async post(notice: Parameters<LifecyclePort["post"]>[0]) {
      const id = `post-${Date.now().toString(36)}-${++posts}`;
      record.begin(id, "post", Date.now());
      try {
        await port.post(notice);
      } catch (error) {
        record.end(id, "refused");
        throw error;
      }
      record.end(id, "posted");
    },
  };
}
