// A script rather than a CLI flag: the two-line banner does not survive Windows' shell.
import { build } from "esbuild";

await build({
  entryPoints: ["src/cli.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  external: ["original-fs"],
  // asar is CommonJS, which needs a `require` inside an ES module bundle.
  banner: {
    js: [
      "#!/usr/bin/env node",
      "import { createRequire as __createRequire } from 'node:module';",
      "const require = __createRequire(import.meta.url);",
    ].join("\n"),
  },
  outfile: "dist/omnitrix-repack.mjs",
});
