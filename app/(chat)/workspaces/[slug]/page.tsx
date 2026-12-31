import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { WorkspaceDetail } from "@/components/workspace/workspace-detail";
import { listArtifactsByIds } from "@/lib/db/artifacts";
import { isVfsSchemaMissingError, listVfsTree } from "@/lib/db/vfs";
import {
  getWorkspaceBySlug,
  isWorkspaceSchemaMissingError,
  listWorkspaceMemory,
} from "@/lib/db/workspaces";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

export default function WorkspaceDetailPage({
  params,
}: {
  readonly params: Promise<{ slug: string }>;
}) {
  return (
    <Suspense fallback={null}>
      <WorkspaceDetailContent params={params} />
    </Suspense>
  );
}

async function WorkspaceDetailContent({
  params,
}: {
  readonly params: Promise<{ slug: string }>;
}) {
  const setupStatus = await getSetupStatus();
  const viewer = await getServerViewer(setupStatus);

  if (!viewer) {
    redirect("/");
  }

  const { slug } = await params;

  let workspace: Awaited<ReturnType<typeof getWorkspaceBySlug>> = null;
  try {
    workspace = await getWorkspaceBySlug(viewer.id, slug);
  } catch (error) {
    if (isWorkspaceSchemaMissingError(error)) {
      notFound();
    }
    throw error;
  }

  if (!workspace) {
    notFound();
  }

  const [memory, pinnedArtifacts, scopedFiles] = await Promise.all([
    listWorkspaceMemory(viewer.id, workspace.id).catch(() => []),
    listArtifactsByIds(viewer.id, workspace.pinnedArtifactIds).catch(() => []),
    listVfsTree(viewer.id, {
      folderPath: workspace.rootFolderPath,
      recursive: true,
    })
      .then((tree) => tree.files)
      .catch((error) => {
        if (isVfsSchemaMissingError(error)) return [];
        return [];
      }),
  ]);

  return (
    <WorkspaceDetail
      initialMemory={memory}
      initialPinnedArtifacts={pinnedArtifacts}
      initialScopedFiles={scopedFiles}
      initialWorkspace={workspace}
    />
  );
}
