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
  it("国会議員と人口の問いは、人口のデータがあるときだけ出す", () => {
    const text = "議員の年代と女性の割合を、人口と並べると？";
    const has = (href: string | null) =>
      topQuestions([chamber("甲院")], "/area/", href).find((q) => q.text === text)?.answers;
    expect(has(null)).toBeUndefined();
    expect(has("/kokkai/population/")).toEqual([
      { chamber: "", text: "並べて見る", href: "/kokkai/population/" },
    ]);
  });
  it("同い年の議員の問いは、議員の生まれた年がそろっているときだけ出す", () => {
    const text = "自分と同い年の議員は、何人いる？";
    const has = (href: string | null) =>
      topQuestions([chamber("甲院")], "/area/", null, href).find((q) => q.text === text)?.answers;
    expect(has(null)).toBeUndefined();
    expect(has("/kokkai/same-age/")).toEqual([
      { chamber: "", text: "生まれ年を選ぶ", href: "/kokkai/same-age/" },
    ]);
  });
  it("どの院も数を出せない問いは出さない", () => {
    const none = { "first-term": "準備中", women: "準備中", "age-70-plus": "準備中" };
    const qs = topQuestions([chamber("甲院", { lens: none })], "/area/");
    expect(qs.map((q) => q.answers[0]?.text)).toEqual(["50.00%", "7回分", "郵便番号から調べる"]);
  });
  it("数を出せない院は、わけをリンクなしで並べる。投票率・選挙の回がない院は答えに入れない", () => {
    const qs = topQuestions(
      [
        chamber("甲院", { turnout: null, elections: { count: 1, href: "/x" } }),
        chamber("乙院", {
          lens: { "first-term": "準備中", women: "解散中", "age-70-plus": "データなし" },
          turnout: null,
          elections: { count: 0, href: "/x" },
        }),
      ],
      "/area/",
    );
    expect(qs.map((q) => q.answers.map((a) => a.text))).toEqual([
      ["3人", "準備中"],
      ["2人", "解散中"],
      ["1人", "データなし"],
      ["郵便番号から調べる"],
    ]);
    expect(qs[0]?.answers[1]?.href).toBeNull();
    expect(qs.some((q) => q.text.includes("投票率") || q.text.includes("党派"))).toBe(false);
  });
});
