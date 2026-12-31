import {
  CONTROL_MAPPING_RELATIONSHIPS,
  type AssessmentFindingRecord,
  type ControlMappingRelationship,
  type EvidenceRef,
  type StandardControlDef,
  type StandardControlMappingDef,
} from "./types.ts";

export type MappingValidationResult = {
  readonly valid: boolean;
  readonly errors: readonly string[];
};

export type CrossStandardReusePlan = {
  readonly targetControlId: string;
  readonly targetControlCode: string;
  readonly reusableEvidenceRefs: readonly EvidenceRef[];
  /**
   * Always `null`: mapped controls may reuse evidence observations, but
   * compliance verdicts are never auto-inherited across standards.
   */
  readonly inheritedVerdict: null;
  /**
   * Always `true`: every target control requires its own applicability
   * decision and independent evaluation.
   */
  readonly requiresIndependentEvaluation: true;
  readonly mappingNotes: readonly string[];
};

export function validateControlMapping(
  mapping: StandardControlMappingDef,
): MappingValidationResult {
  const errors: string[] = [];

  if (!mapping.sourceControlId || mapping.sourceControlId.trim().length === 0) {
    errors.push("sourceControlId must be a non-empty string.");
  }
  if (!mapping.targetControlId || mapping.targetControlId.trim().length === 0) {
    errors.push("targetControlId must be a non-empty string.");
  }
  if (
    mapping.sourceControlId &&
    mapping.targetControlId &&
    mapping.sourceControlId.trim() === mapping.targetControlId.trim()
  ) {
    errors.push("Self-mapping is not allowed (sourceControlId === targetControlId).");
  }
  if (
    !(CONTROL_MAPPING_RELATIONSHIPS as readonly string[]).includes(
      mapping.relationship,
    )
  ) {
    errors.push(`Unsupported mapping relationship: "${mapping.relationship}".`);
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

function buildEvidenceKey(ref: EvidenceRef): string {
  return [
    ref.contentHash.trim().toLowerCase(),
    ref.chunkId ?? "",
    ref.artifactId ?? "",
    ref.pageOrRow ?? "",
  ].join("|");
}

function isBidirectionalRelationship(
  relationship: ControlMappingRelationship,
): boolean {
  return (
    relationship === "equivalent_intent" || relationship === "partial_overlap"
  );
}

/**
 * Resolves reusable evidence observations for target standard controls from
 * already-collected primary findings across mapped controls.
 *
 * Guarantees zero compliance auto-inheritance: every returned entry sets
 * `inheritedVerdict: null` and `requiresIndependentEvaluation: true`.
 */
export function resolveCrossStandardEvidenceReuse(input: {
  readonly primaryFindings: readonly AssessmentFindingRecord[];
  readonly targetControls: readonly StandardControlDef[];
  readonly mappings: readonly StandardControlMappingDef[];
}): readonly CrossStandardReusePlan[] {
  const findingsByControlId = new Map<string, AssessmentFindingRecord[]>();
  for (const finding of input.primaryFindings) {
    const existing = findingsByControlId.get(finding.controlId);
    if (existing) {
      existing.push(finding);
    } else {
      findingsByControlId.set(finding.controlId, [finding]);
    }
  }

  const validMappings = input.mappings.filter(
    (mapping) => validateControlMapping(mapping).valid,
  );

  return input.targetControls.map((targetControl) => {
    const seenKeys = new Set<string>();
    const reusableEvidenceRefs: EvidenceRef[] = [];
    const mappingNotes: string[] = [];

    for (const mapping of validMappings) {
      let originControlId: string | null = null;

      if (mapping.targetControlId === targetControl.id) {
        originControlId = mapping.sourceControlId;
      } else if (
        mapping.sourceControlId === targetControl.id &&
        isBidirectionalRelationship(mapping.relationship)
      ) {
        originControlId = mapping.targetControlId;
      }

      if (!originControlId) {
        continue;
      }

      const originFindings = findingsByControlId.get(originControlId);
      if (!originFindings || originFindings.length === 0) {
        continue;
      }

      if (mapping.relationship === "stricter_than") {
        mappingNotes.push(
          `Target control "${targetControl.controlCode}" has a stricter requirement than mapped control "${originControlId}"; verify incremental delta evidence independently.`,
        );
      } else if (mapping.relationship === "partial_overlap") {
        mappingNotes.push(
          `Evidence from "${originControlId}" partially overlaps "${targetControl.controlCode}"; independent verification required.`,
        );
      } else if (mapping.relationship === "supports") {
        mappingNotes.push(
          `Evidence from "${originControlId}" supports "${targetControl.controlCode}" but does not independently satisfy it.`,
        );
      } else {
        mappingNotes.push(
          `Evidence from "${originControlId}" maps as equivalent intent to "${targetControl.controlCode}"; verdict is not inherited and requires independent evaluation.`,
        );
      }

      for (const originFinding of originFindings) {
        for (const ref of originFinding.evidenceRefs) {
          const key = buildEvidenceKey(ref);
          if (seenKeys.has(key)) {
            continue;
          }
          seenKeys.add(key);
          reusableEvidenceRefs.push({
            ...ref,
            reusedFromControlId: originControlId,
            mappingRelationship: mapping.relationship,
          });
        }
      }
    }

    return {
      targetControlId: targetControl.id,
      targetControlCode: targetControl.controlCode,
      reusableEvidenceRefs,
      inheritedVerdict: null,
      requiresIndependentEvaluation: true,
      mappingNotes,
    };
  });
}
