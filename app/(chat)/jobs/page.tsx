import { Suspense } from "react";
import { redirect } from "next/navigation";
import { JobsConsole } from "@/components/workspace/jobs-drawer";
import {
  isArtifactSchemaMissingError,
  listRecentArtifactsByUser,
} from "@/lib/db/artifacts";
import {
  isJobsSchemaMissingError,
  listExternalPublishes,
  listWorkspaceJobs,
} from "@/lib/db/jobs";
import {
  isSyncEvalsSchemaMissingError,
  listAgentEvalRuns,
  listSyncSubscriptions,
} from "@/lib/db/sync-evals";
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
  const [jobs, publishes, workspaces, syncSubs, evalRuns, recentArtifacts] =
    await Promise.all([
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
      listSyncSubscriptions(viewer.id).catch((error) => {
        if (isSyncEvalsSchemaMissingError(error)) return [];
        throw error;
      }),
      listAgentEvalRuns(viewer.id).catch((error) => {
        if (isSyncEvalsSchemaMissingError(error)) return [];
        throw error;
      }),
      listRecentArtifactsByUser(viewer.id, 30).catch((error) => {
        if (isArtifactSchemaMissingError(error)) return [];
        throw error;
      }),
    ]);

  const servers = listGovernedMcpServers();
  const boardArtifacts = recentArtifacts
    .filter((a) => a.kind === "board")
    .map((a) => ({ id: a.id, title: a.title }));

  return (
    <Suspense fallback={null}>
      <JobsConsole
        initialBoardArtifacts={boardArtifacts}
        initialEvalRuns={evalRuns}
        initialJobs={jobs}
        initialPublishes={publishes}
        initialServers={servers}
        initialSyncSubscriptions={syncSubs}
        migrationRequired={migrationRequired}
        workspaces={workspaces}
      />
    </Suspense>
  );
}
