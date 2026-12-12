import { describe, expect, it } from "vitest";
import {
  chudoLeaderPageUrl,
  parseChudoLeader,
  parseHoshuLeader,
  parseInochiLeader,
  parseIshinLeader,
  parseJiminLeader,
  parseKokuminLeader,
  parseKomeiLeader,
  parseKyosanLeader,
  parseMinshuKaikakuLeader,
  parseMiraiLeader,
  parseRikkenLeader,
  parseSanseiLeader,
  parseShaminLeader,
} from "../src/sources/party-leaders.ts";
import type { GetText } from "../src/sources/party-lists.ts";
import { PARTY_SITES } from "../src/sources/party-sites.ts";

// 各党の代表者のページと同じ作りの架空のページ（人名はすべて架空）
const U = "https://example.com/leader";

describe("党の代表者を読む", () => {
  it("いのちの党：「代表」の欄の人（ほかの欄の人は読まない）", () => {
    const person = (name: string, kana: string) =>
      `<p class="member-link-hover has-medium-font-size"><a href="/member/x/"><strong>${name}</strong>　（${kana}）</a></p>`;
    const html = `<h2 class="h" id="代表"><strong>代表</strong></h2>${person("架空 一郎", "かくう いちろう")}<p>代表 / 衆議院議員</p><h2 id="共同代表">共同代表</h2>${person("見本 花子", "みほん はなこ")}`;
    expect(parseInochiLeader(html, U)).toEqual({
      title: "代表",
      name: "架空 一郎",
      kana: "かくう いちろう",
    });
    expect(() => parseInochiLeader(html.replace('id="代表"', 'id="x"'), U)).toThrow("「代表」の欄");
  });

  it("公明党：党概要の表の「代表」の行（電話番号の「（代表）」は読まない）", () => {
    const html = `<table><tr><th>電話番号</th><td>03-0000-0000（代表）</td></tr><tr><th>代表</th><td><a href="../about/profile/">架空 一郎</a></td></tr></table>`;
    expect(parseKomeiLeader(html, U)).toEqual({ title: "代表", name: "架空 一郎", kana: null });
    expect(() => parseKomeiLeader("<table></table>", U)).toThrow("見つかりません");
  });

  it("国民民主党：「執行役員」の欄の「代表」（「代表代行」は読まない）", () => {
    const html = `<h2 class="c-headline02">執行役員</h2><div class="boardMember_list"><dl><dt>代表</dt><dd><a href="/member/x">架空 一郎</a></dd></dl><dl><dt>代表代行兼国会対策委員長</dt><dd><a href="/member/y">見本 花子</a></dd></dl></div><h2>総務会</h2><dl><dt>代表</dt><dd>別人</dd></dl>`;
    expect(parseKokuminLeader(html, U).name).toBe("架空 一郎");
  });

  it("参政党：ボードメンバーのうち、役職に「党代表」がある人（「副代表」は読まない）", () => {
    const json = JSON.stringify([
      { 選挙区分: "ボードメンバー", 名前大: "架空 一郎", 役職: "党代表、事務局長、ボードメンバー" },
      { 選挙区分: "ボードメンバー", 名前大: "見本 花子", 役職: "副代表、ボードメンバー" },
      { 選挙区分: "参議院議員", 名前大: "試作 次郎", 役職: "党代表" },
    ]);
    expect(parseSanseiLeader(json, U)).toEqual({ title: "党代表", name: "架空 一郎", kana: null });
    expect(() => parseSanseiLeader("{}", U)).toThrow("形が違います");
  });

  it("社会民主党：当選回数の欄に「・党首」とある人", () => {
    const card = (name: string, kana: string, extra: string) =>
      `<div class="member"><div class="member-info"><div class="elect-info"><span class="house-type sanin">参議院</span><span class="elected-times">現1期${extra}</span></div><div class="member-name"><span class="name-kan x">${name}</span> <span class="name-ruby x">${kana}</span></div></div></div>`;
    const html =
      card("架空一郎", "かくう いちろう", "<strong>・党首</strong>") +
      card("見本花子", "みほん はなこ", "<strong>・副党首</strong>");
    expect(parseShaminLeader(html, U)).toEqual({
      title: "党首",
      name: "架空一郎",
      kana: "かくう いちろう",
    });
  });

  it("自由民主党：党役員の JSON の「総裁」（「副総裁」は読まない）", () => {
    const json = JSON.stringify([
      { post: "総裁", name: "架空 一郎", kana_split: "かくう いちろう" },
      { post: "副総裁", name: "見本 花子", kana_split: "みほん はなこ" },
    ]);
    expect(parseJiminLeader(json, U)).toEqual({
      title: "総裁",
      name: "架空 一郎",
      kana: "かくう いちろう",
    });
    expect(() => parseJiminLeader(JSON.stringify([]), U)).toThrow("見つかりません");
  });

  it("チームみらい：トップページの見出しの「党首」", () => {
    const html = `<span class="hero-leader-line"><span class="hero-leader-role"><span class="hero-leader-title">党首</span></span><h2 class="hero-leader-name">架空 一郎</h2></span>`;
    expect(parseMiraiLeader(html, U).name).toBe("架空 一郎");
    expect(() => parseMiraiLeader(html.replace(">党首<", ">幹事長<"), U)).toThrow("見つかりません");
  });

  it("中道改革連合：メニューの「所属議員・役員」の行き先と、プロフィールの「役職」の欄", () => {
    const menu = `<li><a class="second" href="/member/123">所属議員・役員</a></li><li><a href="/member/123">所属議員・役員</a></li>`;
    expect(chudoLeaderPageUrl(menu, "https://craj.example/members/")).toBe(
      "https://craj.example/member/123",
    );
    const profile = (role: string) =>
      `<title>架空一郎 (かくういちろう) | 衆議院 架空1区 | 架空党</title><table class="_table"><tr class="_row"><th class="_th">役職</th><td class="_td">${role}</td></tr></table>`;
    expect(parseChudoLeader(profile("中道改革連合 代表"), U)).toEqual({
      title: "代表",
      name: "架空一郎",
      kana: "かくういちろう",
    });
    // 代表でなくなったプロフィールなら止める（メニューの行き先が変わっていない）
    expect(() => parseChudoLeader(profile("中道改革連合 幹事長"), U)).toThrow("中道改革連合 代表");
  });

  it("日本維新の会：「常任役員」の欄で、役職の1つ目が「代表」の人（「共同代表」は読まない）", () => {
    const card = (name: string, kana: string, block: string) =>
      `<div><dl><dt>${name}<span>${kana}</span></dt><dd><ul><li class="member_label01">首長</li><li class="block">${block}</li></ul></dd></dl></div>`;
    const html = `<h4 class="h4title">常任役員</h4>${card("架空　一郎", "かくう　いちろう", "代表<br>架空本部長")}${card("見本　花子", "みほん　はなこ", "共同代表")}<h4 class="h4title">役員</h4>${card("試作　次郎", "しさく　じろう", "代表")}`;
    expect(parseIshinLeader(html, U)).toEqual({
      title: "代表",
      name: "架空 一郎",
      kana: "かくう いちろう",
    });
  });

  it("日本共産党：「幹部会委員長」（見出しの列挙や「幹部会副委員長」は読まない）", () => {
    const html = `<h3>中央委員会議長、幹部会委員長、書記局長、幹部会副委員長</h3><p>中央委員会議長 ○見本花子<br /> 幹部会委員長 ○架空一郎<br /> 書記局長 試作次郎<br /> 幹部会副委員長 別人（筆頭）</p>`;
    expect(parseKyosanLeader(html, U)).toEqual({
      title: "幹部会委員長",
      name: "架空一郎",
      kana: null,
    });
  });

  it("日本保守党：肩書きに「代表」がある人（「代表・創設者」。「事務総長」は読まない）", () => {
    const html = `<p class="has-text-align-center">代表・創設者<br><strong>架空一郎</strong></p><p class="has-text-align-center">事務総長<br><strong>見本花子</strong></p>`;
    expect(parseHoshuLeader(html, U)).toEqual({ title: "代表", name: "架空一郎", kana: null });
  });

  it("民主改革の会：見出しの下の「役職：」に「代表」がある人（「代表代行」は読まない）", () => {
    const sec = (h: string, role: string) =>
      `<h2 name="a" id="a">${h}</h2><p name="b" id="b">選挙区：架空1区<br/>役職：${role}</p>`;
    const html =
      sec("架空一郎（かくう・いちろう）", "代表") + sec("見本花子（みほん・はなこ）", "代表代行");
    expect(parseMinshuKaikakuLeader(html, U)).toEqual({
      title: "代表",
      name: "架空一郎",
      kana: "かくう いちろう",
    });
  });

  it("立憲民主党：「執行役員」の表の「代表」の行（最後の欄が氏名）", () => {
    const html = `<h2 class="mt-5 mb-3">執行役員</h2><table class="table"><tbody><tr><th>役職</th><th>執行<br>役員会</th><th></th></tr><tr><td class="w-50"><span style="font-weight: normal;">代表</span></td><td class="align-center"><small>◎</small></td><td><a href="/member/1">架空一郎</a></td></tr><tr><td>幹事長</td><td>◎</td><td><a href="/member/2">見本花子</a></td></tr></tbody></table><h2>代表選挙管理委員会</h2><table><tr><td>代表</td><td>別人</td></tr></table>`;
    expect(parseRikkenLeader(html, U)).toEqual({ title: "代表", name: "架空一郎", kana: null });
  });

  it("氏名が空・「空席」などなら止める（空の氏名を政党のデータに入れない）", () => {
    expect(() => parseKomeiLeader("<table><tr><th>代表</th><td></td></tr></table>", U)).toThrow(
      "「代表」の氏名を読めません",
    );
    expect(() => parseKomeiLeader("<table><tr><th>代表</th><td>空席</td></tr></table>", U)).toThrow(
      "空席",
    );
    expect(() => parseJiminLeader(JSON.stringify([{ post: "総裁" }]), U)).toThrow(
      "氏名を読めません",
    );
    expect(() => parseKyosanLeader("<p>幹部会委員長 ―<br /></p>", U)).toThrow("氏名を読めません");
    for (const word of [
      "（空席）",
      "現在空席",
      "空席（1月に選出予定）",
      "欠員中",
      "なし",
      "（調整中）",
      "選出中",
      "選任予定",
      "1月の党大会で決定予定",
      "後日発表予定",
      "予定",
    ])
      expect(() =>
        parseKomeiLeader(`<table><tr><th>代表</th><td>${word}</td></tr></table>`, U),
      ).toThrow("氏名を読めません");
    // 空白なしで書いた氏名に「予定」が含まれても止めない
    expect(parseKomeiLeader("<table><tr><th>代表</th><td>伊予定夫</td></tr></table>", U).name).toBe(
      "伊予定夫",
    );
  });

  it("チームみらい・社民：肩書きのすぐあとの氏名だけを読む（あいだに別の人の欄があれば読まない）", () => {
    const mirai = `<span class="hero-leader-title">党首</span></span><p>準備中</p><span class="hero-leader-title">幹事長</span></span><h2 class="hero-leader-name">見本 花子</h2>`;
    expect(() => parseMiraiLeader(mirai, U)).toThrow("見つかりません");
    const shamin = `<div class="member"><div class="elect-info"><span class="elected-times">現1期<strong>・党首</strong></span></div></div><div class="member"><div class="elect-info"><span class="elected-times">現1期</span></div><div class="member-name"><span class="name-kan x">見本花子</span> <span class="name-ruby x">みほん はなこ</span></div></div>`;
    expect(() => parseShaminLeader(shamin, U)).toThrow("見つかりません");
  });

  it("どの党も代表者の読み方を持ち、一覧と同じページから読む党は追加の取得をしない", async () => {
    for (const s of PARTY_SITES) expect(s.leader.label).not.toBe("");
    // 一覧と同じページから読む党（いのち・社民・みらい・民主改革の会）は、一覧の URL だけを取得する
    for (const slug of ["inochi", "shamin", "mirai", "minshu-kaikaku"]) {
      const site = PARTY_SITES.find((s) => s.slug === slug);
      const got: string[] = [];
      const get: GetText = async (url) => {
        got.push(url);
        throw new Error("取得しない");
      };
      await expect(site?.leader.read(get)).rejects.toThrow("取得しない");
      const lists: string[] = [];
      await site
        ?.read(async (url) => {
          lists.push(url);
          throw new Error("x");
        })
        .catch(() => {});
      expect(got).toEqual(lists.slice(0, 1));
    }
  });
});
