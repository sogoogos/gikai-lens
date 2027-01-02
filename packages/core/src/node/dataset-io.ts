/**
 * data/{normalized|sample}/ の読み書き（Node 専用。ブラウザ用の index.ts からは読み込まない）
 */
import { createHash } from "node:crypto";
import { access, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  Assembly,
  CabinetHistory,
  CandidateResult,
  Chamber,
  Change,
  Committee,
  type Dataset,
  District,
  Election,
  ElectionPartyResult,
  ElectionTurnout,
  Electors,
  Faction,
  FundReport,
  KokkaiWords,
  Lens,
  Manifest,
  Membership,
  PageLastmod,
  Party,
  PartyMembership,
  PartySubsidies,
  PastElections,
  Person,
  PoliticalOrganization,
  Population,
  PostalTable,
  Prefecture,
  RelatedFundReport,
  RelatedOrganization,
  Role,
  Source,
  SpeechStats,
} from "@gikai-lens/schema";
import { z } from "zod";
import { canonicalJson, pageDataEntries } from "../page-data.ts";

export class DatasetError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(
      `データの検証に失敗しました（${problems.length}件）:\n${problems.slice(0, 50).join("\n")}`,
    );
    this.problems = problems;
  }
}

/** 院のデータを置くディレクトリ（kokkai/shugiin、一院制なら pref/13） */
export function chamberDir(assembly: Assembly, chamber: Chamber): string {
  const base = assembly.urlBase.replace(/^\//, "");
  return chamber.slug ? `${base}/${chamber.slug}` : base;
}

async function readJson<T extends z.ZodType>(
  dir: string,
  file: string,
  schema: T,
  problems: string[],
): Promise<z.infer<T> | undefined> {
  let text: string;
  try {
    text = await readFile(join(dir, file), "utf8");
  } catch {
    problems.push(`${file}: ファイルがない`);
    return undefined;
  }
  const parsed = schema.safeParse(JSON.parse(text));
  if (!parsed.success) {
    for (const issue of parsed.error.issues.slice(0, 20)) {
      problems.push(`${file}: ${issue.path.join(".")}: ${issue.message}`);
    }
    return undefined;
  }
  return parsed.data;
}

/** データセットを読み込み、zod で検証する。問題があれば DatasetError */
export async function loadDataset(dir: string): Promise<Dataset> {
  const problems: string[] = [];
  const r = <T extends z.ZodType>(file: string, schema: T) => readJson(dir, file, schema, problems);

  const [
    manifest,
    sources,
    assemblies,
    prefectures,
    chambers,
    parties,
    elections,
    lenses,
    roles,
    pageLastmod,
  ] = await Promise.all([
    r("manifest.json", Manifest),
    r("sources.json", z.array(Source)),
    r("assemblies.json", z.array(Assembly)),
    r("prefectures.json", z.array(Prefecture)),
    r("chambers.json", z.array(Chamber)),
    r("parties.json", z.array(Party)),
    r("elections.json", z.array(Election)),
    r("lenses.json", z.array(Lens)),
    r("roles.json", z.array(Role)),
    r("page-lastmod.json", PageLastmod),
  ]);

  // 議員の政治団体（なくてもよい：政治資金を取り込む前のデータ）
  const politicalOrganizations = (await readFile(join(dir, "political-organizations.json")).then(
    () => true,
    () => false,
  ))
    ? ((await r("political-organizations.json", z.array(PoliticalOrganization))) ?? [])
    : [];
  // 議員に関係する国会議員関係政治団体（なくてもよい：取り込む前のデータ。決定事項49）
  const relatedOrganizations = (await readFile(join(dir, "related-organizations.json")).then(
    () => true,
    () => false,
  ))
    ? ((await r("related-organizations.json", z.array(RelatedOrganization))) ?? [])
    : [];
  // 資金管理団体の収支報告書の読み取り結果（なくてもよい：政治資金を取り込む前のデータ）
  const fundReports = (await readFile(join(dir, "fund-reports.json")).then(
    () => true,
    () => false,
  ))
    ? ((await r("fund-reports.json", z.array(FundReport))) ?? [])
    : [];
  // ほかの国会議員関係政治団体の収支報告書の読み取り結果（なくてもよい。決定事項50・51）
  const relatedFundReports = (await readFile(join(dir, "related-fund-reports.json")).then(
    () => true,
    () => false,
  ))
    ? ((await r("related-fund-reports.json", z.array(RelatedFundReport))) ?? [])
    : [];
  // 政党への所属（なくてもよい：政党の所属を取り込む前のデータ。決定事項33）
  const partyMemberships = (await readFile(join(dir, "party-memberships.json")).then(
    () => true,
    () => false,
  ))
    ? ((await r("party-memberships.json", z.array(PartyMembership))) ?? [])
    : [];

  // 人口（なくてもよい：取り込む前のデータ。決定事項61）
  const population = (await readFile(join(dir, "population.json")).then(
    () => true,
    () => false,
  ))
    ? ((await r("population.json", Population)) ?? undefined)
    : undefined;

  // 選挙区ごとの有権者の数（なくてもよい：取り込む前のデータ。決定事項62）
  const electors = (await readFile(join(dir, "electors.json")).then(
    () => true,
    () => false,
  ))
    ? ((await r("electors.json", Electors)) ?? undefined)
    : undefined;

  // 議員の、歴代の内閣での役職（なくてもよい。決定事項90）
  const cabinetHistory = (await readFile(join(dir, "cabinet-history.json")).then(
    () => true,
    () => false,
  ))
    ? ((await r("cabinet-history.json", CabinetHistory)) ?? undefined)
    : undefined;

  // 古い総選挙の党派別の当選者数（なくてもよい。決定事項71）
  const pastElections = (await readFile(join(dir, "past-elections.json")).then(
    () => true,
    () => false,
  ))
    ? ((await r("past-elections.json", PastElections)) ?? undefined)
    : undefined;

  // 政党交付金の使い道（なくてもよい：取り込む前のデータ。決定事項75）
  const partySubsidies = (await readFile(join(dir, "party-subsidies.json")).then(
    () => true,
    () => false,
  ))
    ? ((await r("party-subsidies.json", PartySubsidies)) ?? undefined)
    : undefined;

  // 国会で出た言葉（なくてもよい：取り込む前のデータ。決定事項78）
  const kokkaiWords = (await readFile(join(dir, "kokkai-words.json")).then(
    () => true,
    () => false,
  ))
    ? ((await r("kokkai-words.json", KokkaiWords)) ?? undefined)
    : undefined;

  // 最近の変更（なくてもよい：変更を記録する前のデータ。決定事項36）
  const changes = (await readFile(join(dir, "changes.json")).then(
    () => true,
    () => false,
  ))
    ? ((await r("changes.json", z.array(Change))) ?? [])
    : [];

  // 郵便番号の表は都道府県ごと（postal/{都道府県コード}.json）
  const postal: PostalTable[] = [];
  for (const pref of prefectures ?? []) {
    const file = `postal/${pref.code}.json`;
    const t = await r(file, PostalTable);
    if (!t) continue;
    if (t.prefCode !== pref.code) problems.push(`${file}: prefCode が ${t.prefCode}`);
    postal.push(t);
  }

  const factions: Faction[] = [];
  const districts: District[] = [];
  const committees: Committee[] = [];
  const memberships: Membership[] = [];
  const electionResults: ElectionPartyResult[] = [];
  const electionTurnout: ElectionTurnout[] = [];
  const candidateResults: CandidateResult[] = [];
  const speechStats: SpeechStats[] = [];
  for (const chamber of chambers ?? []) {
    const assembly = assemblies?.find((a) => a.id === chamber.assemblyId);
    if (!assembly) continue;
    const cd = chamberDir(assembly, chamber);
    // 発言件数のファイルはなくてもよい（取り込んでいない院・古いデータ）
    const exists = (file: string) =>
      readFile(join(dir, file)).then(
        () => true,
        () => false,
      );
    if (await exists(`${cd}/speech-stats.json`)) {
      for (const x of (await r(`${cd}/speech-stats.json`, z.array(SpeechStats))) ?? []) {
        if (x.chamberId !== chamber.id)
          problems.push(`${cd}/speech-stats.json: ${x.personId} が別の院（${x.chamberId}）`);
        speechStats.push(x);
      }
    }
    const [f, d, c, m, er] = await Promise.all([
      r(`${cd}/factions.json`, z.array(Faction)),
      r(`${cd}/districts.json`, z.array(District)),
      r(`${cd}/committees.json`, z.array(Committee)),
      r(`${cd}/memberships.json`, z.array(Membership)),
      r(`${cd}/election-results.json`, z.array(ElectionPartyResult)),
    ]);
    factions.push(...(f ?? []));
    districts.push(...(d ?? []));
    committees.push(...(c ?? []));
    memberships.push(...(m ?? []));
    for (const x of er ?? []) {
      const e = elections?.find((y) => y.id === x.electionId);
      if (e && e.chamberId !== chamber.id)
        problems.push(`${cd}/election-results.json: ${x.electionId} は別の院の選挙`);
      electionResults.push(x);
    }
    // 投票率のもとの数のファイルもなくてもよい（取り込む前のデータ）
    if (await exists(`${cd}/election-turnout.json`)) {
      for (const x of (await r(`${cd}/election-turnout.json`, z.array(ElectionTurnout))) ?? []) {
        const e = elections?.find((y) => y.id === x.electionId);
        if (e && e.chamberId !== chamber.id)
          problems.push(`${cd}/election-turnout.json: ${x.electionId} は別の院の選挙`);
        electionTurnout.push(x);
      }
    }
    // 候補者ごとの結果のファイルもなくてもよい（取り込んでいない院・古いデータ）
    if (await exists(`${cd}/candidate-results.json`)) {
      for (const x of (await r(`${cd}/candidate-results.json`, z.array(CandidateResult))) ?? []) {
        const e = elections?.find((y) => y.id === x.electionId);
        if (e && e.chamberId !== chamber.id)
          problems.push(`${cd}/candidate-results.json: ${x.electionId} は別の院の選挙`);
        candidateResults.push(x);
      }
    }
  }

  const people: Person[] = [];
  const peopleFiles = (await readdir(join(dir, "people")).catch(() => [])).filter((f) =>
    f.endsWith(".json"),
  );
  const idNum = (f: string) => Number(f.replace(/^m(\d+)\.json$/, "$1")) || 0;
  for (const file of peopleFiles.sort((a, b) => idNum(a) - idNum(b) || (a < b ? -1 : 1))) {
    const p = await r(`people/${file}`, Person);
    if (p) {
      if (`${p.id}.json` !== file) problems.push(`people/${file}: ファイル名と id(${p.id}) が違う`);
      people.push(p);
    }
  }

  if (
    problems.length > 0 ||
    !manifest ||
    !sources ||
    !assemblies ||
    !prefectures ||
    !chambers ||
    !parties ||
    !elections ||
    !lenses ||
    !roles ||
    !pageLastmod
  ) {
    throw new DatasetError(problems);
  }
  return {
    manifest,
    sources,
    assemblies,
    prefectures,
    chambers,
    parties,
    partyMemberships,
    elections,
    electionResults,
    electionTurnout,
    candidateResults,
    lenses,
    factions,
    districts,
    committees,
    memberships,
    people,
    roles,
    speechStats,
    politicalOrganizations,
    relatedOrganizations,
    fundReports,
    relatedFundReports,
    ...(population ? { population } : {}),
    ...(electors ? { electors } : {}),
    ...(pastElections ? { pastElections } : {}),
    ...(partySubsidies ? { partySubsidies } : {}),
    ...(kokkaiWords ? { kokkaiWords } : {}),
    ...(cabinetHistory ? { cabinetHistory } : {}),
    changes,
    postal,
    pageLastmod,
  };
}

function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/**
 * 郵便番号の表は件数が多いので、1区域を1行に書く（差分を行単位で読めるように、大きさも抑える）
 */
export function postalTableJson(t: PostalTable): string {
  const { areas, ...head } = t;
  const headJson = JSON.stringify(head, null, 2).replace(/\n}$/, "");
  const lines = areas.map((a) => `    ${JSON.stringify(a)}`);
  return `${headJson},\n  "areas": [\n${lines.join(",\n")}\n  ]\n}\n`;
}

/** 件数の多いものは、1件を1行に書く（差分を行単位で読めるように、大きさも抑える） */
function linesJson(items: readonly unknown[]): string {
  return `[\n${items.map((c) => `  ${JSON.stringify(c)}`).join(",\n")}\n]\n`;
}

/**
 * 前回のデータセットを読む（取り込みで、人の ID・出典の取得日・ページの更新日を引き継ぐため）。
 * manifest.json がないときだけ「前回なし」（初回）として null を返す。
 * あるのに読めないときは DatasetError（黙って「前回なし」にすると、人の ID と URL が初めから付け直される）
 */
export async function loadPreviousDataset(dir: string): Promise<Dataset | null> {
  try {
    await access(join(dir, "manifest.json"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
  return loadDataset(dir);
}

/** データセットを書き出す（people/ は作り直す） */
/** 国会で出た言葉：1つの言葉を1行に書く（差分を見やすくするため） */
export const wordsJson = (x: unknown): string =>
  `${JSON.stringify(x, null, 1).replace(/\{\n\s*"word"[^}]*\}/g, (s) => JSON.stringify(JSON.parse(s)))}\n`;

export async function writeDataset(dir: string, ds: Dataset): Promise<void> {
  const files: [string, unknown][] = [
    ["manifest.json", ds.manifest],
    ["sources.json", ds.sources],
    ["assemblies.json", ds.assemblies],
    ["prefectures.json", ds.prefectures],
    ["chambers.json", ds.chambers],
    ["parties.json", ds.parties],
    // 政党への所属は、取り込んでからだけ書く（ないデータに空のファイルを足さない）
    ...(ds.partyMemberships.length > 0
      ? [["party-memberships.json", ds.partyMemberships] as [string, unknown]]
      : []),
    ["elections.json", ds.elections],
    ["lenses.json", ds.lenses],
    ["roles.json", ds.roles],
    ["political-organizations.json", ds.politicalOrganizations],
    // 収支報告書の読み取り結果は、取り込んでからだけ書く（ないデータに空のファイルを足さない）
    ...(ds.fundReports.length > 0
      ? [["fund-reports.json", ds.fundReports] as [string, unknown]]
      : []),
    ["page-lastmod.json", ds.pageLastmod],
  ];
  for (const chamber of ds.chambers) {
    const assembly = ds.assemblies.find((a) => a.id === chamber.assemblyId);
    if (!assembly) throw new Error(`議会がない: ${chamber.assemblyId}`);
    const cd = chamberDir(assembly, chamber);
    await mkdir(join(dir, cd), { recursive: true });
    const mine = <T extends { chamberId: string }>(xs: T[]) =>
      xs.filter((x) => x.chamberId === chamber.id);
    files.push(
      [`${cd}/factions.json`, mine(ds.factions)],
      [`${cd}/districts.json`, mine(ds.districts)],
      [`${cd}/committees.json`, mine(ds.committees)],
      [`${cd}/memberships.json`, mine(ds.memberships)],
      [`${cd}/speech-stats.json`, mine(ds.speechStats)],
      [
        `${cd}/election-results.json`,
        ds.electionResults.filter(
          (x) => ds.elections.find((e) => e.id === x.electionId)?.chamberId === chamber.id,
        ),
      ],
      [
        `${cd}/candidate-results.json`,
        ds.candidateResults.filter(
          (x) => ds.elections.find((e) => e.id === x.electionId)?.chamberId === chamber.id,
        ),
      ],
    );
  }
  for (const [file, value] of files) await writeFile(join(dir, file), json(value));
  // 投票率のもとの数は、記録があるときだけ、1回を1行に書く
  for (const chamber of ds.chambers) {
    const assembly = ds.assemblies.find((a) => a.id === chamber.assemblyId);
    if (!assembly) continue;
    const file = join(dir, chamberDir(assembly, chamber), "election-turnout.json");
    const rows = ds.electionTurnout.filter(
      (x) => ds.elections.find((e) => e.id === x.electionId)?.chamberId === chamber.id,
    );
    if (rows.length > 0) await writeFile(file, linesJson(rows));
    else await rm(file, { force: true });
  }
  // 議員に関係する政治団体と最近の変更も、記録があるときだけ書く
  if (ds.relatedOrganizations.length > 0)
    await writeFile(join(dir, "related-organizations.json"), linesJson(ds.relatedOrganizations));
  else await rm(join(dir, "related-organizations.json"), { force: true });
  if (ds.relatedFundReports.length > 0)
    await writeFile(join(dir, "related-fund-reports.json"), linesJson(ds.relatedFundReports));
  else await rm(join(dir, "related-fund-reports.json"), { force: true });
  if (ds.changes.length > 0) await writeFile(join(dir, "changes.json"), linesJson(ds.changes));
  else await rm(join(dir, "changes.json"), { force: true });
  if (ds.population)
    await writeFile(
      join(dir, "population.json"),
      `{\n  "asOf": ${JSON.stringify(ds.population.asOf)},\n  "sourceId": ${JSON.stringify(ds.population.sourceId)},\n${ds.population.note ? `  "note": ${JSON.stringify(ds.population.note)},\n` : ""}  "ages": [\n${ds.population.ages.map((a) => `    ${JSON.stringify(a)}`).join(",\n")}\n  ]\n}\n`,
    );
  else await rm(join(dir, "population.json"), { force: true });
  if (ds.electors) {
    const { districts, ...meta } = ds.electors;
    await writeFile(
      join(dir, "electors.json"),
      `{\n${Object.entries(meta)
        .map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)},\n`)
        .join(
          "",
        )}  "districts": [\n${districts.map((x) => `    ${JSON.stringify(x)}`).join(",\n")}\n  ]\n}\n`,
    );
  } else await rm(join(dir, "electors.json"), { force: true });
  if (ds.pastElections)
    await writeFile(
      join(dir, "past-elections.json"),
      `${JSON.stringify(ds.pastElections, null, 2)}\n`,
    );
  else await rm(join(dir, "past-elections.json"), { force: true });
  if (ds.partySubsidies)
    await writeFile(
      join(dir, "party-subsidies.json"),
      `${JSON.stringify(ds.partySubsidies, null, 2)}\n`,
    );
  else await rm(join(dir, "party-subsidies.json"), { force: true });
  if (ds.kokkaiWords) await writeFile(join(dir, "kokkai-words.json"), wordsJson(ds.kokkaiWords));
  else await rm(join(dir, "kokkai-words.json"), { force: true });
  // 1件を1行に（差分を見やすくするため）
  if (ds.cabinetHistory)
    await writeFile(
      join(dir, "cabinet-history.json"),
      `{\n${Object.entries(ds.cabinetHistory)
        .map(
          ([k, xs]) =>
            `  ${JSON.stringify(k)}: [\n${xs.map((x) => `    ${JSON.stringify(x)}`).join(",\n")}\n  ]`,
        )
        .join(",\n")}\n}\n`,
    );
  else await rm(join(dir, "cabinet-history.json"), { force: true });
  if (ds.fundReports.length === 0) await rm(join(dir, "fund-reports.json"), { force: true });
  if (ds.partyMemberships.length === 0)
    await rm(join(dir, "party-memberships.json"), { force: true });

  await rm(join(dir, "postal"), { recursive: true, force: true });
  await mkdir(join(dir, "postal"), { recursive: true });
  for (const t of ds.postal)
    await writeFile(join(dir, "postal", `${t.prefCode}.json`), postalTableJson(t));

  await rm(join(dir, "people"), { recursive: true, force: true });
  await mkdir(join(dir, "people"), { recursive: true });
  for (const p of ds.people) await writeFile(join(dir, "people", `${p.id}.json`), json(p));
}

export function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** 全ページの内容ハッシュ */
export function computePageHashes(ds: Dataset, refDate: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, data] of pageDataEntries(ds, refDate)) out.set(key, sha256(canonicalJson(data)));
  return out;
}

/**
 * page-lastmod.json を更新する。内容ハッシュが変わったページだけ updatedAt を today にする。
 */
export function updatePageLastmod(
  prev: PageLastmod,
  ds: Dataset,
  refDate: string,
  today: string,
): PageLastmod {
  const next: PageLastmod = {};
  for (const [key, hash] of [...computePageHashes(ds, refDate)].sort(([a], [b]) =>
    a < b ? -1 : 1,
  )) {
    const old = prev[key];
    next[key] = old && old.hash === hash ? old : { hash, updatedAt: today };
  }
  return next;
}

/** page-lastmod.json が最新か（データを直したのに更新日を進め忘れていないか）を確かめる */
export function checkPageLastmod(ds: Dataset, refDate: string): string[] {
  const problems: string[] = [];
  const hashes = computePageHashes(ds, refDate);
  for (const [key, hash] of hashes) {
    const entry = ds.pageLastmod[key];
    if (!entry) problems.push(`page-lastmod: ${key} がない`);
    else if (entry.hash !== hash)
      problems.push(`page-lastmod: ${key} の内容が変わったのに更新されていない`);
  }
  for (const key of Object.keys(ds.pageLastmod)) {
    if (!hashes.has(key)) problems.push(`page-lastmod: 存在しないページ ${key}`);
  }
  return problems;
}
