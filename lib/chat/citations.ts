export const CITATION_FEEDBACK_REASONS = [
  "wrong_source",
  "weak_source",
  "missing_source",
] as const;

export type CitationFeedbackReason = (typeof CITATION_FEEDBACK_REASONS)[number];

export type CitationSourceKind = "attachment" | "artifact" | "folder" | "web";

export type CitationSource = {
  readonly id: string;
  readonly index: number;
  readonly kind: CitationSourceKind;
  readonly title: string;
  readonly excerpt: string;
  readonly surroundingContext?: string;
  readonly artifactId?: string;
  readonly attachmentId?: string;
  readonly versionNumber?: number;
  readonly pageOrRow?: string | number;
  readonly sheetName?: string;
  readonly sectionHeading?: string;
  readonly url?: string;
  readonly date?: string;
  readonly score?: number;
};

export type ToolPartLike = {
  readonly name: string;
  readonly state?: string;
  readonly output?: unknown;
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function asFiniteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function clipText(value: string, maxChars = 600): string {
  const clean = value.trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, maxChars - 1)}…`;
}

function normalizeDedupKey(input: {
  artifactId?: string;
  attachmentId?: string;
  url?: string;
  pageOrRow?: string | number;
  excerpt: string;
}): string {
  const target =
    input.attachmentId ||
    input.artifactId ||
    input.url ||
    "unknown";
  const loc = input.pageOrRow !== undefined ? String(input.pageOrRow) : "";
  const snippet = input.excerpt
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return `${target}::${loc}::${snippet}`;
}

export function extractCitationsFromToolParts(
  parts: readonly ToolPartLike[],
): CitationSource[] {
  const seen = new Set<string>();
  const sources: CitationSource[] = [];

  const pushSource = (
    candidate: Omit<CitationSource, "index">,
  ) => {
    const key = normalizeDedupKey(candidate);
    if (seen.has(key)) return;
    seen.add(key);
    sources.push({
      ...candidate,
      index: sources.length + 1,
    });
  };

  for (const part of parts) {
    if (part.state !== "completed" || !isPlainObject(part.output)) {
      continue;
    }

    if (part.name === "attachment_search" && Array.isArray(part.output.results)) {
      for (const raw of part.output.results) {
        if (!isPlainObject(raw)) continue;
        const meta = isPlainObject(raw.metadata) ? raw.metadata : undefined;
        const attachmentId =
          asNonEmptyString(raw.attachmentId) ??
          asNonEmptyString(raw.attachment_id);
        const artifactId =
          asNonEmptyString(raw.artifactId) ??
          asNonEmptyString(raw.artifact_id);
        const title =
          asNonEmptyString(raw.filename) ??
          asNonEmptyString(meta?.documentTitle) ??
          asNonEmptyString(raw.title) ??
          "Attachment";
        const excerpt =
          asNonEmptyString(raw.excerpt) ??
          asNonEmptyString(raw.content) ??
          "";
        if (!excerpt) continue;

        const pageOrRowRaw =
          raw.pageOrRow ??
          meta?.pageNumber ??
          meta?.slideNumber ??
          meta?.rowRange;
        const pageOrRow =
          typeof pageOrRowRaw === "number" || typeof pageOrRowRaw === "string"
            ? pageOrRowRaw
            : undefined;
        const sheetName =
          asNonEmptyString(raw.sheetName) ?? asNonEmptyString(meta?.sheetName);
        const sectionHeading =
          asNonEmptyString(raw.sectionHeading) ??
          asNonEmptyString(meta?.heading) ??
          (Array.isArray(meta?.parentHeadings) &&
          typeof meta.parentHeadings[meta.parentHeadings.length - 1] === "string"
            ? String(meta.parentHeadings[meta.parentHeadings.length - 1])
            : undefined);
        const versionNumber =
          asFiniteNumber(raw.versionNumber) ??
          asFiniteNumber(meta?.versionNumber);
        const date =
          asNonEmptyString(raw.updatedAt) ??
          asNonEmptyString(meta?.timestamp);
        const score = asFiniteNumber(raw.score);
        const id =
          asNonEmptyString(raw.chunkId) ??
          asNonEmptyString(raw.id) ??
          `${attachmentId ?? artifactId ?? "src"}:${sources.length + 1}`;

        pushSource({
          id,
          kind: attachmentId ? "attachment" : "artifact",
          title,
          excerpt: clipText(excerpt, 600),
          ...(asNonEmptyString(raw.content) && raw.content !== excerpt
            ? { surroundingContext: clipText(String(raw.content), 900) }
            : {}),
          ...(artifactId ? { artifactId } : {}),
          ...(attachmentId ? { attachmentId } : {}),
          ...(versionNumber !== undefined ? { versionNumber } : {}),
          ...(pageOrRow !== undefined ? { pageOrRow } : {}),
          ...(sheetName ? { sheetName } : {}),
          ...(sectionHeading ? { sectionHeading } : {}),
          ...(date ? { date } : {}),
          ...(score !== undefined ? { score } : {}),
        });
      }
      continue;
    }

    if (part.name === "vfs_read") {
      const artifactId = asNonEmptyString(part.output.artifactId);
      const path = asNonEmptyString(part.output.path);
      const title = asNonEmptyString(part.output.title) ?? path ?? "Library file";
      const content =
        typeof part.output.content === "string"
          ? part.output.content
          : isPlainObject(part.output.content) &&
              typeof part.output.content.markdown === "string"
            ? part.output.content.markdown
            : "";
      const excerpt = clipText(content || `Read ${path ?? title}`, 500);
      const versionNumber = asFiniteNumber(part.output.versionNumber);

      pushSource({
        id: artifactId
          ? `vfs:${artifactId}:v${versionNumber ?? 1}`
          : `vfs:${path ?? title}`,
        kind: artifactId ? "artifact" : "folder",
        title,
        excerpt,
        ...(artifactId ? { artifactId } : {}),
        ...(versionNumber !== undefined ? { versionNumber } : {}),
        ...(path ? { sectionHeading: path } : {}),
      });
      continue;
    }

    if (
      part.name === "canvas_read_artifact" ||
      part.name === "canvas_create_artifact" ||
      part.name === "canvas_update_artifact"
    ) {
      const artifactId =
        asNonEmptyString(part.output.artifactId) ??
        asNonEmptyString(part.output.id);
      if (!artifactId) continue;
      const title = asNonEmptyString(part.output.title) ?? "Workspace artifact";
      const versionNumber = asFiniteNumber(part.output.versionNumber);
      const summary = asNonEmptyString(part.output.summary);
      const excerpt = summary ?? `Referenced ${title}${versionNumber ? ` (v${versionNumber})` : ""}.`;

      pushSource({
        id: `canvas:${artifactId}:v${versionNumber ?? 1}`,
        kind: "artifact",
        title,
        excerpt: clipText(excerpt, 500),
        artifactId,
        ...(versionNumber !== undefined ? { versionNumber } : {}),
      });
    }
  }

  return sources;
}

export function parseCitationHref(href: string | undefined): number | null {
  if (!href) return null;
  const match = href.match(/^#eve-cite-(\d+)$/);
  if (!match) return null;
  const index = Number.parseInt(match[1]!, 10);
  return Number.isInteger(index) && index >= 1 ? index : null;
}

/**
 * Rewrites inline `[N]` or `[source:N]` markers in markdown prose into
 * `[N](#eve-cite-N)` links when `N` maps to an extracted citation source.
 * Leaves fenced code blocks, inline code spans, reference link definitions,
 * and existing markdown links untouched.
 */
export function injectInlineCitationLinks(
  markdown: string,
  sources: readonly CitationSource[],
): string {
  if (!markdown || sources.length === 0) {
    return markdown;
  }
  const maxIndex = sources.length;
  const lines = markdown.split("\n");
  let inFence = false;
  let fenceChar = "";

  const rewriteProseSegment = (segment: string): string =>
    segment.replace(
      /\[(?:source:)?(\d{1,3})\](?!\(|:)/g,
      (fullMatch, numStr: string, offset: number, source: string) => {
        // Avoid rewriting markdown link text like `[[1]]` or image syntax `![1]`
        const prevChar = offset > 0 ? source[offset - 1] : "";
        if (prevChar === "!" || prevChar === "[") {
          return fullMatch;
        }
        const num = Number.parseInt(numStr, 10);
        if (!Number.isInteger(num) || num < 1 || num > maxIndex) {
          return fullMatch;
        }
        return `[${num}](#eve-cite-${num})`;
      },
    );

  const rewritten = lines.map((line) => {
    const trimmed = line.trimStart();
    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/);
    if (fenceMatch) {
      const ch = fenceMatch[1]![0]!;
      if (!inFence) {
        inFence = true;
        fenceChar = ch;
      } else if (ch === fenceChar) {
        inFence = false;
        fenceChar = "";
      }
      return line;
    }
    if (inFence) {
      return line;
    }

    // Split by inline code spans so we never touch `[1]` inside backticks.
    const parts = line.split(/(`[^`]*`)/g);
    return parts
      .map((part, i) => (i % 2 === 1 ? part : rewriteProseSegment(part)))
      .join("");
  });

  return rewritten.join("\n");
}
