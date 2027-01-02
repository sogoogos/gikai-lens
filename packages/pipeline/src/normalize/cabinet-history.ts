/**
 * 議員の、歴代の内閣での役職（決定事項90）。首相官邸の「歴代内閣」の名簿（data/reference/cabinets.json）と、
 * 名簿のない時期の副大臣・政務官などを国会会議録の肩書きで調べたもの（data/reference/cabinet-speech-posts.json）を、
 * データにいる人（元議員を含む）と突き合わせる。どちらも運営者が取得して置いたもので、夜間の取り込みでは取得しない。
 *
 * - 名簿は、氏名（字体をそろえて。ひらがなで届け出ていた名字・名前は読みで）と、書かれていればふりがなが同じ人に結ぶ
 * - 役職に就いたときに25歳にならない人（同じ氏名の、昔の別の人）には結ばない
 * - 同じ氏名・ふりがなの人が2人いるとき・ふりがなが名簿の誤りで違うときは、運営者の登録
 *   （data/curated/cabinet-posts/）で決める。登録がなければ結ばずに知らせる
 */
import type {
  CabinetHistory,
  CabinetPost,
  CuratedCabinetPosts,
  CuratedCabinetTurnover,
  CuratedSource,
  Person,
  Role,
  Source,
} from "@gikai-lens/schema";
import { KANTEI } from "../sources/kantei.ts";
import type { CabinetRow, CabinetsFile } from "../sources/kantei-rekidai.ts";
import {
  CABINET_SPEECH_POSTS_FILE,
  type CabinetSpeechPostsFile,
  ROSTER_TURNOVER,
} from "../sources/ndl-cabinet-posts.ts";
import { NDL } from "../sources/ndl-speech.ts";
import { comparableName, comparableReading } from "../util/japanese-name.ts";

/**
 * その人の氏名の、ありうる書き方（名字・名前の、どちらか・両方をひらがなで届け出ていることがある）。
 * 名簿は「うえの 賢一郎」、会議録は「うえの賢一郎」のように書く
 */
export function writtenNames(person: Pick<Person, "name" | "nameKana">): Set<string> {
  const names = (person.name.value ?? "").trim().split(/[\s　]+/);
  const kanas = (person.nameKana.value ?? "").trim().split(/[\s　]+/);
  let forms = [""];
  for (const [i, n] of names.entries()) {
    const k = names.length === kanas.length ? kanas[i] : undefined;
    forms = forms.flatMap((f) => [f + n, ...(k ? [f + k] : [])]);
  }
  return new Set(forms.map(comparableName));
}

export interface CabinetHistoryInput {
  file: CabinetsFile;
  speech: CabinetSpeechPostsFile | null;
  curated: CuratedCabinetPosts[];
  /** 名簿が入れ替えのあとの顔ぶれしか載せていない内閣の、入れ替えの日の出典 */
  turnover: CuratedCabinetTurnover;
  people: Person[];
  /** いまの内閣の役職（夜間に首相官邸の名簿から取り込むもの）。歴代内閣の名簿が古くなっていないかを見る */
  cabinetRoles?: Pick<Role, "personId" | "title">[];
}

export interface CabinetHistoryResult {
  history: CabinetHistory;
  sources: Source[];
  /** 人が確かめる知らせ */
  notes: string[];
}

/** 会議録の発言の URL から、出典の ID を作る（同じ発言は同じ ID） */
const ndlSourceId = (url: string) =>
  `src-ndl-post-${url
    .replace(/^https:\/\/kokkai\.ndl\.go\.jp\/txt\//, "")
    .toLowerCase()
    .replace(/[^0-9a-z]+/g, "-")}`;
/** 大臣などになれる年齢（国会議員なら25歳以上）に、まだならない */
const tooYoung = (p: Person, on: string) =>
  p.birthDate.value !== null && Number(on.slice(0, 4)) - Number(p.birthDate.value.slice(0, 4)) < 25;
/** 「2004年10月22日」 */
const japaneseDate = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return `${y}年${m}月${d}日`;
};
const rosterSourceId = (no: number) => `src-kantei-rekidai-${String(no).padStart(3, "0")}`;

export function buildCabinetHistory(input: CabinetHistoryInput): CabinetHistoryResult {
  const { file, speech, curated, people, turnover } = input;
  if (turnover.cabinetId !== ROSTER_TURNOVER.cabinetId || turnover.on !== ROSTER_TURNOVER.on)
    throw new Error("data/curated/cabinet-turnover.json：内閣か日が、調べる期間の決まりと違う");
  const notes: string[] = [];
  const curatedById = new Map<string, CuratedCabinetPosts>();
  const cabinetById = new Map(file.cabinets.map((c) => [c.id, c]));
  for (const c of curated) {
    const where = `data/curated/cabinet-posts/${c.personId}.json`;
    const p = people.find((x) => x.id === c.personId);
    if (!p) continue;
    if (comparableName(p.name.value ?? "") !== comparableName(c.name)) {
      notes.push(
        `${where}：氏名「${c.name}」がデータの氏名「${p.name.value}」と違うので、使っていない`,
      );
      continue;
    }
    for (const d of c.starts ?? [])
      if (!file.rows.some((r) => r.cabinet === d.cabinetId && r.titles.includes(d.title)))
        notes.push(`${where}：名簿の ${d.cabinetId} に「${d.title}」がない`);
    curatedById.set(c.personId, c);
  }

  const byName = new Map<string, Person[]>();
  for (const p of people)
    for (const n of writtenNames(p)) byName.set(n, [...(byName.get(n) ?? []), p]);
  const matched = new Map<string, Person | null>();
  const personOf = (r: CabinetRow): Person | null => {
    const key = `${r.name}/${r.kana ?? ""}`;
    const known = matched.get(key);
    if (known !== undefined) return known;
    const sameName = byName.get(comparableName(r.name)) ?? [];
    const candidates = sameName.filter((p) => {
      const kana = p.nameKana.value ?? "";
      const c = curatedById.get(p.id);
      if (c?.namesake) return false;
      return (
        r.kana === null ||
        comparableReading(r.kana) === comparableReading(kana) ||
        (c?.rosterKana !== undefined &&
          comparableReading(c.rosterKana) === comparableReading(r.kana))
      );
    });
    if (candidates.length > 1)
      notes.push(
        `歴代内閣の名簿の「${r.name}」に当たる人が${candidates.length}人いて決められないので、役職を載せていない（${candidates.map((p) => p.id).join("、")}）。data/curated/cabinet-posts/ に登録する`,
      );
    const person = candidates.length === 1 ? (candidates[0] as Person) : null;
    if (candidates.length === 0 && r.kana) {
      const near = sameName.find((p) => !curatedById.get(p.id)?.namesake);
      if (near)
        notes.push(
          `歴代内閣の名簿の「${r.name}（${r.kana}）」は、${near.id} と氏名が同じでふりがなが違うので、役職を載せていない。同じ人なら data/curated/cabinet-posts/ に登録する`,
        );
    }
    matched.set(key, person);
    return person;
  };

  const startSources: Source[] = [];
  const registered = (s: CuratedSource): string => {
    // 歴代内閣のページを出典にした登録は、名簿と同じ出典にする
    const page = file.pages.find((p) => p.url === s.url);
    if (page) return rosterSourceId(page.no);
    const found = startSources.find((x) => x.url === s.url);
    if (found) return found.id;
    const id = s.url.startsWith(`https://${NDL.host}/`)
      ? ndlSourceId(s.url)
      : `src-cabinet-${s.url
          .replace(/^https?:\/\//, "")
          .toLowerCase()
          .replace(/[^0-9a-z]+/g, "-")}`;
    startSources.push({ id, ...s });
    return id;
  };
  const posts: CabinetPost[] = [];
  /** 名簿の役職と同じ役職での、会議録の発言か（会議録の肩書きは「総務副大臣・内閣府副大臣」とも書かれる） */
  const sameOffice = (titles: readonly string[], spoken: string) =>
    spoken.split("・").some((t) => titles.includes(t));
  /**
   * 名簿が入れ替えのあとの顔ぶれしか載せていない内閣で、この人が就いた日。入れ替えの前から同じ役職で発言していれば、
   * 内閣の始まりから続けている（null）。そうでなければ、入れ替えの日
   */
  const turnedOver = (personId: string, r: CabinetRow) =>
    r.cabinet === turnover.cabinetId &&
    (r.kind === "vice-minister" || r.kind === "secretary") &&
    r.from === null &&
    !speech?.posts.some(
      (s) => s.personId === personId && s.cabinetId === r.cabinet && sameOffice(r.titles, s.title),
    )
      ? { from: turnover.on, source: turnover.sources[r.kind] }
      : null;
  for (const r of file.rows) {
    const person = personOf(r);
    const cabinet = cabinetById.get(r.cabinet);
    if (!person || !cabinet) continue;
    if (tooYoung(person, cabinet.startedOn)) continue;
    const start =
      curatedById
        .get(person.id)
        ?.starts?.find((d) => d.cabinetId === r.cabinet && r.titles.includes(d.title)) ??
      turnedOver(person.id, r);
    posts.push({
      personId: person.id,
      cabinetId: r.cabinet,
      kind: r.kind,
      titles: r.titles,
      from: start?.from ?? r.from,
      ...(start ? { fromSourceId: registered(start.source) } : {}),
      to: r.to,
      basis: "roster",
      sourceId: rosterSourceId(cabinet.no),
    });
  }
  const personById = new Map(people.map((p) => [p.id, p]));
  for (const s of speech?.posts ?? []) {
    const person = personById.get(s.personId);
    const cabinet = cabinetById.get(s.cabinetId);
    if (!cabinet) throw new Error(`${CABINET_SPEECH_POSTS_FILE}：内閣 ${s.cabinetId} がない`);
    // 人のデータから消えた人・同じ氏名の別の人の分は載せない
    if (!person || curatedById.get(s.personId)?.namesake) continue;
    if (tooYoung(person, s.firstOn)) continue;
    // 名簿にある役職（入れ替えの前から続けている人）は、名簿のほうを使う
    const listed = posts.some(
      (p) =>
        p.basis === "roster" &&
        p.personId === s.personId &&
        p.cabinetId === s.cabinetId &&
        sameOffice(p.titles, s.title),
    );
    if (listed) continue;
    posts.push({
      personId: s.personId,
      cabinetId: s.cabinetId,
      kind: s.kind,
      titles: [s.title],
      from: s.firstOn,
      to: null,
      basis: "speech",
      sourceId: registered({
        url: s.url,
        title: `国会会議録の発言者の肩書き（${japaneseDate(s.firstOn)}の会議の発言）`,
        publisher: NDL.publisher,
        retrievedAt: speech?.searched[s.personId] ?? s.firstOn,
        licenseId: NDL.licenseId,
      }),
    });
  }
  const unsearched = people.filter((p) => speech && !speech.searched[p.id]);
  if (unsearched.length > 0)
    notes.push(
      `2013年9月29日までの副大臣などを国会会議録でまだ調べていない人が${unsearched.length}人いる（${unsearched.map((p) => p.id).join("、")}）。pnpm data:fetch:cabinet-speech-posts で調べる`,
    );

  // いまの内閣の顔ぶれと、歴代内閣のいちばん新しい内閣が違えば、名簿を取り直すよう知らせる
  const latest = file.cabinets.at(-1);
  const inLatest = new Set(
    posts.filter((p) => p.cabinetId === latest?.id && p.to === null).map((p) => p.personId),
  );
  const now = new Set((input.cabinetRoles ?? []).map((r) => r.personId));
  const moved = [...now].filter((id) => !inLatest.has(id));
  const left = now.size > 0 ? [...inLatest].filter((id) => !now.has(id)) : [];
  if (moved.length + left.length > 0)
    notes.push(
      `いまの内閣の名簿と、歴代内閣の「${latest?.name}」の顔ぶれが違う（経歴にない人 ${moved.join("、") || "なし"}／いまの名簿にない人 ${left.join("、") || "なし"}）。歴代内閣のページが新しくなっていれば、pnpm data:fetch:cabinets で取り直す`,
    );

  // 人の番号の順、その中は内閣の始まった順（名簿の並びは、順位のように見えるので使わない）
  const order = new Map(file.cabinets.map((c, i) => [c.id, i]));
  const at = (p: CabinetPost) => order.get(p.cabinetId) ?? 0;
  posts.sort(
    (a, b) =>
      Number(a.personId.slice(1)) - Number(b.personId.slice(1)) ||
      at(a) - at(b) ||
      (a.from ?? "").localeCompare(b.from ?? "") ||
      a.titles.join().localeCompare(b.titles.join(), "ja"),
  );
  const usedPages = new Set(
    posts.filter((p) => p.basis === "roster").map((p) => cabinetById.get(p.cabinetId)?.no),
  );
  const usedCabinets = new Set(posts.map((p) => p.cabinetId));
  const firstUsed = file.cabinets.findIndex((c) => usedCabinets.has(c.id));
  return {
    history: {
      // 間の内閣も残す（続けて就いていたかを見るため）
      cabinets: file.cabinets
        .slice(Math.max(firstUsed, 0))
        .map(({ id, name, startedOn }) => ({ id, name, startedOn })),
      posts,
    },
    sources: [
      ...file.pages
        .filter((p) => usedPages.has(p.no))
        .map((p) => ({
          id: rosterSourceId(p.no),
          url: p.url,
          title: `歴代内閣 ${p.title}（閣僚などの名簿）`,
          publisher: KANTEI.publisher,
          retrievedAt: p.retrievedAt,
          licenseId: KANTEI.licenseId,
        })),
      ...startSources,
    ],
    notes,
  };
}
