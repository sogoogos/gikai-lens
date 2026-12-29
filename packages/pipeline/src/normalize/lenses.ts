/**
 * 議場レンズの定義（サンプルデータと実データで共通）。
 * 定義の文章は編集方針で決めたもの（docs/plan.md の決定事項4）で、出典から取ったデータではない。
 */
import type { Lens, LensPredicate } from "@gikai-lens/schema";

/**
 * 実データで「準備中」にするレンズと、その理由（画面にそのまま出す）。いまはない。
 * 世襲は、両院の全員に同じ手順の調べを済ませたので外した（決定事項28・57）
 */
export const PENDING_LENSES: Partial<Record<LensPredicate, string>> = {};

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
        "本人が初めて国会議員に当選するより前に、国会議員・首長（知事・市区町村長）・閣僚に就いていた親族（3親等以内の血族・姻族）がいる議員。出典で確認できたものに限ります。",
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
      definition:
        "本人・所属政党・院の公表で、女性と確かめられる議員。人数は、院が公表する会派別の人数です。",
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
