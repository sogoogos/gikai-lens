/** 型の付いていないパッケージ（使う分だけ） */
declare module "subset-font" {
  export default function subsetFont(
    font: Uint8Array,
    text: string,
    options?: { targetFormat?: "woff2" | "woff" | "sfnt"; preserveNameIds?: number[] },
  ): Promise<Uint8Array>;
}
