import { expect, it } from "@effect/vitest";

import { clickableTree } from "./clickableTree.ts";

const page = `- generic [ref=e1] [box=0,0,800,600]:
  - heading "Invoices" [level=1] [ref=e2]
  - paragraph [ref=e3]: A long description nobody needs.
  - link "Home" [ref=e4] [cursor=pointer]:
    - /url: /
  - generic [ref=e5] [cursor=pointer]:
    - img [ref=e6]
    - generic [ref=e7] [cursor=pointer]: Settings
  - 'button "Delete: March" [disabled] [ref=e8]'
  - textbox [ref=e9]:
    - /placeholder: you@example.com
  - combobox "Country" [ref=e10]:
    - option "Norway" [selected]
    - option "Peru"`;

it("lists only what can be clicked or typed into, with a label for each", () => {
  expect(clickableTree(page, 20_000)).toBe(
    [
      '- heading "Invoices" [level=1] [ref=e2]',
      '- link "Home" [ref=e4]',
      '- generic [ref=e5] "Settings"',
      "- 'button \"Delete: March\" [disabled] [ref=e8]'",
      '- textbox [ref=e9] "you@example.com"',
      '- combobox "Country" [ref=e10] options: Norway, Peru',
    ].join("\n"),
  );
});

it("says how many controls did not fit", () => {
  const many = Array.from({ length: 50 }, (_, index) => `- button "Row ${index}" [ref=e${index}]`);
  const listed = clickableTree(many.join("\n"), 200);
  expect(listed.length).toBeLessThanOrEqual(200);
  expect(listed).toMatch(/\(\d+ more not shown\)$/);
});
