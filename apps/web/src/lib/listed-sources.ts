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
 * 「データの出典」のページに並べる出典。
 * 準備中の項目（世襲。決定事項28）だけが使う出典は出さない。並べると、登録した議員と親族が分かるため
 * （議員の公式サイトのプロフィールや、親族の名前が題名に入った歴代内閣のページなど）。
 * hereditaryHidden：世襲を準備中にしている人の ID
 */
export function listedSources(ds: Dataset, hereditaryHidden: Set<string>): Source[] {
  if (hereditaryHidden.size === 0) return ds.sources;

  const hiddenIds = new Set<string>();
  collectSourceIds(
    ds.people.filter((p) => hereditaryHidden.has(p.id)).map((p) => p.hereditary),
    hiddenIds,
  );
  // 準備中でない値（議員の名前・選挙の結果など）からも使われている出典は残す
  const usedElsewhere = new Set<string>();
  const { sources: _sources, pageLastmod: _lastmod, ...rest } = ds;
  collectSourceIds(
    {
      ...rest,
      people: ds.people.map((p) => (hereditaryHidden.has(p.id) ? { ...p, hereditary: null } : p)),
    },
    usedElsewhere,
  );
  return ds.sources.filter((s) => !hiddenIds.has(s.id) || usedElsewhere.has(s.id));
}
