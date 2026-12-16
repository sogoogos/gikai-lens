import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readCuratedDepartures } from "../src/curated/departures.ts";

const entry = {
  membershipId: "ms-m1-shugiin",
  personId: "m1",
  name: "架空 一郎",
  lastDay: "2026-12-12",
  source: {
    url: "https://example.com/koho",
    title: "架空の公報",
    publisher: "衆議院",
    retrievedAt: "2026-12-17",
    licenseId: "shugiin",
  },
  checkedAt: "2026-12-17",
};
const dirWith = (file: string, json: unknown) => {
  const dir = mkdtempSync(join(tmpdir(), "departures-"));
  writeFileSync(join(dir, file), JSON.stringify(json));
  return dir;
};

describe("在職の終わりの日の登録（data/curated/departures/）", () => {
  it("ファイルを読む。フォルダがなければ空", async () => {
    expect(await readCuratedDepartures(dirWith("ms-m1-shugiin.json", entry))).toEqual([entry]);
    expect(await readCuratedDepartures("/nonexistent/departures")).toEqual([]);
  });

  it("日が分からないときは、lastDay と source を両方 null にする（片方だけは止める）", async () => {
    const unknown = { ...entry, lastDay: null, source: null };
    expect(await readCuratedDepartures(dirWith("ms-m1-shugiin.json", unknown))).toEqual([unknown]);
    for (const half of [
      { ...entry, lastDay: null },
      { ...entry, source: null },
    ])
      await expect(readCuratedDepartures(dirWith("ms-m1-shugiin.json", half))).rejects.toThrow(
        "lastDay と source は、両方書くか、両方 null にする",
      );
  });

  it("ファイル名が在職の ID と違う、議員でなくなった理由を書いた、などは止める", async () => {
    await expect(readCuratedDepartures(dirWith("ms-m2-shugiin.json", entry))).rejects.toThrow(
      "ファイル名が在職の ID",
    );
    await expect(
      readCuratedDepartures(dirWith("ms-m1-shugiin.json", { ...entry, reason: "辞職" })),
    ).rejects.toThrow("形式が違う");
  });
});
