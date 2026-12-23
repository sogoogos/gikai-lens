/**
 * 読み取り済みの収支報告書の PDF が、届出先のサイトで差し替わっていないかを確かめる（#78・決定事項31・41）。
 * 団体が訂正を届け出ると、PDF が差し替わる。古い数値を載せ続けないように、夜間の取り込みのあとに少しずつ確かめ、
 * 変わっていれば Issue で知らせる（読み直しは費用がかかるので、運営者が「政治資金の取り込み」で動かす）。
 *
 * PDF は、ハッシュを計算するためだけに取得し、保存しない。中身は読まず、Claude にも送らない。
 */
import { createHash } from "node:crypto";
import type { Dataset, FundReport, PoliticalOrganization } from "@gikai-lens/schema";
import type { PoliteFetcher } from "../fetch/http.ts";
import { errorDetail, type FundsOffice, type LocatedReport } from "./funds.ts";
import { isRelatedOrgId } from "./related-funds.ts";

/** 全部の報告書を、この日数で1回りする */
export const RECHECK_DAYS = 30;

/**
 * 変わり方（Issue に書く文は、夜間のワークフローで決める）。
 * replaced：PDF が差し替わっている。unresolved：一覧で報告書を決められなくなった（読み直す前に登録を確かめる）。
 * listed：一覧になかった報告書が載った。moved：PDF は同じだが、出典の URL が変わった（いまのリンクが切れていることがある）
 */
export type RecheckChange = "replaced" | "unresolved" | "listed" | "moved";

export type RecheckResult = { orgId: string; personId: string; year: number } & (
  | { kind: "same" }
  | { kind: "changed"; change: RecheckChange; detail: string }
  | { kind: "failed"; detail: string }
);

type Target = { org: PoliticalOrganization; report: FundReport };

/**
 * 確かめる報告書：読んだ PDF のハッシュがあるものと、「報告書が見つからない」もの（あとから載ることがある）。
 * 年分は、画面に出している年分（shownYear。まだ出していなければ、いちばん新しい年分）から後。次の年分を読み始めても、
 * 画面に出している年分の確かめが途切れないようにするため。
 * 届出先ごとにまとめて並べ、days 回に等分する（1晩に読む一覧のページを少なくするため）。turn は何回目か（0〜days-1）。
 * turn が null なら全部
 */
export function recheckTargets(
  ds: Pick<Dataset, "fundReports" | "politicalOrganizations">,
  shownYear: number | null,
  turn: number | null,
  days = RECHECK_DAYS,
): Target[] {
  const from = shownYear ?? Math.max(0, ...ds.fundReports.map((r) => r.year));
  const orgById = new Map(ds.politicalOrganizations.map((o) => [o.id, o]));
  const officeOf = (o: PoliticalOrganization) =>
    o.filedWith.kind === "minister" ? "00" : o.filedWith.prefCode;
  const num = (o: PoliticalOrganization) => Number(o.personId.replace(/\D/g, ""));
  const all = ds.fundReports
    .flatMap((report) => {
      const org = orgById.get(report.orgId);
      // 運営者がブラウザで保存した PDF（自動の取得を受け付けない届出先）は、自動では確かめられない
      const checkable =
        (report.pdf !== undefined && !report.pdf.manual) || report.status === "not-found";
      return report.year >= from && checkable && org ? [{ org, report }] : [];
    })
    .sort(
      (a, b) =>
        a.report.year - b.report.year ||
        officeOf(a.org).localeCompare(officeOf(b.org)) ||
        num(a.org) - num(b.org),
    );
  return turn === null ? all : all.filter((_, i) => Math.floor((i * days) / all.length) === turn);
}

/** その日が何回目か（日本時間の日付から決める。どこにも記録しなくて済むように） */
export function recheckTurn(today: string, days = RECHECK_DAYS): number {
  return Math.floor(Date.parse(`${today}T00:00:00Z`) / 86_400_000) % days;
}

export async function recheckFundReports(
  targets: readonly Target[],
  args: {
    fetcher: PoliteFetcher;
    /** 届出先の一覧を開く（1回の実行で1度だけ） */
    officeOf: (org: PoliticalOrganization, year: number) => Promise<FundsOffice>;
    personName: (personId: string) => string;
    /** いまのデータの、出典の URL */
    sourceUrl: (sourceId: string) => string | undefined;
    /** 時間が来たら true。残りは確かめずに終わる（それまでに確かめた分は知らせる） */
    timeUp?: () => boolean;
  },
): Promise<RecheckResult[]> {
  const out: RecheckResult[] = [];
  for (const { org, report } of targets) {
    const of = { orgId: org.id, personId: org.personId, year: report.year };
    if (args.timeUp?.()) {
      out.push({ ...of, kind: "failed", detail: "時間が足りず、確かめていない" });
      continue;
    }
    let hit: LocatedReport | null = null;
    try {
      const office = await args.officeOf(org, report.year);
      hit = await office.locate(org, args.personName(org.personId));
      if (report.status === "not-found" && hit.kind !== "unresolved") {
        out.push(
          hit.kind === "found"
            ? { ...of, kind: "changed", change: "listed", detail: "一覧になかった報告書が載った" }
            : { ...of, kind: "same" },
        );
        continue;
      }
      if (hit.kind !== "found") {
        out.push({
          ...of,
          kind: "changed",
          change: "unresolved",
          detail: `一覧で報告書を決められなくなった（${hit.kind === "absent" ? hit.note : hit.detail}）`,
        });
        continue;
      }
      const { body } = await args.fetcher.get(hit.pdfUrl);
      const digest = createHash("sha256").update(body).digest("hex");
      const moved = hit.source.url !== args.sourceUrl(report.sourceId);
      out.push(
        digest === report.pdf?.sha256
          ? moved
            ? {
                ...of,
                kind: "changed",
                change: "moved",
                detail: "PDF は同じだが、出典の URL が変わっている",
              }
            : { ...of, kind: "same" }
          : {
              ...of,
              kind: "changed",
              change: "replaced",
              detail: `PDF が、${report.checkedOn} に読んだものと違う${hit.note ? `（${hit.note.replace(/。$/, "")}）` : ""}`,
            },
      );
    } catch (e) {
      const detail =
        hit?.kind === "found" ? errorDetail(e, hit) : e instanceof Error ? e.message : String(e);
      out.push({ ...of, kind: "failed", detail });
    }
  }
  return out;
}

/** 読み直しの頼み（届出先と公表の回ごと）。「政治資金の取り込み」の入力になる */
export interface RereadRequest {
  office: "minister" | "prefecture";
  /** minister は定期公表の回（SS20261127）、prefecture は年分（2025） */
  edition: string;
  /** 資金管理団体ではなく、ほかの国会議員関係政治団体（読み直すときに --related を付ける） */
  related: boolean;
  items: { personId: string; change: RecheckChange }[];
}

export function rereadRequests(
  results: readonly RecheckResult[],
  ds: Pick<Dataset, "politicalOrganizations">,
  /** その年分を読んだときの、総務省の定期公表の回 */
  publicationOf: (year: number) => string | null,
): RereadRequest[] {
  const orgOf = new Map(ds.politicalOrganizations.map((o) => [o.id, o]));
  const out = new Map<string, RereadRequest>();
  for (const r of results) {
    const office = orgOf.get(r.orgId)?.filedWith.kind;
    if (r.kind !== "changed" || !office) continue;
    const edition = office === "minister" ? (publicationOf(r.year) ?? "") : String(r.year);
    const related = isRelatedOrgId(r.orgId);
    const key = `${office} ${edition} ${related}`;
    const request = out.get(key) ?? { office, edition, related, items: [] };
    request.items.push({ personId: r.personId, change: r.change });
    out.set(key, request);
  }
  return [...out.values()];
}

/** 夜間の取り込みの Pull Request の本文に足す注意（なければ空）。読み直し方は Issue に書く */
export function recheckNotes(
  results: readonly RecheckResult[],
  ds: Pick<Dataset, "politicalOrganizations">,
  personName: (personId: string) => string,
): string[] {
  const orgOf = new Map(ds.politicalOrganizations.map((o) => [o.id, o]));
  const who = (r: RecheckResult & { detail: string }) =>
    `${personName(r.personId)}（${r.personId}）・${orgOf.get(r.orgId)?.name}（${r.year}年分）：${r.detail}`;
  const changed = results.flatMap((r) => (r.kind === "changed" ? [who(r)] : []));
  const failed = results.flatMap((r) => (r.kind === "failed" ? [who(r)] : []));
  return [
    ...(changed.length > 0
      ? [
          `収支報告書が差し替わっている（読み直し方は Issue「収支報告書の差し替えを読み直す」に書いた）：${changed.join("／")}`,
        ]
      : []),
    ...(failed.length > 0
      ? [
          `収支報告書が差し替わっていないかを確かめられなかった（${RECHECK_DAYS}日後にまた確かめる）：${failed.join("／")}`,
        ]
      : []),
  ];
}
