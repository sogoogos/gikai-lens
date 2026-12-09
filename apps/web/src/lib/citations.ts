/**
 * ページ内の出典番号。値を表示する前に、そのページで使う出典をすべて登録して番号を確定させる。
 */
import type { Source } from "@gikai-lens/schema";
import { resolveSource } from "./data.ts";

/** 値から出典IDを再帰的に集める（sourceId と sourceIds。重複は除き、出てきた順） */
export function sourceIdsOf(value: unknown): string[] {
  const out: string[] = [];
  const walk = (v: unknown) => {
    if (Array.isArray(v)) {
      for (const x of v) walk(x);
    } else if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        if (k === "sourceId" && typeof x === "string") out.push(x);
        else if (k === "sourceIds" && Array.isArray(x)) {
          for (const id of x) if (typeof id === "string") out.push(id);
        } else walk(x);
      }
    }
  };
  walk(value);
  return [...new Set(out)];
}

export class Citations {
  private readonly order: string[] = [];

  /** 出典IDを登録（重複は無視）。表示順は登録順 */
  add(...sourceIds: (string | undefined | null)[]): this {
    for (const id of sourceIds) {
      if (id && !this.order.includes(id)) this.order.push(id);
    }
    return this;
  }

  /** 値から出典IDを再帰的に集めて登録する */
  addFrom(value: unknown): this {
    return this.add(...sourceIdsOf(value));
  }

  get size(): number {
    return this.order.length;
  }

  number(sourceId: string): number {
    const i = this.order.indexOf(sourceId);
    if (i < 0) throw new Error(`出典が登録されていない: ${sourceId}`);
    return i + 1;
  }

  list(): { n: number; source: Source }[] {
    return this.order.map((id, i) => ({ n: i + 1, source: resolveSource(id) }));
  }
}
