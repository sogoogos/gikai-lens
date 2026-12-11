import { describe, expect, it } from "vitest";
import { electedPartiesOf, electedPartyNote } from "../src/lib/elected-party.ts";

describe("当選したときの党派（決定事項33）", () => {
  it("重複立候補で小選挙区と比例代表の党派が同じなら1つにする", () => {
    expect(electedPartiesOf([{ party: "A党" }, { party: "A党" }])).toEqual(["A党"]);
  });

  it("違えば両方を資料の表記のまま並べる", () => {
    expect(electedPartiesOf([{ party: "A党" }, { party: "B党" }])).toEqual(["A党", "B党"]);
  });

  it("候補者としての行がなければ空", () => {
    expect(electedPartiesOf([])).toEqual([]);
  });

  it("注記に選挙の名前を入れる（党派名の括弧と並ばないように）", () => {
    expect(electedPartyNote("第1回架空選挙")).toBe(
      "第1回架空選挙で届け出た党派です。その後の入党・離党や党名の変更は表しません",
    );
    expect(electedPartyNote(null)).toBe(
      "選挙で届け出た党派です。その後の入党・離党や党名の変更は表しません",
    );
  });
});
