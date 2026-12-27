/* oxlint-disable t3code/no-untranslated-copy -- every string here is a message written for the model */
import type { BrainstormDesignCheck, BrainstormDesignFile } from "@t3tools/contracts";

const asDesigned = (file: BrainstormDesignFile) =>
  file.state === "same" || file.state === "formatted";

/** What still needs putting right: not in the app as designed, and not listed as meant. */
export const designProblems = (check: BrainstormDesignCheck) =>
  check.files.filter((file) => !asDesigned(file) && !file.declared);

/** What the AI says it changed on purpose. Shown to the user, never counted as a clean pass. */
export const designChanges = (check: BrainstormDesignCheck) =>
  check.files.filter((file) => !asDesigned(file) && file.declared);

/** For a build with nothing saved to compare against. */
export const readDesignPrompt = (folder: string) =>
  `The design check had nothing to compare against: the design's files were never read. Read each MagicPath design this build is from with get_component_code_context, copy the exact files from .omnitrix/brainstorm/source/<component id>/files/ in the project folder into the app with cp, then run brainstorm_check_build with handoff "${folder}" and tell me the result.`;

const line = (file: BrainstormDesignFile) =>
  `- ${file.path}: ${file.state}${file.appPath === null ? "" : `, in the app at ${file.appPath}`}${file.savedAt === null ? "" : `, exact copy at ${file.savedAt} in the project folder`}`;

const listed = (files: ReadonlyArray<BrainstormDesignFile>) =>
  files.slice(0, 40).map(line).join("\n");

/** Asks the chat to put back what differs from the design. */
export function fixDesignPrompt(
  files: ReadonlyArray<BrainstormDesignFile>,
  folder: string,
): string {
  return `The app does not match the design that was handed off:\n${listed(files)}\n\nCopy the exact files over with cp. "unused" means the file is there but nothing loads it, so wire it in. Where the app really needs a difference, keep it and list it with the reason under a "Changed design files" heading in ${folder}/HANDOFF.md. Then run brainstorm_check_build with handoff "${folder}" and tell me the result.`;
}

/** Asks the chat to take back the changes it made on purpose. */
export function undoChangesPrompt(
  files: ReadonlyArray<BrainstormDesignFile>,
  folder: string,
): string {
  return `I want these exactly as designed, so undo your changes to them:\n${listed(files)}\n\nCopy the exact files over with cp and remove them from "Changed design files" in ${folder}/HANDOFF.md. If one cannot work unchanged, stop and tell me why. Then run brainstorm_check_build with handoff "${folder}" and tell me the result.`;
}
