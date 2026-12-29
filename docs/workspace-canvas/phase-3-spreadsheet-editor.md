# Phase 3: Spreadsheet editor (`kind: "sheet"`)

**Goal:** Add a fast, dark-mode-native spreadsheet canvas powered by `hyperformula` with Excel-compatible formulas, multi-sheet tabs, range selection passed to `eve`, structured AI cell patches, and `.csv` / `.xlsx` import/export.

## Dependencies

Install with `BypassSandbox: true` on Windows:
- `hyperformula` (pure TS formula engine supporting `SUM`, `AVERAGE`, `IF`, `VLOOKUP`, `INDEX/MATCH`, `NPV`, `IRR`, etc.)
- `@tanstack/react-table` (or lightweight custom virtualized CSS grid for fixed-height row/column scrolling)
- `exceljs` (clean `.xlsx` and `.csv` export/import with column widths and number formats)

> **Why lean grid + `hyperformula` over a full suite like Univer:** smaller bundle, native Tailwind dark/light token integration (`background`, `muted`, `border`, `foreground`), clean React 19 compatibility, and trivial programmatic cell-range selection for `eve`.

## Pure spreadsheet engine (`lib/canvas/sheet-engine.ts`)

Use relative `.ts` imports only so `node --test` can execute tests directly:

- **Coordinate helpers**:
  - `parseCellRef("B12")` → `{ col: 1, row: 11 }` (0-indexed)
  - `formatCellRef(col, row)` → `"B12"`
  - `expandRange("A1:C3")` → `["A1", "B1", "C1", "A2", ...]` (bounded max cell expansion guard)
- **Formula evaluation**:
  - Wrapper around `hyperformula` (`HyperFormula.buildFromSheets(...)`) returning evaluated display values and typed error strings (`#DIV/0!`, `#REF!`, `#VALUE!`, `#NAME?`) per cell coordinate.
  - Formatter helper `formatCellValue(value, format)` handling `number`, `currency` (EUR/USD aware), `percent`, `date`, and `text`.
- **Structured patch ops** (used by `canvas_update_artifact` and UI actions):
  - `setCells`: `{ op: "setCells", sheetId, cells: Record<string, SheetCellData | null> }` (`null` clears cell)
  - `addSheet`: `{ op: "addSheet", name, columns?, cells? }`
  - `renameSheet`: `{ op: "renameSheet", sheetId, name }`
  - `deleteSheet`: `{ op: "deleteSheet", sheetId }`
  - `insertRows` / `deleteRows`: shifts cell refs and adjusts row count safely
  - `setColumnFormat`: `{ op: "setColumnFormat", sheetId, colKey, width?, format? }`
- **CSV & Markdown table helpers**:
  - `parseCsvToSheet(csv, name)` and `sheetToCsv(sheet, evaluatedValues)`.
  - `extractMarkdownTableToSheet(markdown)` for promoting tables straight out of chat messages.

## Editor component (`components/canvas/sheet-editor.tsx`)

- **Formula bar**: displays active cell address (e.g. `C4`) or selected range (`A1:D10`) and raw formula/value input (`fx`).
- **Grid interactions**:
  - Click & drag (or `Shift+Arrow`) multi-cell range selection highlighted cleanly with Tailwind accent borders.
  - Double-click or type to edit; `Enter` commits and moves down; `Tab` commits and moves right; `Esc` cancels edit; arrow keys navigate.
  - Paste TSV/CSV from Excel or Google Sheets directly into the active selection.
  - Column header resize handles and formatting toolbar (Bold, Align Left/Center/Right, Text/Number/Currency/Percent).
- **Sheet tabs bar (bottom)**: switch tabs, `+` add tab, double-click rename, context menu delete.
- **Import / Export menu**: Import `.csv` / `.xlsx`, Export `.csv` / `.xlsx` (client-side via `exceljs` dynamic import).
- **Autosave**: debounced `800ms` save via `saveWorkingArtifactAction`.

## Bidirectional `eve` integration

- **Canvas → Agent (`canvasContext`)**:
  - Reports active `sheetId`, `sheetName`, selected range (`A1:D10`), and a compact snapshot of the selected cells' raw + evaluated values (bounded size) so users can ask *"Add a total row and CAGR formula for this range"*.
- **Agent → Canvas (`canvas_update_artifact`)**:
  - Extend `agent/tools/canvas.ts` so `patch` accepts an array of `SheetPatchOp` items; `eve` updates only the affected cells/sheets and checkpoints a new `eve`-authored version.
- **Chat → Sheet promotion**:
  - When an assistant message contains a Markdown table, show **"Open table in Sheet"** in the table toolbar / message footer.

## Verification

- Create `lib/__tests__/sheet-engine.test.ts` testing:
  - `parseCellRef` / `formatCellRef` / `expandRange` (including bounds guard).
  - `hyperformula` evaluation for `SUM`, `IF`, cross-sheet references, and division-by-zero errors.
  - `applySheetPatches` for `setCells`, `addSheet`, `renameSheet`, and clearing cells.
  - `extractMarkdownTableToSheet` and CSV round-trip serialization.
- Run `node --test lib/__tests__/*.test.ts` and `pnpm typecheck`.
- Manually test importing a `.csv`, entering `=SUM(B2:B10)`, asking `eve` to add a variance column, verifying the live update + rollback, and exporting `.xlsx`.
