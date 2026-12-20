export interface ParsedSlashInvocation {
  readonly kind:
    | {
        readonly type: "cli";
        readonly commandLabel: string;
        readonly cliArgs: ReadonlyArray<string>;
      }
    | {
        readonly type: "studio_info";
      }
    | {
        readonly type: "create_design_system";
        readonly title: string;
        readonly body: string;
      }
    | {
        readonly type: "chat";
        readonly prompt: string;
        readonly sessionModeOverride?: "design" | "chat" | "plan";
        readonly designSystemOverride?: string;
        readonly skillIdOverride?: string;
        readonly extraSkillIds?: ReadonlyArray<string>;
      };
}

export function splitShellArgs(input: string): Array<string> {
  const args: Array<string> = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  let escaped = false;
  for (const ch of input.trim()) {
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current.length > 0) {
        args.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (current.length > 0) {
    args.push(current);
  }
  return args;
}

export function extractDollarSkillMentions(text: string): {
  readonly skillId: string | undefined;
  readonly extraSkillIds: ReadonlyArray<string>;
  readonly cleanedText: string;
} {
  const skillIds = new Set<string>();
  const cleanedText = text
    .replace(/(?:^|\s)\$([a-z0-9][a-z0-9_-]{1,63})(?=\s|$)/gi, (_match, name: string) => {
      skillIds.add(name.toLowerCase());
      return " ";
    })
    .trim();
  const [skillId, ...extraSkillIds] = skillIds;
  return {
    skillId,
    extraSkillIds,
    cleanedText: cleanedText || (skillId ? `Design using the ${skillId} skill.` : ""),
  };
}

export function parseOpenDesignSlashPrompt(rawText: string): ParsedSlashInvocation {
  const trimmed = rawText.trim();
  const slashMatch = /^\/([a-zA-Z0-9_-]+)(?:\s+([\s\S]*))?$/.exec(trimmed);
  if (!slashMatch) {
    const { skillId, extraSkillIds, cleanedText } = extractDollarSkillMentions(trimmed);
    return {
      kind: {
        type: "chat",
        prompt: cleanedText,
        extraSkillIds,
        ...(skillId ? { skillIdOverride: skillId } : {}),
      },
    };
  }

  const command = (slashMatch[1] ?? "").toLowerCase();
  const rest = (slashMatch[2] ?? "").trim();

  switch (command) {
    case "create-design-system": {
      const [title = "", ...bodyLines] = rest.split("\n");
      return {
        kind: {
          type: "create_design_system",
          title: title.trim(),
          body: bodyLines.join("\n").trim(),
        },
      };
    }
    case "studio":
      return { kind: { type: "studio_info" } };
    case "lint": {
      const extra = rest ? splitShellArgs(rest) : [];
      return {
        kind: {
          type: "cli",
          commandLabel: `od lint ${rest}`.trim(),
          cliArgs: ["lint", ...extra],
        },
      };
    }
    case "export": {
      const tokens = rest ? splitShellArgs(rest) : ["html"];
      const format = tokens[0] ?? "html";
      const remaining = tokens.slice(1);
      return {
        kind: {
          type: "cli",
          commandLabel: `od export --format ${format} ${remaining.join(" ")}`.trim(),
          cliArgs: ["export", "--format", format, ...remaining],
        },
      };
    }
    case "media": {
      const tokens = rest ? splitShellArgs(rest) : ["--help"];
      return {
        kind: {
          type: "cli",
          commandLabel: `od media ${rest}`.trim(),
          cliArgs: ["media", ...tokens],
        },
      };
    }
    case "directions": {
      const tokens = rest ? ["--search", rest] : [];
      return {
        kind: {
          type: "cli",
          commandLabel: `od tools directions ${tokens.join(" ")}`.trim(),
          cliArgs: ["tools", "directions", ...tokens],
        },
      };
    }
    case "research": {
      if (!rest) {
        return {
          kind: {
            type: "cli",
            commandLabel: "od research --help",
            cliArgs: ["research", "--help"],
          },
        };
      }
      return {
        kind: {
          type: "cli",
          commandLabel: `od research search "${rest}"`,
          cliArgs: ["research", "search", rest],
        },
      };
    }
    case "design":
      return {
        kind: {
          type: "chat",
          prompt: rest || "Create a polished design deliverable for this workspace.",
          sessionModeOverride: "design",
        },
      };
    case "chat":
      return {
        kind: {
          type: "chat",
          prompt: rest || "Hello!",
          sessionModeOverride: "chat",
        },
      };
    case "plan":
      return {
        kind: {
          type: "chat",
          prompt: rest || "Create a comprehensive design & architecture plan for this project.",
          sessionModeOverride: "plan",
        },
      };
    case "brief":
      return {
        kind: {
          type: "chat",
          prompt: `${rest || "I want to start a new design project."}\n\nBefore generating the final design, emit an interactive <question-form id="discovery" title="Design Discovery Brief"> with 3-4 high-impact discovery questions so I can choose the aesthetic direction, target audience, and key deliverables.`,
          sessionModeOverride: "design",
        },
      };
    case "critique":
      return {
        kind: {
          type: "chat",
          prompt: `Run a thorough Open Design visual, typography, layout, and anti-slop UX critique on ${rest || "the current project and its HTML/UI artifacts"}. Run \`od lint\` if HTML artifacts exist, inspect visual hierarchy, spacing, color contrast, and craft, and provide actionable improvements.`,
          sessionModeOverride: "design",
        },
      };
    case "design-system": {
      const firstSpace = rest.search(/\s/);
      const dsId = (firstSpace === -1 ? rest : rest.slice(0, firstSpace)).trim();
      const promptBody = (firstSpace === -1 ? "" : rest.slice(firstSpace + 1)).trim();
      return {
        kind: {
          type: "chat",
          prompt:
            promptBody ||
            (dsId
              ? `Apply the "${dsId}" design system to this project and create a showcase artifact.`
              : "Recommend and apply an appropriate design system from the Open Design catalog."),
          sessionModeOverride: "design",
          ...(dsId ? { designSystemOverride: dsId } : {}),
        },
      };
    }
    case "skill": {
      const firstSpace = rest.search(/\s/);
      const skillId = (firstSpace === -1 ? rest : rest.slice(0, firstSpace)).trim();
      const promptBody = (firstSpace === -1 ? "" : rest.slice(firstSpace + 1)).trim();
      return {
        kind: {
          type: "chat",
          prompt:
            promptBody ||
            (skillId
              ? `Execute the "${skillId}" Open Design skill for this project.`
              : "Select and execute the best Open Design skill for this project."),
          sessionModeOverride: "design",
          ...(skillId ? { skillIdOverride: skillId } : {}),
        },
      };
    }
    default: {
      const { skillId, extraSkillIds, cleanedText } = extractDollarSkillMentions(trimmed);
      return {
        kind: {
          type: "chat",
          prompt: cleanedText,
          extraSkillIds,
          ...(skillId ? { skillIdOverride: skillId } : {}),
        },
      };
    }
  }
}
