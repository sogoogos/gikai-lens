/**
 * 資金管理団体の収支報告書を読み取る（#78・docs/plan.md の決定事項31・43）。夜間の取り込みとは別に、定期公表のあとに運営者が動かす。
 *
 * 1. 届出先（総務大臣か、都道府県の選挙管理委員会か）の公表の一覧から、衆議院議員の資金管理団体の報告書の PDF を探す
 *    （探し方は届出先ごとに build/fund-offices.ts）
 * 2. PDF を取得し（data/raw には保存しない）、手元で表の罫線を見つけて行ごとに OCR で読み、その2・その13 のページと、
 *    その3〜その6 の合計の帯（小計・1件10万円未満・合計の行だけ）を作る（funds/grid.ts）
 * 3. Claude に送って読み、照合する。照合がすべて合ったものだけ数値を載せる
 * 4. PDF と画像は、読んだらすぐ消す。出典には URL とハッシュだけを残す
 *
 * 個人の寄附の明細などのページは送らない。OCR で読んだ文字は、見分けと位置のためだけに使い、保存も出力もしない。
 */
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  Dataset,
  FundReport,
  FundReportValues,
  PoliticalOrganization,
  Source,
} from "@gikai-lens/schema";
import type { PoliteFetcher } from "../fetch/http.ts";
import { isAuthError } from "../funds/client.ts";
import {
  applyConfirmedPages,
  type ConfirmedPages,
  confirmedFor,
} from "../funds/confirmed-pages.ts";
import {
  countingUsage,
  type FundsClient,
  readIncomeBands,
  readSinglePage,
  readSummary,
  type SinglePageResult,
  type SummaryRead,
  type Usage,
} from "../funds/extract.ts";
import {
  combineGrids,
  type GridResult,
  gridKey,
  prepareByGrid,
  SURVEY_DPIS,
} from "../funds/grid.ts";
import { openReport, type ReportPdf, renderPage, totalPages } from "../funds/ocr.ts";
import type { IncomeSection } from "../funds/pages.ts";
import { type IncomeBandRead, type Reconciled, reconcile } from "../funds/reconcile.ts";
import { CHAMBER_IDS } from "../normalize/kokkai-districts.ts";

/** 報告書の場所。見つからなければ、その理由 */
export type LocatedReport =
  | {
      kind: "found";
      pdfUrl: string;
      /** 報告書がいくつかの PDF に分かれているときの、2つめから後（順番どおり） */
      restUrls?: readonly string[];
      source: Source;
      /** 出典の URL が PDF そのものでない（サイトのリンクの決まりに合わせた） */
      notLinked?: true;
      /**
       * 届出先のサイトが自動の取得を受け付けないので、運営者がブラウザで開いて保存した PDF（手元のファイル）。
       * あれば pdfUrl から取得せず、これを読む
       */
      localPath?: string;
      /** 運営者が確かめた報告書（sources/pref-funds.ts の picks） */
      picked?: true;
      /** 探したときに分かったこと（Pull Request の説明に書く） */
      note?: string;
    }
  /** 公表の一覧にない・取り込めない（その理由を記録する） */
  | {
      kind: "absent";
      status: "not-found" | "not-collected";
      source: Source;
      note: string;
      /** 人が探すときの手がかり（Pull Request の説明にだけ書く） */
      hint?: string;
    }
  /** 決められない（記録しない。一覧のページの登録などを直して、もう一度動かす） */
  | { kind: "unresolved"; detail: string };

/** 届出先ごとの、公表の一覧と報告書の探し方（build/fund-offices.ts） */
export interface FundsOffice {
  year: number;
  /** 公表の名前（報告の見出しに使う） */
  title: string;
  /** 何を読むか（報告に書く） */
  what: string;
  covers: (org: PoliticalOrganization) => boolean;
  locate: (org: PoliticalOrganization, personName: string) => Promise<LocatedReport>;
}

export interface FundsContext {
  fetcher: PoliteFetcher;
  office: FundsOffice;
  today: string;
  /** null なら Claude に送らない（ページの見分けと帯の確かめだけ） */
  client: FundsClient | null;
  /** 読む団体の数の上限（議員の番号の小さい順） */
  limit?: number;
  /** この人の団体だけ */
  only?: ReadonlySet<string>;
  /** 同じ年分の結果があっても読み直す */
  redo?: boolean;
  /** 同じ年分の結果が「合わない」（mismatch）のものだけ読み直す */
  retryMismatch?: boolean;
  /** 同じ年分の結果が「取り込まない」（not-collected）のものも読み直す（運営者が保存した PDF を読むとき） */
  retryNotCollected?: boolean;
  /** 同じ年分の結果が「見つからない」（not-found）のものも探し直す（一覧のページや picks を足したとき） */
  retryNotFound?: boolean;
  /** 使うページを運営者が決めた報告書（書かなければ funds/confirmed-pages.ts の登録。テスト用） */
  confirmedPages?: readonly ConfirmedPages[];
  /** 読む前に、その団体の報告書かを確かめる（build/related-funds.ts） */
  verify?: (args: {
    org: PoliticalOrganization;
    hit: FoundReport;
    pdf: ReportPdf;
    dir: string;
  }) => Promise<Verified | null>;
}

/** 読む前の確かめの結果。stop は読まない理由（記録もしない）、caution は読むが人が確かめる理由 */
export type Verified = { stop: string } | { caution: string };

/** 1団体の処理の記録（Pull Request の説明に使う。OCR の文字は入れない） */
export interface FundLog {
  orgId: string;
  personId: string;
  personName: string;
  orgName: string;
  filedWith: PoliticalOrganization["filedWith"];
  status: FundReport["status"] | "skipped" | "dry-run" | "error";
  detail: string;
  values?: FundReportValues;
  corrections?: string[];
  /** 運営者が使うページを決めて読んだもの（データの Pull Request で、原本と見比べるため） */
  confirmed?: ConfirmedPages;
  failedChecks?: { label: string; stated: number | null; computed: number | null }[];
  usage?: Usage;
  /** 読んだが、その団体の報告書かを人が確かめる理由 */
  caution?: string;
  /** Claude に送らずに確かめたとき、収入のページの帯をすべて送れるか */
  sendable?: boolean;
}

export interface FundsResult {
  office: Pick<FundsOffice, "year" | "title" | "what">;
  reports: FundReport[];
  sources: Source[];
  logs: FundLog[];
  usage: Usage;
  /** 認証を断られて途中で止めたとき、その理由（それまでに読めた分は reports にある） */
  stopped?: string;
}

/** 報告書の PDF のハッシュ。いくつかに分かれているときは、順に続けたもののハッシュ（どれが差し替わっても変わる） */
export function digestOf(bodies: readonly Uint8Array[]): string {
  const h = createHash("sha256");
  for (const b of bodies) h.update(b);
  return h.digest("hex");
}

/** 報告書の PDF を取得する。いくつかに分かれているときは、順にすべて */
export async function fetchReport(
  fetcher: PoliteFetcher,
  hit: Pick<FoundReport, "pdfUrl" | "restUrls">,
): Promise<Uint8Array[]> {
  const bodies: Uint8Array[] = [];
  for (const url of [hit.pdfUrl, ...(hit.restUrls ?? [])])
    bodies.push((await fetcher.get(url)).body);
  return bodies;
}

/** 衆議院議員の資金管理団体のうち、今回読むもの */
function targets(ds: Dataset, ctx: FundsContext) {
  const { year } = ctx.office;
  const current = new Set(
    ds.memberships
      .filter((m) => m.chamberId === CHAMBER_IDS.shugiin && m.to === null)
      .map((m) => m.personId),
  );
  const done = new Set(
    ds.fundReports
      .filter(
        (r) =>
          r.year === year &&
          !(ctx.retryMismatch && r.status === "mismatch") &&
          !(ctx.retryNotCollected && r.status === "not-collected") &&
          !(ctx.retryNotFound && r.status === "not-found"),
      )
      .map((r) => r.orgId),
  );
  const num = (id: string) => Number(id.replace(/\D/g, ""));
  return ds.politicalOrganizations
    .filter(
      (o) =>
        o.kind === "fund-management" &&
        ctx.office.covers(o) &&
        current.has(o.personId) &&
        (!ctx.only || ctx.only.has(o.personId)),
    )
    .sort((a, b) => num(a.personId) - num(b.personId))
    .map((org) => ({ org, done: done.has(org.id) }));
}

/** Claude に送る総括表の画像の解像度。はじめの読みで照合が合わなければ、細かい画像でもう1回だけ読む */
const READ_DPIS = [150, 220] as const;

/**
 * 送る画像を Claude に読ませ、照合する。はじめの読みで合わなければ、解像度を上げてもう1回だけ読む
 * （数字の読み違いのため。どちらの読みも、照合がすべて合ったときだけ使う）。
 * その13 のない報告書は、その2 だけで読む（funds/extract.ts の readSinglePage。value が null なら、支出の内訳が分からない）。
 * onePage は、収入と支出の内訳がすべて その2 に載っていた（帯は送らない）。
 * byHand は、運営者が原本で読んだ収入の項目の合計（funds/confirmed-pages.ts）
 */
async function readReport(
  client: FundsClient,
  pdf: ReportPdf,
  dir: string,
  grid: GridResult,
  byHand: NonNullable<ConfirmedPages["income"]>,
) {
  const usage: Usage = { inputTokens: 0, outputTokens: 0 };
  const add = (u: Usage) => {
    usage.inputTokens += u.inputTokens;
    usage.outputTokens += u.outputTokens;
  };
  let read: { value: SummaryRead; check: Reconciled; onePage: boolean } | null = null;
  for (const dpi of READ_DPIS) {
    const page = async (n: number) =>
      readFile(await renderPage(pdf, n, dpi, join(dir, `read-${n}-${dpi}`)));
    const s: Omit<SinglePageResult, "sections"> & Partial<SinglePageResult> =
      grid.expenditure > 0
        ? await readSummary(client, await page(grid.summary), await page(grid.expenditure))
        : await readSinglePage(client, await page(grid.summary));
    add(s.usage);
    if (!s.value) break;
    const listed = s.sections ?? null;
    let income: IncomeBandRead[] = [];
    if (!listed && grid.bands.length > 0) {
      const b = await readIncomeBands(client, grid.bands);
      income = b.value;
      add(b.usage);
    }
    // 小計と10万円未満の行は読んでいないので -1（合計だけを使う）
    for (const { section, total } of byHand)
      income.push({ section, pageSubtotal: -1, under100k: -1, total });
    const check = reconcile(s.value, income, listed);
    // 2回目も合わなければ、はじめの読みを記録する
    if (!read || check.ok) read = { value: s.value, check, onePage: listed !== null };
    if (check.ok) break;
  }
  return { read, usage };
}

function valuesOf(s: SummaryRead, sections: Record<IncomeSection, number>): FundReportValues {
  return {
    summary: s.summary,
    income: {
      // 照合の式にかからない欄（員数・特定寄附・あっせん）は載せない
      membershipFees: s.membershipFees.amount,
      donations: {
        individual: s.donations.individual,
        corporate: s.donations.corporate,
        politicalOrg: s.donations.politicalOrg,
        subtotal: s.donations.subtotal,
        partyAnonymous: s.donations.partyAnonymous,
        total: s.donations.total,
      },
      business: sections[3],
      loans: sections[4],
      grants: sections[5],
      other: sections[6],
    },
    expenditure: { ordinary: s.ordinary, political: s.political, total: s.expenditureTotal },
  };
}

export type FoundReport = Extract<LocatedReport, { kind: "found" }>;

/**
 * 解像度を変えながら、ページを見分ける（funds/grid.ts の SURVEY_DPIS）。next() は、まだ試していない解像度で見分けて、
 * これまでの結果と合わせる（combineGrids）。OCR の道具が落ちたら、次の解像度で試す。試し終えていれば false。
 * どの解像度でも見分けられなければ、はじめの失敗を投げる
 */
function surveyor(
  pdf: ReportPdf,
  pages: number,
  dir: string,
  /** 運営者が使うページを決めた報告書なら、そのとおりかを確かめて反映する */
  confirm: (g: GridResult) => GridResult,
) {
  const looks: GridResult[] = [];
  /** OCR の道具などが落ちた解像度 */
  const failed: number[] = [];
  let tried = 0;
  let failure: unknown = null;
  return {
    /** これまでに合わせた結果（はじめの next() のあとに使う） */
    get grid(): GridResult {
      return confirm(combineGrids(looks));
    },
    get looks() {
      return looks.length;
    },
    get failed(): readonly number[] {
      return failed;
    },
    async next(): Promise<boolean> {
      while (tried < SURVEY_DPIS.length) {
        const dpi = SURVEY_DPIS[tried++] ?? SURVEY_DPIS[0];
        try {
          looks.push(await prepareByGrid(pdf, pages, dir, dpi));
          return true;
        } catch (e) {
          failed.push(dpi);
          failure ??= e;
        }
      }
      if (looks.length === 0) throw failure;
      return false;
    },
  };
}

/** 読まずに止める理由（総括表が見つからない・ほかにもある・見分け直すと食い違う）。なければ null */
function stopReason(g: GridResult): string | null {
  if (g.stop) return g.stop;
  if (g.summary === 0) return "その2（収支の総括表）のページを見分けられない";
  if (g.duplicates.length > 0)
    // 訂正の前と後の両方が付いているなど。どちらを使うか決められない
    return `総括表（その2・その13）のページがほかにもある（${g.duplicates.join("、")}）`;
  if (g.conflicts.length > 0)
    return `解像度を変えて見分け直すと、ページの判断が食い違う（${g.conflicts.join("、")}）`;
  return null;
}

/** 合計の行が分からず、帯を作れなかった収入のページ（送らないと決めたページは除く） */
const skippedOf = (g: GridResult) =>
  g.income.filter((p) => !g.bands.some((b) => b.page === p) && !g.refused.includes(p));

/**
 * 送る前に、別の解像度でも見分けたほうがよいか：総括表が見つからない。
 * 帯を作れなかったページは数えない（ほかの解像度で帯ができても使わない。combineGrids）
 */
const unsettled = (g: GridResult) =>
  !g.stop &&
  g.duplicates.length === 0 &&
  g.conflicts.length === 0 &&
  (g.summary === 0 || g.expenditure === 0);

/** 読んだ報告書の情報（データに残すもの）。PDF にリンクしない届出先なら、その印を付ける */
export function pdfInfoOf(
  hit: Pick<FoundReport, "notLinked" | "localPath">,
  sha256: string,
  p: { pages: number; summary: number; expenditure: number; income: number[]; bandPages: number[] },
): NonNullable<FundReport["pdf"]> {
  return {
    sha256,
    pages: p.pages,
    ...(hit.notLinked ? { notLinked: hit.notLinked } : {}),
    ...(hit.localPath ? { manual: true as const } : {}),
    read: {
      summary: p.summary,
      // 支出が 0 円で、その13 の付いていない報告書では書かない
      ...(p.expenditure > 0 ? { expenditure: p.expenditure } : {}),
      income: p.income,
      incomeBands: p.bandPages,
    },
  };
}

/**
 * 失敗の理由（Pull Request の本文に出る）。PDF に直接リンクしない届出先では、取得の失敗の文に入る PDF の URL を除く
 */
export function errorDetail(
  e: unknown,
  hit: Pick<FoundReport, "notLinked" | "pdfUrl" | "restUrls">,
): string {
  const detail = e instanceof Error ? e.message : String(e);
  if (!hit.notLinked) return detail;
  return [hit.pdfUrl, ...(hit.restUrls ?? [])].reduce(
    (d, url) => d.replaceAll(url, "（報告書の PDF）"),
    detail,
  );
}

/** 読み取った結果を、前の結果と合わせる。使われなくなった報告書・一覧の出典は除く */
export function mergeFundReports(
  prev: Pick<Dataset, "fundReports" | "sources">,
  result: Pick<FundsResult, "reports" | "sources">,
): Pick<Dataset, "fundReports" | "sources"> {
  const replaced = new Set(result.reports.map((r) => r.id));
  const fundReports = [
    ...prev.fundReports.filter((r) => !replaced.has(r.id)),
    ...result.reports,
  ].sort((a, b) => (a.id < b.id ? -1 : 1));
  const used = new Set(fundReports.map((r) => r.sourceId));
  const fresh = result.sources.filter((s) => used.has(s.id));
  const isFundSource = (s: Source) => /^src-(?:soumu|pref)-fund-reports?-/.test(s.id);
  const sources = [
    ...prev.sources.filter((s) => !fresh.some((f) => f.id === s.id)),
    ...fresh,
  ].filter((s) => !isFundSource(s) || used.has(s.id));
  return { fundReports, sources };
}

export async function buildFundReports(ds: Dataset, ctx: FundsContext): Promise<FundsResult> {
  const { office } = ctx;
  const personById = new Map(ds.people.map((p) => [p.id, p]));
  const reports: FundReport[] = [];
  const sources: Source[] = [];
  const logs: FundLog[] = [];
  /** この実行で読んだ PDF のハッシュ → 先に読んだ団体（取り下げた分も残す） */
  const seen = new Map<string, { orgId: string; personId: string }>();
  const sameAs = (personId: string) =>
    `ほかの団体（${personId}）の報告書と同じ PDF です（取り違えていないかを確かめてください）`;
  const usage: Usage = { inputTokens: 0, outputTokens: 0 };
  let processed = 0;
  let stopped: string | undefined;

  for (const { org, done } of targets(ds, ctx)) {
    const personName = personById.get(org.personId)?.name.value ?? "";
    let caution: string | undefined;
    const log = (l: Omit<FundLog, "orgId" | "personId" | "personName" | "orgName" | "filedWith">) =>
      logs.push({
        orgId: org.id,
        personId: org.personId,
        personName,
        orgName: org.name,
        filedWith: org.filedWith,
        ...(caution ? { caution } : {}),
        ...l,
      });
    if (done && !ctx.redo) {
      log({ status: "skipped", detail: "同じ年分の結果がある" });
      continue;
    }
    if (ctx.limit !== undefined && processed >= ctx.limit) break;
    processed++;
    const id = `fund-report-${office.year}-${org.id}`;
    const base = {
      id,
      orgId: org.id,
      personId: org.personId,
      year: office.year,
    };
    // 記録の項目の並びはスキーマと同じにする（checkedOn は最後。違うと、次にデータを書き出す PR に、中身は同じでも
    // 並びだけの差分が出る）
    const checkedOn = ctx.today;
    let hit: LocatedReport;
    try {
      hit = await office.locate(org, personName);
    } catch (e) {
      // 一覧のページを取得できない・読めない（次に動かしたときに読み直す）
      log({ status: "error", detail: e instanceof Error ? e.message : String(e) });
      continue;
    }
    if (hit.kind === "unresolved") {
      log({ status: "error", detail: hit.detail });
      continue;
    }
    if (hit.kind === "absent") {
      reports.push({
        ...base,
        status: hit.status,
        sourceId: hit.source.id,
        note: hit.note,
        checkedOn,
      });
      if (!sources.some((x) => x.id === hit.source.id)) sources.push(hit.source);
      log({ status: hit.status, detail: `${hit.note}${hit.hint ? `。${hit.hint}` : ""}` });
      continue;
    }

    const { source } = hit;
    const sourceId = source.id;
    const dir = await mkdtemp(join(tmpdir(), "gikai-funds-"));
    try {
      const bodies = hit.localPath
        ? [new Uint8Array(await readFile(hit.localPath))]
        : await fetchReport(ctx.fetcher, hit);
      const files = bodies.map((_, i) => join(dir, `report-${i + 1}.pdf`));
      for (const [i, body] of bodies.entries()) await writeFile(files[i] as string, body);
      const pdf = await openReport(files);
      const digest = digestOf(bodies);
      // 前の年分と同じ PDF なら、一覧のページの登録が前の年分のまま（見出しに年分のないページでは、ここで気づく）
      const same = ds.fundReports.find(
        (r) => r.orgId === org.id && r.year !== office.year && r.pdf?.sha256 === digest,
      );
      if (same)
        throw new Error(
          `${same.year}年分の報告書と同じ PDF です（一覧のページの年分を確かめてください）`,
        );
      // ほかの団体の報告書と同じ PDF なら、取り違え（運営者が保存した PDF の名前の付け違い、一覧の団体名の取り違えなど）
      const before = ds.fundReports.find((r) => r.orgId !== org.id && r.pdf?.sha256 === digest);
      const first = seen.get(digest);
      if (first === undefined) seen.set(digest, { orgId: org.id, personId: org.personId });
      else {
        // この実行で先に読んだ団体と同じなら、どちらが取り違えか分からないので、先のほうも記録せずに取り下げる
        // （取り下げたあとも seen に残すので、3つ目からも止まる）
        // 先のほうがページを見分けられずに「合わない」で止まったときは、記録に PDF の情報がないので、団体で探す
        // （この実行の記録は、1つの団体に1つだけ）
        const earlier = reports.findIndex((r) => r.orgId === first.orgId);
        const withdrawn = reports[earlier];
        if (withdrawn) {
          reports.splice(earlier, 1);
          const used = new Set(reports.map((r) => r.sourceId));
          const at = sources.findIndex((s) => s.id === withdrawn.sourceId);
          if (at >= 0 && !used.has(withdrawn.sourceId)) sources.splice(at, 1);
          const entry = logs.find(
            (l) => l.orgId === first.orgId && (l.status === "ok" || l.status === "mismatch"),
          );
          if (entry) {
            entry.status = "error";
            entry.detail = sameAs(org.personId);
            delete entry.values;
          }
        }
      }
      const other = before?.personId ?? first?.personId;
      if (other !== undefined) throw new Error(sameAs(other));
      const wrong = await ctx.verify?.({ org, hit, pdf, dir });
      if (wrong && "stop" in wrong) throw new Error(wrong.stop);
      if (wrong) caution = wrong.caution;
      const pages = totalPages(pdf);
      const file = { pdfUrl: hit.pdfUrl, pages, sha256: digest };
      // ページを見分ける。総括表が見つからなければ、解像度を変えてもう一度見分け、結果を合わせる
      const survey = surveyor(pdf, pages, dir, (g) =>
        applyConfirmedPages(g, file, ctx.confirmedPages),
      );
      await survey.next();
      while (unsettled(survey.grid) && (await survey.next()));
      let grid = survey.grid;
      const confirmed = confirmedFor(file, ctx.confirmedPages);
      const byHand = confirmed?.income ?? [];
      const where = () => {
        const chosen =
          confirmed && stopReason(grid) === null
            ? `・運営者が決めたページ（使わない総括表 ${confirmed.unused.join(",")}${byHand.length > 0 ? `、原本で読んだ収入の合計 ${byHand.map((x) => `${x.page}ページ`).join(",")}` : ""}）`
            : "";
        const skipped = skippedOf(grid);
        const unsent = [
          skipped.length > 0 ? `合計の行が分からないので送らない ${skipped.join(",")}` : "",
          grid.refused.length > 0
            ? `名前のおそれか項目の食い違いで送らない ${grid.refused.join(",")}`
            : "",
        ].filter(Boolean);
        const again = survey.looks > 1 ? `（解像度を変えて ${survey.looks} 回見分けた）` : "";
        const failed =
          survey.failed.length > 0
            ? `（OCR の道具が落ちた解像度 ${survey.failed.join(",")}dpi）`
            : "";
        const retried = survey.grid.ocrRetries
          ? `（OCR の道具が落ち、分け方を変えて読み直した画像 ${survey.grid.ocrRetries}）`
          : "";
        return `${hit.note ?? ""}ページ ${pages}、その2 ${grid.summary || "なし"}・その13 ${grid.expenditure || "なし"}・その3〜6 ${grid.income.join(",") || "なし"}${unsent.length > 0 ? `（${unsent.join("・")}）` : ""}${grid.crossed.length > 0 ? `・×で消されたページ ${grid.crossed.join(",")}` : ""}${chosen}${again}${failed}${retried}`;
      };
      const mismatch = (note: string, more: Partial<FundReport & FundLog> = {}) => {
        const { pdf: info, corrections, failedChecks, usage: u } = more;
        const extra = corrections ? { corrections } : {};
        reports.push({
          ...base,
          status: "mismatch",
          sourceId,
          ...(info ? { pdf: info } : {}),
          ...extra,
          note,
          checkedOn,
        });
        sources.push(source);
        log({
          status: "mismatch",
          detail: `${note}。${where()}`,
          ...extra,
          ...(failedChecks ? { failedChecks } : {}),
          ...(u ? { usage: u } : {}),
        });
      };
      // 画面は総括表のページへ、1つめの PDF の URL でリンクする
      if (grid.summary > (pdf[0]?.pages ?? 0))
        throw new Error(
          `総括表が2つめから後の PDF にある（${grid.summary}ページ）ので、ページへのリンクが合わない`,
        );
      const stop = stopReason(grid);
      if (stop) {
        mismatch(stop);
        continue;
      }
      if (!ctx.client) {
        // 収入のページすべてに、送れる帯があるか（合計の行が分からないページも、送らないとしたページもない）
        const sendable = grid.income.every((p) => grid.bands.some((b) => b.page === p));
        log({ status: "dry-run", detail: where(), sendable });
        continue;
      }
      // 使用量は、答えが返るたびに数える（途中で失敗した読みの分も、実行の合計に入れる）
      const u: Usage = { inputTokens: 0, outputTokens: 0 };
      const client = countingUsage(ctx.client, (x) => {
        u.inputTokens += x.inputTokens;
        u.outputTokens += x.outputTokens;
        usage.inputTokens += x.inputTokens;
        usage.outputTokens += x.outputTokens;
      });
      const readWith = async (c: FundsClient, g: GridResult) =>
        (await readReport(c, pdf, dir, g, byHand)).read;
      let read = await readWith(client, grid);
      // 合わなければ、解像度を変えて見分け直す。読むページか帯が、まだ送っていない組み合わせに変わったときだけ、もう一度送る
      // （照合がすべて合った読みだけを使う。どれも合わなければ、はじめの読みを記録する）
      const sent = new Set([gridKey(grid)]);
      let stopped: string | null = null;
      while (!read?.check.ok && (await survey.next())) {
        const next = survey.grid;
        stopped = stopReason(next);
        if (stopped) break;
        if (sent.has(gridKey(next))) continue;
        sent.add(gridKey(next));
        const again = await readWith(client, next);
        if (again?.check.ok || !read) {
          read = again;
          grid = next;
        }
      }
      if (stopped) {
        grid = survey.grid;
        mismatch(stopped, { usage: u });
        continue;
      }
      const handPages = byHand.map((x) => x.page);
      const bandPages = [...grid.bands.map((b) => b.page), ...handPages];
      const skipped = skippedOf(grid);
      if (!read) {
        mismatch("その13（支出の総括表）のページを見分けられない", { usage: u });
        continue;
      }
      const { value, check, onePage } = read;
      const pdfInfo = pdfInfoOf(hit, digest, {
        ...grid,
        income: [...grid.income, ...handPages],
        pages,
        bandPages,
        // 内訳がすべて その2 に載っている様式では、収入の内訳も支出の総括表も、そのページ
        ...(onePage ? { expenditure: grid.summary, bandPages: [grid.summary] } : {}),
      });
      const corrections = value.corrections.length > 0 ? { corrections: value.corrections } : {};
      if (check.ok && check.sections) {
        const values = valuesOf(value, check.sections);
        reports.push({
          ...base,
          status: "ok",
          sourceId,
          pdf: pdfInfo,
          values,
          ...corrections,
          checkedOn,
        });
        sources.push(source);
        log({
          status: "ok",
          detail: where(),
          values,
          ...corrections,
          ...(confirmed ? { confirmed } : {}),
          usage: u,
        });
      } else {
        const failed = check.checks.filter((c) => !c.ok);
        const note = [
          failed.length > 0 ? `合わない式：${failed.map((c) => c.label).join("、")}` : "",
          check.unreadable.length > 0 ? `読めない欄：${check.unreadable.join("、")}` : "",
          skipped.length > 0 && !onePage
            ? `合計の行が分からず送らなかったページ：${skipped.join("、")}`
            : "",
          grid.refused.length > 0 && !onePage
            ? `名前のおそれか項目の食い違いで送らなかったページ：${grid.refused.join("、")}`
            : "",
        ]
          .filter(Boolean)
          .join("。");
        mismatch(note, { pdf: pdfInfo, failedChecks: failed, usage: u, ...corrections });
      }
    } catch (e) {
      // 取得や読み取りに失敗したものは書かない（次に動かしたときに読み直す）
      const detail = errorDetail(e, hit);
      log({ status: "error", detail });
      // 認証を断られたら、どの団体でも同じく失敗するので、ここで止める（届出先のサイトから取得し続けない）。
      // それまでに読めた分は返す
      if (isAuthError(e)) {
        stopped = detail;
        break;
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  return {
    office: { year: office.year, title: office.title, what: office.what },
    reports,
    sources,
    logs,
    usage,
    ...(stopped ? { stopped } : {}),
  };
}
