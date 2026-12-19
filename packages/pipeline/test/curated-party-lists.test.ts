import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readCuratedPartyLists } from "../src/curated/party-lists.ts";
import { PARTY_SITES } from "../src/sources/party-sites.ts";

const entry = {
  partyId: "party-a",
  pages: [
    { house: "衆議院", count: 1, members: [{ name: "架空 一郎", kana: "かくう いちろう" }] },
    { house: "参議院", count: 0, members: [] },
  ],
  leader: { title: "代表", name: "見本 花子" },
  checkedAt: "2026-12-19",
};
const dirWith = (file: string, body: unknown) => {
  const dir = mkdtempSync(join(tmpdir(), "party-lists-"));
  writeFileSync(join(dir, file), JSON.stringify(body));
  return dir;
};

describe("運営者が見て登録した政党の一覧", () => {
  it("形式を確かめて読む。フォルダがなければ空", async () => {
    expect(await readCuratedPartyLists(dirWith("party-a.json", entry))).toEqual([entry]);
    expect(await readCuratedPartyLists("/nonexistent/party-lists")).toEqual([]);
  });

  it("人数の違い・片方の院だけ・両院とも0人・ふりがなの形・知らない欄・ファイル名の違いは止める", async () => {
    const [shu] = entry.pages;
    const read = (body: unknown, file = "party-a.json") =>
      readCuratedPartyLists(dirWith(file, body));
    const san = entry.pages[1];
    await expect(read({ ...entry, pages: [{ ...shu, count: 2 }, san] })).rejects.toThrow(
      "count（ページに書かれた人数）と members の数が違う",
    );
    for (const pages of [[shu, shu], [shu]])
      await expect(read({ ...entry, pages })).rejects.toThrow(
        "衆議院と参議院の一覧を、1つずつ書く",
      );
    await expect(
      read({ ...entry, pages: [{ ...shu, count: 0, members: [] }, san] }),
    ).rejects.toThrow("衆議院・参議院とも0人になっている");
    await expect(
      read({
        ...entry,
        pages: [{ ...shu, members: [{ name: "架空 一郎", kana: "カクウ イチロウ" }] }, san],
      }),
    ).rejects.toThrow("形式が違う");
    await expect(read({ ...entry, photo: "x" })).rejects.toThrow("形式が違う");
    await expect(read(entry, "party-b.json")).rejects.toThrow(
      "ファイル名が政党の ID（party-a）と違う",
    );
  });

  it("リポジトリの登録は、登録した一覧を使う党のものだけで、形式が正しい", async () => {
    const dir = fileURLToPath(new URL("../../../data/curated/party-lists/", import.meta.url));
    const byHand = PARTY_SITES.filter((s) => s.byHand).map((s) => s.id);
    expect(byHand).toEqual(["party-komei"]);
    for (const r of await readCuratedPartyLists(dir)) expect(byHand).toContain(r.partyId);
  });
});
