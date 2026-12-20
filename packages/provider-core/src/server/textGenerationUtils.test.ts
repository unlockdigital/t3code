import { describe, expect, it } from "vite-plus/test";

import { sanitizeProjectBrief, sanitizeThreadTitle } from "./textGenerationUtils.ts";

describe("sanitizeThreadTitle", () => {
  it.each([{ raw: '"Fix login redirect"', expected: "Fix login redirect" }])(
    "unwraps only a quote pair around the whole title: $raw",
    ({ raw, expected }) => {
      expect(sanitizeThreadTitle(raw)).toBe(expected);
    },
  );

  it("does not split a flag at the truncation point", () => {
    const prefix = "a".repeat(115);
    expect(sanitizeThreadTitle(`${prefix}🇺🇸 and more words`)).toBe(`${prefix}...`);
  });
});

describe("sanitizeProjectBrief", () => {
  it("keeps complete sentences when the model exceeds the character limit", () => {
    const prefix = "This project preserves research context. ";
    expect(sanitizeProjectBrief(prefix + "Another sentence ".repeat(40))).toBe(prefix.trim());
  });
  it("caps Unicode code points without splitting surrogate pairs", () => {
    const brief = sanitizeProjectBrief("🚀".repeat(510));
    expect(Array.from(brief)).toHaveLength(500);
    expect(brief).not.toContain("\uFFFD");
    expect(brief.endsWith("…")).toBe(true);
  });
  it("keeps short output and normalizes controls", () => {
    expect(sanitizeProjectBrief(" Mission.\n\u0000 Emphasis. ")).toBe("Mission. Emphasis.");
    expect(sanitizeProjectBrief(" ")).toBe("");
  });
});
