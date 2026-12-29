"use client";

export async function exportMarkdownToDocxBlob(
  title: string,
  markdown: string,
): Promise<Blob> {
  const {
    AlignmentType,
    BorderStyle,
    Document,
    HeadingLevel,
    Packer,
    Paragraph,
    Table,
    TableCell,
    TableRow,
    TextRun,
    WidthType,
  } = await import("docx");

  type DocChild = InstanceType<typeof Paragraph> | InstanceType<typeof Table>;
  const children: DocChild[] = [];
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");

  const headingMap = {
    1: HeadingLevel.HEADING_1,
    2: HeadingLevel.HEADING_2,
    3: HeadingLevel.HEADING_3,
    4: HeadingLevel.HEADING_4,
    5: HeadingLevel.HEADING_5,
    6: HeadingLevel.HEADING_6,
  } as const;

  const parseInlineRuns = (text: string): InstanceType<typeof TextRun>[] => {
    const runs: InstanceType<typeof TextRun>[] = [];
    const tokenRegex = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|~~[^~]+~~)/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = tokenRegex.exec(text)) !== null) {
      if (match.index > lastIndex) {
        runs.push(new TextRun(text.slice(lastIndex, match.index)));
      }
      const token = match[0];
      if (token.startsWith("**") && token.endsWith("**")) {
        runs.push(new TextRun({ text: token.slice(2, -2), bold: true }));
      } else if (token.startsWith("~~") && token.endsWith("~~")) {
        runs.push(new TextRun({ text: token.slice(2, -2), strike: true }));
      } else if (token.startsWith("*") && token.endsWith("*")) {
        runs.push(new TextRun({ text: token.slice(1, -1), italics: true }));
      } else if (token.startsWith("`") && token.endsWith("`")) {
        runs.push(
          new TextRun({
            text: token.slice(1, -1),
            font: "Consolas",
          }),
        );
      }
      lastIndex = tokenRegex.lastIndex;
    }

    if (lastIndex < text.length) {
      runs.push(new TextRun(text.slice(lastIndex)));
    }
    return runs.length > 0 ? runs : [new TextRun("")];
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Code block
    if (trimmed.startsWith("```")) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i]!.trim().startsWith("```")) {
        codeLines.push(lines[i]!);
        i += 1;
      }
      if (i < lines.length) i += 1;
      children.push(
        new Paragraph({
          children: [
            new TextRun({
              text: codeLines.join("\n"),
              font: "Consolas",
              size: 18,
            }),
          ],
          shading: { fill: "F4F4F5" },
          spacing: { before: 120, after: 120 },
        }),
      );
      continue;
    }

    // Heading
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1]!.length as 1 | 2 | 3 | 4 | 5 | 6;
      children.push(
        new Paragraph({
          children: parseInlineRuns(headingMatch[2]!),
          heading: headingMap[level],
          spacing: { before: 200, after: 80 },
        }),
      );
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      children.push(
        new Paragraph({
          border: {
            bottom: {
              color: "D4D4D8",
              size: 6,
              style: BorderStyle.SINGLE,
              space: 4,
            },
          },
          spacing: { before: 120, after: 120 },
        }),
      );
      i += 1;
      continue;
    }

    // GFM table
    if (
      trimmed.includes("|") &&
      i + 1 < lines.length &&
      /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?$/.test(lines[i + 1]!.trim())
    ) {
      const splitRow = (rowLine: string) =>
        rowLine
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((cell) => cell.trim());

      const headers = splitRow(line);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i]!.trim().includes("|")) {
        bodyRows.push(splitRow(lines[i]!));
        i += 1;
      }

      const tableRows = [
        new TableRow({
          children: headers.map(
            (h) =>
              new TableCell({
                shading: { fill: "F4F4F5" },
                children: [
                  new Paragraph({
                    children: [new TextRun({ text: h, bold: true })],
                  }),
                ],
              }),
          ),
        }),
        ...bodyRows.map(
          (row) =>
            new TableRow({
              children: headers.map(
                (_, idx) =>
                  new TableCell({
                    children: [
                      new Paragraph({
                        children: parseInlineRuns(row[idx] ?? ""),
                      }),
                    ],
                  }),
              ),
            }),
        ),
      ];

      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: tableRows,
        }),
      );
      continue;
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      const quoteText = trimmed.replace(/^>\s?/, "");
      children.push(
        new Paragraph({
          children: parseInlineRuns(quoteText),
          border: {
            left: {
              color: "A1A1AA",
              size: 12,
              style: BorderStyle.SINGLE,
              space: 8,
            },
          },
          indent: { left: 240 },
          spacing: { before: 80, after: 80 },
        }),
      );
      i += 1;
      continue;
    }

    // Task list
    const taskMatch = trimmed.match(/^[-*]\s+\[([ xX])\]\s+(.*)$/);
    if (taskMatch) {
      const checked = taskMatch[1]!.toLowerCase() === "x";
      children.push(
        new Paragraph({
          children: [
            new TextRun(`${checked ? "☑" : "☐"} `),
            ...parseInlineRuns(taskMatch[2]!),
          ],
          indent: { left: 360 },
          spacing: { before: 40, after: 40 },
        }),
      );
      i += 1;
      continue;
    }

    // Bullet list
    if (/^[-*+]\s+/.test(trimmed)) {
      children.push(
        new Paragraph({
          children: parseInlineRuns(trimmed.replace(/^[-*+]\s+/, "")),
          bullet: { level: 0 },
          spacing: { before: 40, after: 40 },
        }),
      );
      i += 1;
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      children.push(
        new Paragraph({
          children: parseInlineRuns(trimmed),
          indent: { left: 360 },
          spacing: { before: 40, after: 40 },
        }),
      );
      i += 1;
      continue;
    }

    // Regular paragraph
    children.push(
      new Paragraph({
        alignment: AlignmentType.LEFT,
        children: parseInlineRuns(trimmed),
        spacing: { before: 60, after: 80 },
      }),
    );
    i += 1;
  }

  const doc = new Document({
    title,
    sections: [{ children: children.length > 0 ? children : [new Paragraph("")] }],
  });

  return Packer.toBlob(doc);
}
