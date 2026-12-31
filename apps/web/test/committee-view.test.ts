/** 委員会の委員と会派ごとの人数（ページと共有用の画像で使う）。サンプルデータ（架空）で確かめる */
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";

let data: typeof import("../src/lib/data.ts");
let view: typeof import("../src/lib/committee-view.ts");
let chamberView: typeof import("../src/lib/chamber-view.ts");

beforeAll(async () => {
  vi.stubEnv("GIKAI_DATA_DIR_ABS", fileURLToPath(new URL("../../../data/sample", import.meta.url)));
  data = await import("../src/lib/data.ts");
  view = await import("../src/lib/committee-view.ts");
  chamberView = await import("../src/lib/chamber-view.ts");
});

describe("委員会の会派ごとの人数", () => {
  it("どの委員会でも、会派ごとの人数の合計が委員の数と同じ", () => {
    const withMembers = data.ds.committees.filter((c) => view.committeeRoles(c).length > 0);
    expect(withMembers.length).toBeGreaterThan(0);
    for (const c of withMembers) {
      const sum = view.committeeFactions(c).reduce((a, r) => a + r.count, 0);
      expect(sum, c.id).toBe(view.committeeRoles(c).length);
    }
  });

  it("並びは、委員会の中の人数の順ではなく、議席図の会派の順", () => {
    for (const chamber of data.chambers.filter(data.hasMemberData)) {
      const all = chamberView.lensesFor(chamber).find((l) => l.predicate === "all");
      if (!all) throw new Error("「すべて」レンズがない");
      const order = chamberView.buildChamberView(chamber, all).factions.map((f) => f.faction.id);
      for (const c of data.ds.committees.filter((x) => x.chamberId === chamber.id)) {
        const ids = view.committeeFactions(c).flatMap((r) => (r.faction ? [r.faction.id] : []));
        expect(ids, c.id).toEqual(order.filter((id) => ids.includes(id)));
      }
    }
  });

  it("委員のいない会派と、人数が0の行は出さない", () => {
    for (const c of data.ds.committees) {
      expect(view.committeeFactions(c).every((r) => r.count > 0)).toBe(true);
    }
  });
});

describe("もう一方の院の同じ名前の委員会", () => {
  it("名前がまったく同じで、委員のいる委員会だけを、両方の向きに結ぶ", () => {
    for (const c of data.ds.committees.filter((x) => view.committeeRoles(x).length > 0)) {
      const other = view.sameNameCommittee(c);
      const expected = data.ds.committees.filter(
        (x) =>
          x.name === c.name && x.chamberId !== c.chamberId && view.committeeRoles(x).length > 0,
      );
      expect(other?.id ?? null, c.id).toBe(expected[0]?.id ?? null);
      if (other) expect(view.sameNameCommittee(other)?.id, c.id).toBe(c.id);
    }
  });

  it("もう一方の院に同じ名前の委員会ができれば結び、なければ結ばない", () => {
    const c = data.ds.committees.find((x) => view.committeeRoles(x).length > 0);
    const twin = data.ds.committees.find(
      (x) => c && x.chamberId !== c.chamberId && view.committeeRoles(x).length > 0,
    );
    if (!c || !twin) throw new Error("両院の委員会がサンプルにない");
    expect(view.sameNameCommittee({ ...c, name: twin.name })?.id).toBe(twin.id);
    expect(view.sameNameCommittee({ ...c, name: "どこにもない委員会" })).toBeNull();
  });
});

describe("画像に書く委員会の名前の行と字の大きさ", () => {
  const W = 500;
  const layout = (name: string) => view.committeeNameLayout(name, W);

  it("「・」「及び」のあとと、「に関する」「特別委員会」「調査会」の前だけで分ける", () => {
    expect(layout("架空活性化・こども架空・デジタル架空形成に関する特別委員会").lines).toEqual([
      "架空活性化・こども架空・",
      "デジタル架空形成に関する",
      "特別委員会",
    ]);
    expect(layout("架空改革に関する特別委員会").lines).toEqual(["架空改革に関する", "特別委員会"]);
  });

  it("短い名前は大きい字で1行にする。幅ちょうどの字数でも、最後の1字だけが落ちない", () => {
    expect(layout("予算委員会")).toEqual({ size: 50, lines: ["予算委員会"] });
    for (const name of ["架空の八字委員会", "架空の十文字の委員会", "架空の十一文字の委員会"]) {
      const { size, lines } = layout(name);
      expect(lines, name).toEqual([name]);
      expect(name.length * size, name).toBeLessThanOrEqual(W);
    }
  });

  it("どの行も幅に収まり、3行まで。つなぐと元の名前に戻る", () => {
    for (const { name } of data.ds.committees) {
      const { size, lines } = layout(name);
      expect(lines.join(""), name).toBe(name);
      expect(lines.length, name).toBeLessThanOrEqual(3);
      for (const line of lines) expect(line.length * size, name).toBeLessThanOrEqual(W);
    }
  });

  it("32px より大きい字は2行まで（3行だと、下の会派の一覧の字が小さくなりすぎる）", () => {
    const { size, lines } = layout("架空活性化・こども架空・デジタル架空形成に関する特別委員会");
    expect(lines.length).toBe(3);
    expect(size).toBe(32);
  });

  it("分けられる所がない長い名前は、そのまま（折り返しに任せる）", () => {
    const name = "架".repeat(40);
    expect(layout(name).lines).toEqual([name]);
  });
});

describe("画像の会派の一覧の列の数と字の大きさ", () => {
  const rows = (labels: string[], count = 10) => labels.map((label) => ({ label, count }));

  const box = { width: 580, height: 122 };

  it("会派が少なければ列を少なくし、いちばん大きい字にする", () => {
    expect(view.factionListLayout(rows(["架空", "見本党"]), box)).toMatchObject({
      columns: 1,
      size: 32,
    });
    expect(view.factionListLayout(rows(["架空", "見本党", "例示党", "仮名"]), box)).toMatchObject({
      columns: 2,
      size: 32,
    });
  });

  it("略称が長くても会派が多くても、幅と高さからはみ出さない", () => {
    for (let length = 1; length <= 8; length++)
      for (let n = 1; n <= 14; n++) {
        const xs = rows(Array.from({ length: n }, () => "架".repeat(length)));
        const l = view.factionListLayout(xs, box);
        const units = view.textUnits(`${xs[0]?.label}10人`);
        expect(units * l.size + 46, `${length}字${n}会派`).toBeLessThanOrEqual(
          box.width / l.columns,
        );
        expect(Math.ceil(n / l.columns) * l.rowHeight).toBeLessThanOrEqual(box.height);
        expect(l.size).toBeLessThan(l.rowHeight);
      }
  });

  it("名前が長くても会派が増えても、12会派までは30px以上の字になる", () => {
    for (const name of [
      "予算委員会",
      "政治改革に関する特別委員会",
      "資源エネルギー・持続可能社会に関する調査会",
      "東日本大震災復興及び原子力問題調査特別委員会",
      ...data.ds.committees.map((c) => c.name),
    ])
      for (let n = 1; n <= 12; n++) {
        const xs = rows(Array.from({ length: n }, () => "架空"));
        const { title, list } = view.committeeImageLayout(name, xs);
        expect(list.size, `${name} ${n}会派`).toBeGreaterThanOrEqual(view.MIN_IMAGE_TEXT);
        expect(title.size).toBeGreaterThanOrEqual(view.MIN_IMAGE_TEXT);
        expect(Math.ceil(n / list.columns) * list.rowHeight).toBeLessThanOrEqual(
          view.factionListBox(title).height,
        );
      }
  });

  it("場所が足りるときは、名前の字を小さくしない", () => {
    const { title } = view.committeeImageLayout("予算委員会", rows(["架空", "見本党"]));
    expect(title.size).toBe(50);
  });
});
