export type DocumentHeading = {
  readonly level: number;
  readonly text: string;
  readonly index: number;
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function unescapeHtml(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

function isSafeMarkdownHref(rawHref: string): boolean {
  const trimmed = rawHref.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return true;
  if (trimmed.startsWith("#")) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function formatInlineMarkdownToHtml(text: string): string {
  const codeSpans: string[] = [];
  let output = text.replace(/`([^`]+)`/g, (_match, code: string) => {
    const token = `\u0000CODE_${codeSpans.length}\u0000`;
    codeSpans.push(`<code>${escapeHtml(code)}</code>`);
    return token;
  });

  output = escapeHtml(output);

  // Links [text](href)
  output = output.replace(
    /\[([^\]]+)\]\(([^)\s]+)\)/g,
    (_match, label: string, rawHref: string) => {
      const href = unescapeHtml(rawHref);
      if (!isSafeMarkdownHref(href)) {
        return label;
      }
      return `<a href="${escapeHtml(href)}">${label}</a>`;
    },
  );

  // Bold, italic, strikethrough
  output = output.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  output = output.replace(/__([^_]+)__/g, "<strong>$1</strong>");
  output = output.replace(/~~([^~]+)~~/g, "<s>$1</s>");
  output = output.replace(/(^|[^\*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  output = output.replace(/(^|[^_])_([^_\n]+)_/g, "$1<em>$2</em>");

  output = output.replace(/\u0000CODE_(\d+)\u0000/g, (_match, idx: string) => {
    return codeSpans[Number(idx)] ?? "";
  });

  return output;
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("|") && !trimmed.includes("-")) return false;
  return /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?$/.test(trimmed);
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => cell.trim());
}

export function markdownToDocumentHtml(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    const fenceMatch = trimmed.match(/^```([\w-]*)$/);
    if (fenceMatch) {
      const lang = fenceMatch[1] ?? "";
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i]!.trim().startsWith("```")) {
        codeLines.push(lines[i]!);
        i += 1;
      }
      if (i < lines.length) i += 1;
      const langAttr = lang ? ` class="language-${escapeHtml(lang)}"` : "";
      blocks.push(`<pre><code${langAttr}>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
      continue;
    }

    // Heading
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1]!.length;
      const text = headingMatch[2]!.replace(/\s+#+$/, "");
      blocks.push(`<h${level}>${formatInlineMarkdownToHtml(text)}</h${level}>`);
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push("<hr>");
      i += 1;
      continue;
    }

    // GFM Table
    if (
      trimmed.includes("|") &&
      i + 1 < lines.length &&
      isTableSeparatorLine(lines[i + 1]!)
    ) {
      const headers = splitTableRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i]!.trim().includes("|")) {
        rows.push(splitTableRow(lines[i]!));
        i += 1;
      }
      const headerHtml = `<tr>${headers.map((h) => `<th><p>${formatInlineMarkdownToHtml(h)}</p></th>`).join("")}</tr>`;
      const bodyHtml = rows
        .map(
          (row) =>
            `<tr>${headers.map((_, colIdx) => `<td><p>${formatInlineMarkdownToHtml(row[colIdx] ?? "")}</p></td>`).join("")}</tr>`,
        )
        .join("");
      blocks.push(`<table><tbody>${headerHtml}${bodyHtml}</tbody></table>`);
      continue;
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i]!.trim().startsWith(">")) {
        quoteLines.push(lines[i]!.trim().replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push(`<blockquote><p>${formatInlineMarkdownToHtml(quoteLines.join(" "))}</p></blockquote>`);
      continue;
    }

    // Task list
    if (/^[-*]\s+\[[ xX]\]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+\[[ xX]\]\s+/.test(lines[i]!.trim())) {
        const m = lines[i]!.trim().match(/^[-*]\s+\[([ xX])\]\s+(.*)$/)!;
        const checked = m[1]!.toLowerCase() === "x";
        items.push(
          `<li data-type="taskItem" data-checked="${checked ? "true" : "false"}"><p>${formatInlineMarkdownToHtml(m[2]!)}</p></li>`,
        );
        i += 1;
      }
      blocks.push(`<ul data-type="taskList">${items.join("")}</ul>`);
      continue;
    }

    // Bullet list
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (
        i < lines.length &&
        /^[-*+]\s+/.test(lines[i]!.trim()) &&
        !/^[-*]\s+\[[ xX]\]\s+/.test(lines[i]!.trim())
      ) {
        const itemText = lines[i]!.trim().replace(/^[-*+]\s+/, "");
        items.push(`<li><p>${formatInlineMarkdownToHtml(itemText)}</p></li>`);
        i += 1;
      }
      blocks.push(`<ul>${items.join("")}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i]!.trim())) {
        const itemText = lines[i]!.trim().replace(/^\d+\.\s+/, "");
        items.push(`<li><p>${formatInlineMarkdownToHtml(itemText)}</p></li>`);
        i += 1;
      }
      blocks.push(`<ol>${items.join("")}</ol>`);
      continue;
    }

    // Paragraph
    const paraLines: string[] = [trimmed];
    i += 1;
    while (i < lines.length) {
      const next = lines[i]!.trim();
      if (
        !next ||
        next.startsWith("```") ||
        /^#{1,6}\s+/.test(next) ||
        next.startsWith(">") ||
        /^[-*+]\s+/.test(next) ||
        /^\d+\.\s+/.test(next) ||
        /^(?:-{3,}|\*{3,}|_{3,})$/.test(next) ||
        (next.includes("|") && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1]!))
      ) {
        break;
      }
      paraLines.push(next);
      i += 1;
    }
    blocks.push(`<p>${formatInlineMarkdownToHtml(paraLines.join(" "))}</p>`);
  }

  return blocks.length > 0 ? blocks.join("\n") : "<p></p>";
}

function inlineHtmlToMarkdown(html: string): string {
  let s = html;
  // Line breaks
  s = s.replace(/<br\s*\/?>/gi, "\n");
  // Inline code (protect before other replacements)
  const codes: string[] = [];
  s = s.replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, (_m, inner: string) => {
    const token = `\u0000IC_${codes.length}\u0000`;
    codes.push(`\`${unescapeHtml(inner)}\``);
    return token;
  });
  // Links
  s = s.replace(
    /<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi,
    (_m, href: string, label: string) => {
      const cleanHref = unescapeHtml(href);
      const cleanLabel = stripTags(label);
      if (!isSafeMarkdownHref(cleanHref)) return cleanLabel;
      return `[${cleanLabel}](${cleanHref})`;
    },
  );
  // Emphasis marks
  s = s.replace(/<(?:strong|b)>([\s\S]*?)<\/(?:strong|b)>/gi, "**$1**");
  s = s.replace(/<(?:em|i)>([\s\S]*?)<\/(?:em|i)>/gi, "*$1*");
  s = s.replace(/<(?:s|del|strike)>([\s\S]*?)<\/(?:s|del|strike)>/gi, "~~$1~~");
  // Strip remaining inline tags
  s = stripTags(s);
  s = unescapeHtml(s);
  s = s.replace(/\u0000IC_(\d+)\u0000/g, (_m, idx: string) => codes[Number(idx)] ?? "");
  return s.trim();
}

function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, "");
}

function extractTagBlocks(html: string, tagName: string): string[] {
  const regex = new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)<\\/${tagName}>`, "gi");
  const results: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(html)) !== null) {
    results.push(match[1] ?? "");
  }
  return results;
}

export function htmlToDocumentMarkdown(html: string): string {
  const blockRegex =
    /<pre\b[^>]*><code(?:\s+class="language-([^"]*)")?[^>]*>([\s\S]*?)<\/code><\/pre>|<h([1-6])\b[^>]*>([\s\S]*?)<\/h\3>|<hr\s*\/?>|<table\b[^>]*>([\s\S]*?)<\/table>|<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>|<ul\b[^>]*data-type="taskList"[^>]*>([\s\S]*?)<\/ul>|<ul\b[^>]*>([\s\S]*?)<\/ul>|<ol\b[^>]*>([\s\S]*?)<\/ol>|<p\b[^>]*>([\s\S]*?)<\/p>/gi;

  const blocks: string[] = [];
  let match: RegExpExecArray | null;

  while ((match = blockRegex.exec(html)) !== null) {
    const [full, codeLang, codeBody, hLevel, hBody, tableBody, quoteBody, taskListBody, ulBody, olBody, pBody] = match;

    if (codeBody !== undefined) {
      const lang = codeLang ? unescapeHtml(codeLang) : "";
      blocks.push(`\`\`\`${lang}\n${unescapeHtml(codeBody)}\n\`\`\``);
    } else if (hLevel !== undefined && hBody !== undefined) {
      const text = inlineHtmlToMarkdown(hBody);
      if (text) {
        blocks.push(`${"#".repeat(Number(hLevel))} ${text}`);
      }
    } else if (/^<hr/i.test(full)) {
      blocks.push("---");
    } else if (tableBody !== undefined) {
      const rawRows = extractTagBlocks(tableBody, "tr");
      const parsedRows = rawRows.map((rowHtml) => {
        const cellMatches = [...rowHtml.matchAll(/<(?:th|td)\b[^>]*>([\s\S]*?)<\/(?:th|td)>/gi)];
        return cellMatches.map((c) => inlineHtmlToMarkdown(c[1] ?? "").replace(/\|/g, "\\|"));
      });
      if (parsedRows.length > 0) {
        const header = parsedRows[0]!;
        const sep = header.map(() => "---");
        const lines = [
          `| ${header.join(" | ")} |`,
          `| ${sep.join(" | ")} |`,
          ...parsedRows.slice(1).map((row) => `| ${header.map((_, idx) => row[idx] ?? "").join(" | ")} |`),
        ];
        blocks.push(lines.join("\n"));
      }
    } else if (quoteBody !== undefined) {
      const inner = inlineHtmlToMarkdown(quoteBody.replace(/<\/p>\s*<p[^>]*>/gi, "\n"));
      const quoted = inner
        .split("\n")
        .map((line) => `> ${line}`)
        .join("\n");
      if (quoted.trim()) {
        blocks.push(quoted);
      }
    } else if (taskListBody !== undefined) {
      const itemRegex = /<li\b([^>]*)>([\s\S]*?)<\/li>/gi;
      const lines: string[] = [];
      let itemMatch: RegExpExecArray | null;
      while ((itemMatch = itemRegex.exec(taskListBody)) !== null) {
        const attrs = itemMatch[1] ?? "";
        const checked = /data-checked="true"/i.test(attrs);
        const text = inlineHtmlToMarkdown(itemMatch[2] ?? "");
        lines.push(`- [${checked ? "x" : " "}] ${text}`);
      }
      if (lines.length > 0) {
        blocks.push(lines.join("\n"));
      }
    } else if (ulBody !== undefined) {
      const items = extractTagBlocks(ulBody, "li").map(
        (li) => `- ${inlineHtmlToMarkdown(li)}`,
      );
      if (items.length > 0) {
        blocks.push(items.join("\n"));
      }
    } else if (olBody !== undefined) {
      const items = extractTagBlocks(olBody, "li").map(
        (li, idx) => `${idx + 1}. ${inlineHtmlToMarkdown(li)}`,
      );
      if (items.length > 0) {
        blocks.push(items.join("\n"));
      }
    } else if (pBody !== undefined) {
      const text = inlineHtmlToMarkdown(pBody);
      if (text) {
        blocks.push(text);
      }
    }
  }

  return blocks.join("\n\n");
}

export function extractDocumentHeadings(markdown: string): DocumentHeading[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const headings: DocumentHeading[] = [];
  let inFence = false;

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i]!.trim();
    if (trimmed.startsWith("```")) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (match) {
      headings.push({
        level: match[1]!.length,
        text: match[2]!.replace(/\s+#+$/, "").trim(),
        index: i,
      });
    }
  }

  return headings;
}

export function countDocumentWords(markdown: string): {
  readonly words: number;
  readonly characters: number;
} {
  const plain = markdown
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/```[\w-]*/g, " "))
    .replace(/[#>*_~`|\[\]()]/g, " ")
    .trim();
  const words = plain ? plain.split(/\s+/).filter(Boolean).length : 0;
  return { words, characters: markdown.length };
}

export function deriveDocumentTitleFromMarkdown(
  markdown: string,
  fallback = "Untitled Document",
): string {
  const headings = extractDocumentHeadings(markdown);
  if (headings[0]?.text) {
    return headings[0].text.slice(0, 80);
  }
  const firstLine = markdown
    .split(/\r?\n/)
    .map((line) => line.replace(/^[#>*\-\s]+/, "").trim())
    .find(Boolean);
  if (!firstLine) {
    return fallback;
  }
  return firstLine.length > 60 ? `${firstLine.slice(0, 57)}…` : firstLine;
}
