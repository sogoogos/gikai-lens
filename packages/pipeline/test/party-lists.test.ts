import { describe, expect, it } from "vitest";
import {
  type GetText,
  parseChudoPage,
  parseHoshuPage,
  parseInochiPage,
  parseIshinPage,
  parseJiminJson,
  parseKokuminPage,
  parseKomeiResult,
  parseKyosanGiin,
  parseMinshuKaikakuNote,
  parseMiraiTop,
  parseRikkenPage,
  parseSanseiJson,
  parseShaminPage,
  readRikkenHouse,
  rikkenPageNumbers,
  sanseiJsonUrls,
} from "../src/sources/party-lists.ts";
import {
  PARTY_HOST_INTERVALS,
  PARTY_SITES,
  pendingPartySites,
} from "../src/sources/party-sites.ts";

// 各党の一覧と同じ作りの架空のページ（人名はすべて架空）
const U = "https://example.com/list";
const names = (ms: { name: string }[]) => ms.map((m) => m.name);

describe("自由民主党の一覧（JSON）", () => {
  const row = (o: Record<string, string>) => ({
    id: "1",
    url: "/member/1.html",
    thumb: "",
    lastName: "架空",
    firstName: "一郎",
    lastNameKana: "かくう",
    firstNameKana: "いちろう",
    lastNameKanji: "",
    firstNameKanji: "",
    parliament: "衆議院議員",
    prefecture: "架空県第1区",
    prs: "",
    electionArea: "",
    status: "0",
    ...o,
  });
  it("氏名・読み・院を読み、通称で載っている人は本名の漢字を別の表記として持つ", () => {
    const json = JSON.stringify([
      row({}),
      row({
        lastName: "みほん",
        firstName: "花子",
        lastNameKana: "みほん",
        firstNameKana: "はなこ",
        lastNameKanji: "見本",
        firstNameKanji: "",
        parliament: "参議院議員",
      }),
    ]);
    expect(parseJiminJson(json, U)).toEqual([
      { name: "架空 一郎", altNames: [], kana: "かくう いちろう", house: "衆議院" },
      { name: "みほん 花子", altNames: ["見本 花子"], kana: "みほん はなこ", house: "参議院" },
    ]);
  });
  it("知らない院・status、空の一覧は止める", () => {
    expect(() => parseJiminJson(JSON.stringify([row({ parliament: "県議会議員" })]), U)).toThrow(
      "院を読めません",
    );
    expect(() => parseJiminJson(JSON.stringify([row({ status: "1" })]), U)).toThrow("status");
    expect(() => parseJiminJson("[]", U)).toThrow("1人も読めません");
    expect(() => parseJiminJson("{}", U)).toThrow("配列ではありません");
  });
});

describe("立憲民主党の一覧（院ごと・数ページ）", () => {
  const card = (name: string, kana: string, house: string) =>
    `<div class="member-search-results"><a href="/member/1/x" title="${name}"><div class="card member member-upper"><div class="card-body member-body"><h3 class="member-name"> ${name}<br/><small>${kana}</small></h3><p class="member-info"><span class="house-type"> ${house}</span><br/><span class="elected-times">1期　</span><span class="district">架空</span></p></div></div></a></div>`;
  const pager = `<a href="/members/house/councillors?page=2">2</a><a href="/members/house/councillors?page=3">3</a><a href="/members/house/councillors?page=2">次</a><a href="/news?page=2">x</a>`;
  it("カードの氏名・読み・院を読み、ページ送りのページの番号を順に返す", () => {
    const url = "https://cdp-japan.jp/members/house/councillors";
    const html = card("架空一郎", "かくういちろう", "参議院議員") + pager;
    expect(parseRikkenPage(html, url, "参議院")).toEqual([
      { name: "架空一郎", altNames: [], kana: "かくういちろう", house: "参議院" },
    ]);
    expect(rikkenPageNumbers(html, url)).toEqual([2, 3]);
  });
  it("1人だけ読みの欄がないカードがあれば止める（前後の人とつながった氏名にしない）", () => {
    const html = [
      card("架空一郎", "かくういちろう", "参議院議員"),
      card("見本花子", "みほんはなこ", "参議院議員").replace(/<br\/><small>.*?<\/small>/, ""),
      card("試作次郎", "しさくじろう", "参議院議員"),
    ].join("");
    expect(() => parseRikkenPage(html, U, "参議院")).toThrow("氏名の欄の数（3）");
  });
  it("1人だけ氏名の欄の class が違っても、カードの数と比べて止める", () => {
    const html = [
      card("架空一郎", "かくういちろう", "参議院議員"),
      card("見本花子", "みほんはなこ", "参議院議員").replace(
        'class="member-name"',
        'class="member-name large"',
      ),
    ].join("");
    expect(() => parseRikkenPage(html, U, "参議院")).toThrow("カードの数（2）");
    // カードを包む枠（class が同じ語で始まる別の名前）は数えない
    const wrapped = `<div class="member-search-results-list">${card("架空一郎", "かくういちろう", "参議院議員")}</div>`;
    expect(names(parseRikkenPage(wrapped, U, "参議院"))).toEqual(["架空一郎"]);
  });
  it("ページ送りは、読んだページのものもたどり、番号が途切れていれば止める", async () => {
    const url = "https://cdp-japan.jp/members/house/councillors";
    const links = (ns: number[]) =>
      ns.map((n) => `<a href="/members/house/councillors?page=${n}">${n}</a>`).join("");
    const one = (n: number, pagerOf: number[]) =>
      card(`架空${n}`, `かくう${n}`, "参議院議員") + links(pagerOf);
    const site = (pagers: Record<number, number[]>) => {
      const got: string[] = [];
      const get: GetText = async (u) => {
        got.push(u);
        const n = u === url ? 1 : Number(new URL(u).searchParams.get("page"));
        const pagerOf = pagers[n];
        if (pagerOf === undefined) throw new Error(`no ${u}`);
        return one(n, pagerOf);
      };
      return { got, get };
    };
    // 1ページ目のページ送りが途中を省いても（2・3・…・6）、3ページ目のページ送りから 4・5 をたどる
    const ok = site({
      1: [2, 3, 6],
      2: [1, 3, 6],
      3: [1, 2, 4, 5, 6],
      4: [3, 5, 6],
      5: [4, 6],
      6: [1, 5],
    });
    expect(names(await readRikkenHouse(ok.get, url, "参議院"))).toEqual(
      [1, 2, 3, 4, 5, 6].map((n) => `架空${n}`),
    );
    expect(ok.got).toEqual([url, ...[2, 3, 4, 5, 6].map((n) => `${url}?page=${n}`)]);
    // どのページからもたどれないページがあれば止める
    const gap = site({ 1: [2, 3, 9], 2: [1, 3, 9], 3: [1, 2, 9], 9: [1, 3] });
    await expect(readRikkenHouse(gap.get, url, "参議院")).rejects.toThrow(
      "途切れています（1・2・3・9）",
    );
    // 2ページ目より後が「該当なし」なら止める
    const empty: GetText = async (u) =>
      u === url ? one(1, [2]) : "<p>該当する議員は見つかりませんでした。</p>";
    await expect(readRikkenHouse(empty, url, "参議院")).rejects.toThrow("1人も載っていないページ");
  });
  it("「該当する議員は見つかりませんでした」は0人、ほかの院の人や読めないページは止める", () => {
    expect(parseRikkenPage("<p>該当する議員は見つかりませんでした。</p>", U, "衆議院")).toEqual([]);
    expect(() => parseRikkenPage("<p>メンテナンス中</p>", U, "衆議院")).toThrow("1人も読めません");
    expect(() =>
      parseRikkenPage(card("架空一郎", "かくういちろう", "参議院議員"), U, "衆議院"),
    ).toThrow("衆議院議員でない人");
  });
  it("一覧を読む手順は、2ページ目からもたどる", async () => {
    const site = PARTY_SITES.find((s) => s.slug === "rikken");
    const pages: Record<string, string> = {
      "https://cdp-japan.jp/members/house/representatives":
        "<p>該当する議員は見つかりませんでした。</p>",
      "https://cdp-japan.jp/members/house/councillors":
        card("架空一郎", "かくういちろう", "参議院議員") + pager,
      "https://cdp-japan.jp/members/house/councillors?page=2": card(
        "見本花子",
        "みほんはなこ",
        "参議院議員",
      ),
      "https://cdp-japan.jp/members/house/councillors?page=3": card(
        "試作次郎",
        "しさくじろう",
        "参議院議員",
      ),
    };
    const got: string[] = [];
    const get: GetText = async (url) => {
      got.push(url);
      const t = pages[url];
      if (t === undefined) throw new Error(`no ${url}`);
      return t;
    };
    const read = await site?.read(get);
    expect(read?.map((p) => [p.house, p.url, names(p.members)])).toEqual([
      ["衆議院", "https://cdp-japan.jp/members/house/representatives", []],
      [
        "参議院",
        "https://cdp-japan.jp/members/house/councillors",
        ["架空一郎", "見本花子", "試作次郎"],
      ],
    ]);
    expect(got).toHaveLength(4);
  });
});

describe("中道改革連合の一覧", () => {
  const card = (name: string, kana: string, type: string) =>
    `<a href="/member/1" class="click _card"><div class="_summaryBox"><ul class="_summary"><li class="_district">架空1区</li><li class="_name">${name}</li><li class="_kana">${kana}</li><li class="_type"><span class="house-type"> ${type}<span> 1期</span></span></li></ul></div></a>`;
  it("院の欄が「衆議院議員」「参議院議員」で始まる人だけを読む（前・元・候補と、議員でない欄は除く）", () => {
    const html = [
      card("架空一郎", "かくういちろう", "衆議院議員"),
      card("見本花子", "みほんはなこ", "総支部長"),
      card("試作次郎", "しさくじろう", "前衆議院議員"),
      card("見本三郎", "みほんさぶろう", "衆議院議員候補予定者"),
      card("架空四郎", "かくうしろう", "元参議院議員"),
      card("見本五郎", "みほんごろう", "衆議院議員1期"),
      card("試作六子", "しさくむつこ", "参議院議員（2期）"),
      card("架空七郎", "かくうしちろう", "衆議院議員・代表"),
      '<nav class="_pager"></nav>',
    ].join("");
    expect(names(parseChudoPage(html, U))).toEqual([
      "架空一郎",
      "見本五郎",
      "試作六子",
      "架空七郎",
    ]);
  });
  it("「議院議員」を含むのに議員の形でも議員でない形でもないもの、ほかの位置に「候補」が付くもの、空の欄は止める", () => {
    expect(() => parseChudoPage(card("架空一郎", "かくういちろう", "比例・衆議院議員"), U)).toThrow(
      "院の欄「比例・衆議院議員 1期」を読めません",
    );
    expect(() =>
      parseChudoPage(
        card("架空一郎", "かくういちろう", "衆議院議員 2期・次期参議院議員選挙 候補予定者"),
        U,
      ),
    ).toThrow("を読めません");
    const blank = card("架空一郎", "かくういちろう", "衆議院議員").replace(
      /<li class="_type">.*?<\/li>/,
      '<li class="_type"></li>',
    );
    expect(() => parseChudoPage(blank, U)).toThrow("院の欄が空です");
  });
  it("カードの数と、読めたカードの数が違えば止める", () => {
    const html = `${card("架空一郎", "かくういちろう", "衆議院議員")}${card("見本花子", "みほんはなこ", "衆議院議員").replace('<li class="_name">', '<li class="_name x">')}`;
    expect(() => parseChudoPage(html, U)).toThrow("カードの数（2）");
  });
  it("1人だけ読みの欄がないカードがあれば止める", () => {
    const html = `${card("架空一郎", "かくういちろう", "衆議院議員")}${card("見本花子", "みほんはなこ", "衆議院議員").replace(/<li class="_kana">.*?<\/li>/, "")}`;
    expect(() => parseChudoPage(html, U)).toThrow("氏名の欄の数（2）");
  });
  it("ページが分かれたら止める", () => {
    expect(() =>
      parseChudoPage(
        `${card("架空一郎", "かくういちろう", "衆議院議員")}<nav class="_pager"><a href="?page=2">2</a></nav>`,
        U,
      ),
    ).toThrow("数ページ");
  });
});

describe("公明党の所属議員検索の結果", () => {
  const item = (house: string, name: string, kana: string) =>
    `<li><div><a href="/member/detail/1"><p class="img"><img src="/x.jpg" alt=""/></p><dl><dt>${house}</dt><dd>${name}<br />（${kana}）\n</dd></dl></a></div></li>`;
  const page = (n: number, items: string) =>
    `<p>検索結果<em class="em02">${n}人</em>の該当する議員が見つかりました。</p><ul class="pagiNate01"></ul><ul class="indexCol3_02">${items}</ul>`;
  it("院・氏名・読みを読み、検索結果の人数と合うか確かめる", () => {
    const html = page(
      2,
      item("衆議院", "架空　一郎", "かくう いちろう") +
        item("衆議院", "見本　花子", "みほん はなこ"),
    );
    expect(parseKomeiResult(html, U, "衆議院")).toEqual([
      { name: "架空 一郎", altNames: [], kana: "かくう いちろう", house: "衆議院" },
      { name: "見本 花子", altNames: [], kana: "みほん はなこ", house: "衆議院" },
    ]);
    expect(() =>
      parseKomeiResult(page(3, item("衆議院", "架空　一郎", "かくう いちろう")), U, "衆議院"),
    ).toThrow("人数の表示（3人）");
    expect(() =>
      parseKomeiResult(page(1, item("参議院", "架空　一郎", "かくう いちろう")), U, "衆議院"),
    ).toThrow("衆議院議員でない人");
  });
});

describe("民主改革の会の議員紹介（note の記事）", () => {
  it("本文の見出しのうち「氏名（よみ・よみ）」の形のものを読む。院は書かれていない", () => {
    const html = `<h2 class="toc">目次</h2><h2 name="a" id="a">架空一郎（かくう・いちろう）</h2><p>…</p><h2 name="b" id="b">見本花子（みほん・はなこ）</h2><h2 name="c" id="c">おわりに</h2>`;
    expect(parseMinshuKaikakuNote(html, U)).toEqual([
      { name: "架空一郎", altNames: [], kana: "かくう いちろう", house: null },
      { name: "見本花子", altNames: [], kana: "みほん はなこ", house: null },
    ]);
    expect(() => parseMinshuKaikakuNote("<h2 name='a' id='a'>はじめに</h2>", U)).toThrow(
      "1人も読めません",
    );
  });
  it("括弧のある見出しが「氏名（よみ・よみ）」の形でなければ止める（読み飛ばさない）", () => {
    const h = (t: string) =>
      `<h2 name="a" id="a">架空一郎（かくう・いちろう）</h2><h2 name="b" id="b">${t}</h2>`;
    expect(() => parseMinshuKaikakuNote(h("見本花子（ミホン・ハナコ）"), U)).toThrow(
      "見出し「見本花子（ミホン・ハナコ）」",
    );
    expect(() => parseMinshuKaikakuNote(h("見本花子（みほんはなこ）"), U)).toThrow("読めません");
    // 半角の括弧も、括弧のある見出しとして読む
    expect(names(parseMinshuKaikakuNote(h("見本花子(みほん・はなこ)"), U))).toEqual([
      "架空一郎",
      "見本花子",
    ]);
    expect(() => parseMinshuKaikakuNote(h("見本花子(ミホン・ハナコ)"), U)).toThrow("読めません");
  });
});

describe("日本維新の会の一覧（院ごと）", () => {
  const item = (name: string, kana: string, cls: string, house: string) =>
    `<div><img src="/x.jpg" /><dl>\n<dt>${name}<span>${kana}</span></dt>\n<dd><ul>\n<li class="${cls}">${house}</li>\n<li class="member_label04">架空1区</li></ul></dd></dl></div>`;
  it("氏名と読みを読み、院の欄（衆は member_label02、参は member_label03）を確かめる。前にある別の dt は読まない", () => {
    const nav = `<dl><dt>所属から探す</dt><dd><ul><li>衆議院議員</li></ul></dd></dl>`;
    const html = nav + item("かくう　一郎", "かくう　いちろう", "member_label03", "参議院議員");
    expect(parseIshinPage(html, U, "参議院")).toEqual([
      { name: "かくう 一郎", altNames: [], kana: "かくう いちろう", house: "参議院" },
    ]);
    expect(() =>
      parseIshinPage(
        item("架空　一郎", "かくう　いちろう", "member_label02", "衆議院議員"),
        U,
        "参議院",
      ),
    ).toThrow("参議院議員でない人");
  });
  it("1人だけ読みの欄がなければ止める", () => {
    const html =
      item("架空　一郎", "かくう　いちろう", "member_label03", "参議院議員") +
      item("見本　花子", "みほん　はなこ", "member_label03", "参議院議員").replace(
        /<span>.*?<\/span>/,
        "",
      );
    expect(() => parseIshinPage(html, U, "参議院")).toThrow("院の欄の数（2）");
  });
});

describe("国民民主党の一覧（院ごと）", () => {
  const item = (name: string, kana: string) =>
    `<li><dl class="profile">\n<dt class="name"><a href="/member/x">${name}</a></dt>\n<dd>\n<div class="kana">${kana}</div>\n<div class="kind">架空県第1区</div></dd></dl></li>`;
  it("氏名と読みを読み、見出しの人数と合うか確かめる", () => {
    const html = `<span class="member_sec_count">1名</span><ul class="member_list">${item("架空 一郎", "かくう いちろう")}</ul>`;
    expect(parseKokuminPage(html, U, "衆議院")).toEqual([
      { name: "架空 一郎", altNames: [], kana: "かくう いちろう", house: "衆議院" },
    ]);
    expect(() => parseKokuminPage(html.replace("1名", "2名"), U, "衆議院")).toThrow(
      "人数の表示（2人）",
    );
  });
});

describe("参政党の一覧（2つの JSON）", () => {
  const page = `<script>const primaryJsonUrl   = '/2020/a/member.json?1';\nconst secondaryJsonUrl = '/nppoj/b/member_for_newpage.json?2';</script>`;
  it("ページのスクリプトから JSON の URL を探す", () => {
    expect(sanseiJsonUrls(page, "https://sanseito.jp/member/")).toEqual([
      "https://sanseito.jp/2020/a/member.json?1",
      "https://sanseito.jp/nppoj/b/member_for_newpage.json?2",
    ]);
    expect(() => sanseiJsonUrls("<script></script>", U)).toThrow("primaryJsonUrl");
  });
  it("選挙区分から「選挙」を除いたものが衆議院議員・参議院議員の人だけを、重ねずに読む", () => {
    const primary = JSON.stringify({
      candidate_posts: [
        { 選挙区分: "衆議院議員選挙", 名前大: "架空 一郎", 名前小: "かくう いちろう" },
        { 選挙区分: "市議会議員選挙", 名前大: "見本 花子", 名前小: "みほん はなこ" },
        { 選挙区分: "参議院議員選挙", 名前大: "試作　次郎", 名前小: "じろう" },
      ],
      prefs: [],
    });
    const secondary = JSON.stringify([
      { 選挙区分: "参議院議員", 名前大: "代表 三郎", 名前小: "" },
      { 選挙区分: "ボードメンバー", 名前大: "代表 三郎" },
      { 選挙区分: "参議院議員", 名前大: "代表 三郎", 名前小: "" },
    ]);
    expect(parseSanseiJson(primary, secondary, U)).toEqual([
      { name: "架空 一郎", altNames: [], kana: "かくう いちろう", house: "衆議院" },
      { name: "試作 次郎", altNames: [], kana: "じろう", house: "参議院" },
      { name: "代表 三郎", altNames: [], kana: null, house: "参議院" },
    ]);
    expect(() => parseSanseiJson("[]", "[]", U)).toThrow("形が違います");
  });
});

describe("チームみらいのトップページ（国会議員団）", () => {
  it("1人だけ院の欄がない人がいれば、次の人とつなげずに止める", () => {
    const card = (name: string, title: string) =>
      `<div class="member-card"><p class="name"><ruby>${name}<rt>かくう</rt></ruby></p>${title}</div>`;
    const html = `<section class="section member-section">${card("架空", "")}${card("見本", '<p class="title">参議院議員</p>')}</section>`;
    expect(() => parseMiraiTop(html, U)).toThrow("氏名の欄の数（2）");
    // 氏名の欄の class が違う人も、カードの数と比べて止める
    const en = `<section class="section member-section">${card("架空", '<p class="title">衆議院議員</p>')}${card("見本", '<p class="title">参議院議員</p>').replace('class="name"', 'class="name en"')}</section>`;
    expect(() => parseMiraiTop(en, U)).toThrow("カードの数（2）");
    // カードを包む枠（member-cards）は数えない
    const wrapped = `<section class="section member-section"><div class="member-cards">${card("架空", '<p class="title">衆議院議員</p>')}</div></section>`;
    expect(names(parseMiraiTop(wrapped, U))).toEqual(["架空"]);
  });
  it("ルビの氏名と読み、院を読む", () => {
    const html = `<section class="section other"><p class="name"><ruby>別<rt>べつ</rt></ruby></p><p class="title">衆議院議員</p></section><section class="section member-section"><div class="member-card"><p class="name"><ruby>架空<rt>かくう</rt></ruby><ruby>一郎<rt>いちろう</rt></ruby></p><p class="title">衆議院議員</p><p class="position">比例架空</p></div></section>`;
    expect(parseMiraiTop(html, U)).toEqual([
      { name: "架空 一郎", altNames: [], kana: "かくう いちろう", house: "衆議院" },
    ]);
    expect(() => parseMiraiTop("<section></section>", U)).toThrow("国会議員団");
  });
});

describe("日本共産党の議員のページ（国会議員の欄）", () => {
  it("読み・氏名を読み、院はリンク先（hor・hoc）で決める", () => {
    const li = (h: string, kana: string, name: string) =>
      `<li><a href="https://www.jcp.or.jp/diet_member/house/${h}/#giin_1"><div class="image"><img src="/x.jpg" alt="${name}"></div><p class="name">${kana}<span>${name}</span></p><p>架空</p></a></li>`;
    const html = `<section id="dietmember"><ul class="dietmember">${li("hor", "かくういちろう", "架空一郎")}</ul><ul class="dietmember">${li("hoc", "みほんはなこ", "見本花子")}</ul></section><section id="localmember">${li("hor", "ちほう", "地方")}</section>`;
    expect(parseKyosanGiin(html, U)).toEqual([
      { name: "架空一郎", altNames: [], kana: "かくういちろう", house: "衆議院" },
      { name: "見本花子", altNames: [], kana: "みほんはなこ", house: "参議院" },
    ]);
    // 1人だけ氏名の欄の形が違えば止める
    expect(() =>
      parseKyosanGiin(html.replace('<p class="name">みほん', '<p class="name new">みほん'), U),
    ).toThrow("議員のページへのリンクの数（2）");
    // リンク先の形が違う人も、一覧の項目の数と比べて止める
    expect(() => parseKyosanGiin(html.replace("/diet_member/house/hoc/", "/giin/hoc/"), U)).toThrow(
      "一覧の項目の数（2）",
    );
  });
});

describe("日本保守党の国会議員のページ", () => {
  it("「衆議院議員」「参議院議員」の見出しの下の、太字の氏名と（読み）を読む", () => {
    const person = (name: string, kana: string) =>
      `<div class="wp-block-vk-blocks-grid-column-item vk_gridColumn_item col-12"><figure><img src="/x.jpg" alt=""></figure><p class="has-text-align-center"><strong><span class="swl-fz u-fz-l">${name}</span></strong><br><span class="swl-fz u-fz-s">（${kana}）</span><br>全国比例／１期</p></div>`;
    const html = `<div class="post_content"><h2 class="x">参議院議員</h2>${person("架空 一郎", "かくう いちろう")}<h2>支部長</h2>${person("見本 花子", "みほん はなこ")}</div></main>`;
    expect(parseHoshuPage(html, U)).toEqual([
      { name: "架空 一郎", altNames: [], kana: "かくう いちろう", house: "参議院" },
    ]);
    // 1人だけ（読み）がなければ止める
    const two = `<div class="post_content"><h2>参議院議員</h2>${person("架空 一郎", "かくう いちろう")}${person("見本 花子", "みほん はなこ").replace(/<br><span[^>]*>（.*?）<\/span>/, "")}</div></main>`;
    expect(() => parseHoshuPage(two, U)).toThrow("「参議院議員」の欄の太字の数（2）");
    // 氏名が太字でない人も、枠の数と比べて止める
    const plain = `<div class="post_content"><h2>参議院議員</h2>${person("架空 一郎", "かくう いちろう")}${person("見本 花子", "みほん はなこ").replace(/<\/?strong>/g, "")}</div></main>`;
    expect(() => parseHoshuPage(plain, U)).toThrow("「参議院議員」の欄の枠の数（2）");
    // 枠の class の順が変わっても数える
    const reordered = html.replace(
      "wp-block-vk-blocks-grid-column-item vk_gridColumn_item col-12",
      "col-12 wp-block-vk-blocks-grid-column-item",
    );
    expect(names(parseHoshuPage(reordered, U))).toEqual(["架空 一郎"]);
  });
});

describe("社会民主党の国会議員情報", () => {
  it("議員ごとの院と氏名・読みを読む", () => {
    const html = `<h5>党首・参議院議員</h5><div class="member"><div class="member-info"><div class="elect-info"><span class="house-type sanin">参議院</span><span class="elected-times">現1期</span></div><div class="member-name"><span class="name-kan x">架空一郎</span> <span class="name-ruby x">かくう いちろう</span></div></div></div>`;
    expect(parseShaminPage(html, U)).toEqual([
      { name: "架空一郎", altNames: [], kana: "かくう いちろう", house: "参議院" },
    ]);
    // 1人だけ読みの欄がなければ、次の人とつなげずに止める
    const two =
      html +
      html.replace("架空一郎", "見本花子").replace(/ <span class="name-ruby x">.*?<\/span>/, "") +
      html.replace("架空一郎", "試作次郎");
    expect(() => parseShaminPage(two, U)).toThrow("の数（3）");
  });
});

describe("いのちの党の所属構成員", () => {
  it("「衆議院議員」「参議院議員」の見出しの欄だけを読む（役職や自治体議員の欄は読まない）", () => {
    const person = (name: string, kana: string, role: string) =>
      `<figure class="wp-block-image"><a href="/member/x/"><img src="/x.jpg" alt=""/></a></figure><p class="member-link-hover has-medium-font-size"><a href="/member/x/" title=""><strong>${name}</strong>　（${kana}）</a></p>\n<p>${role}</p>`;
    const html = [
      `<h2 class="h" id="代表"><strong>代表</strong></h2>${person("架空一郎", "かくう いちろう", "代表 / 衆議院議員")}`,
      `<h2 class="h" id="衆議院議員"><strong>衆議院議員</strong></h2>${person("架空一郎", "かくう いちろう", "衆議院議員")}`,
      `<h2 class="h" id="参議院議員"><strong>参議院議員</strong></h2>${person("見本花子", "みほん はなこ", "参議院議員")}`,
      `<h2 class="h" id="自治体議員"><strong>自治体議員</strong></h2>${person("地方三郎", "ちほう さぶろう", "架空市議会議員")}`,
    ].join("\n");
    expect(parseInochiPage(html, U)).toEqual([
      { name: "架空一郎", altNames: [], kana: "かくう いちろう", house: "衆議院" },
      { name: "見本花子", altNames: [], kana: "みほん はなこ", house: "参議院" },
    ]);
    expect(() => parseInochiPage(html.replace('id="参議院議員"', 'id="x"'), U)).toThrow(
      "参議院議員」の欄",
    );
    // 1人だけ（読み）がなければ止める
    expect(() => parseInochiPage(html.replace("　（みほん はなこ）", ""), U)).toThrow(
      "「参議院議員」の欄の氏名の数（1）と、読めた人数（0人）",
    );
    // 氏名の段落の class が違う人も、写真の数と比べて止める
    expect(() =>
      parseInochiPage(
        html.replace(
          '<p class="member-link-hover has-medium-font-size"><a href="/member/x/" title=""><strong>見本花子',
          '<p class="member-link has-medium-font-size"><a href="/member/x/" title=""><strong>見本花子',
        ),
        U,
      ),
    ).toThrow("「参議院議員」の欄の写真の数（1）と、読めた人数（0人）");
  });
});

describe("一覧を読む政党", () => {
  it("ID・URL・色の決まりを守り、利用条件の返事を待って止めている党はない（決定事項40）", () => {
    const ids = PARTY_SITES.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(PARTY_SITES.map((s) => s.slug)).size).toBe(ids.length);
    for (const s of PARTY_SITES) {
      expect(s.id).toBe(`party-${s.slug}`);
      expect(new URL(s.officialUrl).host).toBe(s.host);
      expect(s.colorToken).not.toBe("neutral");
      expect(PARTY_HOST_INTERVALS[s.host]).toBeGreaterThanOrEqual(1000);
    }
    expect(pendingPartySites()).toEqual([]);
    // 規約に定めのある党は、判断した日と要点を残す。問い合わせて返事のない党は、その日も残す
    const reviewed = PARTY_SITES.flatMap((s) =>
      s.terms.status === "reviewed" ? [[s.name, s.terms.inquiredOn ?? null]] : [],
    );
    expect(reviewed).toEqual([
      ["公明党", "2026-12-11"],
      ["自由民主党", "2026-12-11"],
      ["日本維新の会", null],
      ["日本共産党", "2026-12-11"],
      ["民主改革の会", null],
    ]);
    // リンク先を規約でトップページと決めている党だけ、出典のリンクを変える
    expect(PARTY_SITES.flatMap((s) => (s.citeTop ? [[s.name, s.citeTop.url]] : []))).toEqual([
      ["自由民主党", "https://www.jimin.jp/"],
    ]);
  });
  it("並びは党名の読みの50音順（政党の一覧のページはこの順のまま出す）", () => {
    expect(PARTY_SITES.map((s) => s.name)).toEqual([
      "いのちの党", // いのちのとう
      "公明党", // こうめいとう
      "国民民主党", // こくみんみんしゅとう
      "参政党", // さんせいとう
      "社会民主党", // しゃかいみんしゅとう
      "自由民主党", // じゆうみんしゅとう
      "チームみらい", // ちーむみらい
      "中道改革連合", // ちゅうどうかいかくれんごう
      "日本維新の会", // にっぽんいしんのかい
      "日本共産党", // にほんきょうさんとう
      "日本保守党", // にほんほしゅとう
      "民主改革の会", // みんしゅかいかくのかい
      "立憲民主党", // りっけんみんしゅとう
    ]);
  });
});
