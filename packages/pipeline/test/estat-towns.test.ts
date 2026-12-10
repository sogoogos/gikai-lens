import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ESTAT_TOWNS, ESTAT_TOWNS_FILE, EstatTownsFile } from "../src/sources/estat-towns.ts";

const repoRoot = resolve(import.meta.dirname, "../../..");

describe("国勢調査の町丁・字の名前の一覧（data/reference/）", () => {
  const file = EstatTownsFile.parse(
    JSON.parse(readFileSync(resolve(repoRoot, ESTAT_TOWNS_FILE), "utf8")),
  );

  it("スキーマに合い、出典の情報が e-Stat のもの", () => {
    expect(file.title).toBe(ESTAT_TOWNS.title);
    expect(file.publisher).toBe(ESTAT_TOWNS.publisher);
    expect(file.pageUrl).toBe(ESTAT_TOWNS.pageUrl);
  });

  it("市区町村はコードの順に1回ずつ。URL はその市区町村の境界データ、町名は重複なく並んでいる", () => {
    const codes = file.municipalities.map((m) => m.code);
    expect(codes).toEqual([...new Set(codes)].sort());
    for (const m of file.municipalities) {
      expect(m.url).toBe(ESTAT_TOWNS.downloadUrl(m.code));
      expect(m.towns.length).toBeGreaterThan(0);
      expect(m.towns).toEqual([...new Set(m.towns)].sort());
    }
  });
});
