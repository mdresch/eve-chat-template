import { Suspense } from "react";
import { redirect } from "next/navigation";
import { WorkspacesIndex } from "@/components/workspace/workspaces-index";
import {
  isWorkspaceSchemaMissingError,
  listWorkspacesByUser,
} from "@/lib/db/workspaces";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

export default function WorkspacesPage() {
  return (
    <Suspense fallback={null}>
      <WorkspacesContent />
    </Suspense>
  );
}

async function WorkspacesContent() {
  const setupStatus = await getSetupStatus();
  const viewer = await getServerViewer(setupStatus);

  if (!viewer) {
    redirect("/");
  }

  let initialWorkspaces: Awaited<ReturnType<typeof listWorkspacesByUser>> = [];
  let migrationRequired = false;

  try {
    initialWorkspaces = await listWorkspacesByUser(viewer.id, {
      includeArchived: true,
    });
  } catch (error) {
    if (isWorkspaceSchemaMissingError(error)) {
      migrationRequired = true;
    } else {
      throw error;
    }
  }

  return (
    <Suspense fallback={null}>
      <WorkspacesIndex
        initialWorkspaces={initialWorkspaces}
        migrationRequired={migrationRequired}
      />
    </Suspense>
  );
}
