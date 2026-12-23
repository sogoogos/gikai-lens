import type { Dataset, Source } from "@gikai-lens/schema";

/** 値から出典 ID（sourceId・sourceIds）を再帰的に集める */
function collectSourceIds(value: unknown, out: Set<string>): void {
  if (Array.isArray(value)) {
    for (const v of value) collectSourceIds(v, out);
  } else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      if (k === "sourceId" && typeof v === "string") out.add(v);
      else if (k === "sourceIds" && Array.isArray(v)) {
        for (const id of v) if (typeof id === "string") out.add(id);
      } else collectSourceIds(v, out);
    }
  }
}

/**
 * 「データの出典」のページに並べる出典（いま表示しているデータの出典）。
 * 次のデータだけが使う出典は出さない：
 * - 準備中の項目（世襲。決定事項28）。並べると、登録した議員と親族が分かるため
 *   （議員の公式サイトのプロフィールや、親族の名前が題名に入った歴代内閣のページなど）
 * - 政治資金の欄を準備中にしている議員の政治団体（資金管理団体。政治資金の数値と一緒に出す。決定事項31）と、
 *   その収支報告書の読み取り結果（衆議院議員全員がそろうまで準備中）
 * - 議員に関係する政治団体の名簿と収支報告書（画面に出すまで。決定事項49・52）
 * hereditaryHidden：世襲を準備中にしている人の ID
 * fundsHidden：政治資金の欄を準備中にしている人の ID
 */
export function listedSources(
  ds: Dataset,
  hereditaryHidden: Set<string>,
  fundsHidden: Set<string>,
  /** 議員ページに出しているか（core の relatedFundsByPerson。出していなければ、出典も並べない） */
  relatedShown = false,
): Source[] {
  const hiddenIds = new Set<string>();
  collectSourceIds(
    ds.people.filter((p) => hereditaryHidden.has(p.id)).map((p) => p.hereditary),
    hiddenIds,
  );
  const shownFundIds = new Set<string>();
  for (const x of [...ds.politicalOrganizations, ...ds.fundReports])
    collectSourceIds(x, fundsHidden.has(x.personId) ? hiddenIds : shownFundIds);
  // 議員に関係する政治団体と、その収支報告書（決定事項49・50）
  collectSourceIds(
    [ds.relatedOrganizations, ds.relatedFundReports],
    relatedShown ? shownFundIds : hiddenIds,
  );
  if (hiddenIds.size === 0) return ds.sources;
  // 表示しているほかの値（議員の名前・選挙の結果など）からも使われている出典は残す
  const usedElsewhere = new Set<string>();
  const {
    sources: _sources,
    pageLastmod: _lastmod,
    politicalOrganizations: _orgs,
    relatedOrganizations: _related,
    fundReports: _reports,
    relatedFundReports: _relatedReports,
    ...rest
  } = ds;
  collectSourceIds(
    {
      ...rest,
      people: ds.people.map((p) => (hereditaryHidden.has(p.id) ? { ...p, hereditary: null } : p)),
    },
    usedElsewhere,
  );
  // 政治資金の欄を出している人の団体・読み取り結果の出典も残す
  for (const id of shownFundIds) usedElsewhere.add(id);
  return ds.sources.filter((s) => !hiddenIds.has(s.id) || usedElsewhere.has(s.id));
}
