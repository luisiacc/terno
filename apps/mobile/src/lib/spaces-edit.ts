import type { RpcLike } from "@terno/client/rpc";
import type { Space, SpaceEdit, SpacesSnapshot } from "@terno/core";
import { useClient } from "../client-context";
import { useTakeSpaces } from "./boot";

/**
 * Plan 382 §6: one change to the spaces (`spaces.edit`, the desktop's edits by id), its answer laid in at once. A
 * refusal throws, in the backend's words (a name taken, too many), for the page to say where it happened.
 */
export async function editSpaces(rpc: RpcLike, take: (s: SpacesSnapshot) => void, edit: SpaceEdit): Promise<{ space: Space | null; index: number }> {
  const r = await rpc.call("spaces.edit", { edit: edit as never });
  take(r.snapshot);
  return { space: r.space, index: r.index };
}

export function useEditSpaces(): (edit: SpaceEdit) => Promise<{ space: Space | null; index: number }> {
  const client = useClient();
  const take = useTakeSpaces();
  return (edit) => editSpaces(client, take, edit);
}
