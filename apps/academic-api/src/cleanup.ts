import { sourceSchema } from "@bunkbuddy/shared";
import type { Backend } from "./backend";
// Reconcile only already-requested deletions, including tombstones after a crashed/late upload.
// No file names, object keys, user IDs or document contents are logged.
export async function cleanupSources(backend: Backend) {
  let after: string | undefined;
  const counts = { cleaned: 0, pending: 0, failed: 0 };
  for (;;) {
    const sources = await backend.cleanupCandidates(after);
    if (!sources.length) break;
    for (const source of sources) {
      after = source.id;
      if (
        source.upload_lease_until &&
        Date.parse(source.upload_lease_until) > Date.now()
      ) {
        counts.pending++;
        continue;
      }
      try {
        const current = sourceSchema.parse(
          await backend.rpc("m4b_source_delete", {
            p_owner: source.user_id,
            p_id: source.id,
            p_revision: source.revision,
            p_phase: "request",
          }),
        );
        await backend.remove(current.object_key);
        const result = sourceSchema.parse(
          await backend.rpc("m4b_source_delete", {
            p_owner: source.user_id,
            p_id: source.id,
            p_revision: current.revision,
            p_phase: "complete",
          }),
        );
        if (result.status === "deleted") counts.cleaned++;
        else counts.pending++;
      } catch {
        counts.failed++;
      }
    }
  }
  return counts;
}
