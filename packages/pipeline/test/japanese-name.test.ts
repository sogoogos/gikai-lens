import { describe, expect, it } from "vitest";
import { comparableReading, kanaFlags } from "../src/util/japanese-name.ts";

describe("読みを比べるための形", () => {
  it("ひらがなにし、長音の「ー」を前の字に続く母音にする（お段は「う」、え段は「い」）", () => {
    expect(comparableReading("コータロー")).toBe("こうたろう");
    expect(comparableReading("ユージ")).toBe("ゆうじ");
    expect(comparableReading("ショーコ")).toBe("しょうこ");
    expect(comparableReading("ケータ")).toBe("けいた");
    expect(comparableReading("マーサ")).toBe("まあさ");
    expect(comparableReading("かくう いちろう")).toBe("かくういちろう");
    // 前の字がなければそのまま。「おお」と「おう」は同じとみない
    expect(comparableReading("ーあ")).toBe("ーあ");
    expect(comparableReading("おおた")).not.toBe(comparableReading("オータ"));
  });
});

describe("名前の1字ずつが、かなか", () => {
  const flags = (s: string) =>
    kanaFlags(s)
      .map((k) => (k ? "か" : "漢"))
      .join("");
  it("漢字にはさまれた大きい ツ・カ・ケ は、小さい字と同じに、かなとみない", () => {
    expect(flags("仮ツ置 一郎")).toBe("漢漢漢漢漢");
    expect(flags("仮ケ置 いちろう")).toBe("漢漢漢かかかか");
    expect(flags("仮ッ置 一郎")).toBe("漢漢漢漢漢");
  });
  it("姓と名をまたいで漢字にはさまれた字や、はしの字、ほかのカタカナは、かな", () => {
    expect(flags("仮置 ツ子")).toBe("漢漢か漢");
    expect(flags("仮ツ 一郎")).toBe("漢か漢漢");
    expect(flags("仮置 ノブ子")).toBe("漢漢かか漢");
    expect(flags("仮ツツ置 一郎")).toBe("漢かか漢漢漢");
  });
});
