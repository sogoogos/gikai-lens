/**
 * 政党の公式サイトの所属国会議員の一覧を読む（決定事項33）。党ごとにページの作りが違うので、党ごとに読み方を書く。
 * 読むのは、一覧に載っている人の氏名・読み・院だけ（写真・経歴・役職・選挙区は読まない。選挙区などは衆参・総務省の資料から取る）。
 * 作りが想定と違うときは例外にして止める（黙って読み飛ばすと、載っている人が「どの政党の一覧にも載っていない」ことになるため）。
 * 1人だけ形が違う人も読み飛ばさないよう、人数の表示があればそれと、なければ1人ごとに付いている目印の数と、読めた人数を比べる。
 * 目印は、読み取りに使う欄（氏名の欄など）と、カード全体（1人ずつの枠）の両方を数える（読み取りに使う欄そのものの形が違う人も止めるため）
 */
import { cellText } from "../util/html.ts";

export type House = "衆議院" | "参議院";

/** 一覧に載っている1人 */
export interface ListedMember {
  /** 一覧の表記（通称・ひらがな交じりのこともある） */
  name: string;
  /** 一覧にある別の表記（自由民主党の一覧の、本名の漢字など） */
  altNames: string[];
  /** 読み（ないときは null。一部だけのこともある） */
  kana: string | null;
  /** 院。一覧に書かれていないときは null（突き合わせで、どちらの院の議員からも探す） */
  house: House | null;
}

/** 一覧の1ページ（出典として示す単位。衆参で別のページの党は2つ） */
export interface ListPage {
  /** 出典として示すページ（人が見るページ） */
  url: string;
  /** そのページが載せている院（衆参をまとめて載せていれば null） */
  house: House | null;
  /** 一覧を読んだ原本の URL（ページそのもの、またはページが読み込む JSON）。出典の原本の記録に使う */
  rawUrl: string;
  members: ListedMember[];
}

/** 取得して文字にする（取り込みでは、その日に取得済みならそれを使い、原本を保存する） */
export type GetText = (url: string) => Promise<string>;

const squeeze = (s: string) => cellText(s).replace(/\s+/g, " ").trim();
const houseOf = (s: string): House | null =>
  /衆議院/.test(s) ? "衆議院" : /参議院/.test(s) ? "参議院" : null;

/** 1人も読めなければ止める（作りが変わったことに気づくため） */
function nonEmpty(members: ListedMember[], url: string): ListedMember[] {
  if (members.length === 0) throw new Error(`一覧から1人も読めません: ${url}`);
  return members;
}

/** ページの院と、各人の院の欄が合っているか */
function checkHouse(members: ListedMember[], house: House, url: string): ListedMember[] {
  const other = members.filter((m) => m.house !== house);
  if (other.length > 0)
    throw new Error(
      `${house}の一覧に、${house}議員でない人がいます（${other.map((m) => m.name).join("、")}）: ${url}`,
    );
  return members;
}

/** 一覧に書かれている人数と、読めた人数が合っているか */
function checkCount(members: ListedMember[], stated: string | undefined, url: string) {
  if (stated === undefined) throw new Error(`一覧の人数の表示が見つかりません: ${url}`);
  if (Number(stated) !== members.length)
    throw new Error(
      `一覧の人数の表示（${stated}人）と、読めた人数（${members.length}人）が違います: ${url}`,
    );
  return members;
}

/** 1人ごとに付いている目印（氏名の欄など）の数と、読めた人数が合っているか（1人だけ形が違う人を黙って読み飛ばさないため） */
function checkMarkers(members: ListedMember[], markers: number, what: string, url: string) {
  if (markers !== members.length)
    throw new Error(
      `一覧の${what}の数（${markers}）と、読めた人数（${members.length}人）が違います（形の違う人がいる）: ${url}`,
    );
  return members;
}
const countOf = (html: string, re: RegExp) => [...html.matchAll(re)].length;
/** class 属性に、その名前が1語として入っている要素（前方一致や、語の順・空白に頼らない） */
const withClass = (name: string) => new RegExp(`class="(?:[^"]*\\s)?${name}(?:\\s[^"]*)?"`, "g");

const member = (
  name: string,
  kana: string | null,
  house: House | null,
  altNames: string[] = [],
) => ({
  name: squeeze(name),
  altNames: altNames.map(squeeze).filter((n) => n !== "" && n !== squeeze(name)),
  kana: kana === null || squeeze(kana) === "" ? null : squeeze(kana),
  house,
});

// --- 自由民主党：一覧のページが読み込む JSON（/member/data/member.json） ---

/** 自由民主党の所属国会議員の JSON。衆参の議員だけが入っている */
export function parseJiminJson(text: string, url: string): ListedMember[] {
  const data: unknown = JSON.parse(text);
  if (!Array.isArray(data)) throw new Error(`一覧の JSON が配列ではありません: ${url}`);
  const str = (o: Record<string, unknown>, k: string) => {
    const v = o[k];
    if (typeof v !== "string") throw new Error(`一覧の JSON に「${k}」がありません: ${url}`);
    return v;
  };
  return nonEmpty(
    data.map((o: Record<string, unknown>) => {
      const house = houseOf(str(o, "parliament"));
      if (house === null || !/^(衆|参)議院議員$/.test(str(o, "parliament")))
        throw new Error(`一覧の JSON の院を読めません「${str(o, "parliament")}」: ${url}`);
      // status は、いまはすべて "0"。ほかの値が出たら意味を確かめるまで止める
      if (str(o, "status") !== "0")
        throw new Error(`一覧の JSON に知らない status「${str(o, "status")}」があります: ${url}`);
      const last = str(o, "lastName");
      const first = str(o, "firstName");
      // 通称（ひらがな交じり）で載せている人は、本名の漢字が lastNameKanji・firstNameKanji にある
      const lastKanji = str(o, "lastNameKanji");
      const firstKanji = str(o, "firstNameKanji");
      const alt =
        lastKanji !== "" || firstKanji !== ""
          ? [`${lastKanji || last} ${firstKanji || first}`]
          : [];
      return member(
        `${last} ${first}`,
        `${str(o, "lastNameKana")} ${str(o, "firstNameKana")}`,
        house,
        alt,
      );
    }),
    url,
  );
}

// --- 立憲民主党・中道改革連合：議員のカードの一覧（立憲は衆参で別のページ、数ページに分かれる） ---

/** 立憲民主党の院ごとの一覧の1ページ。「該当する議員は見つかりませんでした」なら0人 */
export function parseRikkenPage(html: string, url: string, house: House): ListedMember[] {
  const cards = [
    ...html.matchAll(
      /<h3 class="member-name">([\s\S]*?)<br\s*\/?>\s*<small>([\s\S]*?)<\/small><\/h3>\s*<p class="member-info"><span class="house-type">([\s\S]*?)<\/span>/g,
    ),
  ].map((m) => member(m[1] ?? "", m[2] ?? "", houseOf(m[3] ?? "")));
  if (cards.length === 0) {
    if (html.includes("該当する議員は見つかりませんでした")) return [];
    throw new Error(`一覧から1人も読めません: ${url}`);
  }
  checkMarkers(cards, countOf(html, /<h3 class="member-name">/g), "氏名の欄", url);
  checkMarkers(cards, countOf(html, withClass("member-search-results")), "カード", url);
  return checkHouse(cards, house, url);
}

/** 立憲民主党の一覧のページ送りにある、ページの番号（同じパスへの「?page=n」のリンク） */
export function rikkenPageNumbers(html: string, url: string): number[] {
  const path = new URL(url).pathname;
  return [
    ...new Set(
      [...html.matchAll(/href="([^"]*\?page=\d+)"/g)]
        .map((m) => new URL((m[1] ?? "").replace(/&amp;/g, "&"), url))
        .filter((u) => u.pathname === path)
        .map((u) => Number(u.searchParams.get("page"))),
    ),
  ].sort((a, b) => a - b);
}

/** 立憲民主党の一覧の n ページ目の URL（1ページ目は「?page=」のない URL） */
const rikkenPageUrl = (url: string, n: number) => {
  const u = new URL(url);
  u.searchParams.set("page", String(n));
  return u.toString();
};

/**
 * 立憲民主党の院ごとの一覧を、すべてのページから読む。ページ送りは途中を省く形もありうるので、
 * 読んだページのページ送りもたどり、最後にページの番号が1から途切れずに続くかを確かめる
 */
export async function readRikkenHouse(
  get: GetText,
  url: string,
  house: House,
): Promise<ListedMember[]> {
  const first = await get(url);
  const members = parseRikkenPage(first, url, house);
  const read = new Set([1]);
  const queue = rikkenPageNumbers(first, url);
  for (let n = queue.shift(); n !== undefined; n = queue.shift()) {
    if (read.has(n)) continue;
    read.add(n);
    if (read.size > 30) throw new Error(`一覧のページが30を超えました: ${url}`);
    const pageUrl = rikkenPageUrl(url, n);
    const html = await get(pageUrl);
    const more = parseRikkenPage(html, pageUrl, house);
    if (more.length === 0)
      throw new Error(`2ページ目より後に、1人も載っていないページがあります: ${pageUrl}`);
    members.push(...more);
    queue.push(...rikkenPageNumbers(html, url).filter((k) => !read.has(k)));
    queue.sort((a, b) => a - b);
  }
  const pages = [...read].sort((a, b) => a - b);
  if (pages.at(-1) !== pages.length)
    throw new Error(`一覧のページの番号が途切れています（${pages.join("・")}）: ${url}`);
  return members;
}

/**
 * 中道改革連合のカードの院の欄が、いまの国会議員か。「衆議院議員」「参議院議員」で始まれば議員（「衆議院議員 3期」など）。
 * 「前」「元」で始まるもの、「衆議院議員候補」「参議院議員候補」で始まるもの、「議院議員」を含まないもの（総支部長など）は
 * 議員でない。院の欄が空のもの、「議院議員」を含むのにどちらでもない形、議員の形にほかの位置の「候補」が付く形は止める
 * （議員を黙って落とさないため）
 */
function isDietMemberType(type: string, url: string): boolean {
  if (type === "") throw new Error(`カードの院の欄が空です: ${url}`);
  if (!/議院議員/.test(type)) return false;
  if (/^(前|元)/.test(type) || /^(衆|参)議院議員候補/.test(type)) return false;
  if (/^(衆|参)議院議員/.test(type) && !/候補/.test(type)) return true;
  throw new Error(`カードの院の欄「${type}」を読めません: ${url}`);
}

/** 中道改革連合の所属議員の一覧。カードの院の欄が衆議院議員・参議院議員の人だけ */
export function parseChudoPage(html: string, url: string): ListedMember[] {
  if (/<nav class="_pager">\s*<a/.test(html))
    throw new Error(`一覧が数ページに分かれました（読み方を足す）: ${url}`);
  const cards = [
    ...html.matchAll(
      /<li class="_name">([\s\S]*?)<\/li><li class="_kana">([\s\S]*?)<\/li><li class="_type">([\s\S]*?)<\/li>/g,
    ),
  ];
  if (cards.length === 0) throw new Error(`一覧から1人も読めません: ${url}`);
  // 欄が欠けた人を読み飛ばさないよう、氏名の欄の数・カードの数と比べる
  for (const [what, n] of [
    ["氏名の欄", countOf(html, /<li class="_name">/g)],
    ["カード", countOf(html, withClass("_card"))],
  ] as const)
    if (n !== cards.length)
      throw new Error(
        `一覧の${what}の数（${n}）と、読めたカードの数（${cards.length}）が違います（形の違う人がいる）: ${url}`,
      );
  return nonEmpty(
    cards
      .map((m) => ({ m, type: squeeze(m[3] ?? "") }))
      .filter(({ type }) => isDietMemberType(type, url))
      .map(({ m, type }) => member(m[1] ?? "", m[2] ?? "", houseOf(type))),
    url,
  );
}

// --- 公明党：所属議員検索の結果（国会議員の院ごと。GET で開ける URL） ---

/** 公明党の所属議員検索の結果（衆議院議員・参議院議員で絞ったもの。80人まで1ページ） */
export function parseKomeiResult(html: string, url: string, house: House): ListedMember[] {
  const list = /<ul class="indexCol3_02">([\s\S]*?)<\/ul>/.exec(html)?.[1];
  if (list === undefined) throw new Error(`検索結果の一覧が見つかりません: ${url}`);
  const members = [
    ...list.matchAll(/<dt>([\s\S]*?)<\/dt>\s*<dd>([\s\S]*?)<br\s*\/?>\s*（([\s\S]*?)）\s*<\/dd>/g),
  ].map((m) => member(m[2] ?? "", m[3] ?? "", houseOf(m[1] ?? "")));
  checkCount(members, /検索結果<em[^>]*>(\d+)人<\/em>/.exec(html)?.[1], url);
  if (members.length >= 80) throw new Error(`検索結果が80人以上で、ページが分かれます: ${url}`);
  return checkHouse(nonEmpty(members, url), house, url);
}

// --- 民主改革の会：公式 note の記事「議員紹介」（見出しが「氏名（よみ・よみ）」） ---

/** 民主改革の会の議員紹介の記事。本文の見出しのうち「氏名（よみ・よみ）」の形のもの。院は書かれていない */
export function parseMinshuKaikakuNote(html: string, url: string): ListedMember[] {
  return nonEmpty(
    [...html.matchAll(/<h2 name="[^"]*" id="[^"]*">([\s\S]*?)<\/h2>/g)]
      // 半角の括弧は全角にそろえる
      .map((m) =>
        squeeze(m[1] ?? "")
          .replace(/\(/g, "（")
          .replace(/\)/g, "）"),
      )
      // 括弧のない見出し（「おわりに」など）は議員ではない。括弧があるのに形が違えば止める（読み飛ばさない）
      .filter((heading) => heading.includes("（"))
      .map((heading) => {
        const m = /^(.+?)（([ぁ-ゖー]+・[ぁ-ゖー]+)）$/.exec(heading);
        if (!m)
          throw new Error(`見出し「${heading}」を「氏名（よみ・よみ）」として読めません: ${url}`);
        return member(m[1] ?? "", (m[2] ?? "").replace("・", " "), null);
      }),
    url,
  );
}

// --- 日本維新の会：院ごとの一覧 ---

/** 日本維新の会の院ごとの一覧（/member/shugiin/・/member/sangiin/） */
export function parseIshinPage(html: string, url: string, house: House): ListedMember[] {
  const members = [
    ...html.matchAll(/<dt>([^<]*)<span>([^<]*)<\/span><\/dt>\s*<dd>([\s\S]*?)<\/dd>/g),
  ].map((m) => {
    // 院の欄（衆議院は member_label02、参議院は member_label03）
    const label = /<li class="member_label0[23]">([\s\S]*?)<\/li>/.exec(m[3] ?? "")?.[1] ?? "";
    return member(m[1] ?? "", m[2] ?? "", houseOf(label));
  });
  checkMarkers(members, countOf(html, /<li class="member_label0[23]">/g), "院の欄", url);
  return checkHouse(nonEmpty(members, url), house, url);
}

// --- 国民民主党：院ごとの一覧（見出しに人数） ---

/** 国民民主党の院ごとの一覧（/member-representatives・/member-councillors） */
export function parseKokuminPage(html: string, url: string, house: House): ListedMember[] {
  const members = [
    ...html.matchAll(
      /<dt class="name">([\s\S]*?)<\/dt>\s*<dd>\s*<div class="kana">([\s\S]*?)<\/div>/g,
    ),
  ].map((m) => member(m[1] ?? "", m[2] ?? "", house));
  return checkCount(
    nonEmpty(members, url),
    /<span class="member_sec_count">(\d+)名<\/span>/.exec(html)?.[1],
    url,
  );
}

// --- 参政党：一覧のページが読み込む2つの JSON ---

/** 参政党の一覧のページから、議員のデータの JSON の URL（ページのスクリプトに書かれている2つ）を探す */
export function sanseiJsonUrls(html: string, url: string): [string, string] {
  const find = (name: string) => {
    const m = new RegExp(`${name}\\s*=\\s*'([^']+\\.json[^']*)'`).exec(html);
    if (!m) throw new Error(`一覧のページに ${name} が見つかりません: ${url}`);
    return new URL(m[1] ?? "", url).toString();
  };
  return [find("primaryJsonUrl"), find("secondaryJsonUrl")];
}

/**
 * 参政党の議員のデータ（地方議員・役員と同じ JSON）から、国会議員を選ぶ。
 * ページと同じく「選挙区分」から「選挙」を除いたものが「衆議院議員」「参議院議員」の人。同じ人が2回出ることがある
 */
export function parseSanseiJson(primary: string, secondary: string, url: string): ListedMember[] {
  const a: unknown = JSON.parse(primary);
  const b: unknown = JSON.parse(secondary);
  const posts =
    a !== null && typeof a === "object" && "candidate_posts" in a
      ? (a as { candidate_posts: unknown }).candidate_posts
      : null;
  if (!Array.isArray(posts) || !Array.isArray(b))
    throw new Error(`議員のデータの JSON の形が違います: ${url}`);
  const out = new Map<string, ListedMember>();
  for (const p of [...posts, ...b] as Record<string, unknown>[]) {
    const kubun = typeof p.選挙区分 === "string" ? p.選挙区分.replace(/選挙/g, "") : "";
    if (kubun !== "衆議院議員" && kubun !== "参議院議員") continue;
    const name = p.名前大;
    if (typeof name !== "string" || name.trim() === "")
      throw new Error(`議員のデータに名前がない人がいます: ${url}`);
    const kana = typeof p.名前小 === "string" ? p.名前小 : null;
    const m = member(name, kana, kubun === "衆議院議員" ? "衆議院" : "参議院");
    out.set(`${m.house}:${m.name.replace(/\s/g, "")}`, m);
  }
  return nonEmpty([...out.values()], url);
}

// --- チームみらい：トップページの「国会議員団」 ---

/** チームみらいのトップページの「国会議員団」の欄（ルビの氏名と院） */
export function parseMiraiTop(html: string, url: string): ListedMember[] {
  const section = /<section class="section member-section">([\s\S]*?)<\/section>/.exec(html)?.[1];
  if (section === undefined) throw new Error(`「国会議員団」の欄が見つかりません: ${url}`);
  const members = nonEmpty(
    [...section.matchAll(/<p class="name">([\s\S]*?)<\/p><p class="title">([\s\S]*?)<\/p>/g)].map(
      (m) => {
        const rubies = [...(m[1] ?? "").matchAll(/<ruby>([\s\S]*?)<rt>([\s\S]*?)<\/rt><\/ruby>/g)];
        if (rubies.length === 0) throw new Error(`氏名のルビを読めません: ${url}`);
        const house = houseOf(m[2] ?? "");
        if (house === null) throw new Error(`院を読めません「${cellText(m[2] ?? "")}」: ${url}`);
        return member(
          rubies.map((r) => cellText(r[1] ?? "")).join(" "),
          rubies.map((r) => cellText(r[2] ?? "")).join(" "),
          house,
        );
      },
    ),
    url,
  );
  checkMarkers(members, countOf(section, /<p class="name">/g), "氏名の欄", url);
  return checkMarkers(members, countOf(section, withClass("member-card")), "カード", url);
}

// --- 日本共産党：議員のページの「国会議員」の欄（衆参のタブ） ---

/** 日本共産党の議員のページの「国会議員」の欄。院は、議員ごとのリンク先（hor が衆議院、hoc が参議院） */
export function parseKyosanGiin(html: string, url: string): ListedMember[] {
  const section = /<section id="dietmember">([\s\S]*?)<\/section>/.exec(html)?.[1];
  if (section === undefined) throw new Error(`「国会議員」の欄が見つかりません: ${url}`);
  const members = nonEmpty(
    [
      ...section.matchAll(
        /<a href="[^"]*\/diet_member\/house\/(hor|hoc)\/[^"]*">[\s\S]*?<p class="name">([\s\S]*?)<span>([\s\S]*?)<\/span><\/p>/g,
      ),
    ].map((m) => member(m[3] ?? "", m[2] ?? "", m[1] === "hor" ? "衆議院" : "参議院")),
    url,
  );
  checkMarkers(
    members,
    countOf(section, /href="[^"]*\/diet_member\/house\/(?:hor|hoc)\//g),
    "議員のページへのリンク",
    url,
  );
  // 1人ずつの枠（衆参のタブの一覧の項目）
  const items = [...section.matchAll(/<ul class="dietmember[^"]*">([\s\S]*?)<\/ul>/g)].reduce(
    (n, m) => n + countOf(m[1] ?? "", /<li\b/g),
    0,
  );
  return checkMarkers(members, items, "一覧の項目", url);
}

// --- 日本保守党：国会議員のページ（院の見出しの下に氏名と読み） ---

/** 日本保守党の国会議員のページ。「衆議院議員」「参議院議員」の見出しの下の、太字の氏名と（読み） */
export function parseHoshuPage(html: string, url: string): ListedMember[] {
  const body = /<div class="post_content">([\s\S]*?)<\/main>/.exec(html)?.[1];
  if (body === undefined) throw new Error(`ページの本文が見つかりません: ${url}`);
  const parts = body.split(/<h2\b[^>]*>/).slice(1);
  const members: ListedMember[] = [];
  for (const part of parts) {
    const heading = cellText(part.split("</h2>")[0] ?? "");
    if (heading !== "衆議院議員" && heading !== "参議院議員") continue;
    const inPart = [
      ...part.matchAll(
        /<strong>([\s\S]*?)<\/strong>\s*<br\s*\/?>\s*<span[^>]*>（([\s\S]*?)）<\/span>/g,
      ),
    ].map((m) => member(m[1] ?? "", m[2] ?? "", houseOf(heading)));
    checkMarkers(inPart, countOf(part, /<strong>/g), `「${heading}」の欄の太字`, url);
    members.push(
      ...checkMarkers(
        inPart,
        countOf(part, withClass("wp-block-vk-blocks-grid-column-item")),
        `「${heading}」の欄の枠`,
        url,
      ),
    );
  }
  return nonEmpty(members, url);
}

// --- 社会民主党：国会議員情報のページ ---

/** 社会民主党の「国会議員情報など」のページ（議員ごとの院と氏名・読み） */
export function parseShaminPage(html: string, url: string): ListedMember[] {
  const members = nonEmpty(
    [
      ...html.matchAll(
        /<span class="house-type[^"]*">([\s\S]*?)<\/span>[\s\S]*?<span class="name-kan[^"]*">([\s\S]*?)<\/span>\s*<span class="name-ruby[^"]*">([\s\S]*?)<\/span>/g,
      ),
    ].map((m) => {
      const house = houseOf(m[1] ?? "");
      if (house === null) throw new Error(`院を読めません「${cellText(m[1] ?? "")}」: ${url}`);
      return member(m[2] ?? "", m[3] ?? "", house);
    }),
    url,
  );
  checkMarkers(members, countOf(html, withClass("house-type")), "院の欄", url);
  checkMarkers(members, countOf(html, withClass("member")), "カード", url);
  return checkMarkers(members, countOf(html, withClass("name-kan")), "氏名の欄", url);
}

// --- いのちの党：所属構成員のページ（「衆議院議員」「参議院議員」の見出しの欄） ---

/**
 * いのちの党の所属構成員のページ。役職・自治体議員・候補予定者と同じページなので、
 * 「衆議院議員」「参議院議員」の見出し（id）の欄だけを読む（横の欄「れいわの国会議員」は古いので使わない）
 */
export function parseInochiPage(html: string, url: string): ListedMember[] {
  const members: ListedMember[] = [];
  for (const house of ["衆議院", "参議院"] as const) {
    const start = html.indexOf(`id="${house}議員"`);
    if (start < 0) throw new Error(`「${house}議員」の欄が見つかりません: ${url}`);
    const rest = html.slice(start);
    const end = rest.indexOf("<h2", 1);
    const part = end < 0 ? rest : rest.slice(0, end);
    const inPart = [
      ...part.matchAll(
        /<p class="member-link-hover[^"]*"><a [^>]*>\s*<strong>([\s\S]*?)<\/strong>[\s　]*（([\s\S]*?)）\s*<\/a><\/p>/g,
      ),
    ].map((m) => member(m[1] ?? "", m[2] ?? "", house));
    checkMarkers(
      inPart,
      countOf(part, withClass("member-link-hover")),
      `「${house}議員」の欄の氏名`,
      url,
    );
    // 1人ずつの写真（氏名の欄の形が違う人も止めるため）
    members.push(
      ...checkMarkers(inPart, countOf(part, /<figure\b/g), `「${house}議員」の欄の写真`, url),
    );
  }
  return nonEmpty(members, url);
}
