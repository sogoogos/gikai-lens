import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { partyListedNote, partyListName, partyMovedNote } from "@gikai-lens/core";
import { describe, expect, it } from "vitest";
import { formatDate } from "../src/lib/format.ts";
import {
  asOfDate,
  confirmedBy,
  listedPeriodBy,
  partyListCheckNote,
  withFormattedDates,
} from "../src/lib/notes.ts";

describe("注記から読む値", () => {
  it("始まりの日が確かめた日のとき、確かめた資料を返す", () => {
    expect(confirmedBy("就任日ではなく、首相官邸の名簿（架空内閣 閣僚等名簿）で確かめた日")).toBe(
      "首相官邸の名簿（架空内閣 閣僚等名簿）",
    );
    expect(confirmedBy("就任日ではなく、議員プロフィールで確かめた日")).toBe("議員プロフィール");
    expect(
      confirmedBy("会派に入った日ではなく、衆議院の議員一覧（2026-09-28現在）で確かめた日"),
    ).toBe("衆議院の議員一覧（2026-09-28現在）");
  });

  it("形の違う注記・注記なしは null（画面は注記をそのまま出す）", () => {
    expect(confirmedBy(undefined)).toBeNull();
    expect(confirmedBy("")).toBeNull();
    expect(confirmedBy("臨時代理")).toBeNull();
    // 終わりの日の説明が続くもの（会派を離れた議員）は、始まりの日だけの注記ではない
    expect(
      confirmedBy(
        "会派に入った日ではなく、衆議院の議員一覧（2026-09-28現在）で確かめた日。終わりの日は、会派を離れた日ではなく、衆議院の議員一覧（2026-11-01現在）で変わっていたことを確かめた日の前日",
      ),
    ).toBeNull();
  });

  it("資料の時点の注記の日付", () => {
    expect(asOfDate("2026-09-28現在")).toBe("2026-09-28");
    expect(asOfDate("2026年9月28日現在")).toBeNull();
    expect(asOfDate(undefined)).toBeNull();
  });

  it("資料の名前の中の日付を、画面の書き方にそろえる", () => {
    expect(withFormattedDates("参議院役員等一覧（2026-12-08現在）", formatDate)).toBe(
      "参議院役員等一覧（2026年12月8日現在）",
    );
    expect(withFormattedDates("議員プロフィール", formatDate)).toBe("議員プロフィール");
  });
});

// 取り込みが書く注記の形が変わったら、ここで気づく（画面は「〇日〜」の書き方に戻ってしまうため）
describe("データの注記の形", () => {
  const root = resolve(import.meta.dirname, "../../..");
  const read = (path: string) => JSON.parse(readFileSync(resolve(root, path), "utf8"));

  // 就任した日が分かっている役職（注記なし・別の注記）は、正しいデータなので見ない
  it("実データの役職の「確かめた日」の注記は、どれも確かめた資料を読める", () => {
    const roles: { kind: string; note?: string }[] = read("data/normalized/roles.json");
    const confirmed = roles.filter((r) => r.note?.includes("確かめた日"));
    // 取り込みの言い回しが変わって0件になったら、何も確かめずに通ってしまう
    expect(confirmed.length).toBeGreaterThan(0);
    expect(confirmed.filter((r) => confirmedBy(r.note) === null)).toEqual([]);
  });

  it("実データの会派の女性議員数の注記は、どれも資料の時点を読める", () => {
    for (const chamber of ["shugiin", "sangiin"]) {
      const factions: { womenCount?: { note?: string } }[] = read(
        `data/normalized/kokkai/${chamber}/factions.json`,
      );
      const notes = factions.flatMap((f) => (f.womenCount ? [f.womenCount.note] : []));
      expect(notes.filter((n) => asOfDate(n) === null)).toEqual([]);
    }
  });
});

describe("政党の一覧で確かめた所属の注記（決定事項33）", () => {
  const list = partyListName("A党");

  it("取り込みが書く形を、画面が読める（いまの所属は confirmedBy、終わった所属は listedPeriodBy）", () => {
    expect(list).toBe("A党の所属国会議員の一覧");
    expect(confirmedBy(partyListedNote(list, false))).toBe("A党の所属国会議員の一覧");
    expect(listedPeriodBy(partyListedNote(list, true))).toEqual({
      from: "A党の所属国会議員の一覧",
      to: "A党の所属国会議員の一覧",
      moved: false,
    });
  });

  it("ほかの党の一覧に載ったので終わらせた所属は、載ったほうの一覧の名前を返す（決定事項83）", () => {
    const note = partyMovedNote(list, partyListName("B党"));
    expect(listedPeriodBy(note)).toEqual({
      from: "A党の所属国会議員の一覧",
      to: "B党の所属国会議員の一覧",
      moved: true,
    });
    expect(confirmedBy(note)).toBeNull();
    expect(note).not.toContain("載っていない");
  });

  it("終わった所属の注記は、始まりの日だけの注記として読まない。いまの所属の注記は期間として読まない", () => {
    expect(confirmedBy(partyListedNote(list, true))).toBeNull();
    expect(listedPeriodBy(partyListedNote(list, false))).toBeNull();
    expect(listedPeriodBy(undefined)).toBeNull();
    expect(listedPeriodBy("臨時代理")).toBeNull();
  });
});

describe("どの政党の一覧にも載っていない議員に添える文（決定事項33・44）", () => {
  const format = (d: string) => `〈${d}〉`;
  it("毎日確かめている党と、運営者が見て登録した党の、確かめた日を分けて書く", () => {
    const check = {
      date: "2026-12-25",
      parties: 12,
      separately: [{ name: "A党", date: "2026-12-19" }],
    };
    expect(partyListCheckNote(check, format)).toBe(
      "〈2026-12-25〉に、12党の所属国会議員の一覧で確かめました。A党の一覧は、〈2026-12-19〉に確かめました。",
    );
    expect(partyListCheckNote({ ...check, separately: [] }, format)).toBe(
      "〈2026-12-25〉に、12党の所属国会議員の一覧で確かめました。",
    );
  });
});
