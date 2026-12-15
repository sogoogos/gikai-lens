import type { APIRoute, GetStaticPaths } from "astro";
import { dataFileBody, dataFiles } from "../../lib/data-download.ts";
import type { DataFile } from "../../lib/data-files.ts";

export const getStaticPaths = (() =>
  dataFiles.map((file) => ({
    params: { file: file.slug },
    props: { file },
  }))) satisfies GetStaticPaths;

export const GET: APIRoute<{ file: DataFile }> = ({ props }) =>
  new Response(dataFileBody(props.file, "csv"), {
    headers: { "Content-Type": "text/csv; charset=utf-8" },
  });
