import type { FilesystemEntryMetadata } from "@t3tools/contracts";

export type CheckoutFolderState = "checking" | "ready" | "missing" | "unknown";

/**
 * A null entry means the folder is missing, unreadable, or unsupported, so only
 * a successful answer that says "not a folder" counts as missing. A failed
 * lookup (offline machine, old server) stays unknown and never raises an alarm.
 */
export function checkoutFolderState(
  answer:
    | { readonly status: "pending" }
    | { readonly status: "failed" }
    | {
        readonly status: "done";
        readonly entry: FilesystemEntryMetadata | null | undefined;
      },
): CheckoutFolderState {
  if (answer.status === "pending") return "checking";
  if (answer.status === "failed") return "unknown";
  return answer.entry?.kind === "directory" ? "ready" : "missing";
}
