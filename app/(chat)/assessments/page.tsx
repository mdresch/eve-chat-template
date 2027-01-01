import { Suspense } from "react";
import { redirect } from "next/navigation";
import { AssessmentsConsole } from "@/components/assessment/assessments-console";
import {
  isArtifactSchemaMissingError,
  listRecentArtifactsByUser,
} from "@/lib/db/artifacts";
import {
  isAssessmentSchemaMissingError,
  listAssessmentRuns,
  listStandardPackages,
} from "@/lib/db/assessments";
import {
  getPortfolioAssuranceMatrix,
  isImprovementSchemaMissingError,
  listImprovementProposals,
} from "@/lib/db/improvement";
import {
  isWorkspaceSchemaMissingError,
  listWorkspacesByUser,
} from "@/lib/db/workspaces";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

export default function AssessmentsPage() {
  return (
    <Suspense fallback={null}>
      <AssessmentsContent />
    </Suspense>
  );
}

async function AssessmentsContent() {
  const setupStatus = await getSetupStatus();
  const viewer = await getServerViewer(setupStatus);

  if (!viewer) {
    redirect("/");
  }

  let migrationRequired = false;
  const [packages, assessments, recentArtifacts, workspaces, proposals, portfolio] =
    await Promise.all([
      listStandardPackages(viewer.id).catch((error) => {
        if (isAssessmentSchemaMissingError(error)) {
          migrationRequired = true;
          return [];
        }
        throw error;
      }),
      listAssessmentRuns(viewer.id, { limit: 50 }).catch((error) => {
        if (isAssessmentSchemaMissingError(error)) {
          migrationRequired = true;
          return [];
        }
        throw error;
      }),
      listRecentArtifactsByUser(viewer.id, 40).catch((error) => {
        if (isArtifactSchemaMissingError(error)) return [];
        throw error;
      }),
      listWorkspacesByUser(viewer.id).catch((error) => {
        if (isWorkspaceSchemaMissingError(error)) return [];
        throw error;
      }),
      listImprovementProposals(viewer.id).catch((error) => {
        if (isImprovementSchemaMissingError(error)) return [];
        throw error;
      }),
      getPortfolioAssuranceMatrix(viewer.id).catch((error) => {
        if (
          isAssessmentSchemaMissingError(error) ||
          isImprovementSchemaMissingError(error)
        ) {
          return null;
        }
        throw error;
      }),
    ]);

  const artifactOptions = recentArtifacts.map((a) => ({
    id: a.id,
    title: a.title,
    kind: a.kind,
    workspaceId: null,
  }));

  return (
    <Suspense fallback={null}>
      <AssessmentsConsole
        initialArtifacts={artifactOptions}
        initialAssessments={assessments}
        initialPackages={packages}
        initialPortfolio={portfolio}
        initialProposals={proposals}
        migrationRequired={migrationRequired}
        userId={viewer.id}
        workspaces={workspaces}
      />
    </Suspense>
  );
}
