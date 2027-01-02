/** 議席の移り変わりの動画（決定事項92）の1コマを描く。main.ts が型を外して、ブラウザの中で動かす */
import { ease, frameCount, labelAt, linkSeats, momentAt, type Round, seatAt } from "./motion.ts";

export interface VideoData {
  rounds: Round[];
  palette: Record<string, { fill: string; line: string }>;
}

/** 議席図のまわりの余白（席がふちで切れないように） */
const MARGIN = 30;
const byId = (id: string) => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} がない`);
  return el;
};

const { rounds, palette } = JSON.parse(byId("data").textContent ?? "") as VideoData;
const color = (token: string) => palette[token] ?? { fill: "#000", line: "#000" };
const links = rounds.map((r, i) => linkSeats((rounds[i - 1] ?? r).seats, r.seats));

const lists = rounds.map((r) => {
  const list = document.createElement("div");
  list.className = "parties";
  for (const p of r.parties) {
    const mark = document.createElement("i");
    mark.style.background = color(p.color).fill;
    mark.style.borderColor = color(p.color).line;
    const name = document.createElement("span");
    name.textContent = p.name;
    if (p.name.length > 9) name.className = "long";
    const n = document.createElement("b");
    n.textContent = String(p.n);
    const row = document.createElement("div");
    row.append(mark, name, n);
    list.append(row);
  }
  byId("list").append(list);
  return list;
});

// 目盛りは、実際の選挙の日の間隔で置く
const days = rounds.map((r) => Date.parse(r.date));
const [firstDay = 0, lastDay = 1] = [days[0], days.at(-1)];
const marks = days.map((d) => 12 + ((d - firstDay) / (lastDay - firstDay)) * 912);
byId("marks").innerHTML = marks
  .map((x) => `<circle cx="${x}" cy="20" r="6" fill="#fff" stroke="#94a3b8" stroke-width="3"/>`)
  .join("");

const canvas = byId("seats") as HTMLCanvasElement;
const g = canvas.getContext("2d");
if (!g) throw new Error("canvas が使えない");

/** 1コマを描いて、絵の名前を返す（同じ番号なら、いつも同じ絵になる） */
function draw(frame: number): string {
  const moment = momentAt(frame, rounds.length);
  if (!g) return moment.key;
  g.clearRect(0, 0, canvas.width, canvas.height);
  g.lineWidth = 2;
  for (const link of links[moment.round] ?? []) {
    const s = seatAt(link, moment.k);
    if (!s) continue;
    g.beginPath();
    g.arc(s.x + MARGIN, s.y + MARGIN, s.r, 0, Math.PI * 2);
    g.fillStyle = color(s.color).fill;
    g.strokeStyle = color(s.color).line;
    g.fill();
    g.stroke();
  }
  const label = labelAt(moment);
  const r = rounds[label.round];
  if (r) {
    byId("year").textContent = r.date.slice(0, 4);
    byId("total").textContent = `${r.kai}・${r.total}人`;
  }
  byId("middle").style.opacity = String(label.opacity);
  lists.forEach((list, i) => {
    list.style.opacity = i === label.round ? String(label.opacity) : "0";
  });
  const to = marks[moment.round] ?? 0;
  const from = marks[moment.round - 1] ?? to;
  byId("dot").setAttribute("cx", String(from + (to - from) * ease(moment.k)));
  return moment.key;
}

Object.assign(window, {
  seatVideo: {
    draw,
    keys: () =>
      Array.from({ length: frameCount(rounds.length) }, (_, i) => momentAt(i, rounds.length).key),
    /** 使う字をすべて読み込むまで待つ */
    ready: async () => {
      for (let i = 0; i < frameCount(rounds.length); i += 5) draw(i);
      await document.fonts.ready;
      return [...document.fonts].filter((f) => f.status === "loaded").length;
    },
  },
});
