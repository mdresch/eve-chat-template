export type ChunkProvenanceMetadata = {
  readonly documentTitle: string;
  readonly parentHeadings?: readonly string[];
  readonly sheetName?: string;
  readonly tableHeaders?: readonly string[];
  readonly pageNumber?: number;
  readonly slideNumber?: number;
  readonly rowRange?: readonly [number, number];
  readonly versionNumber?: number;
  readonly workspaceId?: string | null;
  readonly mimeType?: string;
  readonly parserName: string;
  readonly truncated?: boolean;
};

export type ParsedChunk = {
  readonly ordinal: number;
  readonly content: string;
  readonly tokenCount: number;
  readonly structuredData?: Readonly<Record<string, unknown>>;
  readonly metadata: ChunkProvenanceMetadata;
};

export function estimateTokenCount(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return Math.max(1, Math.ceil(trimmed.length / 4));
}

/**
 * Recursive plain-text chunker with configurable overlap (defaults to 15%).
 */
export function chunkPlainTextWithOverlap(
  text: string,
  baseMetadata: ChunkProvenanceMetadata,
  opts?: {
    readonly maxChars?: number;
    readonly overlapRatio?: number;
    readonly startOrdinal?: number;
  },
): ParsedChunk[] {
  const maxChars = Math.max(200, opts?.maxChars ?? 1_600);
  const overlapRatio = Math.min(0.4, Math.max(0.05, opts?.overlapRatio ?? 0.15));
  const overlapChars = Math.floor(maxChars * overlapRatio);
  const normalized = text.replace(/\r\n/g, "\n").trim();
  if (!normalized) {
    return [];
  }

  const chunks: ParsedChunk[] = [];
  let cursor = 0;
  let ordinal = opts?.startOrdinal ?? 0;

  while (cursor < normalized.length) {
    let end = Math.min(normalized.length, cursor + maxChars);
    if (end < normalized.length) {
      const paragraphBreak = normalized.lastIndexOf("\n\n", end);
      const lineBreak = normalized.lastIndexOf("\n", end);
      const sentenceBreak = normalized.lastIndexOf(". ", end);
      const candidate =
        paragraphBreak > cursor + maxChars * 0.45
          ? paragraphBreak
          : lineBreak > cursor + maxChars * 0.55
            ? lineBreak
            : sentenceBreak > cursor + maxChars * 0.55
              ? sentenceBreak + 1
              : end;
      end = candidate;
    }

    const slice = normalized.slice(cursor, end).trim();
    if (slice) {
      chunks.push({
        ordinal,
        content: slice,
        tokenCount: estimateTokenCount(slice),
        metadata: baseMetadata,
      });
      ordinal += 1;
    }

    if (end >= normalized.length) {
      break;
    }
    const nextCursor = Math.max(cursor + 1, end - overlapChars);
    cursor = nextCursor;
  }

  return chunks;
}

/**
 * Heading-aware Markdown chunker preserving parent heading hierarchy inside
 * every chunk's provenance metadata.
 */
export function chunkMarkdownByHeadings(
  markdown: string,
  baseMetadata: ChunkProvenanceMetadata,
  opts?: { readonly maxChars?: number; readonly overlapRatio?: number },
): ParsedChunk[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const headingStack: Array<{ readonly level: number; readonly text: string }> = [];
  const sections: Array<{
    readonly headings: readonly string[];
    readonly body: string;
  }> = [];

  let buffer: string[] = [];

  const flush = () => {
    const body = buffer.join("\n").trim();
    if (body) {
      sections.push({
        headings: headingStack.map((h) => h.text),
        body,
      });
    }
    buffer = [];
  };

  for (const line of lines) {
    const match = line.match(/^(#{1,6})\s+(.*)$/);
    if (match) {
      flush();
      const level = match[1]!.length;
      const text = match[2]!.trim();
      while (
        headingStack.length > 0 &&
        headingStack[headingStack.length - 1]!.level >= level
      ) {
        headingStack.pop();
      }
      if (text) {
        headingStack.push({ level, text });
      }
      buffer.push(line);
    } else {
      buffer.push(line);
    }
  }
  flush();

  const all: ParsedChunk[] = [];
  for (const section of sections) {
    const sectionMeta: ChunkProvenanceMetadata = {
      ...baseMetadata,
      ...(section.headings.length > 0
        ? { parentHeadings: section.headings }
        : {}),
    };
    const subChunks = chunkPlainTextWithOverlap(section.body, sectionMeta, {
      maxChars: opts?.maxChars,
      overlapRatio: opts?.overlapRatio,
      startOrdinal: all.length,
    });
    all.push(...subChunks);
  }

  return all;
}

/**
 * Structure-aware tabular chunker repeating column headers in every chunk and
 * recording numeric aggregates in `structuredData` so agents compute answers
 * rather than guessing from fragments.
 */
export function chunkTabularRows(
  input: {
    readonly sheetName: string;
    readonly headers: readonly string[];
    readonly rows: readonly (readonly (string | number | boolean | null | undefined)[])[];
  },
  baseMetadata: ChunkProvenanceMetadata,
  opts?: { readonly rowsPerChunk?: number; readonly startOrdinal?: number },
): ParsedChunk[] {
  const rowsPerChunk = Math.max(1, opts?.rowsPerChunk ?? 40);
  const cleanHeaders = input.headers.map((h, i) => String(h ?? "").trim() || `Col${i + 1}`);
  if (input.rows.length === 0) {
    return [];
  }

  const headerLine = cleanHeaders.join(" | ");
  const divider = cleanHeaders.map(() => "---").join(" | ");
  const chunks: ParsedChunk[] = [];
  let ordinal = opts?.startOrdinal ?? 0;

  for (let start = 0; start < input.rows.length; start += rowsPerChunk) {
    const slice = input.rows.slice(start, start + rowsPerChunk);
    const bodyLines = slice.map((row) =>
      cleanHeaders.map((_, idx) => String(row[idx] ?? "").replace(/\|/g, "\\|")).join(" | "),
    );
    const content = `Sheet: ${input.sheetName}\n| ${headerLine} |\n| ${divider} |\n${bodyLines.map((l) => `| ${l} |`).join("\n")}`;

    const numericSums: Record<string, { count: number; sum: number; min: number; max: number }> = {};
    for (const row of slice) {
      for (let colIdx = 0; colIdx < cleanHeaders.length; colIdx += 1) {
        const raw = row[colIdx];
        const num =
          typeof raw === "number"
            ? raw
            : typeof raw === "string" && /^-?\d+(?:\.\d+)?$/.test(raw.trim())
              ? Number(raw.trim())
              : NaN;
        if (!Number.isFinite(num)) continue;
        const key = cleanHeaders[colIdx]!;
        const existing = numericSums[key];
        if (existing) {
          existing.count += 1;
          existing.sum += num;
          existing.min = Math.min(existing.min, num);
          existing.max = Math.max(existing.max, num);
        } else {
          numericSums[key] = { count: 1, sum: num, min: num, max: num };
        }
      }
    }

    chunks.push({
      ordinal,
      content,
      tokenCount: estimateTokenCount(content),
      structuredData: {
        sheetName: input.sheetName,
        headers: cleanHeaders,
        rowCount: slice.length,
        numericSummary: numericSums,
      },
      metadata: {
        ...baseMetadata,
        sheetName: input.sheetName,
        tableHeaders: cleanHeaders,
        rowRange: [start + 1, start + slice.length],
      },
    });
    ordinal += 1;
  }

  return chunks;
}

export function cosineSimilarity(
  a: readonly number[],
  b: readonly number[],
): number {
  if (a.length === 0 || a.length !== b.length) {
    return 0;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i]! * b[i]!;
    normA += a[i]! * a[i]!;
    normB += b[i]! * b[i]!;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export function scoreBm25Lexical(
  query: string,
  document: string,
  opts?: { readonly k1?: number; readonly b?: number; readonly avgDocLength?: number },
): number {
  const k1 = opts?.k1 ?? 1.5;
  const b = opts?.b ?? 0.75;
  const tokenize = (s: string) =>
    s
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 2);
  const terms = [...new Set(tokenize(query))];
  const docTokens = tokenize(document);
  if (terms.length === 0 || docTokens.length === 0) return 0;

  const avgdl = opts?.avgDocLength ?? docTokens.length;
  const freq = new Map<string, number>();
  for (const token of docTokens) {
    freq.set(token, (freq.get(token) ?? 0) + 1);
  }

  let score = 0;
  for (const term of terms) {
    const tf = freq.get(term) ?? 0;
    if (tf === 0) continue;
    const denom = tf + k1 * (1 - b + (b * docTokens.length) / Math.max(1, avgdl));
    score += (tf * (k1 + 1)) / denom;
  }
  return score;
}

export function reciprocalRankFusion(
  rankings: readonly (readonly { readonly id: string }[])[],
  k: number = 60,
): Map<string, number> {
  const fused = new Map<string, number>();
  for (const list of rankings) {
    for (let rank = 0; rank < list.length; rank += 1) {
      const id = list[rank]!.id;
      fused.set(id, (fused.get(id) ?? 0) + 1 / (k + rank + 1));
    }
  }
  return fused;
}

export type ParserChallengeCase = {
  readonly id: string;
  readonly category: "dense_table" | "scan" | "multi_column_pdf";
  readonly expectedTerms: readonly string[];
  readonly extractedText: string;
  readonly latencyMs: number;
  readonly costUsdPer1kPages: number;
};

export type ParserChallengeReport = {
  readonly parserName: string;
  readonly totalCases: number;
  readonly recallScore: number;
  readonly avgLatencyMs: number;
  readonly avgCostUsdPer1kPages: number;
  readonly byCategory: Readonly<Record<string, number>>;
};

/**
 * Evaluates a parser candidate against the internal challenge set of dense
 * tables, scanned pages, and multi-column PDFs before committing to a vendor.
 */
export function evaluateParserChallengeSet(
  parserName: string,
  cases: readonly ParserChallengeCase[],
): ParserChallengeReport {
  if (cases.length === 0) {
    return {
      parserName,
      totalCases: 0,
      recallScore: 0,
      avgLatencyMs: 0,
      avgCostUsdPer1kPages: 0,
      byCategory: {},
    };
  }

  let totalRecall = 0;
  let totalLatency = 0;
  let totalCost = 0;
  const catBuckets: Record<string, { sum: number; count: number }> = {};

  for (const testCase of cases) {
    const lower = testCase.extractedText.toLowerCase();
    const hits = testCase.expectedTerms.filter((term) =>
      lower.includes(term.toLowerCase()),
    ).length;
    const recall =
      testCase.expectedTerms.length === 0
        ? 1
        : hits / testCase.expectedTerms.length;

    totalRecall += recall;
    totalLatency += testCase.latencyMs;
    totalCost += testCase.costUsdPer1kPages;

    const bucket = catBuckets[testCase.category] ?? { sum: 0, count: 0 };
    bucket.sum += recall;
    bucket.count += 1;
    catBuckets[testCase.category] = bucket;
  }

  const byCategory: Record<string, number> = {};
  for (const [cat, bucket] of Object.entries(catBuckets)) {
    byCategory[cat] = Number((bucket.sum / bucket.count).toFixed(4));
  }

  return {
    parserName,
    totalCases: cases.length,
    recallScore: Number((totalRecall / cases.length).toFixed(4)),
    avgLatencyMs: Number((totalLatency / cases.length).toFixed(1)),
    avgCostUsdPer1kPages: Number((totalCost / cases.length).toFixed(2)),
    byCategory,
  };
}
