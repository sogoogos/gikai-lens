/**
 * 政党の公式サイトから、党の代表者（党首）の肩書きと氏名を読む（決定事項33）。党ごとにページの作りが違うので、
 * 党ごとに読み方を書く。肩書きはその党の呼び方のまま（総裁・代表・党首・幹部会委員長など）。
 * 代表者がちょうど1人見つからなければ、例外にして止める（ページの作りが変わったことに気づくため）
 */
import { cellText } from "../util/html.ts";

/** 読んだ代表者 */
export interface LeaderRead {
  title: string;
  name: string;
  /** 読み（ページにあれば。議員との突き合わせに使う） */
  kana: string | null;
}

/** 代表者を読んだページ */
export interface LeaderPage extends LeaderRead {
  /** 出典として示すページ（人が見るページ） */
  url: string;
  /** 読んだ原本の URL（ページそのもの、またはページが読み込む JSON） */
  rawUrl: string;
}

const squeeze = (s: string) => cellText(s).replace(/\s+/g, " ").trim();
/**
 * 氏名の欄にあっても、人の名前ではないもの（党首が交代する時期の空席など）。
 * 空・記号や括弧だけ、「なし」、空席などの語を含むもの（「（空席）」「現在空席」「空席（1月に選出予定）」「欠員中」）。
 * 「予定」は「選出予定」「決定予定」などの形と、欄が「予定」だけのときに止める（空白なしで書いた氏名に「予定」が
 * 含まれることがある）。数字を含むものも止める（氏名に数字は入らない）
 */
const NOT_A_NAME =
  /^[-‐－―—ー─・…()（）\s]*$|^(なし|無し)$|空席|欠員|未定|不在|調整中|選出中|選任中|募集中|(選出|就任|選任|決定|発表|公表|公開)予定|^予定$|[0-9０-９]/;
/** 読んだ代表者。氏名が空・「空席」などなら止める（空の氏名を政党のデータに入れない） */
const leader = (title: string, name: string, kana: string | null, url: string): LeaderRead => {
  const n = squeeze(name);
  if (NOT_A_NAME.test(n))
    throw new Error(
      `「${title}」の氏名を読めません（「${n}」。空席か、ページの作りが変わった）: ${url}`,
    );
  return { title, name: n, kana: kana === null || squeeze(kana) === "" ? null : squeeze(kana) };
};

/** ちょうど1人のときだけ返す */
function single(found: LeaderRead[], what: string, url: string): LeaderRead {
  if (found.length !== 1)
    throw new Error(
      `${what}が${found.length === 0 ? "見つかりません" : `${found.length}人います（${found.map((f) => f.name).join("、")}）`}: ${url}`,
    );
  return found[0] as LeaderRead;
}

/** いのちの党：所属構成員のページの「代表」の欄（見出しの id が「代表」） */
export function parseInochiLeader(html: string, url: string): LeaderRead {
  const start = html.indexOf('id="代表"');
  if (start < 0) throw new Error(`「代表」の欄が見つかりません: ${url}`);
  const rest = html.slice(start);
  const end = rest.indexOf("<h2", 1);
  const part = end < 0 ? rest : rest.slice(0, end);
  return single(
    [
      ...part.matchAll(
        /<p class="member-link-hover[^"]*"><a [^>]*>\s*<strong>([\s\S]*?)<\/strong>[\s　]*（([\s\S]*?)）\s*<\/a><\/p>/g,
      ),
    ].map((m) => leader("代表", m[1] ?? "", m[2] ?? "", url)),
    "「代表」の欄の人",
    url,
  );
}

/** 公明党：党概要の表の「代表」の行 */
export function parseKomeiLeader(html: string, url: string): LeaderRead {
  return single(
    [...html.matchAll(/<th>\s*代表\s*<\/th>\s*<td>([\s\S]*?)<\/td>/g)].map((m) =>
      leader("代表", m[1] ?? "", null, url),
    ),
    "党概要の表の「代表」",
    url,
  );
}

/** 国民民主党：党役員のページの「執行役員」の欄の「代表」 */
export function parseKokuminLeader(html: string, url: string): LeaderRead {
  const start = html.search(/<h2[^>]*>\s*執行役員\s*<\/h2>/);
  if (start < 0) throw new Error(`「執行役員」の欄が見つかりません: ${url}`);
  const rest = html.slice(start);
  const end = rest.indexOf("<h2", 1);
  const part = end < 0 ? rest : rest.slice(0, end);
  return single(
    [...part.matchAll(/<dt>\s*代表\s*<\/dt>\s*<dd>([\s\S]*?)<\/dd>/g)].map((m) =>
      leader("代表", m[1] ?? "", null, url),
    ),
    "執行役員の「代表」",
    url,
  );
}

/** 参政党：一覧のページが読み込む JSON（2つ目）の「ボードメンバー」のうち、役職に「党代表」がある人 */
export function parseSanseiLeader(secondary: string, url: string): LeaderRead {
  const rows: unknown = JSON.parse(secondary);
  if (!Array.isArray(rows)) throw new Error(`議員のデータの JSON の形が違います: ${url}`);
  return single(
    (rows as Record<string, unknown>[])
      .filter(
        (r) =>
          r.選挙区分 === "ボードメンバー" &&
          typeof r.役職 === "string" &&
          r.役職.split(/[、,]/).some((t) => t.trim() === "党代表"),
      )
      .map((r) => leader("党代表", typeof r.名前大 === "string" ? r.名前大 : "", null, url)),
    "ボードメンバーの「党代表」",
    url,
  );
}

/** 社会民主党：国会議員情報のページで、当選回数の欄に「・党首」とある人 */
export function parseShaminLeader(html: string, url: string): LeaderRead {
  return single(
    [
      ...html.matchAll(
        // 同じカードの中（当選回数の欄のすぐあとの氏名の欄）だけ
        /<span class="elected-times">[^<]*<strong>・党首<\/strong><\/span>\s*<\/div>\s*<div class="member-name">\s*<span class="name-kan[^"]*">([^<]*)<\/span>\s*<span class="name-ruby[^"]*">([^<]*)<\/span>/g,
      ),
    ].map((m) => leader("党首", m[1] ?? "", m[2] ?? "", url)),
    "「党首」とある人",
    url,
  );
}

/** 自由民主党：党役員のページが読み込む JSON（/member/data/officer.json）の「総裁」 */
export function parseJiminLeader(json: string, url: string): LeaderRead {
  const rows: unknown = JSON.parse(json);
  if (!Array.isArray(rows)) throw new Error(`党役員の JSON が配列ではありません: ${url}`);
  return single(
    (rows as Record<string, unknown>[])
      .filter((r) => r.post === "総裁")
      .map((r) =>
        leader(
          "総裁",
          typeof r.name === "string" ? r.name : "",
          typeof r.kana_split === "string" ? r.kana_split : null,
          url,
        ),
      ),
    "党役員の「総裁」",
    url,
  );
}

/** チームみらい：トップページの見出しの「党首」 */
export function parseMiraiLeader(html: string, url: string): LeaderRead {
  return single(
    [
      ...html.matchAll(
        // 肩書きの欄のすぐあとの氏名の欄だけ（あいだに別の肩書きが来る形は読まない）
        /<span class="hero-leader-title">([^<]*)<\/span>(?:\s*<\/span>)*\s*<h2 class="hero-leader-name">([^<]*)<\/h2>/g,
      ),
    ]
      .filter((m) => squeeze(m[1] ?? "") === "党首")
      .map((m) => leader("党首", m[2] ?? "", null, url)),
    "トップページの「党首」",
    url,
  );
}

/** 中道改革連合：どのページにもあるメニューの「所属議員・役員」の行き先（代表のプロフィールのページ） */
export function chudoLeaderPageUrl(html: string, url: string): string {
  const links = [
    ...new Set(
      [...html.matchAll(/<a [^>]*href="([^"]+)"[^>]*>\s*所属議員・役員\s*<\/a>/g)].map((m) =>
        new URL(m[1] ?? "", url).toString(),
      ),
    ),
  ];
  if (links.length !== 1)
    throw new Error(`メニューの「所属議員・役員」の行き先が ${links.length}つあります: ${url}`);
  return links[0] as string;
}

/** 中道改革連合：代表のプロフィールのページ（「役職」の欄が「中道改革連合 代表」。氏名と読みは題名から） */
export function parseChudoLeader(html: string, url: string): LeaderRead {
  const role = /<th class="_th">役職<\/th>\s*<td class="_td">([\s\S]*?)<\/td>/.exec(html)?.[1];
  if (
    role === undefined ||
    !squeeze(role)
      .split(/\s*[、,/／]\s*/)
      .includes("中道改革連合 代表")
  )
    throw new Error(`プロフィールの「役職」の欄が「中道改革連合 代表」ではありません: ${url}`);
  const title = /<title>([^<]*?)\s*\(([^)]*)\)\s*\|/.exec(html);
  if (!title) throw new Error(`プロフィールの題名から氏名を読めません: ${url}`);
  return leader("代表", title[1] ?? "", title[2] ?? "", url);
}

/** 日本維新の会：役員・議員のページの「常任役員」の欄で、役職の欄の1つ目が「代表」の人 */
export function parseIshinLeader(html: string, url: string): LeaderRead {
  const start = html.search(/<h4 class="h4title">\s*常任役員\s*<\/h4>/);
  if (start < 0) throw new Error(`「常任役員」の欄が見つかりません: ${url}`);
  const rest = html.slice(start);
  const end = rest.indexOf("<h4", 1);
  const part = end < 0 ? rest : rest.slice(0, end);
  return single(
    [...part.matchAll(/<dt>([^<]*)<span>([^<]*)<\/span><\/dt>\s*<dd>([\s\S]*?)<\/dd>/g)]
      .filter((m) => {
        const block = /<li class="block">([\s\S]*?)<\/li>/.exec(m[3] ?? "")?.[1] ?? "";
        return squeeze(block.split(/<br\s*\/?>/)[0] ?? "") === "代表";
      })
      .map((m) => leader("代表", m[1] ?? "", m[2] ?? "", url)),
    "常任役員の「代表」",
    url,
  );
}

/** 日本共産党：中央委員会の機構と人事のページの「幹部会委員長」 */
export function parseKyosanLeader(html: string, url: string): LeaderRead {
  return single(
    [...html.matchAll(/幹部会委員長[ 　]+○?([^<\s、（]+)\s*<br/g)].map((m) =>
      leader("幹部会委員長", m[1] ?? "", null, url),
    ),
    "「幹部会委員長」",
    url,
  );
}

/** 日本保守党：メンバーのページで、肩書き（「・」区切り）に「代表」がある人（「代表・創設者」） */
export function parseHoshuLeader(html: string, url: string): LeaderRead {
  return single(
    [...html.matchAll(/>([^<>]*)<br\s*\/?>\s*<strong>([^<]+)<\/strong>/g)]
      .filter((m) =>
        squeeze(m[1] ?? "")
          .split("・")
          .includes("代表"),
      )
      .map((m) => leader("代表", m[2] ?? "", null, url)),
    "肩書きが「代表」の人",
    url,
  );
}

/** 民主改革の会：議員紹介の記事で、見出し「氏名（よみ・よみ）」の下の「役職：」に「代表」がある人 */
export function parseMinshuKaikakuLeader(html: string, url: string): LeaderRead {
  const parts = html.split(/<h2 name="[^"]*" id="[^"]*">/).slice(1);
  return single(
    parts.flatMap((part) => {
      const heading = squeeze(part.split("</h2>")[0] ?? "")
        .replace(/\(/g, "（")
        .replace(/\)/g, "）");
      const m = /^(.+?)（([ぁ-ゖー]+)・([ぁ-ゖー]+)）$/.exec(heading);
      const role = /役職：([^<]*)/.exec(part)?.[1] ?? "";
      if (!m || !role.split(/[・、,]/).some((t) => t.trim() === "代表")) return [];
      return [leader("代表", m[1] ?? "", `${m[2]} ${m[3]}`, url)];
    }),
    "「役職：代表」の人",
    url,
  );
}

/** 立憲民主党：党役員のページの「執行役員」の表の「代表」の行（最後の欄が氏名） */
export function parseRikkenLeader(html: string, url: string): LeaderRead {
  const start = html.search(/<h2[^>]*>\s*執行役員\s*<\/h2>/);
  if (start < 0) throw new Error(`「執行役員」の欄が見つかりません: ${url}`);
  const table = /<table[\s\S]*?<\/table>/.exec(html.slice(start))?.[0] ?? "";
  return single(
    [...table.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].flatMap((row) => {
      const cells = [...(row[1] ?? "").matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) =>
        squeeze(c[1] ?? ""),
      );
      return cells[0] === "代表" && cells.length >= 2
        ? [leader("代表", cells.at(-1) ?? "", null, url)]
        : [];
    }),
    "執行役員の表の「代表」",
    url,
  );
}
