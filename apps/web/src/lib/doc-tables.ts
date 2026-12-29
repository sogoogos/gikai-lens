/**
 * 文書（docs/*.md）の3列以上の表を、スマホで1行ずつ縦に積めるようにする（global.css の table.doc-stack）。
 * 各セルに見出しの名前（data-label）を付け、積んでも表の意味が読み上げで失われないように role を書く
 */
export function stackDocTables(html: string): string {
  return html.replace(/<table>([\s\S]*?)<\/table>/g, (whole, inner: string) => {
    const labels = [...inner.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((m) =>
      (m[1] ?? "")
        .replace(/<[^>]+>/g, "")
        .replace(/"/g, "&quot;")
        .trim(),
    );
    if (labels.length < 3) return whole;
    const body = inner
      .replace(/<(thead|tbody)>/g, '<$1 role="rowgroup">')
      .replace(/<th(?=[ >])/g, '<th role="columnheader" scope="col"')
      .replace(/<tr>([\s\S]*?)<\/tr>/g, (_row, cells: string) => {
        let i = 0;
        return `<tr role="row">${cells.replace(
          /<td(?=[ >])/g,
          () => `<td role="cell" data-label="${labels[i++] ?? ""}"`,
        )}</tr>`;
      });
    return `<table role="table" class="doc-stack">${body}</table>`;
  });
}
