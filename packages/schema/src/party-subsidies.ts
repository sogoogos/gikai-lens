import { z } from "zod";
import { SourceRef } from "./source.ts";

/** 政党交付金の使い道の項目（総務省の「支出の内訳」の列の順） */
export const SUBSIDY_ITEMS = [
  "personnel",
  "utilities",
  "supplies",
  "office",
  "organization",
  "election",
  "publication",
  "publicity",
  "fundraising",
  "otherBusiness",
  "research",
  "donation",
  "other",
] as const;
export type SubsidyItem = (typeof SUBSIDY_ITEMS)[number];

/** 金額（千円）。null は、資料に「不明」と書かれている */
const Thousands = z.int().nonnegative().nullable();

const SubsidySpending = z.strictObject({
  /** 項目ごとの金額。資料の空欄は 0 */
  items: z.record(z.enum(SUBSIDY_ITEMS), Thousands),
  total: Thousands,
});
export type SubsidySpending = z.infer<typeof SubsidySpending>;

const SubsidyParty = z.strictObject({
  /** 資料に書かれた名前（報告書を出したときの名前） */
  name: z.string().min(1),
  /** いまの政党（parties.json にないときは null） */
  partyId: z.string().min(1).nullable(),
  /** その年に交付された政党交付金の総額 */
  received: Thousands,
  /** 前の年の終わりの基金の残高 */
  fundStart: Thousands,
  /** 政党交付金などによる支出の総額（支部に渡した分は二重に数えない） */
  spent: Thousands,
  /** 経常経費（人件費・事務所費など） */
  running: Thousands,
  /** 政治活動費 */
  activity: Thousands,
  /** その年の終わりの基金の残高 */
  fundEnd: Thousands,
  /** 基金の運用果実（利息など） */
  fundYield: Thousands,
  /**
   * 「交付額＋前の年の残高＋運用果実−支出」と、年末の残高の差（四捨五入の分は 0 にする）。
   * 資料によると、政党交付金の返還があったときなどに差が出る。どちらかが「不明」なら null
   */
  gap: z.int().nullable(),
  /** 支出の内訳：本部・支部の計・合計 */
  headquarters: SubsidySpending,
  branches: SubsidySpending,
  both: SubsidySpending,
});
export type SubsidyParty = z.infer<typeof SubsidyParty>;

/**
 * 政党交付金の使い道（総務省「政党交付金使途等報告書等の概要」と、その説明資料。決定事項75）。
 * 政党交付金とその基金からの支出だけで、党のお金の全部ではない。金額の単位は千円
 */
export const PartySubsidies = SourceRef.extend({
  /** 何年分か（西暦） */
  year: z.int().min(1995),
  /** 支出の内訳の出典（説明資料） */
  breakdownSourceId: z.string().min(1),
  /** 資料の順 */
  parties: z.array(SubsidyParty).min(1),
});
export type PartySubsidies = z.infer<typeof PartySubsidies>;
