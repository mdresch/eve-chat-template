import { Suspense } from "react";
import { redirect } from "next/navigation";
import { JobsConsole } from "@/components/workspace/jobs-drawer";
import {
  isJobsSchemaMissingError,
  listExternalPublishes,
  listWorkspaceJobs,
} from "@/lib/db/jobs";
import {
  isWorkspaceSchemaMissingError,
  listWorkspacesByUser,
} from "@/lib/db/workspaces";
import { listGovernedMcpServers } from "@/lib/mcp/gateway";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

export default function JobsPage() {
  return (
    <Suspense fallback={null}>
      <JobsContent />
    </Suspense>
  );
}

async function JobsContent() {
  const setupStatus = await getSetupStatus();
  const viewer = await getServerViewer(setupStatus);

  if (!viewer) {
    redirect("/");
  }

  let migrationRequired = false;
  const [jobs, publishes, workspaces] = await Promise.all([
    listWorkspaceJobs(viewer.id).catch((error) => {
      if (isJobsSchemaMissingError(error)) {
        migrationRequired = true;
        return [];
      }
      throw error;
    }),
    listExternalPublishes(viewer.id).catch((error) => {
      if (isJobsSchemaMissingError(error)) return [];
      throw error;
    }),
    listWorkspacesByUser(viewer.id).catch((error) => {
      if (isWorkspaceSchemaMissingError(error)) return [];
      throw error;
    }),
  ]);

  const servers = listGovernedMcpServers();

  return (
    <Suspense fallback={null}>
      <JobsConsole
        initialJobs={jobs}
        initialPublishes={publishes}
        initialServers={servers}
        migrationRequired={migrationRequired}
        workspaces={workspaces}
      />
    </Suspense>
  );
}
