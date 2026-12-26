import type { BrainstormDesignFile } from "@t3tools/contracts";
import { useGT } from "gt-react";

/** Each design file that is not in the app as designed, and where it is. */
export function DesignCheckList({
  files,
}: {
  readonly files: ReadonlyArray<BrainstormDesignFile>;
}) {
  const gt = useGT();
  const words: Record<BrainstormDesignFile["state"], string> = {
    same: gt("Identical"),
    formatted: gt("Only formatting differs"),
    linked: gt("Still loaded from the web"),
    changed: gt("Changed"),
    missing: gt("Missing"),
    unused: gt("Copied but not used"),
  };
  return (
    <ul className="max-h-32 w-full space-y-0.5 overflow-y-auto">
      {files.map((file) => (
        <li key={`${file.design}:${file.path}`} className="flex min-w-0 items-baseline gap-2">
          <span className="shrink-0 font-medium text-warning-foreground">
            {file.declared
              ? gt("{state} on purpose, says the AI", { state: words[file.state] })
              : words[file.state]}
          </span>
          <span className="min-w-0 truncate text-muted-foreground">
            {file.path}
            {file.appPath !== null && file.appPath !== file.path ? ` → ${file.appPath}` : ""}
          </span>
        </li>
      ))}
    </ul>
  );
}
