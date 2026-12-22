import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

/** Whether a command can be run by name. Reads PATH itself: starting `which` can take seconds on a busy computer. */
export function commandOnPath(command: string): boolean {
  const names =
    process.platform === "win32"
      ? (process.env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";").map((ext) => command + ext)
      : [command];
  return (process.env.PATH ?? "")
    .split(NodePath.delimiter)
    .filter(Boolean)
    .some((folder) =>
      names.some((name) => {
        try {
          NodeFS.accessSync(NodePath.join(folder, name), NodeFS.constants.X_OK);
          return true;
        } catch {
          return false;
        }
      }),
    );
}
