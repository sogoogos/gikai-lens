/**
 * 生年月日（部分日付可）から、基準日時点の満年齢の範囲を返す。
 * 年だけ・年月だけの場合は幅を持つ。不明なら null。
 */
export function ageRange(
  birth: string | null | undefined,
  refDate: string,
): { min: number; max: number } | null {
  if (!birth) return null;
  const m = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(birth);
  const r = /^(\d{4})-(\d{2})-(\d{2})$/.exec(refDate);
  if (!m || !r) return null;
  const [by, bm, bd] = [Number(m[1]), m[2] ? Number(m[2]) : null, m[3] ? Number(m[3]) : null];
  const [ry, rm, rd] = [Number(r[1]), Number(r[2]), Number(r[3])];

  const exact = (month: number, day: number) => {
    const hadBirthday = rm > month || (rm === month && rd >= day);
    return ry - by - (hadBirthday ? 0 : 1);
  };

  if (bm !== null && bd !== null) {
    const a = exact(bm, bd);
    return { min: a, max: a };
  }
  if (bm !== null) {
    // 月だけ分かる：その月の末日生まれ〜1日生まれ
    return { min: exact(bm, 31), max: exact(bm, 1) };
  }
  // 年だけ分かる：12月31日生まれ〜1月1日生まれ
  return { min: exact(12, 31), max: exact(1, 1) };
}

/**
 * 年齢の表示用の文字（「歳」は付けない）。満年齢が1つに決まれば「72」、
 * 生年だけ・生年月だけで決まらなければ幅で「65〜66」。生年月日が分からなければ null
 */
export function ageText(birth: string | null | undefined, refDate: string): string | null {
  const r = ageRange(birth, refDate);
  if (!r) return null;
  return r.min === r.max ? String(r.min) : `${r.min}〜${r.max}`;
}

/** 範囲が1点に定まるときだけ年齢を返す */
export function exactAge(birth: string | null | undefined, refDate: string): number | null {
  const r = ageRange(birth, refDate);
  return r && r.min === r.max ? r.min : null;
}
