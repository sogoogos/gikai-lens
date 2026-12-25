/**
 * 収支報告書の探し方。届出先（総務大臣・都道府県の選挙管理委員会）ごとに、公表の一覧から報告書の PDF を見つける
 * （#78・docs/plan.md の決定事項31・41）。見つけたあとの読み取りは、どちらも同じ（build/funds.ts）。
 */
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Prefecture, Source } from "@gikai-lens/schema";
import { obtain } from "../fetch/cached.ts";
import type { PoliteFetcher } from "../fetch/http.ts";
import {
  findPrefFundsRow,
  PREF_FUNDS_BLOCKED,
  PREF_FUNDS_SITES,
  type PrefFundsBlocked,
  type PrefFundsRow,
  type PrefFundsSite,
  type PrefFundsYear,
  parsePrefFundsPage,
  similarOrgNames,
} from "../sources/pref-funds.ts";
import { decodePage } from "../sources/soumu-election.ts";
import { normalizeName } from "../sources/soumu-fund-orgs.ts";
import { type FundsIndexRow, parseFundsIndex, SOUMU_FUNDS } from "../sources/soumu-funds.ts";
import { jstDate } from "../util/date.ts";
import { comparableName } from "../util/japanese-name.ts";
import type { FundsOffice } from "./funds.ts";

/**
 * 一覧の団体名。同じ名前の団体があると、一覧は団体名のあとに議員の名前を付ける（「真政会(石田 真敏)」）ので、それを除く
 */
export function indexOrgName(row: FundsIndexRow): string {
  const m = /^(.*)[(（]([^()（）]+)[)）]$/.exec(row.orgName);
  return m?.[1] && comparableName(m[2] ?? "") === comparableName(row.name) ? m[1] : row.orgName;
}

/**
 * 一覧の行のうち、その議員のその団体。氏名と団体名が両方合う行が1つならそれ。
 * 氏名の書き方が違う（衆議院の議員一覧は通称・かな書きのことがある）ときは、一覧にその団体名が1つだけならそれ
 */
export function findIndexRow(
  rows: readonly FundsIndexRow[],
  personName: string,
  orgName: string,
): { row: FundsIndexRow; nameDiffers: boolean } | null {
  // 公職の種類では絞らない（一覧はその年分の公職で載せる。前の年に参議院議員だった人は「参議院議員」）
  const sameOrg = rows.filter((r) => normalizeName(indexOrgName(r)) === normalizeName(orgName));
  const both = sameOrg.filter((r) => comparableName(r.name) === comparableName(personName));
  if (both.length === 1 && both[0]) return { row: both[0], nameDiffers: false };
  // 団体名だけで照合するのは、一覧でその団体名が1つだけのとき（同じ名前の団体があると、一覧は団体名に
  // 「(議員の名前)」を付ける。その印のある団体は、ほかの議員の団体かもしれないので、氏名も合わないと使わない）
  const only = sameOrg[0];
  if (both.length === 0 && sameOrg.length === 1 && only && indexOrgName(only) === only.orgName)
    return { row: only, nameDiffers: true };
  return null;
}

/** 総務大臣届出の団体：総務省の定期公表の一覧（1ページ） */
export async function ministerOffice(args: {
  fetcher: PoliteFetcher;
  repoRoot: string;
  publication: string;
  today: string;
}): Promise<FundsOffice> {
  const indexUrl = SOUMU_FUNDS.indexUrl(args.publication);
  const got = await obtain(args.fetcher, args.repoRoot, indexUrl);
  const index = parseFundsIndex(decodePage(got.body), indexUrl);
  const indexSource: Source = {
    id: `src-soumu-fund-reports-${index.year}`,
    url: indexUrl,
    title: `${index.title} 総務大臣届出の国会議員関係政治団体の収支報告書`,
    publisher: SOUMU_FUNDS.publisher,
    retrievedAt: got.retrievedOn,
    raw: got.snapshot,
    licenseId: SOUMU_FUNDS.licenseId,
  };
  return {
    year: index.year,
    title: index.title,
    what: "総務省の定期公表（総務大臣届出の国会議員関係政治団体）の衆議院議員の資金管理団体",
    covers: (org) => org.filedWith.kind === "minister",
    locate: async (org, personName) => {
      const hit = findIndexRow(index.rows, personName, org.name);
      if (!hit)
        return {
          kind: "absent",
          status: "not-found",
          source: indexSource,
          note: "総務省の定期公表（総務大臣届出の国会議員関係政治団体）の一覧に、この団体の報告書が見つからない",
        };
      const { row, nameDiffers } = hit;
      return {
        kind: "found",
        pdfUrl: row.pdfUrl,
        source: {
          id: `src-soumu-fund-report-${index.year}-${org.personId}`,
          url: row.pdfUrl,
          title: `${indexOrgName(row)} 収支報告書（${index.title}）`,
          publisher: SOUMU_FUNDS.publisher,
          retrievedAt: args.today,
          licenseId: SOUMU_FUNDS.licenseId,
        },
        note: `${nameDiffers ? `一覧の氏名は「${row.name}」（団体名で照合）。` : ""}${row.office !== "衆議院議員" ? `一覧の公職の種類は「${row.office}」（${index.year}年分の時点）。` : ""}`,
      };
    },
  };
}

/** 一覧のページの文字コード（書かれていなければ UTF-8） */
function decodePrefPage(body: Uint8Array): string {
  const head = new TextDecoder("latin1").decode(body.subarray(0, 4096));
  const charset = /charset=["']?([\w-]+)/i.exec(head)?.[1] ?? "utf-8";
  return new TextDecoder(charset).decode(body);
}

type PrefRow = PrefFundsRow & { pageUrl: string; pageName: string };

/** 都道府県の選挙管理委員会届出の団体：都道府県ごとの一覧のページ（sources/pref-funds.ts に登録） */
export function prefectureOffice(args: {
  fetcher: PoliteFetcher;
  repoRoot: string;
  year: number;
  today: string;
  prefectures: readonly Pick<Prefecture, "code" | "name">[];
  /** この都道府県だけ読む */
  only?: ReadonlySet<string>;
  /** ほかの国会議員関係政治団体（政党の支部・後援会など）を探す。資金管理団体のページに加えて、relatedPages も読む */
  related?: boolean;
  /** 登録（テストで差し替える） */
  sites?: readonly PrefFundsSite[];
  blocked?: readonly PrefFundsBlocked[];
  /**
   * 自動の取得を受け付けない届出先（blocked）の報告書を、運営者がブラウザで開いて保存したフォルダ。
   * 「議員の ID.pdf」（m135.pdf）があれば、それを読む（なければ、これまでどおり取り込まない）
   */
  manualDir?: string;
}): FundsOffice {
  const { year } = args;
  const sites = new Map((args.sites ?? PREF_FUNDS_SITES).map((s) => [s.prefCode, s]));
  const blocked = new Map((args.blocked ?? PREF_FUNDS_BLOCKED).map((b) => [b.prefCode, b]));
  const pagesOf = (y: PrefFundsYear | undefined) => [
    ...(y?.pages ?? []),
    ...(args.related ? (y?.relatedPages ?? []) : []),
  ];
  const prefName = new Map(args.prefectures.map((p) => [p.code, p.name]));
  const yearText = `令和${year - 2018}年分`;
  const publisherOf = (code: string) => `${prefName.get(code) ?? code}選挙管理委員会`;

  // 一覧のページは、その都道府県の団体が初めて出てきたときに1回だけ読む（読めなければ、その都道府県の団体はどれも error になる）
  const lists = new Map<string, Promise<PrefRow[]>>();
  const rowsOf = (site: PrefFundsSite) => {
    const cached = lists.get(site.prefCode);
    if (cached) return cached;
    const load = async () => {
      const rows: PrefRow[] = [];
      for (const page of pagesOf(site.years[year])) {
        try {
          const got = await obtain(args.fetcher, args.repoRoot, page.url);
          const list = parsePrefFundsPage(decodePrefPage(got.body), page, year);
          for (const r of list.rows)
            rows.push({ ...r, pageUrl: page.url, pageName: list.pageName });
        } catch (e) {
          // 理由は Pull Request の本文に出る。トップページにだけリンクする届出先では、一覧のページの URL を除く
          const detail = e instanceof Error ? e.message : String(e);
          throw new Error(
            site.cite.to === "top"
              ? detail.replaceAll(page.url, `（${publisherOf(site.prefCode)}の一覧のページ）`)
              : detail,
          );
        }
      }
      return rows;
    };
    const p = load();
    lists.set(site.prefCode, p);
    return p;
  };

  return {
    year,
    title: `${yearText}・都道府県の選挙管理委員会の公表`,
    what: "都道府県の選挙管理委員会に届け出た、衆議院議員の資金管理団体",
    covers: (org) =>
      org.filedWith.kind === "prefecture" && (!args.only || args.only.has(org.filedWith.prefCode)),
    locate: async (org) => {
      if (org.filedWith.kind !== "prefecture")
        throw new Error(`都道府県届出ではない団体：${org.id}`);
      const code = org.filedWith.prefCode;
      const publisher = publisherOf(code);
      // 出典の項目の並びはスキーマと同じにする（publisher は retrievedAt の前。違うと、次にデータを書き出す PR に、
      // 中身は同じでも並びだけの差分が出る）
      const sourceOf = (
        s: Pick<Source, "id" | "url" | "pageUrl" | "title" | "retrievedAt">,
      ): Source => ({
        id: s.id,
        url: s.url,
        ...(s.pageUrl ? { pageUrl: s.pageUrl } : {}),
        title: s.title,
        publisher,
        retrievedAt: s.retrievedAt,
        licenseId: "prefecture",
      });
      const stop = blocked.get(code);
      const manual = stop && args.manualDir ? join(args.manualDir, `${org.personId}.pdf`) : null;
      if (stop && manual && existsSync(manual)) {
        const where = stop.manualWhere?.[year];
        // 報告書の団体名が名簿と違う書き方なら、出典の題名は報告書の書き方にする（運営者が確かめたものだけ）
        const reportName = stop.manualNames?.[year]?.[org.name];
        if (!where)
          return {
            kind: "unresolved",
            detail: `保存した PDF を読むには、${publisher}の${yearText}の報告書が載っているページの名前を、sources/pref-funds.ts の PREF_FUNDS_BLOCKED の manualWhere に書く（出典の題名に使う）`,
          };
        // 保存した日（ファイルの更新日時。日本時間）。公表のある翌年より前や、今日より後なら、保存した日ではない
        const saved = jstDate(statSync(manual).mtime);
        if (saved < `${year + 1}-01-01` || saved > args.today)
          return {
            kind: "unresolved",
            detail: `保存した PDF の日付（ファイルの更新日時 ${saved}）が、${year + 1}年1月1日から今日までに入らない（保存し直す）`,
          };
        return {
          kind: "found",
          // 取得はしない（localPath を読む）。出典は、自動では開けない届出先なのでトップページにする
          pdfUrl: stop.url,
          localPath: manual,
          notLinked: true,
          source: sourceOf({
            id: `src-pref-fund-report-${year}-${org.personId}`,
            url: stop.url,
            title: `${reportName ?? org.name} 収支報告書（${yearText}。${reportName ? `総務省の名簿では「${org.name}」。` : ""}${where}に掲載。自動の取得を受け付けないので、運営者がブラウザで開いて保存したものを読んだ）`,
            retrievedAt: saved,
          }),
          note: "運営者が保存した PDF を読んだ。",
        };
      }
      if (stop)
        return {
          kind: "absent",
          status: "not-collected",
          source: sourceOf({
            id: `src-pref-fund-reports-${year}-${code}`,
            url: stop.url,
            title: `${prefName.get(code) ?? code}のサイト（収支報告書は${publisher}が公表）`,
            retrievedAt: stop.checkedOn,
          }),
          note: stop.reason,
        };
      const site = sites.get(code);
      const entry = site?.years[year];
      if (!site || !entry)
        return {
          kind: "unresolved",
          detail: `${publisher}の${year}年分の一覧のページが登録されていない（sources/pref-funds.ts に足す）`,
        };
      const rejected = new Set(
        entry.rejects?.filter((r) => r.org === org.name).map((r) => r.pdf) ?? [],
      );
      const rows = (await rowsOf(site)).filter((r) => !rejected.has(r.pdfUrl));
      const pick = entry.picks?.find((p) => p.org === org.name);
      // 資金管理団体の欄は、総括表のほかのページにもリンクするので、通し番号のページではリンクがずれる
      if (pick?.rest && !args.related)
        return {
          kind: "unresolved",
          detail: `${publisher}の報告書がいくつかの PDF に分かれている（資金管理団体では、まだ読めない）`,
        };
      const picked = pick && rows.find((r) => r.pdfUrl === pick.pdf);
      if (pick && (!picked || pick.rest?.some((url) => !rows.some((r) => r.pdfUrl === url))))
        return {
          kind: "unresolved",
          detail: `${publisher}の一覧に、登録した報告書（picks）がない（一覧が変わっていないかを確かめる）`,
        };
      const found = picked
        ? { kind: "found" as const, row: picked }
        : findPrefFundsRow(rows, org.name);
      if (found.kind === "ambiguous")
        return {
          kind: "unresolved",
          detail: `${publisher}の一覧の団体名だけでは決められない（${found.rows.map((r) => `「${r.pageName}」の「${r.label}」`).join("、")}。どれかを確かめて、sources/pref-funds.ts の picks に足す）`,
        };
      if (found.kind === "none") {
        const known = entry.notListed?.find((n) => n.org === org.name);
        // ほかの国会議員関係政治団体は数が多いので、1つずつ登録せずに「見つからない」と記録する（Pull Request に一覧を書く）
        const pages = pagesOf(entry);
        const similar = args.related && !known ? similarOrgNames(rows, org.name) : [];
        if (!known && args.related && pages[0])
          return {
            kind: "absent",
            status: "not-found",
            source: sourceOf({
              id: `src-pref-fund-reports-${year}-${code}`,
              url: site.cite.to === "top" ? site.cite.url : pages[0].url,
              title: `${publisher}の収支報告書の公表の一覧（${yearText}）`,
              retrievedAt: args.today,
            }),
            note: `${publisher}の${yearText}の公表の一覧（登録した${pages.length}ページ）で、名前の合う報告書を見つけられなかった`,
            ...(similar.length > 0
              ? { hint: `似た名前：${similar.map((n) => `「${n}」`).join("、")}` }
              : {}),
          };
        if (!known)
          return {
            kind: "unresolved",
            detail: `${publisher}の登録した一覧のページに見つからない（ほかのページに載っていないかを確かめて、sources/pref-funds.ts に足す）`,
          };
        const pageName = rows.find((r) => r.pageUrl === known.page)?.pageName ?? "";
        return {
          kind: "absent",
          status: "not-found",
          source: sourceOf({
            // 団体ごとに、確かめたページが違うことがある
            id: `src-pref-fund-reports-${year}-${code}-${org.personId}`,
            url: site.cite.to === "top" ? site.cite.url : known.page,
            title: `${pageName || "収支報告書の公表の一覧"}（${yearText}）`,
            retrievedAt: args.today,
          }),
          note: `${publisher}の${yearText}の公表の一覧に、この団体の報告書が見つからない`,
        };
      }
      const { row } = found;
      const rest = pick?.rest;
      const published = pagesOf(entry).find((p) => p.url === row.pageUrl)?.published;
      // リンク先が PDF でないときは、どのページから探せるかを題名に書く
      const where =
        site.cite.to === "pdf"
          ? ""
          : site.cite.to === "page"
            ? `。「${row.pageName}」のページに掲載`
            : `。${prefName.get(code) ?? code}のサイトの「${row.pageName}」のページに掲載`;
      return {
        kind: "found",
        pdfUrl: row.pdfUrl,
        ...(rest ? { restUrls: rest } : {}),
        source: sourceOf({
          id: `src-pref-fund-report-${year}-${org.personId}`,
          url:
            site.cite.to === "pdf"
              ? row.pdfUrl
              : site.cite.to === "page"
                ? row.pageUrl
                : site.cite.url,
          ...(published ? { pageUrl: row.pageUrl } : {}),
          title: `${org.name} 収支報告書（${yearText}${published ? `。${published}` : ""}${row.correction ? `。${row.correction}` : ""}${rest ? `。${rest.length + 1}つに分かれた PDF の1つめ` : ""}${where}）`,
          retrievedAt: args.today,
        }),
        ...(site.cite.to === "pdf" ? {} : { notLinked: true as const }),
        // PDF が分かれているだけの登録（rest）では、表紙の氏名は確かめていない
        ...(picked && !rest ? { picked: true as const } : {}),
        note: row.correction ? `一覧に「${row.correction}」とある。` : "",
      };
    },
  };
}
