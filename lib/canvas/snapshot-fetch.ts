import dns from "node:dns/promises";
import {
  detectFrameBlockedHeaders,
  extractHtmlSnapshotExcerpt,
  isBlockedSsrfIp,
  validateBrowserUrl,
} from "./browser-url";

const MAX_SNAPSHOT_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const FETCH_TIMEOUT_MS = 10_000;

export type SafePageSnapshotResult =
  | {
      readonly ok: true;
      readonly url: string;
      readonly title: string;
      readonly excerptMarkdown: string;
      readonly links: readonly { readonly text: string; readonly href: string }[];
      readonly rawHtml: string;
      readonly frameBlocked: boolean;
      readonly capturedAt: string;
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly status: number;
      readonly frameBlocked?: boolean;
    };

async function assertPublicHost(hostname: string): Promise<string | null> {
  if (isBlockedSsrfIp(hostname)) {
    return `Access to host "${hostname}" is blocked.`;
  }

  let records: Array<{ address: string }>;
  try {
    records = await dns.lookup(hostname, { all: true });
  } catch {
    return `Could not resolve hostname "${hostname}".`;
  }

  if (records.length === 0) {
    return `Could not resolve hostname "${hostname}".`;
  }

  for (const record of records) {
    if (isBlockedSsrfIp(record.address)) {
      return `Access to resolved address for "${hostname}" is blocked.`;
    }
  }

  return null;
}

async function readBoundedText(
  response: Response,
  maxBytes: number,
): Promise<string> {
  if (!response.body) {
    return "";
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      if (total + value.byteLength > maxBytes) {
        chunks.push(value.subarray(0, maxBytes - total));
        total = maxBytes;
        await reader.cancel().catch(() => {});
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(combined);
}

/**
 * Fetches an external web page with SSRF protection (DNS validation on every
 * redirect hop, bounded body size, and timeout).
 */
export async function fetchSafePageSnapshot(
  rawUrl: string,
): Promise<SafePageSnapshotResult> {
  const initialCheck = validateBrowserUrl(rawUrl, {
    allowLocalPreview: false,
  });
  if (!initialCheck.ok) {
    return { ok: false, error: initialCheck.error, status: 400 };
  }

  let currentUrl = initialCheck.url;
  let response: Response | null = null;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const parsedUrl = new URL(currentUrl);
    const blockedReason = await assertPublicHost(parsedUrl.hostname);
    if (blockedReason) {
      return { ok: false, error: blockedReason, status: 403 };
    }

    try {
      response = await fetch(currentUrl, {
        headers: {
          Accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.1",
          "User-Agent": "eve-workspace-canvas/1.0",
        },
        redirect: "manual",
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to fetch URL.";
      return { ok: false, error: message, status: 502 };
    }

    if (
      response.status >= 300 &&
      response.status < 400 &&
      response.headers.get("location")
    ) {
      if (hop === MAX_REDIRECTS) {
        return { ok: false, error: "Too many redirects.", status: 502 };
      }
      const location = response.headers.get("location")!;
      let nextUrl: string;
      try {
        nextUrl = new URL(location, currentUrl).toString();
      } catch {
        return { ok: false, error: "Invalid redirect target.", status: 502 };
      }
      const nextCheck = validateBrowserUrl(nextUrl, {
        allowLocalPreview: false,
      });
      if (!nextCheck.ok) {
        return {
          ok: false,
          error: `Redirect blocked: ${nextCheck.error}`,
          status: 403,
        };
      }
      currentUrl = nextCheck.url;
      continue;
    }

    break;
  }

  if (!response) {
    return { ok: false, error: "No response received.", status: 502 };
  }

  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  const frameBlocked = detectFrameBlockedHeaders(response.headers);
  const capturedAt = new Date().toISOString();

  if (!response.ok) {
    return {
      ok: false,
      error: `Target returned HTTP ${response.status}.`,
      status: 502,
      frameBlocked,
    };
  }

  const body = await readBoundedText(response, MAX_SNAPSHOT_BYTES);

  if (contentType.includes("text/plain")) {
    return {
      ok: true,
      url: currentUrl,
      title: currentUrl,
      excerptMarkdown: body.slice(0, 8_000),
      links: [],
      rawHtml: "",
      frameBlocked,
      capturedAt,
    };
  }

  const extracted = extractHtmlSnapshotExcerpt(body, currentUrl);
  return {
    ok: true,
    url: currentUrl,
    title: extracted.title,
    excerptMarkdown: extracted.excerptMarkdown,
    links: extracted.links,
    rawHtml: body,
    frameBlocked,
    capturedAt,
  };
}
