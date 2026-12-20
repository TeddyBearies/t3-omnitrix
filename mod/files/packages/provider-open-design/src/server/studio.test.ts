// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  extractArtifactDesignSpec,
  handoffArtifactToWorkspace,
  scanWorkspaceDesignTokens,
} from "./studio.ts";

const tempDirs: Array<string> = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
});

function makeTempDir(prefix: string): string {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

describe("handoffArtifactToWorkspace", () => {
  it("copies an HTML artifact and sibling static assets from a managed project folder", () => {
    const rootDir = makeTempDir("t3-od-handoff-src-");
    const srcDir = NodePath.join(rootDir, "data", "projects", "demo-proj");
    NodeFS.mkdirSync(srcDir, { recursive: true });
    const targetCwd = makeTempDir("t3-od-handoff-dst-");
    const htmlPath = NodePath.join(srcDir, "landing.html");
    const cssPath = NodePath.join(srcDir, "styles.css");
    const logoPath = NodePath.join(srcDir, "hero.svg");

    NodeFS.writeFileSync(htmlPath, "<html><link href='styles.css'></html>");
    NodeFS.writeFileSync(cssPath, "body { margin: 0; }");
    NodeFS.writeFileSync(logoPath, "<svg></svg>");

    const result = handoffArtifactToWorkspace({
      sourcePath: htmlPath,
      targetCwd,
    });

    expect(result.ok).toBe(true);
    expect(result.error).toBeNull();
    expect(result.outputPath).toBe(NodePath.join(targetCwd, "design-handoff", "landing.html"));
    expect(result.copiedFiles).toEqual(
      expect.arrayContaining([
        NodePath.join(targetCwd, "design-handoff", "landing.html"),
        NodePath.join(targetCwd, "design-handoff", "styles.css"),
        NodePath.join(targetCwd, "design-handoff", "hero.svg"),
      ]),
    );
    expect(NodeFS.readFileSync(result.outputPath!, "utf8")).toContain("styles.css");
  });

  it("copies only the target file when outside managed data/projects folders", () => {
    const srcDir = makeTempDir("t3-od-handoff-standalone-");
    const targetCwd = makeTempDir("t3-od-handoff-dst-");
    const htmlPath = NodePath.join(srcDir, "card.html");
    const siblingCss = NodePath.join(srcDir, "unrelated.css");

    NodeFS.writeFileSync(htmlPath, "<html></html>");
    NodeFS.writeFileSync(siblingCss, "body {}");

    const result = handoffArtifactToWorkspace({
      sourcePath: htmlPath,
      targetCwd,
    });

    expect(result.ok).toBe(true);
    expect(result.copiedFiles).toEqual([NodePath.join(targetCwd, "design-handoff", "card.html")]);
  });

  it("rejects subdir path traversal outside targetCwd", () => {
    const srcDir = makeTempDir("t3-od-handoff-src-");
    const targetCwd = makeTempDir("t3-od-handoff-dst-");
    const htmlPath = NodePath.join(srcDir, "index.html");
    NodeFS.writeFileSync(htmlPath, "<html></html>");

    const result = handoffArtifactToWorkspace({
      sourcePath: htmlPath,
      targetCwd,
      subdir: "../../escape",
    });

    expect(result.ok).toBe(false);
    expect(result.copiedFiles).toEqual([]);
    expect(result.error).toMatch(/inside the workspace/i);
  });

  it("returns an error when the source file does not exist", () => {
    const targetCwd = makeTempDir("t3-od-handoff-dst-");
    const result = handoffArtifactToWorkspace({
      sourcePath: NodePath.join(targetCwd, "missing.html"),
      targetCwd,
    });

    expect(result.ok).toBe(false);
    expect(result.outputPath).toBeNull();
    expect(result.error).toMatch(/not found/i);
  });
});

describe("scanWorkspaceDesignTokens", () => {
  it("extracts colors, fonts, radii, and UI stack from a workspace", () => {
    const repoDir = makeTempDir("t3-od-repo-tokens-");
    NodeFS.mkdirSync(NodePath.join(repoDir, "src"), { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(repoDir, "package.json"),
      JSON.stringify({
        dependencies: { react: "^19.0.0", "lucide-react": "^0.500.0" },
        devDependencies: { tailwindcss: "^4.0.0", vite: "^6.0.0" },
      }),
    );
    NodeFS.writeFileSync(
      NodePath.join(repoDir, "src/index.css"),
      `:root {
        --background: #0d0d0f;
        --foreground: #f4f4f5;
        --accent: #87ea5c;
        --radius-md: 12px;
        --font-display: "Instrument Serif", Georgia, serif;
        --font-sans: "Inter", system-ui, sans-serif;
      }`,
    );

    const snapshot = scanWorkspaceDesignTokens(repoDir);
    expect(snapshot.colors.map((c) => c.value)).toEqual(
      expect.arrayContaining(["#0d0d0f", "#f4f4f5", "#87ea5c"]),
    );
    expect(snapshot.fonts).toEqual(expect.arrayContaining(["Instrument Serif", "Inter"]));
    expect(snapshot.radii).toEqual([{ name: "--radius-md", value: "12px" }]);
    expect(snapshot.stack).toEqual(
      expect.arrayContaining(["React", "Tailwind CSS", "Lucide Icons", "Vite"]),
    );
  });
});

describe("extractArtifactDesignSpec", () => {
  it("extracts palette, fonts, CSS variables, sections, and Tailwind @theme CSS", () => {
    const html = `<!doctype html><html><head><style>
      :root { --bg: #111114; --ink: #fafafa; --brand: #87ea5c; --font-display: "Sora", sans-serif; }
      body { background: #111114; color: #fafafa; font-family: "Inter", sans-serif; }
    </style></head><body><h1>Launch Fast</h1><h2>Design Tokens</h2></body></html>`;

    const spec = extractArtifactDesignSpec(html, "landing.html");
    expect(spec.title).toBe("landing.html");
    expect(spec.colors.map((c) => c.value)).toEqual(
      expect.arrayContaining(["#111114", "#fafafa", "#87ea5c"]),
    );
    expect(spec.fonts).toEqual(expect.arrayContaining(["Sora", "Inter"]));
    expect(spec.sections).toEqual(["Launch Fast", "Design Tokens"]);
    expect(spec.tailwindThemeCss).toContain("@theme {");
    expect(spec.cssTokens).toContain("--brand: #87ea5c;");
  });
});
