import type { SubsidyItem } from "@gikai-lens/schema";

/** 政党交付金の使い道の項目の名前（サイトの表と、データの配布で同じものを使う） */
export const SUBSIDY_LABEL: Readonly<Record<SubsidyItem, string>> = {
  personnel: "人件費",
  utilities: "光熱水費",
  supplies: "備品・消耗品費",
  office: "事務所費",
  organization: "組織活動費",
  election: "選挙関係費",
  publication: "機関紙誌の発行事業費",
  publicity: "宣伝事業費",
  fundraising: "政治資金パーティー開催事業費",
  otherBusiness: "その他の事業費",
  research: "調査研究費",
  donation: "寄附金",
  other: "その他の経費",
};
