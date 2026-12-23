import { describe, expect, it } from "vitest";
import { districtNameParts } from "../src/lib/district-name.ts";

describe("選挙区の名前を、改行してよい所で分ける", () => {
  it.each([
    ["見本県第1区", ["見本県", "第1区"]],
    ["見本県第12区", ["見本県", "第12区"]],
    ["架空ブロック（比例）", ["架空", "ブロック", "（比例）"]],
    ["見本県選挙区", ["見本県", "選挙区"]],
    ["比例代表（全国）", ["比例代表", "（全国）"]],
    ["データなし", ["データなし"]],
  ])("%s", (name, parts) => {
    expect(districtNameParts(name)).toEqual(parts);
    expect(districtNameParts(name).join("")).toBe(name);
  });
});
