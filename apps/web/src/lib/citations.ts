/**
 * ページ内の出典番号。値を表示する前に、そのページで使う出典をすべて登録して番号を確定させる。
 */
import type { Source } from "@gikai-lens/schema";
import { resolveSource } from "./data.ts";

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
    if (Array.isArray(value)) {
      for (const v of value) this.addFrom(v);
    } else if (value && typeof value === "object") {
      for (const [k, v] of Object.entries(value)) {
        if (k === "sourceId" && typeof v === "string") this.add(v);
        else if (k === "sourceIds" && Array.isArray(v)) {
          for (const id of v) if (typeof id === "string") this.add(id);
        } else this.addFrom(v);
      }
    }
    return this;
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
