/** 選挙区ごとの有権者の数（決定事項62） */
import type { Dataset, District } from "@gikai-lens/schema";

/** 有権者の数を出す選挙区か（公表の表に数がある種類で、いまの区割りの区） */
export const hasElectorCount = (d: Pick<District, "kind" | "abolished">): boolean =>
  !d.abolished && (d.kind === "single-member" || d.kind === "councillor-prefectural");

export interface DistrictElectors {
  district: District;
  electors: number;
  /** 定数（小選挙区は1） */
  seats: number;
  /** 議員1人あたり */
  perSeat: number;
}
export interface ElectorsView {
  asOf: string;
  sourceId: string;
  /** 選挙区のデータの順（都道府県の順） */
  districts: DistrictElectors[];
  /** 議員1人あたりの平均（登録者数の合計 ÷ 定数の合計） */
  average: number;
  /** 議員1人あたりがいちばん多い区は、いちばん少ない区の何倍か */
  ratio: number;
}

/** 院の選挙区ごとの有権者の数。まだないとき・定数が分からない区があるときは null */
export function electorsView(
  ds: Pick<Dataset, "electors" | "districts">,
  chamberId: string,
): ElectorsView | null {
  if (!ds.electors) return null;
  const byId = new Map(ds.electors.districts.map((x) => [x.districtId, x.electors]));
  const rows: DistrictElectors[] = [];
  for (const district of ds.districts) {
    if (district.chamberId !== chamberId || !hasElectorCount(district)) continue;
    const electors = byId.get(district.id);
    const seats = district.seats.value;
    if (electors === undefined || !seats) return null;
    rows.push({ district, electors, seats, perSeat: electors / seats });
  }
  if (rows.length === 0) return null;
  const sum = (f: (r: DistrictElectors) => number) => rows.reduce((n, r) => n + f(r), 0);
  const per = rows.map((r) => r.perSeat);
  return {
    asOf: ds.electors.asOf,
    sourceId: ds.electors.sourceId,
    districts: rows,
    average: sum((r) => r.electors) / sum((r) => r.seats),
    ratio: Math.max(...per) / Math.min(...per),
  };
}
