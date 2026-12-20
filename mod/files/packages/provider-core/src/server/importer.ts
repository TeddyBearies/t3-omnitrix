import type {
  ProviderDriverKind,
  ProviderImportCapabilities,
  ProviderImportInventoryItem,
  ProviderImportModelSuggestion,
  ProviderImportResolvedResumability,
  ProviderImportSourceRemediation,
  ProviderImportWindowDays,
  ProviderInstanceId,
} from "@t3tools/contracts";
import type * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schema from "effect/Schema";
import type * as Stream from "effect/Stream";

import type { ProviderInstance } from "./driver.ts";

/** Fixed service environment provided once by ProviderImportService so ProviderDriver needs no 4th generic. */
export type ProviderImportEnv =
  | FileSystem.FileSystem
  | Path.Path
  | ChildProcessSpawner.ChildProcessSpawner;

export class ProviderImportDriverError extends Schema.TaggedError<ProviderImportDriverError>()(
  "ProviderImportDriverError",
  {
    driver: Schema.String,
    stage: Schema.Literals(["resolve_homes", "discover", "read_chats"]),
    category: Schema.Literals(["locked", "permission", "io", "parse", "protocol"]),
    appName: Schema.optionalKey(Schema.String),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    if (this.category === "locked") {
      return this.appName
        ? `Could not read ${this.driver} history while ${this.appName} is open.`
        : `Could not read ${this.driver} history because its database is locked.`;
    }
    if (this.category === "permission") {
      return `Permission denied while reading ${this.driver} history.`;
    }
    return `Failed to ${this.stage.replace("_", " ")} for ${this.driver}.`;
  }
}

export interface ProviderImportContext<Config> {
  readonly instanceId: ProviderInstanceId;
  readonly driverKind: ProviderDriverKind;
  readonly displayName: string;
  readonly enabled: boolean;
  readonly config: Config | undefined;
  readonly environment: NodeJS.ProcessEnv;
  /**
   * Accessor for the live ProviderInstance (only available when enabled and loaded).
   * Passive discovery MUST NOT call this; only opt-in live probes may.
   */
  readonly getLiveInstance: Effect.Effect<ProviderInstance | undefined>;
}

export interface ProviderImportDiscoveredChatMeta {
  readonly sessionId: string;
  readonly cwd: string;
  readonly title: string;
  readonly model: string | null;
  readonly updatedAt: string;
  readonly resumability: ProviderImportResolvedResumability;
  readonly worktreeBranch: string | null;
  readonly filePath?: string;
  readonly sourceFingerprint?: string;
}

export interface ProviderImportDriverDiscovery {
  readonly chats: ReadonlyArray<ProviderImportDiscoveredChatMeta>;
  readonly inventory: ReadonlyArray<ProviderImportInventoryItem>;
  readonly modelSuggestions: ReadonlyArray<ProviderImportModelSuggestion>;
  readonly truncated: boolean;
  readonly remediation?: ProviderImportSourceRemediation;
}

export interface ProviderImportChatMessage {
  readonly role: "user" | "assistant" | "reasoning";
  readonly text: string;
  readonly createdAt: string;
}

export interface ProviderImportChatRecord {
  readonly sessionId: string;
  readonly nativeThreadId: string;
  readonly resumability: ProviderImportResolvedResumability;
  readonly resumeCursor?: unknown;
  readonly cwd: string;
  readonly worktreePath: string | null;
  readonly worktreeBranch: string | null;
  readonly title: string;
  readonly model: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly messages: ReadonlyArray<ProviderImportChatMessage>;
  readonly omittedMessageCount: number;
  readonly filePath: string;
  readonly sourceFingerprint?: string;
  readonly requiresLiveNativeHistoryLoad?: boolean;
}

export interface ProviderImportDiscoverOptions {
  readonly includeLiveProbe: boolean;
  readonly liveProbeCwds: ReadonlyArray<string>;
  readonly windowDays: ProviderImportWindowDays;
}

export interface ProviderImportReadChatsRequest {
  readonly workspaceRoot: string;
  /**
   * Optional canonical workspace matcher built from `resolveProjectDirectories` so symlinks,
   * linked git worktrees, `~` paths, and case-insensitive paths match identically to `scan`.
   */
  readonly matchesWorkspace?: (cwd: string) => boolean;
  readonly sessionIds?: ReadonlyArray<string>;
  readonly windowDays: ProviderImportWindowDays;
}

export interface ProviderImporter<Config> {
  readonly staticCapabilities: ProviderImportCapabilities;
  /** Pure home resolution for both enabled instances and disabled default installs (never calls driver.create). */
  readonly resolveHomes: (
    ctx: Pick<ProviderImportContext<Config>, "config" | "environment" | "enabled">,
  ) => Effect.Effect<ReadonlyArray<string>, never, ProviderImportEnv>;
  /** Passive (or opt-in live-cwd) discovery of chat metadata, skills/MCP inventory, and opt-in model suggestions. */
  readonly discover: (
    ctx: ProviderImportContext<Config>,
    options: ProviderImportDiscoverOptions,
  ) => Effect.Effect<ProviderImportDriverDiscovery, ProviderImportDriverError, ProviderImportEnv>;
  /** Bounded streaming reader yielding normalized chats for a selected workspace. */
  readonly readChats: (
    ctx: ProviderImportContext<Config>,
    request: ProviderImportReadChatsRequest,
  ) => Stream.Stream<ProviderImportChatRecord, ProviderImportDriverError, ProviderImportEnv>;
}
