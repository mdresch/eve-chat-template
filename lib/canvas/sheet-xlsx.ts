"use client";

import { columnIndexToLetters } from "@/lib/canvas/sheet-engine";
import type {
  SheetCanvasContent,
  SheetCellData,
  SheetCellFormat,
  SheetColumnDef,
  SheetTab,
} from "@/lib/canvas/types";

function formatToNumFmt(format?: SheetCellFormat): string | undefined {
  switch (format) {
    case "currency":
      return "€#,##0.00";
    case "percent":
      return "0.0%";
    case "number":
      return "#,##0.##";
    default:
      return undefined;
  }
}

export async function exportWorkbookToXlsxBlob(
  content: SheetCanvasContent,
): Promise<Blob> {
  const ExcelJS = (await import("exceljs")).default;
  const workbook = new ExcelJS.Workbook();

  for (const sheet of content.sheets) {
    const ws = workbook.addWorksheet(sheet.name.slice(0, 31) || "Sheet");

    sheet.columns.forEach((col, idx) => {
      const wsCol = ws.getColumn(idx + 1);
      if (col.width) {
        wsCol.width = Math.max(8, Math.round(col.width / 8));
      }
      const numFmt = formatToNumFmt(col.format);
      if (numFmt) {
        wsCol.numFmt = numFmt;
      }
    });

    for (const [ref, cell] of Object.entries(sheet.cells)) {
      const wsCell = ws.getCell(ref);
      const rawFormula =
        cell.formula?.trim() || (cell.raw.trim().startsWith("=") ? cell.raw.trim() : "");
      if (rawFormula) {
        wsCell.value = { formula: rawFormula.slice(1) };
      } else if (/^-?\d+(?:\.\d+)?$/.test(cell.raw.trim())) {
        wsCell.value = Number(cell.raw.trim());
      } else {
        wsCell.value = cell.raw;
      }

      if (cell.style?.bold || cell.style?.italic) {
        wsCell.font = {
          bold: Boolean(cell.style.bold),
          italic: Boolean(cell.style.italic),
        };
      }
      if (cell.style?.align) {
        wsCell.alignment = { horizontal: cell.style.align };
      }
    }
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}

export async function importXlsxBufferToWorkbook(
  buffer: ArrayBuffer,
): Promise<SheetCanvasContent> {
  const ExcelJS = (await import("exceljs")).default;
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);

  const sheets: SheetTab[] = [];
  workbook.worksheets.forEach((ws, wsIdx) => {
    const cells: Record<string, SheetCellData> = {};
    const maxCols = Math.max(ws.columnCount || 0, 3);
    const columns: SheetColumnDef[] = [];

    for (let c = 1; c <= maxCols; c += 1) {
      const wsCol = ws.getColumn(c);
      columns.push({
        key: columnIndexToLetters(c - 1),
        width: wsCol.width ? Math.round(wsCol.width * 8) : 140,
        format: "text",
      });
    }

    ws.eachRow({ includeEmpty: false }, (row) => {
      row.eachCell({ includeEmpty: false }, (cell) => {
        const ref = cell.address;
        const val = cell.value;
        if (val === null || val === undefined) return;

        if (typeof val === "object" && "formula" in val && val.formula) {
          const formula = val.formula.startsWith("=")
            ? val.formula
            : `=${val.formula}`;
          cells[ref] = { raw: formula, formula };
        } else if (typeof val === "object" && "result" in val && val.result !== undefined) {
          cells[ref] = { raw: String(val.result) };
        } else if (val instanceof Date) {
          cells[ref] = { raw: val.toISOString().slice(0, 10) };
        } else {
          cells[ref] = {
            raw: String(val),
            ...(cell.font?.bold ? { style: { bold: true } } : {}),
          };
        }
      });
    });

    sheets.push({
      id: `sheet-${Date.now()}-${wsIdx + 1}`,
      name: ws.name || `Sheet ${wsIdx + 1}`,
      columns,
      cells,
    });
  });

  if (sheets.length === 0) {
    sheets.push({
      id: `sheet-${Date.now()}`,
      name: "Sheet 1",
      columns: [{ key: "A", width: 150, format: "text" }],
      cells: {},
    });
  }

  return { kind: "sheet", sheets };
}
