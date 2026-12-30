import type {
  WorkspaceArtifactKind,
  WorkspaceArtifactWithVersionsDto,
} from "@/lib/canvas/types";
import { joinVfsPath, slugifyFileName } from "@/lib/canvas/vfs";

export function requireVfsToolUser(principalId: string | undefined): string {
  if (!principalId || principalId === "anonymous" || principalId === "local-dev") {
    throw new Error(
      "A signed-in user is required to access the workspace library.",
    );
  }
  return principalId;
}

export type VfsArtifactToolResult = {
  readonly artifactId: string;
  readonly chatId: string | null;
  readonly kind: WorkspaceArtifactKind;
  readonly title: string;
  readonly versionNumber: number;
  readonly summary: string;
  readonly folderPath: string;
  readonly fileName: string;
  readonly fullPath: string;
};

export function formatVfsArtifactToolResult(
  artifact: WorkspaceArtifactWithVersionsDto,
  summaryOverride?: string,
): VfsArtifactToolResult {
  const activeVersion =
    artifact.versions.find((v) => v.id === artifact.activeVersionId) ??
    artifact.versions[0];
  const folderPath = artifact.folderPath ?? "/";
  const fileName =
    artifact.fileName ?? slugifyFileName(artifact.title, artifact.kind);

  return {
    artifactId: artifact.id,
    chatId: artifact.chatId,
    kind: artifact.kind,
    title: artifact.title,
    versionNumber: activeVersion?.versionNumber ?? 1,
    summary:
      summaryOverride?.trim() ||
      activeVersion?.summary?.trim() ||
      `Updated ${artifact.kind} artifact`,
    folderPath,
    fileName,
    fullPath: joinVfsPath(folderPath, fileName),
  };
}
