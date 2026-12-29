import { describe, expect, it } from "vitest";
import { type ChamberAnswers, topQuestions } from "../src/lib/top-questions.ts";

const chamber = (name: string, over: Partial<ChamberAnswers> = {}): ChamberAnswers => ({
  name,
  lens: {
    "first-term": { count: 3, href: `/${name}/first` },
    women: { count: 2, href: `/${name}/women` },
    "age-70-plus": { count: 1, href: `/${name}/age` },
  },
  turnout: { text: "50.00%", href: `/${name}/turnout` },
  elections: { count: 7, href: `/${name}/elections` },
  ...over,
});

describe("トップの「問いから見る」", () => {
  it("どの問いにも、院ごとの答えを同じ順に並べ、行き先を付ける", () => {
    const qs = topQuestions([chamber("甲院"), chamber("乙院")], "/area/");
    expect(qs).toHaveLength(6);
    for (const q of qs.slice(0, 5))
      expect(q.answers.map((a) => a.chamber)).toEqual(["甲院", "乙院"]);
    expect(qs[0]?.answers[0]).toEqual({ chamber: "甲院", text: "3人", href: "/甲院/first" });
    expect(qs[3]?.answers[1]?.text).toBe("50.00%");
    expect(qs[5]?.answers).toEqual([{ chamber: "", text: "郵便番号から調べる", href: "/area/" }]);
  });
  it("数を出せない院は答えに入れず、答えのない問いは出さない", () => {
    const qs = topQuestions(
      [
        chamber("甲院", { turnout: null, elections: { count: 1, href: "/x" } }),
        chamber("乙院", { lens: {}, turnout: null, elections: { count: 0, href: "/x" } }),
      ],
      "/area/",
    );
    expect(qs.map((q) => q.answers.length)).toEqual([1, 1, 1, 1]);
    expect(qs.some((q) => q.text.includes("投票率") || q.text.includes("党派"))).toBe(false);
  });
});
