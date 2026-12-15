/**
 * 公職選挙法の別表・第四条の改正が、実際にいつから使われたか（附則の経過措置）。人が附則を読んで確かめたもの（#49）。
 *
 * 条文の施行日と、使われ始めた日は違う。たとえば小選挙区の区割りは、施行日より後に初めて公示される総選挙から使われ、
 * それまでの補欠選挙は前の区割りで行われる。参議院の定数は、附則で決めた日までは前の人数のまま。
 *
 * 取り込みでは、今の内容になった改正がここにないと止める。施行されただけでまだ使われていない改正なら、
 * いまの議員が選ばれた区割り・定数は前の版のほうなので、登録するだけでなく取り込み方も見直す。
 */

/** 別表・第四条のうち、どこの改正か */
export type LawPart =
  | "singles"
  | "blocks"
  | "councillor"
  | "nationalPr"
  | "shugiinSeats"
  | "sangiinSeats";

export interface Application {
  /** 使われ始めた日。選挙から使われるなら、その選挙の期日 */
  from: string;
  /** 初めて使われた選挙の ID（elections.json）。選挙からではなく日付で決まるなら null */
  electionId: string | null;
  /** 根拠と使われ始めた日（データの注記と画面に出す） */
  note: string;
}

/** 改正法の番号（e-Gov 法令 API の amendment_law_num）→ 部分 → 使われ始めた日 */
export const REVIEWED_APPLICATIONS: Record<string, Partial<Record<LawPart, Application>>> = {
  // 附則第三条第一項：一部施行日（2017-07-16）以後初めてその期日を公示される総選挙から（公示 2017-10-10）
  平成二十八年法律第四十九号: {
    shugiinSeats: {
      from: "2017-10-22",
      electionId: "election-shugiin-48",
      note: "附則第三条第一項により、2017-10-22の第48回衆議院議員総選挙から適用",
    },
  },
  平成三十年法律第七十五号: {
    // 附則第二条第二項：施行日（2018-10-25）以後その期日を公示される通常選挙から（公示 2019-07-04）
    councillor: {
      from: "2019-07-21",
      electionId: "election-sangiin-25",
      note: "附則第二条第二項により、2019-07-21の第25回参議院議員通常選挙から適用",
    },
    nationalPr: {
      from: "2019-07-21",
      electionId: "election-sangiin-25",
      note: "附則第二条第二項により、2019-07-21の第25回参議院議員通常選挙から適用",
    },
    // 附則第三条：2019-07-28 と、2019年の通常選挙の期日（2019-07-21）の前日の遅いほうまでは242人、
    // その翌日から 2022-07-25 までは245人
    sangiinSeats: {
      from: "2022-07-26",
      electionId: null,
      note: "附則第三条により、2019-07-28までは242人、2019-07-29から2022-07-25までは245人、2022-07-26から248人",
    },
  },
  // 附則第二項：施行日（2022-12-28）以後初めてその期日を公示される総選挙から（公示 2024-10-15）
  令和四年法律第八十九号: {
    singles: {
      from: "2024-10-27",
      electionId: "election-shugiin-50",
      note: "附則第二項により、2024-10-27の第50回衆議院議員総選挙から適用",
    },
    blocks: {
      from: "2024-10-27",
      electionId: "election-shugiin-50",
      note: "附則第二項により、2024-10-27の第50回衆議院議員総選挙から適用",
    },
  },
};

export function applicationOf(lawNum: string | null, part: LawPart): Application | null {
  return (lawNum && REVIEWED_APPLICATIONS[lawNum]?.[part]) || null;
}

/** 登録した選挙の期日が、総務省の資料から取り込んだ選挙の期日と同じか */
export function applicationProblems(
  applications: Application[],
  elections: { id: string; name: string; date: string }[],
): string[] {
  const byId = new Map(elections.map((e) => [e.id, e]));
  const problems = applications.flatMap((a) => {
    if (!a.electionId) return [];
    const e = byId.get(a.electionId);
    return e?.date === a.from && a.note.includes(`${e.date}の${e.name}`)
      ? []
      : [
          `附則の経過措置の登録「${a.note}」が、取り込んだ選挙（${e ? `${e.date} の${e.name}` : `${a.electionId} はない`}）と合わない`,
        ];
  });
  return [...new Set(problems)];
}
