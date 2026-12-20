import { type OrchestrationV2UserInputQuestion, TrimmedNonEmptyString } from "@t3tools/contracts";

export interface OpenDesignQuestionFormSpec {
  readonly formId: string;
  readonly title: string;
  readonly rawTag: string;
  readonly questions: ReadonlyArray<OrchestrationV2UserInputQuestion>;
}

const QUESTION_FORM_REGEX = /<question-form(?:\s+([^>]*))?>([\s\S]*?)<\/question-form>/i;

function parseQuestionFormAttribute(attrs: string | undefined, name: string): string | undefined {
  if (!attrs) return undefined;
  const regex = new RegExp(`${name}\\s*=\\s*["']([^"']+)["']`, "i");
  return regex.exec(attrs)?.[1]?.trim();
}

export function extractOpenDesignQuestionForm(text: string): {
  readonly cleanedText: string;
  readonly form: OpenDesignQuestionFormSpec | null;
} {
  const match = QUESTION_FORM_REGEX.exec(text);
  if (!match) {
    return { cleanedText: text, form: null };
  }
  const rawTag = match[0];
  const attrs = match[1];
  const innerJson = (match[2] ?? "").trim();
  const formId = parseQuestionFormAttribute(attrs, "id") || "discovery";
  const title = parseQuestionFormAttribute(attrs, "title") || "Design Discovery Brief";

  try {
    const parsed = JSON.parse(innerJson) as unknown;
    const rawQuestions = Array.isArray(parsed)
      ? parsed
      : typeof parsed === "object" &&
          parsed !== null &&
          Array.isArray((parsed as { questions?: unknown }).questions)
        ? (parsed as { questions: ReadonlyArray<unknown> }).questions
        : [];
    const questions: Array<OrchestrationV2UserInputQuestion> = [];
    for (const [idx, rawQ] of rawQuestions.entries()) {
      if (typeof rawQ !== "object" || rawQ === null) continue;
      const qObj = rawQ as Record<string, unknown>;
      const qId = (typeof qObj["id"] === "string" && qObj["id"].trim()) || `q_${idx + 1}`;
      const qText =
        (typeof qObj["label"] === "string" && qObj["label"].trim()) ||
        (typeof qObj["question"] === "string" && qObj["question"].trim()) ||
        (typeof qObj["title"] === "string" && qObj["title"].trim()) ||
        `Question ${idx + 1}`;
      const qHeader =
        (typeof qObj["header"] === "string" && qObj["header"].trim()) || title.slice(0, 48);
      const qType = typeof qObj["type"] === "string" ? qObj["type"] : "radio";
      const rawOptions = Array.isArray(qObj["options"]) ? qObj["options"] : [];
      const options = rawOptions.flatMap((opt) => {
        if (typeof opt === "string" && opt.trim()) {
          const val = opt.trim();
          return [
            {
              label: TrimmedNonEmptyString.make(val),
              description: TrimmedNonEmptyString.make(val),
              value: val,
            },
          ];
        }
        if (typeof opt === "object" && opt !== null) {
          const optRecord = opt as Record<string, unknown>;
          const label =
            (typeof optRecord["label"] === "string" && optRecord["label"].trim()) ||
            (typeof optRecord["value"] === "string" && optRecord["value"].trim()) ||
            "";
          if (!label) return [];
          const value =
            (typeof optRecord["value"] === "string" && optRecord["value"].trim()) || label;
          const description =
            (typeof optRecord["description"] === "string" && optRecord["description"].trim()) ||
            label;
          return [
            {
              label: TrimmedNonEmptyString.make(label),
              description: TrimmedNonEmptyString.make(description),
              value,
            },
          ];
        }
        return [];
      });

      questions.push({
        id: TrimmedNonEmptyString.make(qId),
        header: TrimmedNonEmptyString.make(qHeader),
        question: TrimmedNonEmptyString.make(qText),
        options,
        multiSelect: qType === "checkbox" || qObj["multiSelect"] === true,
        allowCustomAnswer: true,
        ...(typeof qObj["placeholder"] === "string" && qObj["placeholder"].trim()
          ? { initialAnswer: "" }
          : {}),
      });
    }
    const cleanedText = text.replace(rawTag, "").trim();
    if (questions.length === 0) {
      return { cleanedText, form: null };
    }
    return {
      cleanedText,
      form: {
        formId,
        title,
        rawTag,
        questions,
      },
    };
  } catch {
    return { cleanedText: text, form: null };
  }
}

export function formatQuestionFormAnswersForDaemon(
  form: OpenDesignQuestionFormSpec,
  answers: Record<string, unknown> | null,
): string {
  const lines: Array<string> = [`[form answers: ${form.formId}]`];
  for (const q of form.questions) {
    const raw = answers?.[q.id];
    let formatted = "(skipped)";
    if (Array.isArray(raw)) {
      const vals = raw.map((v) => String(v).trim()).filter(Boolean);
      if (vals.length > 0) formatted = vals.join(", ");
    } else if (typeof raw === "string" && raw.trim()) {
      formatted = raw.trim();
    } else if (typeof raw === "object" && raw !== null) {
      const obj = raw as Record<string, unknown>;
      if (Array.isArray(obj["values"])) {
        const vals = obj["values"].map((v) => String(v).trim()).filter(Boolean);
        if (vals.length > 0) formatted = vals.join(", ");
      } else if (typeof obj["value"] === "string" && obj["value"].trim()) {
        formatted = obj["value"].trim();
      } else if (typeof obj["answer"] === "string" && obj["answer"].trim()) {
        formatted = obj["answer"].trim();
      }
    }
    lines.push(`${q.question}: ${formatted}`);
  }
  return lines.join("\n");
}
