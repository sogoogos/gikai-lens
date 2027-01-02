/**
 * astro build のあとに実行する：
 *   1. OGP 画像（既定・議員ごと・レンズごと・委員会ごと・選挙区・都道府県・政治資金のまとめ・政党・会派・一覧などのページごと。議員のデータがない院は「準備中」の1枚）を dist/og/ に生成
 *   2. 出力された HTML の CSP の meta を head の先頭へ移す（#56。Astro は head の最後に出す）
 *   3. 出力された HTML から sitemap.xml を生成（lastmod はページのデータ更新日だけ）
 *   4. 出力された HTML から、検索の題名だけの索引 search-titles.json を生成（#109）
 *   5. 院を移った人の前の URL から、いまの URL への 301 の転送を _redirects に足す（決定事項2・35）
 *
 * node scripts/postbuild.ts
 */
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { Resvg } from "@resvg/resvg-js";
import satori, { type Font } from "satori";
import { siteConfig } from "../../../gikai-lens.config.ts";

const webRoot = resolve(import.meta.dirname, "..");
const repoRoot = resolve(webRoot, "../..");
const dist = join(webRoot, "dist");
process.env.GIKAI_DATA_DIR_ABS ??= resolve(repoRoot, process.env.DATA_DIR || "data/sample");

// サイトと同じ計算を使う（数字がページと一致するように）
const data = await import("../src/lib/data.ts");
const { buildChamberView, lensesFor } = await import("../src/lib/chamber-view.ts");
const { committeeFactions, committeeImageLayout, committeeRoles, MIN_IMAGE_TEXT, textUnits } =
  await import("../src/lib/committee-view.ts");
const { DISTRICT_KIND_LABEL, districtAreaLines, districtContents, districtHasImage } = await import(
  "../src/lib/district-view.ts"
);
const { wrapImageLine, wrapImageName } = await import("../src/lib/image-lines.ts");
const { prefectureContents, prefectureImageLines } = await import("../src/lib/prefecture-view.ts");
const { pageImages } = await import("../src/lib/page-images.ts");
const { ringSeats } = await import("../src/lib/election-seats.ts");
const { electionsOf, ringsOf, timelineRounds } = await import("../src/lib/elections.ts");
const { electionSectionImages } = await import("../src/lib/election-images.ts");
const { roundSectionImages } = await import("../src/lib/round-images.ts");
const { populationSectionImages } = await import("../src/lib/population-images.ts");
const { birthCounts, sameAgeHalls } = await import("../src/lib/same-age-view.ts");
const { wordSectionImages } = await import("../src/lib/words-card-image.ts");
const { VIEW } = await import("../src/lib/seat-view.ts");
const { wordsImage } = await import("../src/lib/words-image.ts");
const { ratio } = await import("@gikai-lens/core");
const { urls } = await import("../src/lib/urls.ts");
const { formatDate, formatNumber } = await import("../src/lib/format.ts");
const { fundsYearLabel } = await import("../src/lib/funds.ts");
const {
  factionHasImage,
  factionMembers,
  factionMembersWord,
  partyCountLine,
  partyCountUnconfirmed,
  partyListDate,
} = await import("../src/lib/group-view.ts");
const { memberLabel, shownAffiliation } = await import("../src/lib/member-status.ts");
const { toSearchEntry } = await import("../src/lib/search-titles.ts");
const { searchEntryFromHtml } = await import("../src/lib/search-entry-html.ts");
const { PALETTE, VACANT_LINE } = await import("../src/lib/palette.ts");
const { chamberMoveRedirects } = await import("../src/lib/redirects.ts");
const { moveCspMetaFirst, scriptOriginsNotInCsp } = await import("../src/lib/csp-meta.ts");

// ---------------------------------------------------------------- OGP

type Child = El | string | number | null | false | undefined;
type El = { type: string; props: Record<string, unknown> & { children?: Child | Child[] } };

function h(type: string, style: Record<string, unknown>, ...children: Child[]): El {
  const kids = children.filter((c) => c !== null && c !== false && c !== undefined);
  return { type, props: { style, children: kids.length === 1 ? kids[0] : kids } };
}

const C = {
  bg: "#F7F8FA",
  card: "#FFFFFF",
  border: "#E8ECF1",
  text: "#1E293B",
  sub: "#5D6B80",
  accent: "#6FAE97",
  link: "#3F7F68",
};

/**
 * 共有用の画像の枠。スマホのタイムラインでは幅が3分の1ほどに縮むので、字は30px以上にする
 */
const frame = (...children: Child[]) => frameWith("left", ...children);
/** 文字だけの画像の枠。LINE は真ん中の正方形だけを切り取って出すので、ロゴも真ん中に置く */
const centeredFrame = (...children: Child[]) => frameWith("center", ...children);

function frameWith(logo: "left" | "center", ...children: Child[]): El {
  return h(
    "div",
    {
      width: 1200,
      height: 630,
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      background: C.bg,
      fontFamily: "@body",
      color: C.text,
    },
    h(
      "div",
      {
        // padding と枠線を足して 1104×534 になる寸法（外側に 48px の余白）
        width: 988,
        height: 442,
        display: "flex",
        flexDirection: "column",
        background: C.card,
        border: `2px solid ${C.border}`,
        borderRadius: 32,
        padding: "44px 56px",
      },
      h(
        "div",
        {
          display: "flex",
          position: "relative",
          alignItems: "center",
          justifyContent: logo === "center" ? "center" : "space-between",
        },
        h("div", { fontFamily: "@logo", fontSize: 40, fontWeight: 700 }, siteConfig.logoText),
        data.isSample &&
          h(
            "div",
            {
              display: "flex",
              ...(logo === "center" ? { position: "absolute", right: 0, top: 0 } : {}),
              fontSize: 28,
              fontWeight: 700,
              color: "#5c4a14",
              background: "#fff6df",
              border: "2px solid #f0dfb0",
              borderRadius: 999,
              padding: "6px 20px",
            },
            "サンプルデータ（架空）",
          ),
      ),
      ...children,
    ),
  );
}

function pill(text: string, color?: { fill: string; line: string }): El {
  return h(
    "div",
    {
      display: "flex",
      alignItems: "center",
      gap: 12,
      fontSize: 36,
      lineHeight: 1.2,
      padding: "8px 24px",
      borderRadius: 999,
      background: C.bg,
      border: `2px solid ${C.border}`,
    },
    color &&
      h("div", {
        width: 26,
        height: 26,
        borderRadius: 6,
        background: color.fill,
        border: `2px solid ${color.line}`,
      }),
    text,
  );
}

/** 議席図（色のついた円）を SVG データ URI にする */
function seatChartImage(view: ReturnType<typeof buildChamberView>, width: number): El {
  const isAll = view.lens.predicate === "all";
  const circles = view.seats
    .map((s) => {
      const shown = s.member && (isAll || s.result === true) ? PALETTE[s.colorToken] : null;
      const fill = shown?.fill ?? (!s.member || s.result === null ? "#ffffff" : "#eef1f5");
      const line = shown?.line ?? (!s.member || s.result === null ? VACANT_LINE : null);
      const stroke = line ? ` stroke="${line}" stroke-width="${shown ? 2 : 1.5}"` : "";
      return `<circle cx="${s.x.toFixed(1)}" cy="${s.y.toFixed(1)}" r="${s.r.toFixed(1)}" fill="${fill}"${stroke}/>`;
    })
    .join("");
  return svgImage(circles, VIEW, width);
}

/** SVG の中身を、画像に置く絵にする */
function svgImage(content: string, box: { width: number; height: number }, width: number): El {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${box.width} ${box.height}">${content}</svg>`;
  return {
    type: "img",
    props: {
      src: `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`,
      width,
      height: Math.round((width * box.height) / box.width),
      style: {},
    },
  };
}

/** 1行に収まる字の大きさ（枠の中の幅 988px）。太字の英字の大文字は幅が広いので、textUnits（0.62）より広く数える */
const fitSize = (max: number, texts: readonly string[], width = 980) => {
  const units = (text: string) => textUnits(text) + (text.match(/[A-Z]/g)?.length ?? 0) * 0.3;
  return Math.min(max, Math.floor(width / Math.max(1, ...texts.map(units))));
};
/** LINE が切り取る真ん中の正方形（630px）に収まる幅 */
const SQUARE = 600;

/** 実際のフォント名の一覧はフォント読み込み後に決まるので、描画直前に差し込む */
const FAMILY = { body: "", logo: "" };

/** height を省くと、中身の高さに合わせる */
type Job = { file: string; element: El; autoHeight?: boolean };
const jobs: Job[] = [];

/**
 * 解散中の院の、画像に書く断り（決定事項47②）。画像は説明なしで広まりやすいので、議席図が解散したときの議員であることを
 * 画像の中に書く。解散していなければ null
 */
const dissolvedLine = (chamber: Parameters<typeof data.dissolutionOf>[0]): string | null => {
  const d = data.dissolutionOf(chamber);
  return d
    ? `${chamber.name}は${formatDate(d.date)}に解散しました。解散したときの議員です。`
    : null;
};

// 既定
{
  const all = lensesFor(data.shugiin).find((l) => l.predicate === "all");
  if (!all) throw new Error("「すべて」レンズがない");
  const dissolved = dissolvedLine(data.shugiin);
  jobs.push({
    file: "og/default.png",
    element: frame(
      h(
        "div",
        { display: "flex", flex: 1, alignItems: "center", gap: 40 },
        h(
          "div",
          { display: "flex", flexDirection: "column", gap: 16, flex: 1 },
          h("div", { fontSize: 56, fontWeight: 700, lineHeight: 1.3 }, siteConfig.tagline),
          h(
            "div",
            {
              display: "flex",
              flexDirection: "column",
              fontSize: 32,
              color: C.sub,
              lineHeight: 1.4,
            },
            // 言葉の途中で折り返さないように、文ごとに行を分ける
            h("div", {}, "すべての値に出典。"),
            h("div", {}, "点数やランキングはつけません。"),
          ),
          dissolved && h("div", { fontSize: 30, color: C.sub, lineHeight: 1.4 }, dissolved),
        ),
        seatChartImage(buildChamberView(data.shugiin, all), 430),
      ),
    ),
  });
}

/** 準備中のページの画像（議席図と人数を描かない） */
function pendingImage(kicker: string, heading: string, text: string): El {
  return frame(
    h(
      "div",
      { display: "flex", flexDirection: "column", justifyContent: "center", flex: 1, gap: 18 },
      h("div", { fontSize: 40, color: C.sub }, kicker),
      h("div", { fontSize: 64, fontWeight: 700 }, heading),
      h(
        "div",
        {
          display: "flex",
          flexDirection: "column",
          fontSize: 34,
          color: C.sub,
          lineHeight: 1.5,
        },
        // 言葉の途中で折り返さないように、文ごとに行を分ける
        ...text.split(/(?<=。)/).map((line) => h("div", {}, line)),
      ),
    ),
  );
}

// レンズごと（院のトップ＝「すべて」を含む）
for (const chamber of data.chambers) {
  // 議員のデータがない院（参議院。#20）は、ページと同じく議席図と人数を出さない（「現員0人」と描かない）
  if (!data.hasMemberData(chamber)) {
    jobs.push({
      file: urls.ogPending(chamber).slice(1),
      element: pendingImage(
        chamber.name,
        "議員のデータは準備中",
        "議席図と議場レンズは、議員のデータを載せてから出します。",
      ),
    });
    continue;
  }
  for (const lens of lensesFor(chamber)) {
    // 準備中のレンズ（世襲。決定事項28）も、ページと同じく人数と議席図を描かない
    if (lens.pending) {
      jobs.push({
        file: urls.ogLens(chamber, lens).slice(1),
        element: pendingImage(`${chamber.name}のレンズ`, `「${lens.label}」は準備中`, lens.pending),
      });
      continue;
    }
    const view = buildChamberView(chamber, lens);
    const isAll = lens.predicate === "all";
    const pct = ratio(view.tally);
    // 解散の断りは、議席図の下に1行で書く（院の名前は上に書いてある）
    const dissolvedOn = data.dissolutionOf(chamber)?.date;
    const dissolved = dissolvedOn ? `${formatDate(dissolvedOn)}に解散したときの議員` : null;
    // 席を強調しない会派の席は、欠員と同じ枠だけの丸になるので、そのことを書く
    const seatNote =
      view.official && view.official.shown.length > 0 && view.official.countOnly.length > 0
        ? "枠だけの席は、人数だけの会派か欠員"
        : null;
    // LINE は真ん中の正方形だけを切り取るので、名前と人数を上に、議席図を下に置く
    const name = isAll ? "議席と会派" : `「${lens.label}」`;
    const count = isAll
      ? `定数${view.seatTotal}${dissolved ? "" : `・現員${view.memberCount}人`}`
      : view.official
        ? `${view.tally.known}人のうち${pct === null ? "—" : pct.toFixed(1)}%（会派別の公表数）`
        : view.positiveOnly
          ? // 画像だけを見た人が、全員を判定した人数と読まないように、データなしの人数も書く
            ["出典で確かめられた人数", `（ほか${view.tally.unknown}人はデータなし）`]
          : view.tally.pending > 0
            ? // 準備中の人がいるあいだは割合を出さない（core の ratio）
              `判定できた${view.tally.known}人中（準備中${view.tally.pending}人）`
            : `判定できた${view.tally.known}人のうち${pct === null ? "—" : pct.toFixed(1)}%`;
    const notes = [count, dissolved, seatNote].flat().filter((x) => x !== null);
    // 下の行が増えるほど、議席図を小さくする（高さは幅の半分ほど。枠の内側の高さに収める）
    const chartWidth = [430, 355, 280][notes.length - 1] ?? 280;
    const people = String(isAll ? view.memberCount : view.tally.matched);
    jobs.push({
      file: urls.ogLens(chamber, lens).slice(1),
      element: centeredFrame(
        h(
          "div",
          {
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "space-between",
            flex: 1,
          },
          h(
            "div",
            { fontSize: 34, color: C.sub, lineHeight: 1.3 },
            isAll ? chamber.name : `${chamber.name}のレンズ`,
          ),
          h(
            "div",
            { display: "flex", alignItems: "baseline", gap: 16 },
            h(
              "div",
              { fontSize: fitSize(56, [name], 400), fontWeight: 700, lineHeight: 1.2 },
              name,
            ),
            h(
              "div",
              { display: "flex", alignItems: "baseline", gap: 4 },
              h("div", { fontSize: 72, fontWeight: 700, lineHeight: 1.1 }, people),
              h("div", { fontSize: 34, color: C.sub }, "人"),
            ),
          ),
          seatChartImage(view, chartWidth),
          h(
            "div",
            {
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              color: C.sub,
              lineHeight: 1.3,
            },
            ...notes.map((x) => h("div", { fontSize: fitSize(30, [x], SQUARE) }, x)),
          ),
        ),
      ),
    });
  }
}

// 委員会ごと（委員の数と、会派ごとの内訳。並びは議席図と同じ。賛否などは載せない）
for (const committee of data.ds.committees) {
  const chamber = data.get(data.chamberById, committee.chamberId);
  const roles = committeeRoles(committee);
  // 委員名簿をまだ取り込んでいない委員会は、ページと同じく人数を出さない（共通の画像を使う）
  if (chamber.assemblyId !== "kokkai" || !chamber.slug || roles.length === 0) continue;
  const rows = committeeFactions(committee);
  const retrievedAt = roles
    .map((r) => data.resolveSource(r.sourceId).retrievedAt)
    .sort()
    .at(-1);
  const dissolvedOn = data.dissolutionOf(chamber)?.date;
  const { title, list } = committeeImageLayout(
    committee.name,
    rows.map((r) => ({ label: r.faction?.shortName ?? "データなし", count: r.count })),
  );
  // 会派が増えて字が小さくなりすぎたら知らせる（GitHub Actions の結果のページに注意として出る。公開は止めない）
  if (list.size < MIN_IMAGE_TEXT)
    console.warn(
      `::warning::共有画像：${chamber.name}の${committee.name}の会派の一覧の字が${list.size}pxになった（目安は${MIN_IMAGE_TEXT}px以上）。画像の作りを見直す`,
    );
  // LINE は真ん中の正方形だけを切り取るので、名前と人数を上に、会派ごとの内訳を下に置く
  jobs.push({
    file: urls.ogCommittee(committee).slice(1),
    element: centeredFrame(
      h(
        "div",
        {
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "space-between",
          flex: 1,
          paddingTop: 6,
        },
        h(
          "div",
          {
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            fontSize: title.size,
            fontWeight: 700,
            lineHeight: 1.2,
          },
          ...title.lines.map((line) => h("div", {}, line)),
        ),
        h(
          "div",
          { display: "flex", alignItems: "baseline", gap: 8, fontSize: 32, color: C.sub },
          // 画像だけが広まっても分かるように、解散中は人数のすぐ前に書く
          h("div", {}, `${chamber.name}・${dissolvedOn ? "解散したときの委員" : "委員"}`),
          h(
            "div",
            { fontSize: 56, fontWeight: 700, lineHeight: 1.15, color: C.text },
            String(roles.length),
          ),
          h("div", {}, "人"),
        ),
        h(
          "div",
          { display: "flex", width: SQUARE - 20, height: 32, gap: 3 },
          ...rows.map(({ faction, count }) => {
            const color = PALETTE[faction?.colorToken ?? "neutral"];
            return h("div", {
              flexGrow: count,
              flexBasis: 0,
              borderRadius: 4,
              background: color.fill,
              border: `2px solid ${color.line}`,
            });
          }),
        ),
        h(
          "div",
          { display: "flex", flexWrap: "wrap", width: SQUARE - 20 },
          ...rows.map(({ faction, count }) => {
            const color = PALETTE[faction?.colorToken ?? "neutral"];
            return h(
              "div",
              {
                display: "flex",
                alignItems: "center",
                width: Math.floor((SQUARE - 20) / list.columns),
                height: list.rowHeight,
                gap: 10,
                fontSize: list.size,
                whiteSpace: "nowrap",
              },
              h("div", {
                width: 24,
                height: 24,
                borderRadius: 6,
                background: color.fill,
                border: `2px solid ${color.line}`,
              }),
              h("div", {}, faction?.shortName ?? "データなし"),
              h("div", { fontWeight: 700 }, `${count}人`),
            );
          }),
        ),
        h(
          "div",
          { fontSize: 30, color: C.sub, lineHeight: 1.3 },
          dissolvedOn
            ? `${formatDate(dissolvedOn)}に解散`
            : retrievedAt && `委員名簿 ${formatDate(retrievedAt)}取得`,
        ),
      ),
    ),
  });
}

/** 名前の字の大きさ：真ん中の正方形に収める。長くて字が小さくなりすぎるときは、60px までにして枠の幅に収める */
const fitSquare = (max: number, texts: readonly string[]) =>
  Math.min(fitSize(max, texts), Math.max(60, fitSize(max, texts, SQUARE)));

/** 名前を大きく書く画像（選挙区・都道府県・政治資金・政党・会派で同じ形） */
function titleImage(args: {
  kicker: string;
  /** 名前（2行に分けるときは2つ） */
  name: string | readonly string[];
  nameSize: number;
  lines: readonly string[];
  lineSize: number;
  /** いちばん下の行（2行に分けるときは2つ） */
  note: string | readonly string[] | null;
}): El {
  const notes = args.note === null ? [] : typeof args.note === "string" ? [args.note] : args.note;
  const names = typeof args.name === "string" ? [args.name] : args.name;
  return centeredFrame(
    h(
      "div",
      {
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        flex: 1,
        gap: 12,
      },
      h(
        "div",
        { fontSize: fitSize(38, [args.kicker], SQUARE), color: C.sub, lineHeight: 1.3 },
        args.kicker,
      ),
      h(
        "div",
        { display: "flex", flexDirection: "column", alignItems: "center" },
        ...names.map((x) =>
          h("div", { fontSize: args.nameSize, fontWeight: 700, lineHeight: 1.25 }, x),
        ),
      ),
      h(
        "div",
        { display: "flex", flexDirection: "column", alignItems: "center" },
        ...args.lines.map((line) => h("div", { fontSize: args.lineSize, lineHeight: 1.3 }, line)),
      ),
      notes.length > 0 &&
        h(
          "div",
          {
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            fontSize: fitSize(32, notes, SQUARE),
            color: C.sub,
            lineHeight: 1.4,
          },
          ...notes.map((x) => h("div", {}, x)),
        ),
    ),
  );
}

// 選挙区ごと（区の名前と区域。議員の氏名は載せない）
for (const district of data.ds.districts) {
  const chamber = data.get(data.chamberById, district.chamberId);
  if (chamber.assemblyId !== "kokkai" || !chamber.slug || !districtHasImage(district)) continue;
  const seats = district.seats.value;
  // 院の名前は前に、「全国」は区の名前に書いてあるので、種類の（ ）の中は省く
  const kind = DISTRICT_KIND_LABEL[district.kind].replace(/（.+）$/, "");
  jobs.push({
    file: urls.ogDistrict(district).slice(1),
    element: titleImage({
      // 小選挙区の定数はどこも1なので書かない
      kicker: `${chamber.name}・${kind}${district.kind === "single-member" || seats === null ? "" : `・定数${seats}`}`,
      name: district.name,
      nameSize: fitSquare(96, [district.name]),
      // 真ん中の正方形に収まる字数（36px の字で16字）
      lines: districtAreaLines(district, 16),
      lineSize: 36,
      note: districtContents(district),
    }),
  });
}

// 都道府県ごと（選挙区とブロック。議員の氏名は載せない）
for (const prefecture of data.ds.prefectures) {
  const lines = prefectureImageLines(prefecture);
  jobs.push({
    file: urls.ogPrefecture(prefecture).slice(1),
    element: titleImage({
      kicker: "都道府県から探す",
      name: prefecture.name,
      nameSize: 96,
      lines,
      lineSize: fitSize(36, lines, SQUARE),
      note: prefectureContents(),
    }),
  });
}

/** 縦に真ん中でそろえて並べる */
const column = (gap: number, ...children: Child[]) =>
  h(
    "div",
    {
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      justifyContent: "center",
      gap,
    },
    ...children,
  );

/** 絵の下に、2行の見出しと1行の説明を書く画像 */
function artImage(art: El, name: readonly string[], line: string): El {
  return centeredFrame(
    h(
      "div",
      { display: "flex", flex: 1, justifyContent: "center" },
      column(
        12,
        art,
        column(
          0,
          ...name.map((x) =>
            h("div", { fontSize: fitSize(52, name, SQUARE), fontWeight: 700, lineHeight: 1.3 }, x),
          ),
        ),
        h("div", { fontSize: 32, color: C.sub, lineHeight: 1.3 }, line),
      ),
    ),
  );
}

/** 議席の形だけを、サイトの色1色で描く（党派の色は使わない） */
function plainChamber(chamber: Parameters<typeof data.dissolutionOf>[0], width: number): El {
  const all = lensesFor(chamber).find((l) => l.predicate === "all");
  if (!all) throw new Error("「すべて」レンズがない");
  const circles = buildChamberView(chamber, all)
    .seats.map(
      (s) =>
        `<circle cx="${s.x.toFixed(1)}" cy="${s.y.toFixed(1)}" r="${s.r.toFixed(1)}" fill="#a9cdbf"/>`,
    )
    .join("");
  return svgImage(circles, VIEW, width);
}

/** 生まれ年ごとの国会議員の人数（同い年の国会議員のページの棒と同じ数）。20年ごとに年を書く */
function birthsChart(width: number, height: number): El {
  const bars = birthCounts(sameAgeHalls);
  const most = Math.max(1, ...bars.map((b) => b.n));
  const step = width / Math.max(1, bars.length);
  const rects = bars
    .map(({ n }, i) => {
      const h = (n / most) * (height - 4);
      return `<rect x="${(i * step + step * 0.12).toFixed(1)}" y="${(height - 3 - h).toFixed(1)}" width="${(step * 0.76).toFixed(1)}" height="${h.toFixed(1)}" fill="#6fae97"/>`;
    })
    .join("");
  const line = `<rect y="${height - 3}" width="${width}" height="3" fill="${C.border}"/>`;
  const ticks = bars.flatMap(({ year }, i) =>
    year % 20 === 0 ? [{ year, x: (i + 0.5) * step }] : [],
  );
  return column(
    6,
    svgImage(rects + line, { width, height }, width),
    h(
      "div",
      { display: "flex", position: "relative", width, height: 30, fontSize: 24, color: C.sub },
      ...ticks.map(({ year, x }) =>
        h(
          "div",
          {
            display: "flex",
            position: "absolute",
            left: x - 50,
            width: 100,
            justifyContent: "center",
          },
          String(year),
        ),
      ),
    ),
  );
}

const REPORT_ICON = `<g fill="none" stroke="${C.link}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="10.5" cy="10.5" r="7" fill="#e7f2ee"/><path d="M16 16l5 5M10.5 7.2v4M10.5 13.8v.1"/></g>`;

/** 選挙の回ごとの当選者の議席図を、古い順に小さく並べる（席の並びと色は、ページの議席図と同じ） */
function timelineImage(name: string, rounds: ReturnType<typeof timelineRounds>): El {
  // 3行までに分ける。真ん中の正方形に収まるように、1行の数で大きさを決める
  const rows = Math.min(3, Math.ceil(rounds.length / 5));
  const per = Math.ceil(rounds.length / rows);
  const width = Math.min([200, 165][rows - 1] ?? 118, Math.floor((SQUARE - 10 * (per - 1)) / per));
  const lines: (typeof rounds)[] = [];
  for (let i = 0; i < rows; i++) {
    const used = lines.reduce((n, l) => n + l.length, 0);
    lines.push(rounds.slice(used, used + Math.ceil((rounds.length - used) / (rows - i))));
  }
  return centeredFrame(
    h(
      "div",
      { display: "flex", flex: 1, justifyContent: "center" },
      column(
        6,
        h("div", { fontSize: fitSize(44, [name], SQUARE), fontWeight: 700, lineHeight: 1.3 }, name),
        ...lines.map((line) =>
          h(
            "div",
            { display: "flex", gap: 10 },
            ...line.map((r) =>
              column(
                0,
                svgImage(
                  ringSeats(ringsOf(r))
                    .map(
                      (s) =>
                        `<circle cx="${s.x}" cy="${s.y}" r="${s.r}" fill="${PALETTE[s.color].fill}"/>`,
                    )
                    .join(""),
                  VIEW,
                  width,
                ),
                h(
                  "div",
                  { fontSize: MIN_IMAGE_TEXT, color: C.sub, lineHeight: 1.15 },
                  r.date.slice(0, 4),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

/** 政治団体のお金の出入りの略図。箱の大きさは金額を表さない（どれも同じ大きさにする） */
function fundsImage(args: { kicker: string; count: string; note: string }): El {
  const box = (text: string, background: string) =>
    h(
      "div",
      {
        display: "flex",
        justifyContent: "center",
        width: 172,
        padding: "8px 0",
        borderRadius: 14,
        background,
        fontSize: MIN_IMAGE_TEXT,
        lineHeight: 1.25,
      },
      text,
    );
  const arrow = svgImage(
    `<path d="M8 12l18 18-18 18" fill="none" stroke="${C.accent}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>`,
    { width: 36, height: 60 },
    36,
  );
  const [carried, income, spent] = ["#eceff3", "#dbe4f1", "#f3e6d4"];
  return centeredFrame(
    h(
      "div",
      { display: "flex", flex: 1, justifyContent: "center" },
      column(
        12,
        column(
          0,
          h("div", { fontSize: 54, fontWeight: 700, lineHeight: 1.3 }, "収入と支出"),
          h(
            "div",
            { fontSize: fitSize(32, [args.kicker], SQUARE), color: C.sub, lineHeight: 1.3 },
            args.kicker,
          ),
        ),
        h(
          "div",
          { display: "flex", alignItems: "center", gap: 8 },
          column(8, box("前年から", carried), box("寄附", income), box("事業", income)),
          arrow,
          h(
            "div",
            {
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              width: 144,
              height: 144,
              borderRadius: 999,
              border: `3px solid ${C.accent}`,
              background: "#e7f2ee",
              fontSize: 32,
              fontWeight: 700,
              lineHeight: 1.3,
            },
            h("div", {}, args.count),
            h("div", {}, "団体"),
          ),
          arrow,
          column(8, box("経常経費", spent), box("政治活動費", spent), box("翌年へ", carried)),
        ),
        h("div", { fontSize: 32, color: C.sub, lineHeight: 1.3 }, args.note),
      ),
    ),
  );
}

// 政治資金のまとめ（金額も割合も載せない。画像だけが広まると、何の合計かが伝わらないため）
for (const chamber of data.chambers) {
  const overview = data.fundsOverviewOf(chamber);
  if (chamber.assemblyId !== "kokkai" || !chamber.slug || !overview) continue;
  jobs.push({
    file: urls.ogFunds(chamber).slice(1),
    element: fundsImage({
      kicker: `${data.dissolutionOf(chamber) ? "解散したときの" : ""}${chamber.name}議員の資金管理団体`,
      count: formatNumber(overview.included),
      note: `${fundsYearLabel(overview.year)}の収支報告書から`,
    }),
  });
}

// 政党・会派ごと。名前の長さで見え方に差がつかないように、どれも同じ字の大きさにし、色も付けない
{
  const factions = data.ds.factions.filter((f) => {
    const chamber = data.get(data.chamberById, f.chamberId);
    return chamber.assemblyId === "kokkai" && chamber.slug && factionHasImage(f);
  });
  const nameOf = (x: { name: string }) => wrapImageName(x.name, 9);
  const nameSize = fitSize(96, [...data.ds.parties, ...factions].flatMap(nameOf), SQUARE);
  const partyLines = data.ds.parties.map((p) => wrapImageLine(partyCountLine(p), 15));
  const factionLine = (f: (typeof factions)[number]) =>
    `${factionMembersWord(f)} ${factionMembers(f).length}人`;
  const lineSize = fitSize(40, [...partyLines.flat(), ...factions.map(factionLine)], SQUARE);
  for (const [i, party] of data.ds.parties.entries()) {
    const listDate = partyListDate(party);
    jobs.push({
      file: urls.ogParty(party).slice(1),
      element: titleImage({
        kicker: "政党",
        name: nameOf(party),
        nameSize,
        lines: partyLines[i] ?? [],
        lineSize,
        note: partyCountUnconfirmed(party)
          ? ["党の公式サイトの一覧を、", "いまは読み取れていません"]
          : listDate
            ? ["党の公式サイトの一覧から", `${formatDate(listDate)}取得`]
            : null,
      }),
    });
  }
  for (const faction of factions)
    jobs.push({
      file: urls.ogFaction(faction).slice(1),
      element: titleImage({
        kicker: `${data.get(data.chamberById, faction.chamberId).name}の会派`,
        name: nameOf(faction),
        nameSize,
        lines: [factionLine(faction)],
        lineSize,
        note: "所属議員の一覧を出典つきで掲載",
      }),
    });
}

// 一覧・選挙の結果・そのほかの決まったページ
for (const p of pageImages) {
  if (p.art) {
    const names = p.nameLines ?? [p.name];
    const chamber = data.chambers.find((c) => c.slug && urls.elections(c) === p.path);
    jobs.push({
      file: p.file.slice(1),
      element:
        p.art === "timeline" && chamber
          ? timelineImage(p.name, timelineRounds(chamber))
          : p.words
            ? wordsImage({
                title: `${p.name}（${p.line}）${data.isSample ? "架空の見本" : ""}`,
                words: p.words.period.words,
                logo: siteConfig.logoText,
              })
            : artImage(
                p.art === "report"
                  ? svgImage(REPORT_ICON, { width: 24, height: 24 }, 140)
                  : p.art === "births"
                    ? birthsChart(580, 140)
                    : plainChamber(data.shugiin, 350),
                names,
                p.line,
              ),
    });
    continue;
  }
  const lines = wrapImageLine(p.line, 15);
  const tall = lines.length > 1 && (p.nameLines?.length ?? 1) > 1;
  jobs.push({
    file: p.file.slice(1),
    element: titleImage({
      kicker: p.kicker,
      name: p.nameLines ?? p.name,
      // 名前も下の行も2行になる画像（選挙の結果）は、上下が詰まらないように字を小さくする
      nameSize: fitSquare(tall ? 60 : 96, p.nameLines ?? [p.name]),
      lines,
      lineSize: fitSize(tall ? 36 : 40, lines, SQUARE),
      // 正方形に収めると 30px より小さくなる文は、「、」のあとで2行に分ける
      note: fitSize(32, [p.note], SQUARE) < 30 ? p.note.split(/(?<=、)/) : p.note,
    }),
  });
}

// 議員ごと（事実だけを載せる）
for (const person of data.ds.people) {
  const m = data.primaryMembership(person.id);
  const chamber = data.get(data.chamberById, m.chamberId);
  // 議員ページと同じく、元議員は在職の最後の日の会派・「元{院}議員」と書く
  const affiliation = shownAffiliation(m, data.refDate);
  const faction = affiliation ? (data.factionById.get(affiliation.factionId) ?? null) : null;
  const district = data.districtOf(m);
  const times = m.timesElected.value;
  const name = person.name.value ?? "データなし";
  // 解散中の、解散したときの議員は「前{院}議員」（議員ページと同じ。決定事項47②）
  const label = memberLabel(
    chamber.name,
    data.isCurrent(m),
    data.isCurrent(m) && data.dissolutionOf(chamber) !== null,
  );
  const pills = [
    label,
    faction?.shortName,
    district?.name,
    times === null ? null : `当選${times}回`,
  ].filter((x) => x !== null && x !== undefined);
  // 札の幅の見積もり（字は36px、左右の余白と枠線で52px、会派の色の四角で38px、札の間は14px）
  const widths = pills.map((x) => textUnits(x) * 36 + 52 + (x === faction?.shortName ? 38 : 0));
  const rowsIn = (width: number) => {
    let rows = 1;
    let used = 0;
    for (const w of widths) {
      if (used > 0 && used + 14 + w > width) {
        rows += 1;
        used = w;
      } else used += (used > 0 ? 14 : 0) + w;
    }
    return rows;
  };
  // 札は、真ん中の正方形に2行で収まるならそこに並べ、収まらなければ枠の幅いっぱいを使う
  const pillsWidth = rowsIn(SQUARE + 20) <= 2 ? SQUARE + 20 : 980;
  // 氏名は1行で、真ん中の正方形に収まる大きさ（字の間の4pxの分を引く）
  const nameSize = fitSquare(100, [name]) - 4;
  jobs.push({
    file: `og/members/${person.id}.png`,
    element: centeredFrame(
      h(
        "div",
        {
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          flex: 1,
          gap: 4,
        },
        h("div", { fontSize: 38, color: C.sub, lineHeight: 1.3 }, person.nameKana.value ?? ""),
        h("div", { fontSize: nameSize, fontWeight: 700, letterSpacing: 4, lineHeight: 1.3 }, name),
        h(
          "div",
          {
            display: "flex",
            flexWrap: "wrap",
            justifyContent: "center",
            width: pillsWidth,
            gap: 14,
            marginTop: 14,
          },
          pill(label),
          faction && pill(faction.shortName, PALETTE[faction.colorToken]),
          district && pill(district.name),
          times !== null && pill(`当選${times}回`),
        ),
      ),
    ),
  });
}

// 図・表ごとの、保存・投稿用の画像（決定事項82）
for (const { file, element } of [
  ...data.chambers
    .filter((c) => c.assemblyId === "kokkai" && c.slug && electionsOf(c).length > 0)
    .flatMap((c) => [
      ...electionSectionImages(c),
      ...electionsOf(c).flatMap((e) => roundSectionImages(c, e)),
    ]),
  ...populationSectionImages(),
  ...wordSectionImages(),
])
  jobs.push({ file, element: element as El, autoHeight: true });

// 使う文字を含むフォントの分割ファイルだけを読む（Fontsource の unicode-range を利用）
function collectText(node: Child | Child[], out: Set<number>): void {
  if (Array.isArray(node)) for (const n of node) collectText(n, out);
  else if (typeof node === "string" || typeof node === "number") {
    for (const ch of String(node)) out.add(ch.codePointAt(0) ?? 0);
  } else if (node && typeof node === "object") collectText(node.props.children, out);
}

async function loadFontChunks(
  pkg: string,
  family: string,
  prefix: string,
  weight: 400 | 700,
  chars: Set<number>,
): Promise<Font[]> {
  const dir = join(webRoot, "node_modules", pkg);
  const css = await readFile(join(dir, `${weight}.css`), "utf8");
  const fonts: Font[] = [];
  for (const block of css.split("@font-face").slice(1)) {
    const file = /url\(\.\/files\/([^)]+\.woff)\)/.exec(block)?.[1];
    const range = /unicode-range:\s*([^;]+);/.exec(block)?.[1];
    if (!file || !range || !file.startsWith(prefix)) continue;
    const covers = range.split(",").some((r) => {
      const [a, b] = r.trim().replace("U+", "").split("-");
      const lo = Number.parseInt(a ?? "0", 16);
      const hi = b ? Number.parseInt(b, 16) : lo;
      for (const c of chars) if (c >= lo && c <= hi) return true;
      return false;
    });
    if (covers) {
      // satori は同名のフォントを1つしか使わないため、分割ファイルごとに別名にする
      fonts.push({
        name: `${family} ${file}`,
        data: await readFile(join(dir, "files", file)),
        weight,
        style: "normal",
      });
    }
  }
  return fonts;
}

const chars = new Set<number>();
for (const j of jobs) collectText(j.element, chars);
const logoChars = new Set([...siteConfig.logoText].map((c) => c.codePointAt(0) ?? 0));
const fonts: Font[] = [
  ...(await loadFontChunks("@fontsource/noto-sans-jp", "Noto Sans JP", "noto-sans-jp", 400, chars)),
  ...(await loadFontChunks("@fontsource/noto-sans-jp", "Noto Sans JP", "noto-sans-jp", 700, chars)),
  ...(await loadFontChunks(
    "@fontsource/zen-maru-gothic",
    "Zen Maru Gothic",
    "zen-maru-gothic",
    700,
    logoChars,
  )),
];

function withFamilies(node: Child | Child[]): Child | Child[] {
  if (Array.isArray(node)) return node.map((n) => withFamilies(n) as Child);
  if (!node || typeof node !== "object") return node;
  const style = node.props.style as Record<string, unknown> | undefined;
  const ff = style?.fontFamily;
  return {
    ...node,
    props: {
      ...node.props,
      style:
        ff === "@body" || ff === "@logo"
          ? { ...style, fontFamily: ff === "@body" ? FAMILY.body : FAMILY.logo }
          : style,
      children: withFamilies(node.props.children as Child | Child[]),
    },
  };
}

const familyList = (prefix: string) =>
  [...new Set(fonts.filter((f) => f.name.startsWith(prefix)).map((f) => `"${f.name}"`))].join(", ");
FAMILY.body = familyList("Noto Sans JP");
FAMILY.logo = `${familyList("Zen Maru Gothic")}, ${FAMILY.body}`;

const started = Date.now();
for (const job of jobs) {
  const svg = await satori(
    withFamilies(job.element) as never,
    {
      width: 1200,
      ...(job.autoHeight ? {} : { height: 630 }),
      fonts,
    } as Parameters<typeof satori>[1],
  );
  const png = new Resvg(svg, { fitTo: { mode: "width", value: 1200 } }).render().asPng();
  const out = join(dist, job.file);
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, png);
}
console.log(
  `OGP 画像 ${jobs.length}枚を生成（フォント ${fonts.length}ファイル、${((Date.now() - started) / 1000).toFixed(1)}秒）`,
);

// ---------------------------------------------------------------- CSP の meta を head の先頭へ

/** dist の中の HTML（indexOnly のときは各ページの index.html だけ。404.html などを除く） */
async function* htmlFiles(dir: string, indexOnly: boolean): AsyncGenerator<string> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) yield* htmlFiles(p, indexOnly);
    else if (indexOnly ? entry.name === "index.html" : entry.name.endsWith(".html")) yield p;
  }
}

const imageFiles = new Set(jobs.map((j) => j.file));
let cspPages = 0;
let cspMoved = 0;
for await (const file of htmlFiles(dist, false)) {
  const html = await readFile(file, "utf8");
  let moved: string;
  try {
    moved = moveCspMetaFirst(html);
  } catch (e) {
    throw new Error(`${file.slice(dist.length + 1)}：${(e as Error).message}`);
  }
  // 共有用の画像の指定が、作った画像を指しているか（ないと、共有したときに画像が出ない）
  const image = /<meta property="og:image" content="([^"]+)"/.exec(moved)?.[1];
  if (image && !imageFiles.has(new URL(image).pathname.slice(1)))
    throw new Error(`${file.slice(dist.length + 1)}：共有用の画像がない（${image}）`);
  // 図・表ごとの「共有」も、作った画像を指しているか
  for (const [, href = ""] of moved.matchAll(/<a[^>]*\shref="(\/og\/cards\/[^"]+)"/g))
    if (!imageFiles.has(href.slice(1)))
      throw new Error(`${file.slice(dist.length + 1)}：図・表ごとの共有の画像がない（${href}）`);
  const missing = scriptOriginsNotInCsp(moved);
  if (missing.length > 0) {
    throw new Error(
      `${file.slice(dist.length + 1)}：読み込むスクリプトの配信元が CSP の script-src にない（${missing.join("、")}）`,
    );
  }
  cspPages++;
  if (moved !== html) {
    await writeFile(file, moved);
    cspMoved++;
  }
}
console.log(`CSP の meta を head の先頭へ移した：${cspMoved}ページ（HTML ${cspPages}ページ）`);

// ---------------------------------------------------------------- sitemap.xml

const urlEntries: { loc: string; lastmod: string | null }[] = [];
const searchEntries: ReturnType<typeof toSearchEntry>[] = [];
for await (const file of htmlFiles(dist, true)) {
  const html = await readFile(file, "utf8");
  // 検索の題名の索引（検索の対象のページだけが書き出す。noindex のページも検索では探せる）
  const found = searchEntryFromHtml(html);
  if (found) {
    const path = `/${file.slice(dist.length + 1).replace(/index\.html$/, "")}`;
    // 検索のページは、先に並べたページを Pagefind の結果から除くのに、この URL を使う（同じでなければ重なって出る）
    if (found.filterUrl !== path)
      throw new Error(`検索の絞り込みの URL（${found.filterUrl}）がページの URL（${path}）と違う`);
    searchEntries.push(toSearchEntry(path, found.entry));
  }
  const head = html.slice(0, html.indexOf("</head>"));
  const canonical = /<link rel="canonical" href="([^"]+)"/.exec(head)?.[1];
  const robotsTag = /<meta name="robots"[^>]*>/.exec(head)?.[0] ?? "";
  const pageNoindex = robotsTag.includes("data-page-noindex");
  const indexable = /content="index/.test(robotsTag);
  // サンプルのビルドは全ページ noindex だが、sitemap の中身を確認できるよう、ページ固有の noindex だけを除外する
  if (!canonical || pageNoindex || (!indexable && !data.isSample)) continue;
  const lastmod = /<meta name="dcterms.modified" content="([^"]+)"/.exec(head)?.[1] ?? null;
  urlEntries.push({ loc: canonical, lastmod });
}
urlEntries.sort((a, b) => (a.loc < b.loc ? -1 : 1));
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urlEntries
  .map(
    (u) =>
      `  <url><loc>${esc(u.loc)}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ""}</url>`,
  )
  .join("\n")}
</urlset>
`;
await writeFile(join(dist, "sitemap.xml"), sitemap);
console.log(
  `sitemap.xml：${urlEntries.length} URL（lastmod あり ${urlEntries.filter((u) => u.lastmod).length}）`,
);

// ---------------------------------------------------------------- search-titles.json

searchEntries.sort((a, b) => (a.url < b.url ? -1 : 1));
await writeFile(join(dist, "search-titles.json"), JSON.stringify(searchEntries));
console.log(`search-titles.json：${searchEntries.length}件`);

// ---------------------------------------------------------------- 院を移った人の転送

const moves = chamberMoveRedirects(
  data.ds.people,
  data.ds.memberships,
  (id) => data.chamberBase(data.get(data.chamberById, id)),
  (id) => data.primaryMembership(id).chamberId,
);
if (moves.length > 0) {
  const file = join(dist, "_redirects");
  const kept = await readFile(file, "utf8");
  await writeFile(
    file,
    `${kept.trimEnd()}\n\n# 院を移った人（ビルドで足したもの）\n${moves.join("\n")}\n`,
  );
}
console.log(`_redirects：院を移った人の転送 ${moves.length}行`);
