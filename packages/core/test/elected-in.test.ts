import { describe, expect, it } from "vitest";
import { agreesWithElectedTerms, electedInText } from "../src/elected-in.ts";

describe("当選した回（決定事項39）", () => {
  it("総選挙の回次・補欠選挙・繰上当選・年を文にする", () => {
    expect(
      electedInText([
        { term: 46, via: "general" },
        { term: 48, via: "replacement" },
        { term: 49, via: "by-election" },
      ]),
    ).toBe("第46回・第48回の後の繰上当選・第49回の後の補欠選挙");
    expect(electedInText([{ year: 2016 }, { year: 2022 }])).toBe("2016年・2022年");
  });

  it("候補者の行が、当選した回と食い違わないか", () => {
    const terms = [
      { term: 47, via: "general" as const },
      { term: 48, via: "replacement" as const },
      { term: 50, via: "general" as const },
    ];
    const row = (
      elected: boolean,
      status: "new" | "incumbent" | "former" | null,
      prWinner?: true,
    ) => ({ elected, status, ...(prWinner ? { prWinner } : {}) });
    expect(agreesWithElectedTerms(row(true, "new"), 47, terms)).toBe(true);
    expect(agreesWithElectedTerms(row(false, "new", true), 47, terms)).toBe(true);
    expect(agreesWithElectedTerms(row(false, "new"), 47, terms)).toBe(false);
    expect(agreesWithElectedTerms(row(true, "incumbent"), 47, terms)).toBe(false);
    // 第48回は総選挙では落選し、その後に繰上当選
    expect(agreesWithElectedTerms(row(false, "incumbent"), 48, terms)).toBe(true);
    expect(agreesWithElectedTerms(row(true, "incumbent"), 48, terms)).toBe(false);
    expect(agreesWithElectedTerms(row(false, "former"), 49, terms)).toBe(true);
    expect(agreesWithElectedTerms(row(false, "new"), 49, terms)).toBe(false);
    expect(agreesWithElectedTerms(row(true, null), 50, terms)).toBe(true);
    expect(agreesWithElectedTerms(row(false, "new"), 46, terms)).toBe(true);
    expect(agreesWithElectedTerms(row(false, "former"), 46, terms)).toBe(false);
  });
});
