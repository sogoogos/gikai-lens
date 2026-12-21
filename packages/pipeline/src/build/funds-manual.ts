/**
 * 運営者がブラウザで開いて保存した収支報告書の PDF（`pnpm data:funds --manual-dir`）のうち、読むものを選ぶ（決定事項41）。
 * 読むのは、自動の取得を断っている届出先（PREF_FUNDS_BLOCKED）に届け出た、いまの衆議院議員の資金管理団体の
 * 「議員の ID.pdf」だけ。ほかのファイルは読まず、名前と理由を返す（運営者が保存し直せるように）
 */
import type { Dataset } from "@gikai-lens/schema";
import { CHAMBER_IDS } from "../normalize/kokkai-districts.ts";

export interface SavedPdfs {
  /** 読む人の ID */
  ids: string[];
  /** 読まないファイル（「ファイル名（理由）」） */
  unused: string[];
}

export function selectSavedPdfs(
  files: readonly string[],
  ds: Pick<Dataset, "politicalOrganizations" | "memberships">,
  blockedCodes: ReadonlySet<string>,
  requested: ReadonlySet<string> | null,
): SavedPdfs {
  const orgOf = new Map(ds.politicalOrganizations.map((o) => [o.personId, o]));
  const serving = new Set(
    ds.memberships
      .filter((m) => m.chamberId === CHAMBER_IDS.shugiin && m.to === null)
      .map((m) => m.personId),
  );
  const ids: string[] = [];
  const unused: string[] = [];
  for (const f of [...files].sort()) {
    // 隠しファイル（.DS_Store など）は数えない
    if (f.startsWith(".")) continue;
    const id = /^(m\d+)\.pdf$/.exec(f)?.[1];
    const o = id ? orgOf.get(id) : undefined;
    const why = !id
      ? "名前が「議員の ID.pdf」（m135.pdf）の形でない"
      : !serving.has(id)
        ? "いまの衆議院議員でない"
        : !o
          ? "資金管理団体がない"
          : o.filedWith.kind !== "prefecture" || !blockedCodes.has(o.filedWith.prefCode)
            ? "自動の取得を断っている届出先の団体ではない"
            : requested && !requested.has(id)
              ? "--only にない"
              : null;
    if (why || !id) unused.push(`${f}（${why}）`);
    else ids.push(id);
  }
  return { ids, unused };
}
