import { describe, expect, it } from "vite-plus/test";

import {
  extractOpenDesignQuestionForm,
  formatQuestionFormAnswersForDaemon,
} from "./questionForm.ts";

describe("Open Design question form parsing", () => {
  it("extracts form spec and cleans prose text", () => {
    const raw = `Let's align on direction first.\n<question-form id="brief" title="Brand Brief">[{"id":"tone","label":"Visual tone","type":"radio","options":["Minimal","Bold"]}]</question-form>`;
    const result = extractOpenDesignQuestionForm(raw);
    expect(result.cleanedText).toBe("Let's align on direction first.");
    expect(result.form?.formId).toBe("brief");
    expect(result.form?.title).toBe("Brand Brief");
    expect(result.form?.questions).toHaveLength(1);
    expect(result.form?.questions[0]?.options.map((o) => o.label)).toEqual(["Minimal", "Bold"]);

    const formatted = formatQuestionFormAnswersForDaemon(result.form!, { tone: "Minimal" });
    expect(formatted).toBe("[form answers: brief]\nVisual tone: Minimal");
  });
});
