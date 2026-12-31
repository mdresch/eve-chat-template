import type { WorkspaceArtifactKind } from "./types.ts";

export type CanvasSplitMode = "single" | "split-canvas";

export type CanvasLayoutState = {
  readonly openTabIds: readonly string[];
  readonly primaryArtifactId: string | null;
  readonly secondaryArtifactId: string | null;
  readonly splitMode: CanvasSplitMode;
};

export const EMPTY_CANVAS_LAYOUT_STATE: CanvasLayoutState = {
  openTabIds: [],
  primaryArtifactId: null,
  secondaryArtifactId: null,
  splitMode: "single",
};

export function reconcileCanvasLayoutState(
  layout: CanvasLayoutState,
  availableArtifactIds: readonly string[],
): CanvasLayoutState {
  const availableSet = new Set(availableArtifactIds);
  const openTabIds: string[] = [];
  const seen = new Set<string>();

  for (const id of layout.openTabIds) {
    if (availableSet.has(id) && !seen.has(id)) {
      seen.add(id);
      openTabIds.push(id);
    }
  }

  let primaryArtifactId =
    layout.primaryArtifactId && availableSet.has(layout.primaryArtifactId)
      ? layout.primaryArtifactId
      : (openTabIds[0] ?? availableArtifactIds[0] ?? null);

  if (primaryArtifactId && !seen.has(primaryArtifactId)) {
    seen.add(primaryArtifactId);
    openTabIds.push(primaryArtifactId);
  }

  let secondaryArtifactId =
    layout.secondaryArtifactId &&
    availableSet.has(layout.secondaryArtifactId) &&
    layout.secondaryArtifactId !== primaryArtifactId
      ? layout.secondaryArtifactId
      : null;

  if (secondaryArtifactId && !seen.has(secondaryArtifactId)) {
    seen.add(secondaryArtifactId);
    openTabIds.push(secondaryArtifactId);
  }

  let splitMode: CanvasSplitMode = layout.splitMode;
  if (splitMode === "split-canvas") {
    if (openTabIds.length < 2) {
      splitMode = "single";
      secondaryArtifactId = null;
    } else if (!secondaryArtifactId) {
      secondaryArtifactId =
        openTabIds.find((id) => id !== primaryArtifactId) ?? null;
      if (!secondaryArtifactId) {
        splitMode = "single";
      }
    }
  } else {
    secondaryArtifactId = null;
  }

  return {
    openTabIds,
    primaryArtifactId,
    secondaryArtifactId,
    splitMode,
  };
}

export function serializeCanvasLayoutState(state: CanvasLayoutState): string {
  return JSON.stringify(state);
}

export function parseCanvasLayoutState(raw: string | null): CanvasLayoutState {
  if (!raw) return EMPTY_CANVAS_LAYOUT_STATE;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return EMPTY_CANVAS_LAYOUT_STATE;
    }
    const obj = parsed as Record<string, unknown>;
    const openTabIds = Array.isArray(obj.openTabIds)
      ? obj.openTabIds.filter((id): id is string => typeof id === "string" && id.length > 0)
      : [];
    const primaryArtifactId =
      typeof obj.primaryArtifactId === "string" && obj.primaryArtifactId.length > 0
        ? obj.primaryArtifactId
        : null;
    const secondaryArtifactId =
      typeof obj.secondaryArtifactId === "string" && obj.secondaryArtifactId.length > 0
        ? obj.secondaryArtifactId
        : null;
    const splitMode: CanvasSplitMode =
      obj.splitMode === "split-canvas" ? "split-canvas" : "single";
    return {
      openTabIds,
      primaryArtifactId,
      secondaryArtifactId,
      splitMode,
    };
  } catch {
    return EMPTY_CANVAS_LAYOUT_STATE;
  }
}

export function getCanvasLayoutStorageKey(scopeId: string): string {
  return `eve-canvas-layout:${scopeId}`;
}

export const CANVAS_DRAG_MIME = "application/x-eve-artifact";

export type CanvasDragPayload = {
  readonly artifactId: string;
  readonly kind: WorkspaceArtifactKind;
  readonly title: string;
  readonly folderPath?: string;
  readonly fileName?: string;
  readonly versionNumber?: number;
};

export function serializeCanvasDragPayload(payload: CanvasDragPayload): string {
  return JSON.stringify(payload);
}

export function parseCanvasDragPayload(raw: string): CanvasDragPayload | null {
  if (!raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    const obj = parsed as Record<string, unknown>;
    if (
      typeof obj.artifactId !== "string" ||
      !obj.artifactId.trim() ||
      typeof obj.kind !== "string" ||
      typeof obj.title !== "string"
    ) {
      return null;
    }
    return {
      artifactId: obj.artifactId,
      kind: obj.kind as WorkspaceArtifactKind,
      title: obj.title,
      ...(typeof obj.folderPath === "string" ? { folderPath: obj.folderPath } : {}),
      ...(typeof obj.fileName === "string" ? { fileName: obj.fileName } : {}),
      ...(typeof obj.versionNumber === "number"
        ? { versionNumber: obj.versionNumber }
        : {}),
    };
  } catch {
    return null;
  }
}
