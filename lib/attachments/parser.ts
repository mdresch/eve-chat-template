import ExcelJS from "exceljs";
import {
  chunkMarkdownByHeadings,
  chunkPlainTextWithOverlap,
  chunkTabularRows,
  type ChunkProvenanceMetadata,
  type ParsedChunk,
} from "@/lib/attachments/chunking";
import type { AttachmentParseStatus } from "@/lib/chat/attachments";

export const MAX_CHUNKS_PER_ATTACHMENT = 250;

export type ParsedAttachmentResult = {
  readonly parseStatus: AttachmentParseStatus;
  readonly parserName: string;
  readonly pageOrRowCount: number | null;
  readonly preview: string;
  readonly chunks: readonly ParsedChunk[];
  readonly errorSummary?: string;
};

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      result.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  result.push(current);
  return result;
}

function capChunks(
  chunks: readonly ParsedChunk[],
  parserName: string,
  pageOrRowCount: number | null,
  rawPreviewSource: string,
): ParsedAttachmentResult {
  const truncated = chunks.length > MAX_CHUNKS_PER_ATTACHMENT;
  const kept = truncated
    ? chunks.slice(0, MAX_CHUNKS_PER_ATTACHMENT).map((chunk) => ({
        ...chunk,
        metadata: { ...chunk.metadata, truncated: true },
      }))
    : [...chunks];

  return {
    parseStatus: truncated ? "truncated" : "ready",
    parserName,
    pageOrRowCount,
    preview: rawPreviewSource.replace(/\s+/g, " ").trim().slice(0, 400),
    chunks: kept,
  };
}

/**
 * Structure-aware parser routing uploads by MIME/extension.
 * Binary PDF/DOCX/PPTX files delegate to an external layout parser when
 * `PARSER_ENDPOINT` is configured (evaluated via the internal challenge set
 * before production commitment) and otherwise store a metadata-only record
 * flagged `pending` so no silent truncation ever occurs.
 */
export async function parseAttachmentBytes(input: {
  readonly bytes: Uint8Array;
  readonly filename: string;
  readonly mimeType: string;
  readonly workspaceId?: string | null;
}): Promise<ParsedAttachmentResult> {
  const lower = input.filename.toLowerCase();
  const baseMeta: ChunkProvenanceMetadata = {
    documentTitle: input.filename,
    workspaceId: input.workspaceId ?? null,
    mimeType: input.mimeType,
    parserName: "native",
  };

  if (lower.endsWith(".md") || lower.endsWith(".markdown") || input.mimeType === "text/markdown") {
    const text = Buffer.from(input.bytes).toString("utf8");
    const chunks = chunkMarkdownByHeadings(text, {
      ...baseMeta,
      parserName: "markdown-headings",
    });
    return capChunks(chunks, "markdown-headings", text.split(/\r?\n/).length, text);
  }

  if (lower.endsWith(".txt") || input.mimeType === "text/plain") {
    const text = Buffer.from(input.bytes).toString("utf8");
    const chunks = chunkPlainTextWithOverlap(text, {
      ...baseMeta,
      parserName: "plain-text-overlap",
    });
    return capChunks(chunks, "plain-text-overlap", text.split(/\r?\n/).length, text);
  }

  if (lower.endsWith(".json") || input.mimeType === "application/json") {
    const text = Buffer.from(input.bytes).toString("utf8");
    const chunks = chunkPlainTextWithOverlap(text, {
      ...baseMeta,
      parserName: "json-text",
    });
    return capChunks(chunks, "json-text", text.split(/\r?\n/).length, text);
  }

  if (lower.endsWith(".csv") || input.mimeType === "text/csv") {
    const text = Buffer.from(input.bytes).toString("utf8");
    const lines = text
      .replace(/\r\n/g, "\n")
      .split("\n")
      .filter((l) => l.trim().length > 0);
    if (lines.length === 0) {
      return {
        parseStatus: "ready",
        parserName: "csv-tabular",
        pageOrRowCount: 0,
        preview: "",
        chunks: [],
      };
    }
    const headers = parseCsvLine(lines[0]!);
    const rows = lines.slice(1).map(parseCsvLine);
    const chunks = chunkTabularRows(
      { sheetName: input.filename, headers, rows },
      { ...baseMeta, parserName: "csv-tabular" },
    );
    return capChunks(chunks, "csv-tabular", rows.length, lines.slice(0, 6).join(" "));
  }

  if (
    lower.endsWith(".xlsx") ||
    input.mimeType ===
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  ) {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(input.bytes as unknown as ExcelJS.Buffer);
    const allChunks: ParsedChunk[] = [];
    let totalRows = 0;
    const previewParts: string[] = [];

    workbook.eachSheet((sheet) => {
      const rows: string[][] = [];
      sheet.eachRow({ includeEmpty: false }, (row) => {
        const values = Array.isArray(row.values)
          ? row.values.slice(1).map((cell) => {
              if (cell === null || cell === undefined) return "";
              if (typeof cell === "object" && "result" in cell) {
                return String((cell as { result?: unknown }).result ?? "");
              }
              if (typeof cell === "object" && "text" in cell) {
                return String((cell as { text?: unknown }).text ?? "");
              }
              return String(cell);
            })
          : [];
        rows.push(values);
      });
      if (rows.length === 0) return;
      const headers = rows[0]!;
      const bodyRows = rows.slice(1);
      totalRows += bodyRows.length;
      if (previewParts.length < 3) {
        previewParts.push(`${sheet.name}: ${headers.join(", ")}`);
      }
      const chunks = chunkTabularRows(
        { sheetName: sheet.name, headers, rows: bodyRows },
        { ...baseMeta, parserName: "exceljs-tabular" },
        { startOrdinal: allChunks.length },
      );
      allChunks.push(...chunks);
    });

    return capChunks(
      allChunks,
      "exceljs-tabular",
      totalRows,
      previewParts.join(" | "),
    );
  }

  if (input.mimeType.startsWith("image/")) {
    return {
      parseStatus: "ready",
      parserName: "image-blob",
      pageOrRowCount: 1,
      preview: `Image attachment (${input.filename}, ${input.bytes.byteLength} bytes)`,
      chunks: [],
    };
  }

  // Binary document formats (.pdf, .docx, .pptx): optional external layout parser
  const parserEndpoint = process.env.PARSER_ENDPOINT?.trim();
  if (parserEndpoint) {
    try {
      const headers: Record<string, string> = {
        "content-type": input.mimeType || "application/octet-stream",
        "x-filename": encodeURIComponent(input.filename),
      };
      if (process.env.PARSER_API_KEY?.trim()) {
        headers.authorization = `Bearer ${process.env.PARSER_API_KEY.trim()}`;
      }
      const response = await fetch(parserEndpoint, {
        method: "POST",
        headers,
        body: Buffer.from(input.bytes),
        signal: AbortSignal.timeout(45_000),
      });
      if (!response.ok) {
        throw new Error(`Layout parser returned HTTP ${response.status}`);
      }
      const payload = (await response.json()) as {
        readonly markdown?: string;
        readonly pageCount?: number;
        readonly parserName?: string;
      };
      const markdown = payload.markdown ?? "";
      const chunks = chunkMarkdownByHeadings(markdown, {
        ...baseMeta,
        parserName: payload.parserName ?? "external-layout-parser",
      });
      return capChunks(
        chunks,
        payload.parserName ?? "external-layout-parser",
        payload.pageCount ?? null,
        markdown,
      );
    } catch (error) {
      return {
        parseStatus: "failed",
        parserName: "external-layout-parser",
        pageOrRowCount: null,
        preview: "",
        chunks: [],
        errorSummary:
          error instanceof Error ? error.message.slice(0, 400) : "Parser request failed.",
      };
    }
  }

  return {
    parseStatus: "pending",
    parserName: "awaiting-layout-parser",
    pageOrRowCount: null,
    preview: `Stored securely in private Vercel Blob (${input.filename}). Configure PARSER_ENDPOINT after completing the parser challenge set to extract layout-aware chunks.`,
    chunks: [],
  };
}
