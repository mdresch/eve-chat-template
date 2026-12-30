"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  AlignCenterIcon,
  AlignLeftIcon,
  AlignRightIcon,
  BoldIcon,
  DownloadIcon,
  PlusIcon,
  SparklesIcon,
  UploadIcon,
  XIcon,
} from "lucide-react";
import type { CanvasEditorProps } from "@/components/canvas/registry";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  applySheetPatches,
  columnIndexToLetters,
  evaluateWorkbook,
  expandRange,
  formatCellDisplayValue,
  formatCellRef,
  formatRangeRef,
  parseCellRef,
  parseCsvToSheet,
  parseDelimitedText,
  sheetToCsv,
  summarizeSheetSelection,
  type CellCoord,
} from "@/lib/canvas/sheet-engine";
import {
  exportWorkbookToXlsxBlob,
  importXlsxBufferToWorkbook,
} from "@/lib/canvas/sheet-xlsx";
import { getCanvasStarterTemplatesByKind } from "@/lib/canvas/starter-templates";
import type {
  SheetCanvasContent,
  SheetCellData,
  SheetCellFormat,
} from "@/lib/canvas/types";
import { cn } from "@/lib/utils";

const MIN_ROWS = 20;
const MIN_COLS = 8;
const DEFAULT_COL_WIDTH = 132;

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function toSafeFilename(title: string, ext: string): string {
  const base = title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${base || "workbook"}.${ext}`;
}

export default function SheetEditor({
  activeVersion,
  artifact,
  onAskEve,
  onChangeContent,
  onSelectionChange,
}: CanvasEditorProps) {
  const content = activeVersion.content as SheetCanvasContent;
  const [activeSheetId, setActiveSheetId] = useState(
    content.sheets[0]?.id ?? "",
  );
  const [extraRows, setExtraRows] = useState(0);
  const [extraCols, setExtraCols] = useState(0);

  const [anchor, setAnchor] = useState<CellCoord>({ col: 0, row: 0 });
  const [focus, setFocus] = useState<CellCoord>({ col: 0, row: 0 });
  const [editingRef, setEditingRef] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");
  const [renamingSheetId, setRenamingSheetId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const isSelectingRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const editInputRef = useRef<HTMLInputElement>(null);

  const activeSheet = useMemo(
    () =>
      content.sheets.find((s) => s.id === activeSheetId) ??
      content.sheets[0] ??
      null,
    [activeSheetId, content.sheets],
  );

  useEffect(() => {
    if (activeSheet && activeSheet.id !== activeSheetId) {
      setActiveSheetId(activeSheet.id);
    }
  }, [activeSheet, activeSheetId]);

  const evaluation = useMemo(() => evaluateWorkbook(content), [content]);
  const activeEval = activeSheet ? evaluation[activeSheet.id] : undefined;

  const { rowCount, colCount } = useMemo(() => {
    let maxRow = MIN_ROWS;
    let maxCol = Math.max(MIN_COLS, activeSheet?.columns.length ?? 0);
    if (activeSheet) {
      for (const ref of Object.keys(activeSheet.cells)) {
        const coord = parseCellRef(ref);
        if (!coord) continue;
        if (coord.row + 4 > maxRow) maxRow = coord.row + 4;
        if (coord.col + 2 > maxCol) maxCol = coord.col + 2;
      }
    }
    return {
      rowCount: maxRow + extraRows,
      colCount: maxCol + extraCols,
    };
  }, [activeSheet, extraCols, extraRows]);

  const activeRef = formatCellRef(anchor.col, anchor.row);
  const selectionRange = formatRangeRef(anchor, focus);
  const selectedRefs = useMemo(
    () => new Set(expandRange(selectionRange, 2_000)),
    [selectionRange],
  );

  const activeCell = activeSheet?.cells[activeRef];
  const activeColKey = columnIndexToLetters(anchor.col);
  const activeColDef = activeSheet?.columns.find((c) => c.key === activeColKey);

  useEffect(() => {
    if (!activeSheet) {
      onSelectionChange?.(undefined);
      return;
    }
    onSelectionChange?.({
      range: selectionRange,
      summary: `${activeSheet.name}!${selectionRange}`,
      text: summarizeSheetSelection(activeSheet, selectionRange, activeEval),
    });
  }, [activeEval, activeSheet, onSelectionChange, selectionRange]);

  useEffect(() => {
    if (editingRef) {
      window.requestAnimationFrame(() => editInputRef.current?.focus());
    }
  }, [editingRef]);

  const commitCellValue = useCallback(
    (ref: string, rawValue: string) => {
      if (!activeSheet) return;
      const existing = activeSheet.cells[ref];
      const nextCell: SheetCellData | null =
        rawValue.length === 0
          ? null
          : {
              ...(existing?.style ? { style: existing.style } : {}),
              raw: rawValue,
              ...(rawValue.trim().startsWith("=")
                ? { formula: rawValue.trim() }
                : {}),
            };
      onChangeContent(
        applySheetPatches(content, [
          { op: "setCells", sheetId: activeSheet.id, cells: { [ref]: nextCell } },
        ]),
      );
    },
    [activeSheet, content, onChangeContent],
  );

  const startEditing = useCallback(
    (coord: CellCoord, initialValue?: string) => {
      if (!activeSheet) return;
      const ref = formatCellRef(coord.col, coord.row);
      const cell = activeSheet.cells[ref];
      setAnchor(coord);
      setFocus(coord);
      setEditingRef(ref);
      setEditValue(initialValue ?? cell?.formula ?? cell?.raw ?? "");
    },
    [activeSheet],
  );

  const applyStyleToSelection = useCallback(
    (patch: Partial<NonNullable<SheetCellData["style"]>>) => {
      if (!activeSheet) return;
      const cellsPatch: Record<string, SheetCellData> = {};
      for (const ref of selectedRefs) {
        const existing = activeSheet.cells[ref] ?? { raw: "" };
        cellsPatch[ref] = {
          ...existing,
          style: { ...existing.style, ...patch },
        };
      }
      onChangeContent(
        applySheetPatches(content, [
          { op: "setCells", sheetId: activeSheet.id, cells: cellsPatch },
        ]),
      );
    },
    [activeSheet, content, onChangeContent, selectedRefs],
  );

  const handleFormatChange = (format: SheetCellFormat) => {
    if (!activeSheet) return;
    onChangeContent(
      applySheetPatches(content, [
        {
          op: "setColumnFormat",
          sheetId: activeSheet.id,
          colKey: activeColKey,
          format,
        },
      ]),
    );
  };

  const handleColumnResizeStart = (
    event: ReactPointerEvent<HTMLDivElement>,
    colKey: string,
    currentWidth: number,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    if (!activeSheet) return;
    const startX = event.clientX;

    const onMove = (moveEvent: PointerEvent) => {
      const nextWidth = Math.max(
        60,
        Math.min(500, currentWidth + (moveEvent.clientX - startX)),
      );
      onChangeContent(
        applySheetPatches(content, [
          {
            op: "setColumnFormat",
            sheetId: activeSheet.id,
            colKey,
            width: nextWidth,
          },
        ]),
      );
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const handleGridKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (editingRef) return;

    const move = (dCol: number, dRow: number, extend: boolean) => {
      event.preventDefault();
      const base = extend ? focus : anchor;
      const next: CellCoord = {
        col: Math.max(0, Math.min(colCount - 1, base.col + dCol)),
        row: Math.max(0, Math.min(rowCount - 1, base.row + dRow)),
      };
      if (extend) {
        setFocus(next);
      } else {
        setAnchor(next);
        setFocus(next);
      }
    };

    if (event.key === "ArrowUp") move(0, -1, event.shiftKey);
    else if (event.key === "ArrowDown") move(0, 1, event.shiftKey);
    else if (event.key === "ArrowLeft") move(-1, 0, event.shiftKey);
    else if (event.key === "ArrowRight") move(1, 0, event.shiftKey);
    else if (event.key === "Tab") move(event.shiftKey ? -1 : 1, 0, false);
    else if (event.key === "Enter") {
      event.preventDefault();
      startEditing(anchor);
    } else if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      if (!activeSheet) return;
      const clears: Record<string, null> = {};
      for (const ref of selectedRefs) {
        if (activeSheet.cells[ref]) clears[ref] = null;
      }
      if (Object.keys(clears).length > 0) {
        onChangeContent(
          applySheetPatches(content, [
            { op: "setCells", sheetId: activeSheet.id, cells: clears },
          ]),
        );
      }
    } else if (
      event.key.length === 1 &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      event.preventDefault();
      startEditing(anchor, event.key);
    }
  };

  const handlePaste = (event: ClipboardEvent<HTMLDivElement>) => {
    if (editingRef || !activeSheet) return;
    const text = event.clipboardData.getData("text/plain");
    if (!text) return;
    event.preventDefault();

    const delimiter = text.includes("\t") ? "\t" : ",";
    const rows = parseDelimitedText(text, delimiter);
    const cellsPatch: Record<string, SheetCellData> = {};
    for (let r = 0; r < rows.length; r += 1) {
      const row = rows[r]!;
      for (let c = 0; c < row.length; c += 1) {
        const ref = formatCellRef(anchor.col + c, anchor.row + r);
        const val = row[c] ?? "";
        cellsPatch[ref] = val.trim().startsWith("=")
          ? { raw: val, formula: val.trim() }
          : { raw: val };
      }
    }
    onChangeContent(
      applySheetPatches(content, [
        { op: "setCells", sheetId: activeSheet.id, cells: cellsPatch },
      ]),
    );
  };

  const handleImportFile = async (file: File) => {
    if (file.name.toLowerCase().endsWith(".xlsx")) {
      const buffer = await file.arrayBuffer();
      const imported = await importXlsxBufferToWorkbook(buffer);
      onChangeContent(imported, `Imported ${file.name}`);
      setActiveSheetId(imported.sheets[0]?.id ?? "");
    } else {
      const text = await file.text();
      const importedSheet = parseCsvToSheet(
        text,
        file.name.replace(/\.csv$/i, "") || "Imported",
      );
      onChangeContent(
        applySheetPatches(content, [
          {
            op: "addSheet",
            id: importedSheet.id,
            name: importedSheet.name,
            columns: importedSheet.columns,
            cells: importedSheet.cells,
          },
        ]),
        `Imported ${file.name}`,
      );
      setActiveSheetId(importedSheet.id);
    }
  };

  const handleExportCsv = () => {
    if (!activeSheet) return;
    const csv = sheetToCsv(activeSheet, activeEval);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    downloadBlob(
      blob,
      toSafeFilename(`${artifact.title}-${activeSheet.name}`, "csv"),
    );
  };

  const handleExportXlsx = async () => {
    const blob = await exportWorkbookToXlsxBlob(content);
    downloadBlob(blob, toSafeFilename(artifact.title, "xlsx"));
  };

  if (!activeSheet) {
    return (
      <div className="flex flex-1 items-center justify-center p-6 text-xs text-muted-foreground">
        Workbook has no sheets.
      </div>
    );
  }

  const colWidthMap = new Map(
    activeSheet.columns.map((c) => [c.key, c.width ?? DEFAULT_COL_WIDTH]),
  );
  const colFormatMap = new Map(
    activeSheet.columns.map((c) => [c.key, c.format ?? "text"]),
  );

  return (
    <div
      className="flex min-h-0 flex-1 flex-col outline-none"
      onKeyDown={handleGridKeyDown}
      onPaste={handlePaste}
      onPointerUp={() => {
        isSelectingRef.current = false;
      }}
      tabIndex={0}
    >
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-border/70 bg-muted/20 px-2.5 py-1.5">
        <div className="flex flex-wrap items-center gap-1">
          <Button
            aria-label="Toggle bold"
            className="size-7"
            onClick={() =>
              applyStyleToSelection({ bold: !activeCell?.style?.bold })
            }
            size="icon-xs"
            type="button"
            variant={activeCell?.style?.bold ? "secondary" : "ghost"}
          >
            <BoldIcon className="size-3.5" />
          </Button>
          <Button
            aria-label="Align left"
            className="size-7"
            onClick={() => applyStyleToSelection({ align: "left" })}
            size="icon-xs"
            type="button"
            variant={activeCell?.style?.align === "left" ? "secondary" : "ghost"}
          >
            <AlignLeftIcon className="size-3.5" />
          </Button>
          <Button
            aria-label="Align center"
            className="size-7"
            onClick={() => applyStyleToSelection({ align: "center" })}
            size="icon-xs"
            type="button"
            variant={
              activeCell?.style?.align === "center" ? "secondary" : "ghost"
            }
          >
            <AlignCenterIcon className="size-3.5" />
          </Button>
          <Button
            aria-label="Align right"
            className="size-7"
            onClick={() => applyStyleToSelection({ align: "right" })}
            size="icon-xs"
            type="button"
            variant={activeCell?.style?.align === "right" ? "secondary" : "ghost"}
          >
            <AlignRightIcon className="size-3.5" />
          </Button>
          <span className="mx-1 h-4 w-px bg-border/80" />
          <Select
            onValueChange={(val) => handleFormatChange(val as SheetCellFormat)}
            value={activeColDef?.format ?? "text"}
          >
            <SelectTrigger className="h-7 w-28 text-[11px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="text">Text</SelectItem>
              <SelectItem value="number">Number</SelectItem>
              <SelectItem value="currency">Currency (€)</SelectItem>
              <SelectItem value="percent">Percent (%)</SelectItem>
              <SelectItem value="date">Date</SelectItem>
            </SelectContent>
          </Select>
          <Button
            onClick={() => setExtraRows((n) => n + 10)}
            size="xs"
            type="button"
            variant="ghost"
          >
            +10 rows
          </Button>
          <Button
            onClick={() => setExtraCols((n) => n + 2)}
            size="xs"
            type="button"
            variant="ghost"
          >
            +2 cols
          </Button>
        </div>

        <div className="flex items-center gap-1">
          {onAskEve ? (
            <Button
              onClick={() =>
                onAskEve(
                  `Analyze or update ${activeSheet.name}!${selectionRange} in "${artifact.title}": `,
                )
              }
              size="xs"
              type="button"
              variant="ghost"
            >
              <SparklesIcon className="size-3" />
              Ask eve
            </Button>
          ) : null}
          <input
            accept=".csv,.xlsx"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) {
                void handleImportFile(file);
                event.target.value = "";
              }
            }}
            ref={fileInputRef}
            type="file"
          />
          <Button
            onClick={() => fileInputRef.current?.click()}
            size="xs"
            type="button"
            variant="outline"
          >
            <UploadIcon className="size-3" />
            Import
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="xs" type="button" variant="outline">
                Templates
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              {getCanvasStarterTemplatesByKind("sheet").map((tpl) => (
                <DropdownMenuItem
                  key={tpl.id}
                  onSelect={() => {
                    const next = tpl.createContent() as SheetCanvasContent;
                    onChangeContent(next, `Loaded ${tpl.label} template`);
                    setActiveSheetId(next.sheets[0]?.id ?? "");
                    setAnchor({ col: 0, row: 0 });
                    setFocus({ col: 0, row: 0 });
                  }}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium">{tpl.label}</div>
                    <div className="line-clamp-2 text-[11px] text-muted-foreground">
                      {tpl.description}
                    </div>
                  </div>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="xs" type="button" variant="outline">
                <DownloadIcon className="size-3" />
                Export
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-36">
              <DropdownMenuItem onSelect={handleExportCsv}>
                Download .csv
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void handleExportXlsx()}>
                Download .xlsx
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Formula bar */}
      <div className="flex shrink-0 items-center gap-2 border-b border-border/70 bg-background px-2.5 py-1">
        <span className="min-w-14 shrink-0 rounded bg-muted px-2 py-0.5 text-center font-mono text-[11px] font-medium text-foreground">
          {selectionRange}
        </span>
        <span className="font-mono text-xs italic text-muted-foreground">
          fx
        </span>
        <Input
          aria-label="Formula bar"
          className="h-7 flex-1 border-transparent bg-transparent px-1.5 font-mono text-xs shadow-none focus-visible:border-border focus-visible:bg-muted/20"
          onChange={(event) => {
            const val = event.target.value;
            commitCellValue(activeRef, val);
          }}
          placeholder="Enter value or formula (e.g. =SUM(B2:B5))"
          value={
            editingRef === activeRef
              ? editValue
              : (activeCell?.formula ?? activeCell?.raw ?? "")
          }
        />
        {onAskEve && selectionRange.includes(":") ? (
          <Button
            className="h-6 shrink-0 gap-1 text-[11px]"
            onClick={() =>
              onAskEve(
                `Analyze or update ${activeSheet.name}!${selectionRange} in "${artifact.title}": `,
              )
            }
            size="xs"
            type="button"
            variant="secondary"
          >
            <SparklesIcon className="size-3" />
            Ask eve ({selectionRange})
          </Button>
        ) : null}
      </div>

      {/* Spreadsheet Grid */}
      <div className="min-h-0 flex-1 overflow-auto bg-background">
        <table className="w-max border-collapse select-none text-xs">
          <thead>
            <tr>
              <th className="sticky top-0 left-0 z-20 h-7 w-10 border-r border-b border-border bg-muted/80" />
              {Array.from({ length: colCount }, (_, c) => {
                const colKey = columnIndexToLetters(c);
                const width = colWidthMap.get(colKey) ?? DEFAULT_COL_WIDTH;
                return (
                  <th
                    className="sticky top-0 z-10 h-7 border-r border-b border-border bg-muted/70 px-2 text-center font-mono text-[11px] font-medium text-muted-foreground"
                    key={colKey}
                    style={{ width, minWidth: width, maxWidth: width }}
                  >
                    <div className="relative flex items-center justify-center">
                      <span>{colKey}</span>
                      <div
                        className="absolute -right-2 h-5 w-2 cursor-col-resize hover:bg-foreground/20"
                        onPointerDown={(e) =>
                          handleColumnResizeStart(e, colKey, width)
                        }
                      />
                    </div>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: rowCount }, (_, r) => (
              <tr key={r}>
                <td className="sticky left-0 z-10 h-7 w-10 border-r border-b border-border bg-muted/50 text-center font-mono text-[10px] text-muted-foreground">
                  {r + 1}
                </td>
                {Array.from({ length: colCount }, (_, c) => {
                  const colKey = columnIndexToLetters(c);
                  const ref = formatCellRef(c, r);
                  const cell = activeSheet.cells[ref];
                  const ev = activeEval?.[ref];
                  const colFormat = colFormatMap.get(colKey);
                  const isAnchor = r === anchor.row && c === anchor.col;
                  const isSelected = selectedRefs.has(ref);
                  const isEditing = editingRef === ref;
                  const display = cell
                    ? formatCellDisplayValue(ev, cell.raw, colFormat)
                    : "";
                  const alignClass =
                    cell?.style?.align === "center"
                      ? "text-center"
                      : cell?.style?.align === "right" ||
                          (!cell?.style?.align &&
                            (colFormat === "number" ||
                              colFormat === "currency" ||
                              colFormat === "percent" ||
                              typeof ev?.value === "number"))
                        ? "text-right"
                        : "text-left";

                  return (
                    <td
                      className={cn(
                        "h-7 max-w-0 overflow-hidden border-r border-b border-border/70 px-2 whitespace-nowrap",
                        isSelected && "bg-foreground/[0.06]",
                        isAnchor && "ring-2 ring-inset ring-foreground/60",
                        ev?.error && "text-destructive",
                        cell?.style?.bold && "font-semibold",
                        alignClass,
                      )}
                      key={ref}
                      onDoubleClick={() => startEditing({ col: c, row: r })}
                      onPointerDown={(e) => {
                        if (editingRef && editingRef !== ref) {
                          commitCellValue(editingRef, editValue);
                          setEditingRef(null);
                        }
                        if (e.shiftKey) {
                          setFocus({ col: c, row: r });
                        } else {
                          setAnchor({ col: c, row: r });
                          setFocus({ col: c, row: r });
                          isSelectingRef.current = true;
                        }
                      }}
                      onPointerEnter={() => {
                        if (isSelectingRef.current) {
                          setFocus({ col: c, row: r });
                        }
                      }}
                      title={cell?.formula ? `${cell.formula} = ${display}` : display}
                    >
                      {isEditing ? (
                        <input
                          className="h-full w-full bg-background font-mono text-xs text-foreground outline-none"
                          onBlur={() => {
                            commitCellValue(ref, editValue);
                            setEditingRef(null);
                          }}
                          onChange={(e) => setEditValue(e.target.value)}
                          onKeyDown={(e) => {
                            e.stopPropagation();
                            if (e.key === "Enter") {
                              commitCellValue(ref, editValue);
                              setEditingRef(null);
                              setAnchor({
                                col: c,
                                row: Math.min(rowCount - 1, r + 1),
                              });
                              setFocus({
                                col: c,
                                row: Math.min(rowCount - 1, r + 1),
                              });
                            } else if (e.key === "Tab") {
                              e.preventDefault();
                              commitCellValue(ref, editValue);
                              setEditingRef(null);
                              const nextCol = e.shiftKey
                                ? Math.max(0, c - 1)
                                : Math.min(colCount - 1, c + 1);
                              setAnchor({ col: nextCol, row: r });
                              setFocus({ col: nextCol, row: r });
                            } else if (e.key === "Escape") {
                              setEditingRef(null);
                            }
                          }}
                          ref={editInputRef}
                          value={editValue}
                        />
                      ) : (
                        <span className="block truncate">{display}</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Bottom sheet tabs */}
      <div className="flex h-9 shrink-0 items-center gap-1 overflow-x-auto border-t border-border bg-muted/20 px-2">
        {content.sheets.map((sheet) => {
          const isCurrent = sheet.id === activeSheet.id;
          return (
            <div
              className={cn(
                "flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs transition-colors",
                isCurrent
                  ? "bg-background font-medium text-foreground ring-1 ring-border/70"
                  : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
              )}
              key={sheet.id}
            >
              {renamingSheetId === sheet.id ? (
                <input
                  autoFocus
                  className="w-24 bg-transparent text-xs outline-none"
                  onBlur={() => {
                    if (renameDraft.trim()) {
                      onChangeContent(
                        applySheetPatches(content, [
                          {
                            op: "renameSheet",
                            sheetId: sheet.id,
                            name: renameDraft.trim(),
                          },
                        ]),
                      );
                    }
                    setRenamingSheetId(null);
                  }}
                  onChange={(e) => setRenameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.currentTarget.blur();
                    } else if (e.key === "Escape") {
                      setRenamingSheetId(null);
                    }
                  }}
                  value={renameDraft}
                />
              ) : (
                <button
                  className="cursor-pointer"
                  onClick={() => setActiveSheetId(sheet.id)}
                  onDoubleClick={() => {
                    setRenamingSheetId(sheet.id);
                    setRenameDraft(sheet.name);
                  }}
                  type="button"
                >
                  {sheet.name}
                </button>
              )}
              {content.sheets.length > 1 ? (
                <button
                  aria-label={`Delete ${sheet.name}`}
                  className="cursor-pointer text-muted-foreground/70 hover:text-destructive"
                  onClick={() => {
                    const next = applySheetPatches(content, [
                      { op: "deleteSheet", sheetId: sheet.id },
                    ]);
                    onChangeContent(next);
                    if (activeSheetId === sheet.id) {
                      setActiveSheetId(next.sheets[0]?.id ?? "");
                    }
                  }}
                  type="button"
                >
                  <XIcon className="size-3" />
                </button>
              ) : null}
            </div>
          );
        })}
        <Button
          aria-label="Add sheet tab"
          onClick={() => {
            const newId = `sheet-${Date.now()}`;
            onChangeContent(
              applySheetPatches(content, [
                {
                  op: "addSheet",
                  id: newId,
                  name: `Sheet ${content.sheets.length + 1}`,
                },
              ]),
            );
            setActiveSheetId(newId);
          }}
          size="icon-xs"
          type="button"
          variant="ghost"
        >
          <PlusIcon className="size-3.5" />
        </Button>
      </div>
    </div>
  );
}
