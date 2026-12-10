import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { formatDate } from "../src/lib/format.ts";
import { asOfDate, confirmedBy, withFormattedDates } from "../src/lib/notes.ts";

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
