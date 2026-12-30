import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  PAST_ELECTIONS_FILE,
  PastElectionsFile,
  pastElectionsFrom,
} from "../src/sources/estat-past-elections.ts";

const file = PastElectionsFile.parse(
  JSON.parse(readFileSync(join(import.meta.dirname, "../../..", PAST_ELECTIONS_FILE), "utf8")),
);

describe("書き写した古い総選挙の表（data/reference/past-elections.json。決定事項71）", () => {
  it("第39〜44回の6回が古い順にあり、党派別の合計が表の計と合う", () => {
    expect(file.rounds.map((r) => /第(\d+)回/.exec(r.name)?.[1])).toEqual(
      ["39", "40", "41", "42", "43", "44"], // 平成のはじめから、結果のページのある第45回の前まで
    );
    expect(file.rounds.map((r) => r.total)).toEqual([512, 511, 500, 480, 480, 480]);
    for (const r of file.rounds)
      expect(
        r.parties.reduce((n, p) => n + p.seats, 0),
        r.name,
      ).toBe(r.total);
    expect(file.rounds.map((r) => r.date)).toEqual(file.rounds.map((r) => r.date).sort());
  });

  it("投票日はすべて日曜日（日付の写し間違いを見つける）", () => {
    for (const r of file.rounds)
      expect(new Date(`${r.date}T00:00:00Z`).getUTCDay(), r.name).toBe(0);
  });

  it("同じ略称は、どの回でも同じ名前にする", () => {
    const names = new Map<string, string>();
    for (const p of file.rounds.flatMap((r) => r.parties)) {
      if (!p.printed) continue;
      expect(names.get(p.printed) ?? p.party).toBe(p.party);
      names.set(p.printed, p.party);
    }
  });

  it("出典を付けてデータにする", () => {
    const { pastElections, source } = pastElectionsFrom(file);
    expect(pastElections.sourceId).toBe(source.id);
    expect(source.licenseId).toBe("gov-standard-2.0");
  });
});
