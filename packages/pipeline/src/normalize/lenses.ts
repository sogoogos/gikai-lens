/**
 * 議場レンズの定義（サンプルデータと実データで共通）。
 * 定義の文章は編集方針で決めたもの（docs/plan.md の決定事項4）で、出典から取ったデータではない。
 */
import type { Lens, LensPredicate } from "@gikai-lens/schema";

/**
 * 実データで「準備中」にするレンズと、その理由（決定事項28）。
 * 世襲は議員ごとに出典を調べている途中で、登録した人数が世襲の議員の数に見えるため、
 * 調べ方を決めて、いまの議員全員を調べ終えるまで出さない。調べ終えたらここから外す
 */
export const PENDING_LENSES: Partial<Record<LensPredicate, string>> = {
  hereditary:
    "議員ごとに出典を調べている途中です。調べ終えるまで、該当する議員と人数は出していません。",
};

export function kokkaiLenses(
  chamberIds: string[],
  pending: Partial<Record<LensPredicate, string>> = {},
): Lens[] {
  return withPending(pending, [
    {
      id: "lens-all",
      slug: null,
      chamberIds,
      predicate: "all",
      label: "すべて",
      definition: "すべての議員。",
      order: 0,
    },
    {
      id: "lens-hereditary",
      slug: "hereditary",
      chamberIds,
      predicate: "hereditary",
      label: "世襲",
      definition:
        "本人の3親等以内の血族・姻族に、国会議員・首長（知事・市区町村長）・閣僚の経験者がいる議員。出典で確認できたものに限ります。",
      order: 1,
    },
    {
      id: "lens-first-term",
      slug: "first-term",
      chamberIds,
      predicate: "first-term",
      label: "当選1回",
      definition: "その院での当選回数が1回の議員。",
      order: 2,
    },
    {
      id: "lens-women",
      slug: "women",
      chamberIds,
      predicate: "female",
      label: "女性",
      definition: "公的資料で性別が女性と記載されている議員。",
      order: 3,
    },
    {
      id: "lens-ex-bureaucrat",
      slug: "ex-bureaucrat",
      chamberIds,
      predicate: "ex-bureaucrat",
      label: "元官僚",
      definition:
        "中央省庁（府省庁）に採用されて職員として勤務した経歴が出典で確認できる議員。自治体職員・独立行政法人・議員秘書のほか、自衛官・検察官・大使館の専門調査員・民間からの出向の経歴は含みません。",
      order: 4,
    },
    {
      id: "lens-age-70-plus",
      slug: "age-70-plus",
      chamberIds,
      predicate: "age-70-plus",
      label: "70歳以上",
      definition: "基準日時点で満70歳以上の議員。",
      order: 5,
    },
  ]);
}

function withPending(pending: Partial<Record<LensPredicate, string>>, lenses: Lens[]): Lens[] {
  return lenses.map((l) => {
    const reason = pending[l.predicate];
    return reason ? { ...l, pending: reason } : l;
  });
}
