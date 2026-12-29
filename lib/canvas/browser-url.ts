import type { BrowserCanvasContent } from "./types.ts";

export type BrowserUrlValidationResult =
  | { readonly ok: true; readonly url: string }
  | { readonly ok: false; readonly error: string };

const LOCAL_PREVIEW_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const SANDBOX_NO_SAME_ORIGIN =
  "allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox";
const SANDBOX_CROSS_ORIGIN =
  "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox";

export function getExternalIframeSandbox(
  targetUrl: string,
  appOrigin?: string,
): string {
  try {
    const parsed = new URL(targetUrl);
    if (appOrigin && parsed.origin === appOrigin) {
      return SANDBOX_NO_SAME_ORIGIN;
    }
    return SANDBOX_CROSS_ORIGIN;
  } catch {
    return SANDBOX_NO_SAME_ORIGIN;
  }
}

export function isLocalPreviewUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return LOCAL_PREVIEW_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function validateBrowserUrl(
  rawUrl: string,
  options?: { readonly allowLocalPreview?: boolean },
): BrowserUrlValidationResult {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, error: "Enter a URL to open." };
  }

  // Reject dangerous schemes immediately before normalization.
  const schemeMatch = trimmed.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
  if (schemeMatch) {
    const scheme = schemeMatch[1]!.toLowerCase();
    if (scheme !== "http" && scheme !== "https") {
      return {
        ok: false,
        error: `Unsupported URL scheme "${scheme}:". Only https:// (or local http:// preview) is allowed.`,
      };
    }
  }

  const candidate = schemeMatch ? trimmed : `https://${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { ok: false, error: "Enter a valid URL." };
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname) {
    return { ok: false, error: "URL is missing a hostname." };
  }

  if (parsed.protocol === "https:") {
    return { ok: true, url: parsed.toString() };
  }

  if (parsed.protocol === "http:") {
    if (options?.allowLocalPreview && LOCAL_PREVIEW_HOSTS.has(hostname)) {
      return { ok: true, url: parsed.toString() };
    }
    return {
      ok: false,
      error: "Only https:// URLs are allowed (http:// is restricted to localhost previews).",
    };
  }

  return { ok: false, error: "Only https:// URLs are allowed." };
}

function parseIpv4Octets(ip: string): number[] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    octets.push(n);
  }
  return octets;
}

export function isBlockedSsrfIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!ip) return true;

  // Handle IPv4-mapped IPv6 addresses (::ffff:127.0.0.1)
  if (ip.startsWith("::ffff:")) {
    const tail = ip.slice("::ffff:".length);
    const mappedOctets = parseIpv4Octets(tail);
    if (mappedOctets) {
      return isBlockedIpv4Octets(mappedOctets);
    }
    const hexMatch = tail.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hexMatch) {
      const hi = Number.parseInt(hexMatch[1]!, 16);
      const lo = Number.parseInt(hexMatch[2]!, 16);
      return isBlockedIpv4Octets([
        (hi >> 8) & 0xff,
        hi & 0xff,
        (lo >> 8) & 0xff,
        lo & 0xff,
      ]);
    }
    return true;
  }

  const v4 = parseIpv4Octets(ip);
  if (v4) {
    return isBlockedIpv4Octets(v4);
  }

  // IPv6 checks
  if (ip === "::" || ip === "::1" || ip === "0:0:0:0:0:0:0:1" || ip === "0:0:0:0:0:0:0:0") {
    return true;
  }
  if (ip.startsWith("fe80:") || ip.startsWith("fe9") || ip.startsWith("fea") || ip.startsWith("feb")) {
    return true; // link-local fe80::/10
  }
  if (ip.startsWith("fc") || ip.startsWith("fd")) {
    return true; // unique local fc00::/7
  }
  if (ip.startsWith("ff")) {
    return true; // multicast ff00::/8
  }

  return false;
}

function isBlockedIpv4Octets(octets: readonly number[]): boolean {
  const [a = 0, b = 0] = octets;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 127) return true; // loopback 127.0.0.0/8
  if (a === 169 && b === 254) return true; // link-local / cloud metadata 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918 172.16.0.0/12
  if (a === 192 && b === 168) return true; // RFC1918 192.168.0.0/16
  if (a >= 224) return true; // multicast & reserved 224.0.0.0/4+
  return false;
}

export function pushBrowserHistory(
  content: BrowserCanvasContent,
  url: string,
  title?: string,
): BrowserCanvasContent {
  const base = content.history.slice(0, Math.max(0, content.historyIndex + 1));
  const last = base[base.length - 1];
  const nextHistory = last === url ? base : [...base, url];
  return {
    ...content,
    url,
    title: title ?? content.title,
    html: undefined,
    history: nextHistory,
    historyIndex: nextHistory.length - 1,
  };
}

export function navigateBrowserHistory(
  content: BrowserCanvasContent,
  delta: -1 | 1,
): BrowserCanvasContent {
  const nextIndex = content.historyIndex + delta;
  if (nextIndex < 0 || nextIndex >= content.history.length) {
    return content;
  }
  const nextUrl = content.history[nextIndex] ?? content.url;
  return {
    ...content,
    url: nextUrl,
    html: undefined,
    historyIndex: nextIndex,
  };
}

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_m, num: string) => {
      const code = Number(num);
      return Number.isFinite(code) ? String.fromCharCode(code) : "";
    });
}

function collectSnapshotBlocks(
  regionHtml: string,
  maxChars: number,
): { readonly blocks: string[]; readonly length: number } {
  const blocks: string[] = [];
  const blockRegex =
    /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>|<li\b[^>]*>([\s\S]*?)<\/li>|<p\b[^>]*>([\s\S]*?)<\/p>|<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>|<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/gi;
  let match: RegExpExecArray | null;
  let lengthSoFar = 0;

  while ((match = blockRegex.exec(regionHtml)) !== null && lengthSoFar < maxChars) {
    const [, hLevel, hBody, liBody, pBody, bqBody, fcBody] = match;
    const rawText = hBody ?? liBody ?? pBody ?? bqBody ?? fcBody ?? "";
    const text = decodeEntities(
      rawText.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
    );
    if (!text) continue;

    let line: string;
    if (hLevel) {
      line = `${"#".repeat(Number(hLevel))} ${text}`;
    } else if (liBody !== undefined) {
      line = `- ${text}`;
    } else if (bqBody !== undefined) {
      line = `> ${text}`;
    } else {
      line = text;
    }

    if (blocks[blocks.length - 1] === line) {
      continue;
    }

    blocks.push(line);
    lengthSoFar += line.length + 2;
  }

  return { blocks, length: lengthSoFar };
}

export function extractHtmlSnapshotExcerpt(
  html: string,
  sourceUrl: string,
  maxChars = 8_000,
): {
  readonly title: string;
  readonly excerptMarkdown: string;
  readonly links: readonly { readonly text: string; readonly href: string }[];
} {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch
    ? decodeEntities(titleMatch[1]!.replace(/\s+/g, " ").trim())
    : sourceUrl;

  const cleaned = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(
      /<(script|style|noscript|svg|head|template)\b[^>]*>[\s\S]*?<\/\1>/gi,
      " ",
    );

  const withoutChrome = cleaned.replace(
    /<(nav|header|footer)\b[^>]*>[\s\S]*?<\/\1>/gi,
    " ",
  );

  const mainMatch = cleaned.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  const articleMatch = cleaned.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i);
  const primaryRegion = mainMatch?.[1] ?? articleMatch?.[1] ?? "";
  const cleanedPrimary = primaryRegion
    ? primaryRegion.replace(/<(nav|header|footer)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    : "";

  let extracted = cleanedPrimary
    ? collectSnapshotBlocks(cleanedPrimary, maxChars)
    : { blocks: [] as string[], length: 0 };

  if (extracted.length < 120) {
    const bodyResult = collectSnapshotBlocks(withoutChrome, maxChars);
    if (bodyResult.length > extracted.length) {
      extracted = bodyResult;
    }
  }

  if (extracted.blocks.length === 0) {
    extracted = collectSnapshotBlocks(cleaned, maxChars);
  }

  const linkSource = cleanedPrimary || withoutChrome || cleaned;
  const links: { text: string; href: string }[] = [];
  const seenHrefs = new Set<string>();
  const linkRegex = /<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = linkRegex.exec(linkSource)) !== null && links.length < 15) {
    const rawHref = decodeEntities(match[1]!.trim());
    const text = decodeEntities(
      match[2]!.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
    );
    if (!text || !rawHref) continue;
    try {
      const resolved = new URL(rawHref, sourceUrl);
      if (resolved.protocol !== "https:") continue;
      const href = resolved.toString();
      if (seenHrefs.has(href)) continue;
      seenHrefs.add(href);
      links.push({ text: text.slice(0, 80), href });
    } catch {
      continue;
    }
  }

  let excerptMarkdown = extracted.blocks.join("\n\n");
  if (excerptMarkdown.length > maxChars) {
    excerptMarkdown = `${excerptMarkdown.slice(0, maxChars)}\n\n…`;
  }

  return { title, excerptMarkdown, links };
}

export function detectFrameBlockedHeaders(headers: {
  get(name: string): string | null;
}): boolean {
  const xfo = headers.get("x-frame-options")?.toLowerCase() ?? "";
  if (
    xfo.includes("deny") ||
    xfo.includes("sameorigin") ||
    xfo.includes("allow-from")
  ) {
    return true;
  }
  const csp = headers.get("content-security-policy")?.toLowerCase() ?? "";
  const match = csp.match(/frame-ancestors\s+([^;]+)/);
  if (match) {
    const tokens = match[1]!.trim().split(/\s+/).filter(Boolean);
    if (tokens.includes("*") || tokens.includes("https:")) {
      return false;
    }
    if (tokens.length > 0) {
      return true;
    }
  }
  return false;
}
