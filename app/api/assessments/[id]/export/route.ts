import { NextResponse } from "next/server";
import {
  renderAssessmentMarkdownReport,
  toAssessmentOpenLineageEvent,
} from "@/lib/assessment/engine";
import type { AssessmentFindingOverrideRecord } from "@/lib/assessment/types";
import {
  getAssessmentRunDetail,
  isAssessmentSchemaMissingError,
} from "@/lib/db/assessments";
import { getServerViewer } from "@/lib/session";
import { getSetupStatus } from "@/lib/setup";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const setupStatus = await getSetupStatus();
  if (!setupStatus.appReady) {
    return NextResponse.json({ error: "App not ready." }, { status: 503 });
  }
  const viewer = await getServerViewer(setupStatus);
  if (!viewer) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { id } = await context.params;
  const format = (
    new URL(request.url).searchParams.get("format") ?? "json"
  ).toLowerCase();

  if (format !== "json" && format !== "openlineage" && format !== "markdown") {
    return NextResponse.json(
      { error: "Unsupported format. Use json, openlineage, or markdown." },
      { status: 400 },
    );
  }

  try {
    const detail = await getAssessmentRunDetail(viewer.id, id);
    if (!detail) {
      return NextResponse.json({ error: "Assessment not found." }, { status: 404 });
    }

    if (format === "openlineage") {
      const event = toAssessmentOpenLineageEvent({
        runId: detail.run.id,
        eventTime: detail.run.createdAt,
        subject: {
          id: detail.subject.id,
          title: detail.subject.title,
          subjectKind: detail.subject.subjectKind,
          sourceSystem: detail.subject.sourceSystem,
          contentHash: detail.subject.contentHash,
        },
        packageIds: detail.run.packageIds,
        evidenceHashes: detail.run.evidenceHashes,
        rubricVersion: detail.run.rubricVersion,
        overallVerdict: detail.effectiveHardGate.overallVerdict,
        confidenceScore: detail.effectiveConfidence.score,
        confidenceLabel: detail.effectiveConfidence.label,
        isStale: detail.status.isStale,
      });
      return NextResponse.json(event, {
        headers: {
          "Content-Disposition": `attachment; filename="assessment-${detail.run.id}.openlineage.json"`,
        },
      });
    }

    if (format === "markdown") {
      const overridesByFindingId = new Map<
        string,
        AssessmentFindingOverrideRecord[]
      >();
      for (const ovr of detail.overrides) {
        const list = overridesByFindingId.get(ovr.findingId) ?? [];
        list.push(ovr);
        overridesByFindingId.set(ovr.findingId, list);
      }

      const markdown = renderAssessmentMarkdownReport({
        runId: detail.run.id,
        createdAt: detail.run.createdAt,
        subject: {
          id: detail.subject.id,
          title: detail.subject.title,
          subjectKind: detail.subject.subjectKind,
          sourceSystem: detail.subject.sourceSystem,
          contentHash: detail.subject.contentHash,
        },
        packages: detail.packages,
        overallVerdict: detail.effectiveHardGate.overallVerdict,
        confidenceScore: detail.effectiveConfidence.score,
        confidenceLabel: detail.effectiveConfidence.label,
        maturityLevel: detail.run.maturityLevel,
        dimensionSummaries: detail.run.dimensionScores,
        findings: detail.findings,
        overridesByFindingId,
        drift: detail.drift,
        isStale: detail.status.isStale,
      });

      return new NextResponse(markdown, {
        status: 200,
        headers: {
          "Content-Type": "text/markdown; charset=utf-8",
          "Content-Disposition": `attachment; filename="assessment-${detail.run.id}.md"`,
        },
      });
    }

    return NextResponse.json(detail, {
      headers: {
        "Content-Disposition": `attachment; filename="assessment-${detail.run.id}.json"`,
      },
    });
  } catch (error) {
    if (isAssessmentSchemaMissingError(error)) {
      return NextResponse.json({ error: "Assessment schema not ready." }, { status: 503 });
    }
    throw error;
  }
}
