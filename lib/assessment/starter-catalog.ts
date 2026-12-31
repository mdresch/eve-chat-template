import type {
  StandardControlDef,
  StandardControlMappingDef,
  StandardPackageDef,
} from "./types.ts";

const INTERNAL_INTERPRETATION_NOTICE =
  "Paraphrased internal interpretation authored for eve assessments. Verbatim standard text is intentionally omitted; import a licensed copy for authoritative wording.";

const PUBLIC_AUTHORITATIVE_NIST_NOTICE =
  "Public U.S. government framework metadata from NIST (non-copyrighted reference). Control summaries and evaluator prompts are internal assessment interpretations.";

const PUBLIC_AUTHORITATIVE_EU_NOTICE =
  "Public EU legislative reference (EUR-Lex). Control summaries and evaluator prompts are internal readiness interpretations, not legal advice.";

const DEFAULT_MATURITY_METHODOLOGY = {
  latticeMode: "mandatory_first_v1_1",
  maxUnassessableRatio: 0.25,
  maturityScale: {
    1: "Ad hoc / undocumented",
    2: "Repeatable / informal",
    3: "Defined / standardized",
    4: "Managed / measured",
    5: "Optimized / continuously improved",
  },
} as const;

export const STARTER_STANDARD_PACKAGES: readonly StandardPackageDef[] = [
  {
    id: "sys-pkg-iso-9001-2015",
    isSystem: true,
    slug: "iso-9001",
    name: "ISO 9001:2015",
    edition: "2015",
    issuingAuthority: "ISO",
    conformanceMode: "requirement_conformance",
    sourceEditionRef: "ISO 9001:2015",
    contentOrigin: "internal_interpretation",
    licenseNotice: INTERNAL_INTERPRETATION_NOTICE,
    reviewStatus: "reviewed",
    status: "active",
    effectiveDate: "2015-09-15T00:00:00.000Z",
    applicabilityCriteria: { domains: ["quality", "operations", "delivery"] },
    scoringMethodology: DEFAULT_MATURITY_METHODOLOGY,
  },
  {
    id: "sys-pkg-iso-27001-2022",
    isSystem: true,
    slug: "iso-27001",
    name: "ISO/IEC 27001:2022",
    edition: "2022",
    issuingAuthority: "ISO/IEC",
    conformanceMode: "requirement_conformance",
    sourceEditionRef: "ISO/IEC 27001:2022",
    contentOrigin: "internal_interpretation",
    licenseNotice: INTERNAL_INTERPRETATION_NOTICE,
    reviewStatus: "reviewed",
    status: "active",
    effectiveDate: "2022-10-25T00:00:00.000Z",
    applicabilityCriteria: { domains: ["security", "isms", "engineering"] },
    scoringMethodology: DEFAULT_MATURITY_METHODOLOGY,
  },
  {
    id: "sys-pkg-iso-42001-2023",
    isSystem: true,
    slug: "iso-42001",
    name: "ISO/IEC 42001:2023",
    edition: "2023",
    issuingAuthority: "ISO/IEC",
    conformanceMode: "requirement_conformance",
    sourceEditionRef: "ISO/IEC 42001:2023",
    contentOrigin: "internal_interpretation",
    licenseNotice: INTERNAL_INTERPRETATION_NOTICE,
    reviewStatus: "reviewed",
    status: "active",
    effectiveDate: "2023-12-18T00:00:00.000Z",
    applicabilityCriteria: { domains: ["ai", "governance", "aims"] },
    scoringMethodology: DEFAULT_MATURITY_METHODOLOGY,
  },
  {
    id: "sys-pkg-iso-31000-2018",
    isSystem: true,
    slug: "iso-31000",
    name: "ISO 31000:2018",
    edition: "2018",
    issuingAuthority: "ISO",
    conformanceMode: "guidance_alignment",
    sourceEditionRef: "ISO 31000:2018",
    contentOrigin: "internal_interpretation",
    licenseNotice: INTERNAL_INTERPRETATION_NOTICE,
    reviewStatus: "reviewed",
    status: "active",
    effectiveDate: "2018-02-15T00:00:00.000Z",
    applicabilityCriteria: { domains: ["risk", "governance", "strategy"] },
    scoringMethodology: DEFAULT_MATURITY_METHODOLOGY,
  },
  {
    id: "sys-pkg-iso-21502-2020",
    isSystem: true,
    slug: "iso-21502",
    name: "ISO 21502:2020",
    edition: "2020",
    issuingAuthority: "ISO",
    conformanceMode: "guidance_alignment",
    sourceEditionRef: "ISO 21502:2020",
    contentOrigin: "internal_interpretation",
    licenseNotice: INTERNAL_INTERPRETATION_NOTICE,
    reviewStatus: "reviewed",
    status: "active",
    effectiveDate: "2020-12-01T00:00:00.000Z",
    applicabilityCriteria: { domains: ["project_management", "delivery"] },
    scoringMethodology: DEFAULT_MATURITY_METHODOLOGY,
  },
  {
    id: "sys-pkg-nist-csf-2-0",
    isSystem: true,
    slug: "nist-csf-2",
    name: "NIST CSF 2.0",
    edition: "2.0",
    issuingAuthority: "NIST",
    conformanceMode: "guidance_alignment",
    sourceEditionRef: "NIST CSWP 29 (Feb 2024)",
    contentOrigin: "public_authoritative",
    licenseNotice: PUBLIC_AUTHORITATIVE_NIST_NOTICE,
    reviewStatus: "reviewed",
    status: "active",
    effectiveDate: "2024-02-26T00:00:00.000Z",
    applicabilityCriteria: { domains: ["cybersecurity", "risk", "governance"] },
    scoringMethodology: DEFAULT_MATURITY_METHODOLOGY,
  },
  {
    id: "sys-pkg-nist-ai-rmf-1-0",
    isSystem: true,
    slug: "nist-ai-rmf",
    name: "NIST AI RMF 1.0",
    edition: "1.0",
    issuingAuthority: "NIST",
    conformanceMode: "guidance_alignment",
    sourceEditionRef: "NIST AI 100-1 (Jan 2023)",
    contentOrigin: "public_authoritative",
    licenseNotice: PUBLIC_AUTHORITATIVE_NIST_NOTICE,
    reviewStatus: "reviewed",
    status: "active",
    effectiveDate: "2023-01-26T00:00:00.000Z",
    applicabilityCriteria: { domains: ["ai", "risk", "trustworthiness"] },
    scoringMethodology: DEFAULT_MATURITY_METHODOLOGY,
  },
  {
    id: "sys-pkg-nist-800-53-r5",
    isSystem: true,
    slug: "nist-800-53",
    name: "NIST SP 800-53 Rev. 5",
    edition: "Rev. 5",
    issuingAuthority: "NIST",
    conformanceMode: "guidance_alignment",
    sourceEditionRef: "NIST SP 800-53 Rev. 5 (Sep 2020)",
    contentOrigin: "public_authoritative",
    licenseNotice: PUBLIC_AUTHORITATIVE_NIST_NOTICE,
    reviewStatus: "reviewed",
    status: "active",
    effectiveDate: "2020-09-23T00:00:00.000Z",
    applicabilityCriteria: { domains: ["security", "privacy", "controls"] },
    scoringMethodology: DEFAULT_MATURITY_METHODOLOGY,
  },
  {
    id: "sys-pkg-cobit-2019",
    isSystem: true,
    slug: "cobit-2019",
    name: "COBIT 2019",
    edition: "2019",
    issuingAuthority: "ISACA",
    conformanceMode: "guidance_alignment",
    sourceEditionRef: "COBIT 2019 Governance and Management Objectives",
    contentOrigin: "internal_interpretation",
    licenseNotice: INTERNAL_INTERPRETATION_NOTICE,
    reviewStatus: "reviewed",
    status: "active",
    effectiveDate: "2018-11-01T00:00:00.000Z",
    applicabilityCriteria: { domains: ["it_governance", "assurance", "risk"] },
    scoringMethodology: DEFAULT_MATURITY_METHODOLOGY,
  },
  {
    id: "sys-pkg-pmbok-7",
    isSystem: true,
    slug: "pmbok-7",
    name: "PMBOK Guide 7th Ed.",
    edition: "7th Ed.",
    issuingAuthority: "PMI",
    conformanceMode: "guidance_alignment",
    sourceEditionRef: "PMBOK Guide Seventh Edition (2021)",
    contentOrigin: "internal_interpretation",
    licenseNotice: INTERNAL_INTERPRETATION_NOTICE,
    reviewStatus: "reviewed",
    status: "active",
    effectiveDate: "2021-08-01T00:00:00.000Z",
    applicabilityCriteria: { domains: ["project_management", "delivery"] },
    scoringMethodology: DEFAULT_MATURITY_METHODOLOGY,
  },
  {
    id: "sys-pkg-eu-ai-act-2024",
    isSystem: true,
    slug: "eu-ai-act",
    name: "EU AI Act (Reg. 2024/1689)",
    edition: "2024/1689",
    issuingAuthority: "EU",
    conformanceMode: "regulatory_readiness",
    sourceEditionRef: "Regulation (EU) 2024/1689 (OJ L 2024/1689)",
    contentOrigin: "public_authoritative",
    licenseNotice: PUBLIC_AUTHORITATIVE_EU_NOTICE,
    reviewStatus: "reviewed",
    status: "active",
    effectiveDate: "2024-08-01T00:00:00.000Z",
    applicabilityCriteria: { domains: ["ai", "regulatory", "eu"] },
    scoringMethodology: DEFAULT_MATURITY_METHODOLOGY,
  },
  {
    id: "sys-pkg-gdpr-2016",
    isSystem: true,
    slug: "gdpr",
    name: "GDPR (Reg. 2016/679)",
    edition: "2016/679",
    issuingAuthority: "EU",
    conformanceMode: "regulatory_readiness",
    sourceEditionRef: "Regulation (EU) 2016/679 (GDPR)",
    contentOrigin: "public_authoritative",
    licenseNotice: PUBLIC_AUTHORITATIVE_EU_NOTICE,
    reviewStatus: "reviewed",
    status: "active",
    effectiveDate: "2018-05-25T00:00:00.000Z",
    applicabilityCriteria: { domains: ["privacy", "regulatory", "eu"] },
    scoringMethodology: DEFAULT_MATURITY_METHODOLOGY,
  },
];

export const STARTER_STANDARD_CONTROLS: readonly StandardControlDef[] = [
  // ISO 9001:2015 (internal_interpretation -> authoritativeText: null)
  {
    id: "sys-ctrl-iso9001-4-1",
    packageId: "sys-pkg-iso-9001-2015",
    controlCode: "4.1",
    dimension: "iso_alignment",
    category: "Context",
    title: "Context and scope definition",
    authoritativeRef: "ISO 9001:2015 Clause 4.1",
    authoritativeText: null,
    interpretationSummary:
      "Identify internal and external issues relevant to quality objectives and document how they affect intended outcomes.",
    assessmentQuestions: [
      "Are internal and external context factors clearly stated and tied to scope?",
    ],
    evidenceRequirements: ["Scope or context section in deliverable"],
    deterministicRules: [
      {
        kind: "required_section",
        id: "iso9001-4-1-sec",
        headingPattern: "Context|Scope|Purpose",
        minCharsAfterHeading: 40,
        mandatory: true,
      },
    ],
    mandatory: true,
    severity: "high",
    weight: 1,
  },
  {
    id: "sys-ctrl-iso9001-6-1",
    packageId: "sys-pkg-iso-9001-2015",
    controlCode: "6.1",
    dimension: "risk_exposure",
    category: "Planning",
    title: "Actions to address risks and opportunities",
    authoritativeRef: "ISO 9001:2015 Clause 6.1",
    authoritativeText: null,
    interpretationSummary:
      "Document quality risks and opportunities alongside planned preventive actions and ownership.",
    assessmentQuestions: [
      "Are risks paired with concrete mitigation owners and review criteria?",
    ],
    evidenceRequirements: ["Risk and opportunity register or section"],
    deterministicRules: [
      {
        kind: "required_section",
        id: "iso9001-6-1-sec",
        headingPattern: "Risk|Opportunit",
        minCharsAfterHeading: 30,
        mandatory: false,
      },
    ],
    mandatory: false,
    severity: "medium",
    weight: 1,
  },
  {
    id: "sys-ctrl-iso9001-7-5",
    packageId: "sys-pkg-iso-9001-2015",
    controlCode: "7.5",
    dimension: "traceability",
    category: "Support",
    title: "Documented information control",
    authoritativeRef: "ISO 9001:2015 Clause 7.5",
    authoritativeText: null,
    interpretationSummary:
      "Ensure deliverables carry version metadata, source traceability, and review/approval references.",
    assessmentQuestions: [
      "Does the artifact include version or citation traceability?",
    ],
    evidenceRequirements: ["Version identifier and supporting citations"],
    deterministicRules: [
      {
        kind: "min_citations",
        id: "iso9001-7-5-cit",
        minCount: 1,
        mandatory: false,
      },
    ],
    mandatory: false,
    severity: "medium",
    weight: 1,
  },

  // ISO/IEC 27001:2022 (internal_interpretation -> authoritativeText: null)
  {
    id: "sys-ctrl-iso27001-5-1",
    packageId: "sys-pkg-iso-27001-2022",
    controlCode: "A.5.1",
    dimension: "iso_alignment",
    category: "Organizational",
    title: "Information security policies",
    authoritativeRef: "ISO/IEC 27001:2022 Annex A.5.1",
    authoritativeText: null,
    interpretationSummary:
      "Define, approve, publish, and periodically review information security policies aligned with organizational direction.",
    assessmentQuestions: [
      "Is policy ownership and review cadence explicitly recorded?",
    ],
    evidenceRequirements: ["Approved security policy with owner and review date"],
    deterministicRules: [
      {
        kind: "required_section",
        id: "iso27001-5-1-sec",
        headingPattern: "Security\\s+Policy|Governance|Ownership",
        minCharsAfterHeading: 40,
        mandatory: true,
      },
    ],
    mandatory: true,
    severity: "critical",
    weight: 1.5,
  },
  {
    id: "sys-ctrl-iso27001-5-31",
    packageId: "sys-pkg-iso-27001-2022",
    controlCode: "A.5.31",
    dimension: "regulatory_compliance",
    category: "Organizational",
    title: "Legal, statutory, regulatory, and contractual requirements",
    authoritativeRef: "ISO/IEC 27001:2022 Annex A.5.31",
    authoritativeText: null,
    interpretationSummary:
      "Identify, document, and keep current all applicable legal, regulatory, and contractual security obligations.",
    assessmentQuestions: [
      "Are applicable laws, regulations, and contracts explicitly mapped?",
    ],
    evidenceRequirements: ["Obligations register or compliance mapping section"],
    deterministicRules: [
      {
        kind: "required_section",
        id: "iso27001-5-31-sec",
        headingPattern: "Legal|Regulatory|Compliance|Obligation",
        minCharsAfterHeading: 30,
        mandatory: true,
      },
    ],
    mandatory: true,
    severity: "high",
    weight: 1.25,
  },
  {
    id: "sys-ctrl-iso27001-8-24",
    packageId: "sys-pkg-iso-27001-2022",
    controlCode: "A.8.24",
    dimension: "evidence_quality",
    category: "Technological",
    title: "Use of cryptography and evidence freshness",
    authoritativeRef: "ISO/IEC 27001:2022 Annex A.8.24",
    authoritativeText: null,
    interpretationSummary:
      "Specify rules for effective cryptographic protection, key handling, and current supporting evidence.",
    assessmentQuestions: [
      "Are encryption and integrity mechanisms documented with fresh evidence?",
    ],
    evidenceRequirements: ["Current architecture or control verification evidence"],
    deterministicRules: [
      {
        kind: "freshness_max_days",
        id: "iso27001-8-24-fresh",
        maxDays: 365,
        mandatory: false,
      },
    ],
    mandatory: false,
    severity: "high",
    weight: 1,
  },

  // ISO/IEC 42001:2023 (internal_interpretation -> authoritativeText: null)
  {
    id: "sys-ctrl-iso42001-4-1",
    packageId: "sys-pkg-iso-42001-2023",
    controlCode: "4.1",
    dimension: "iso_alignment",
    category: "Context",
    title: "AI management system context and role",
    authoritativeRef: "ISO/IEC 42001:2023 Clause 4.1",
    authoritativeText: null,
    interpretationSummary:
      "Clarify the organization's AI role (provider, developer, deployer, or user) and relevant internal/external factors.",
    assessmentQuestions: [
      "Is the organization's AI lifecycle role clearly defined?",
    ],
    evidenceRequirements: ["AI scope and role statement"],
    deterministicRules: [
      {
        kind: "required_section",
        id: "iso42001-4-1-sec",
        headingPattern: "Scope|Role|Context",
        minCharsAfterHeading: 40,
        mandatory: true,
      },
    ],
    mandatory: true,
    severity: "high",
    weight: 1,
  },
  {
    id: "sys-ctrl-iso42001-6-1-2",
    packageId: "sys-pkg-iso-42001-2023",
    controlCode: "A.6.1.2",
    dimension: "iso_alignment",
    category: "AI Impact",
    title: "AI system impact assessment",
    authoritativeRef: "ISO/IEC 42001:2023 Annex A.6.1.2",
    authoritativeText: null,
    interpretationSummary:
      "Assess potential impacts on individuals, groups, and society across the AI lifecycle and tie findings to mitigations.",
    assessmentQuestions: [
      "Does the artifact document AI impact assessment findings and mitigations?",
    ],
    evidenceRequirements: ["AI impact assessment record with citations"],
    deterministicRules: [
      {
        kind: "required_section",
        id: "iso42001-6-1-2-sec",
        headingPattern: "Impact\\s+Assessment|AI\\s+Risk",
        minCharsAfterHeading: 50,
        mandatory: true,
      },
      {
        kind: "min_citations",
        id: "iso42001-6-1-2-cit",
        minCount: 1,
        mandatory: false,
      },
    ],
    mandatory: true,
    severity: "critical",
    weight: 1.5,
  },
  {
    id: "sys-ctrl-iso42001-6-2-6",
    packageId: "sys-pkg-iso-42001-2023",
    controlCode: "A.6.2.6",
    dimension: "traceability",
    category: "Operation",
    title: "AI system operation, monitoring, and logging",
    authoritativeRef: "ISO/IEC 42001:2023 Annex A.6.2.6",
    authoritativeText: null,
    interpretationSummary:
      "Define runtime event logging, audit trails, and monitoring practices to support incident investigation and accountability.",
    assessmentQuestions: [
      "Are logging, retention, and dispute/incident monitoring processes specified?",
    ],
    evidenceRequirements: ["Logging policy or audit architecture evidence"],
    deterministicRules: [
      {
        kind: "max_unresolved_disputes",
        id: "iso42001-6-2-6-disp",
        maxCount: 0,
        mandatory: false,
      },
    ],
    mandatory: false,
    severity: "high",
    weight: 1,
  },

  // ISO 31000:2018 (internal_interpretation -> authoritativeText: null)
  {
    id: "sys-ctrl-iso31000-5-2",
    packageId: "sys-pkg-iso-31000-2018",
    controlCode: "5.2",
    dimension: "risk_exposure",
    category: "Framework",
    title: "Leadership commitment and risk accountability",
    authoritativeRef: "ISO 31000:2018 Clause 5.2",
    authoritativeText: null,
    interpretationSummary:
      "Assign explicit executive ownership and accountability for risk management integration and oversight.",
    assessmentQuestions: ["Are risk owners clearly named for major risks?"],
    evidenceRequirements: ["Named owner or accountability statement"],
    deterministicRules: [
      {
        kind: "regex_match",
        id: "iso31000-5-2-owner",
        pattern: "owner|accountab|sponsor",
        mandatory: false,
      },
    ],
    mandatory: false,
    severity: "medium",
    weight: 1,
  },
  {
    id: "sys-ctrl-iso31000-6-4",
    packageId: "sys-pkg-iso-31000-2018",
    controlCode: "6.4",
    dimension: "risk_exposure",
    category: "Process",
    title: "Risk identification, analysis, and evaluation",
    authoritativeRef: "ISO 31000:2018 Clause 6.4",
    authoritativeText: null,
    interpretationSummary:
      "Systematically identify risks, evaluate likelihood and consequence, and prioritize treatment against criteria.",
    assessmentQuestions: [
      "Are risks scored consistently for likelihood and impact?",
    ],
    evidenceRequirements: ["Structured risk assessment section"],
    deterministicRules: [
      {
        kind: "required_section",
        id: "iso31000-6-4-sec",
        headingPattern: "Risk\\s+Assessment|Risk\\s+Analysis|Risks",
        minCharsAfterHeading: 40,
        mandatory: true,
      },
    ],
    mandatory: true,
    severity: "high",
    weight: 1.25,
  },
  {
    id: "sys-ctrl-iso31000-6-5",
    packageId: "sys-pkg-iso-31000-2018",
    controlCode: "6.5",
    dimension: "operational_effectiveness",
    category: "Process",
    title: "Risk treatment planning",
    authoritativeRef: "ISO 31000:2018 Clause 6.5",
    authoritativeText: null,
    interpretationSummary:
      "Select risk treatment options, document residual risk acceptance, and establish review milestones.",
    assessmentQuestions: ["Are residual risks and mitigations documented?"],
    evidenceRequirements: ["Mitigation plan with target dates"],
    deterministicRules: [
      {
        kind: "regex_match",
        id: "iso31000-6-5-mitig",
        pattern: "mitigat|treatment|residual",
        mandatory: false,
      },
    ],
    mandatory: false,
    severity: "medium",
    weight: 1,
  },

  // ISO 21502:2020 (internal_interpretation -> authoritativeText: null)
  {
    id: "sys-ctrl-iso21502-6-2",
    packageId: "sys-pkg-iso-21502-2020",
    controlCode: "6.2",
    dimension: "industry_standards",
    category: "Governance",
    title: "Project governance and business case alignment",
    authoritativeRef: "ISO 21502:2020 Clause 6.2",
    authoritativeText: null,
    interpretationSummary:
      "Define project sponsorship, decision gates, and alignment between deliverables and business justification.",
    assessmentQuestions: ["Are governance gates and objectives articulated?"],
    evidenceRequirements: ["Governance or objectives section"],
    deterministicRules: [
      {
        kind: "required_section",
        id: "iso21502-6-2-sec",
        headingPattern: "Governance|Objectives|Business\\s+Case",
        minCharsAfterHeading: 30,
        mandatory: true,
      },
    ],
    mandatory: true,
    severity: "medium",
    weight: 1,
  },
  {
    id: "sys-ctrl-iso21502-7-4",
    packageId: "sys-pkg-iso-21502-2020",
    controlCode: "7.4",
    dimension: "completeness",
    category: "Planning",
    title: "Scope definition and baseline",
    authoritativeRef: "ISO 21502:2020 Clause 7.4",
    authoritativeText: null,
    interpretationSummary:
      "Document deliverables, boundaries, exclusions, and acceptance criteria to establish a verifiable baseline.",
    assessmentQuestions: ["Are in-scope and out-of-scope items explicit?"],
    evidenceRequirements: ["Scope baseline statement"],
    deterministicRules: [
      {
        kind: "required_section",
        id: "iso21502-7-4-sec",
        headingPattern: "Scope|Deliverables|Acceptance",
        minCharsAfterHeading: 30,
        mandatory: false,
      },
    ],
    mandatory: false,
    severity: "medium",
    weight: 1,
  },
  {
    id: "sys-ctrl-iso21502-7-10",
    packageId: "sys-pkg-iso-21502-2020",
    controlCode: "7.10",
    dimension: "risk_exposure",
    category: "Delivery",
    title: "Managing project risk and issues",
    authoritativeRef: "ISO 21502:2020 Clause 7.10",
    authoritativeText: null,
    interpretationSummary:
      "Track project risks, issues, escalation paths, and contingency responses throughout execution.",
    assessmentQuestions: ["Are key project risks linked to response plans?"],
    evidenceRequirements: ["Risk and issue section"],
    deterministicRules: [
      {
        kind: "regex_match",
        id: "iso21502-7-10-risk",
        pattern: "risk|issue|contingency",
        mandatory: false,
      },
    ],
    mandatory: false,
    severity: "medium",
    weight: 1,
  },

  // NIST CSF 2.0 (public_authoritative)
  {
    id: "sys-ctrl-nistcsf-gv-oc-01",
    packageId: "sys-pkg-nist-csf-2-0",
    controlCode: "GV.OC-01",
    dimension: "nist_alignment",
    category: "Govern",
    title: "Organizational mission and cybersecurity context",
    authoritativeRef: "NIST CSF 2.0 GV.OC-01",
    authoritativeText:
      "The organizational mission is understood and informs cybersecurity risk management.",
    interpretationSummary:
      "Connect cybersecurity risk priorities directly to the organization's mission and core service objectives.",
    assessmentQuestions: [
      "Does the artifact link security priorities to mission outcomes?",
    ],
    evidenceRequirements: ["Mission/context section tied to security goals"],
    deterministicRules: [
      {
        kind: "required_section",
        id: "nistcsf-gv-oc-01-sec",
        headingPattern: "Mission|Context|Objective",
        minCharsAfterHeading: 30,
        mandatory: true,
      },
    ],
    mandatory: true,
    severity: "high",
    weight: 1,
  },
  {
    id: "sys-ctrl-nistcsf-gv-rm-01",
    packageId: "sys-pkg-nist-csf-2-0",
    controlCode: "GV.RM-01",
    dimension: "risk_exposure",
    category: "Govern",
    title: "Risk management objectives",
    authoritativeRef: "NIST CSF 2.0 GV.RM-01",
    authoritativeText:
      "Risk management objectives are established and agreed to by organizational stakeholders.",
    interpretationSummary:
      "State agreed risk tolerance thresholds and stakeholders responsible for approving exceptions.",
    assessmentQuestions: [
      "Are risk appetite/objectives agreed and documented?",
    ],
    evidenceRequirements: ["Approved risk objectives and stakeholder sign-off"],
    deterministicRules: [
      {
        kind: "required_section",
        id: "nistcsf-gv-rm-01-sec",
        headingPattern: "Risk|Tolerance|Appetite",
        minCharsAfterHeading: 30,
        mandatory: false,
      },
    ],
    mandatory: false,
    severity: "high",
    weight: 1,
  },
  {
    id: "sys-ctrl-nistcsf-id-ra-01",
    packageId: "sys-pkg-nist-csf-2-0",
    controlCode: "ID.RA-01",
    dimension: "evidence_quality",
    category: "Identify",
    title: "Asset vulnerability identification",
    authoritativeRef: "NIST CSF 2.0 ID.RA-01",
    authoritativeText:
      "Vulnerabilities in assets are identified, validated, and recorded.",
    interpretationSummary:
      "Record validated vulnerabilities and gaps with fresh, verifiable evidence citations.",
    assessmentQuestions: [
      "Are identified gaps backed by fresh evidence citations?",
    ],
    evidenceRequirements: ["Recent scan, audit, or evidence citations"],
    deterministicRules: [
      {
        kind: "min_citations",
        id: "nistcsf-id-ra-01-cit",
        minCount: 1,
        mandatory: false,
      },
    ],
    mandatory: false,
    severity: "high",
    weight: 1,
  },

  // NIST AI RMF 1.0 (public_authoritative)
  {
    id: "sys-ctrl-nistai-gov-1-1",
    packageId: "sys-pkg-nist-ai-rmf-1-0",
    controlCode: "GOVERN-1.1",
    dimension: "nist_alignment",
    category: "Govern",
    title: "Legal and regulatory requirements understood",
    authoritativeRef: "NIST AI RMF 1.0 GOVERN 1.1",
    authoritativeText:
      "Legal and regulatory requirements involving AI are understood, managed, and documented.",
    interpretationSummary:
      "Document applicable AI laws, regulations, and internal governance obligations with clear ownership.",
    assessmentQuestions: [
      "Are applicable AI legal and regulatory obligations documented?",
    ],
    evidenceRequirements: ["Regulatory obligation summary"],
    deterministicRules: [
      {
        kind: "required_section",
        id: "nistai-gov-1-1-sec",
        headingPattern: "Regulatory|Legal|Compliance|Governance",
        minCharsAfterHeading: 40,
        mandatory: true,
      },
    ],
    mandatory: true,
    severity: "critical",
    weight: 1.5,
  },
  {
    id: "sys-ctrl-nistai-map-1-1",
    packageId: "sys-pkg-nist-ai-rmf-1-0",
    controlCode: "MAP-1.1",
    dimension: "nist_alignment",
    category: "Map",
    title: "Intended purpose and context mapped",
    authoritativeRef: "NIST AI RMF 1.0 MAP 1.1",
    authoritativeText:
      "Intended purposes, potentially beneficial uses, context-specific laws, norms and expectations, and prospective settings in which the AI system will be deployed are understood and documented.",
    interpretationSummary:
      "Specify intended use, deployment setting, affected stakeholders, and potential misuse risks.",
    assessmentQuestions: [
      "Are intended purpose, deployment context, and affected groups documented?",
    ],
    evidenceRequirements: ["System card or impact context documentation"],
    deterministicRules: [
      {
        kind: "required_section",
        id: "nistai-map-1-1-sec",
        headingPattern: "Intended\\s+Use|Purpose|Impact|Context",
        minCharsAfterHeading: 40,
        mandatory: true,
      },
    ],
    mandatory: true,
    severity: "high",
    weight: 1.25,
  },
  {
    id: "sys-ctrl-nistai-meas-2-5",
    packageId: "sys-pkg-nist-ai-rmf-1-0",
    controlCode: "MEASURE-2.5",
    dimension: "consistency",
    category: "Measure",
    title: "Validity and reliability evaluated",
    authoritativeRef: "NIST AI RMF 1.0 MEASURE 2.5",
    authoritativeText:
      "The AI system to be deployed is demonstrated to be valid and reliable.",
    interpretationSummary:
      "Evaluate system accuracy, consistency, and absence of unresolved factual contradictions before deployment.",
    assessmentQuestions: [
      "Are validation metrics reported without unresolved contradictions?",
    ],
    evidenceRequirements: ["Evaluation results and dispute status"],
    deterministicRules: [
      {
        kind: "max_unresolved_disputes",
        id: "nistai-meas-2-5-disp",
        maxCount: 0,
        mandatory: false,
      },
    ],
    mandatory: false,
    severity: "high",
    weight: 1,
  },

  // NIST SP 800-53 Rev. 5 (public_authoritative)
  {
    id: "sys-ctrl-nist80053-ac-1",
    packageId: "sys-pkg-nist-800-53-r5",
    controlCode: "AC-1",
    dimension: "nist_alignment",
    category: "Access Control",
    title: "Access control policy and procedures",
    authoritativeRef: "NIST SP 800-53 Rev. 5 AC-1",
    authoritativeText:
      "Develop, document, and disseminate an access control policy and procedures to facilitate implementation of the access control policy and controls.",
    interpretationSummary:
      "Maintain documented, approved access control policies with defined roles, scope, and review cycles.",
    assessmentQuestions: ["Are access control roles and policies documented?"],
    evidenceRequirements: ["Access control policy reference"],
    deterministicRules: [
      {
        kind: "required_section",
        id: "nist80053-ac-1-sec",
        headingPattern: "Access\\s+Control|Permissions|Authorization|Security",
        minCharsAfterHeading: 30,
        mandatory: true,
      },
    ],
    mandatory: true,
    severity: "high",
    weight: 1,
  },
  {
    id: "sys-ctrl-nist80053-au-2",
    packageId: "sys-pkg-nist-800-53-r5",
    controlCode: "AU-2",
    dimension: "traceability",
    category: "Audit and Accountability",
    title: "Event logging",
    authoritativeRef: "NIST SP 800-53 Rev. 5 AU-2",
    authoritativeText:
      "Identify the types of events that the system is capable of logging in support of the audit function.",
    interpretationSummary:
      "Specify security- and governance-relevant event logs and verify tamper-evident retention expectations.",
    assessmentQuestions: ["Are auditable event types explicitly defined?"],
    evidenceRequirements: ["Audit logging specification"],
    deterministicRules: [
      {
        kind: "regex_match",
        id: "nist80053-au-2-log",
        pattern: "audit|logging|event\\s+log|traceab",
        mandatory: false,
      },
    ],
    mandatory: false,
    severity: "high",
    weight: 1,
  },
  {
    id: "sys-ctrl-nist80053-ra-3",
    packageId: "sys-pkg-nist-800-53-r5",
    controlCode: "RA-3",
    dimension: "risk_exposure",
    category: "Risk Assessment",
    title: "Risk assessment",
    authoritativeRef: "NIST SP 800-53 Rev. 5 RA-3",
    authoritativeText:
      "Conduct a risk assessment of the system and its operating environment and document the results.",
    interpretationSummary:
      "Perform periodic risk assessments covering threats, vulnerabilities, likelihood, and impact.",
    assessmentQuestions: ["Is a current risk assessment documented?"],
    evidenceRequirements: ["Risk assessment artifact"],
    deterministicRules: [
      {
        kind: "required_section",
        id: "nist80053-ra-3-sec",
        headingPattern: "Risk\\s+Assessment|Risk\\s+Analysis|Risks",
        minCharsAfterHeading: 40,
        mandatory: true,
      },
    ],
    mandatory: true,
    severity: "high",
    weight: 1.25,
  },

  // COBIT 2019 (internal_interpretation -> authoritativeText: null)
  {
    id: "sys-ctrl-cobit-edm03",
    packageId: "sys-pkg-cobit-2019",
    controlCode: "EDM03",
    dimension: "organizational_policies",
    category: "EDM",
    title: "Ensured risk optimization",
    authoritativeRef: "COBIT 2019 EDM03",
    authoritativeText: null,
    interpretationSummary:
      "Confirm enterprise IT risk appetite and tolerances are articulated, monitored, and aligned with governance oversight.",
    assessmentQuestions: [
      "Does the artifact establish IT risk appetite and escalation criteria?",
    ],
    evidenceRequirements: ["Governance risk statement"],
    deterministicRules: [
      {
        kind: "required_section",
        id: "cobit-edm03-sec",
        headingPattern: "Risk|Governance",
        minCharsAfterHeading: 30,
        mandatory: true,
      },
    ],
    mandatory: true,
    severity: "high",
    weight: 1,
  },
  {
    id: "sys-ctrl-cobit-apo12",
    packageId: "sys-pkg-cobit-2019",
    controlCode: "APO12",
    dimension: "risk_exposure",
    category: "APO",
    title: "Managed risk",
    authoritativeRef: "COBIT 2019 APO12",
    authoritativeText: null,
    interpretationSummary:
      "Continuously collect risk data, evaluate exposure, and maintain an up-to-date risk profile.",
    assessmentQuestions: ["Are risk data sources cited and current?"],
    evidenceRequirements: ["Current risk profile with citations"],
    deterministicRules: [
      {
        kind: "min_citations",
        id: "cobit-apo12-cit",
        minCount: 1,
        mandatory: false,
      },
    ],
    mandatory: false,
    severity: "medium",
    weight: 1,
  },
  {
    id: "sys-ctrl-cobit-mea03",
    packageId: "sys-pkg-cobit-2019",
    controlCode: "MEA03",
    dimension: "regulatory_compliance",
    category: "MEA",
    title: "Managed compliance with external requirements",
    authoritativeRef: "COBIT 2019 MEA03",
    authoritativeText: null,
    interpretationSummary:
      "Monitor compliance with applicable laws, regulations, and contracts and report assurance gaps.",
    assessmentQuestions: [
      "Are external compliance requirements identified and tracked?",
    ],
    evidenceRequirements: ["External compliance tracking summary"],
    deterministicRules: [
      {
        kind: "required_section",
        id: "cobit-mea03-sec",
        headingPattern: "Compliance|Regulatory|External\\s+Requirements",
        minCharsAfterHeading: 30,
        mandatory: false,
      },
    ],
    mandatory: false,
    severity: "high",
    weight: 1,
  },

  // PMBOK Guide 7th Ed. (internal_interpretation -> authoritativeText: null)
  {
    id: "sys-ctrl-pmbok-dom-del",
    packageId: "sys-pkg-pmbok-7",
    controlCode: "PMBOK-DEL-01",
    dimension: "industry_standards",
    category: "Delivery",
    title: "Delivery performance domain outcomes",
    authoritativeRef: "PMBOK Guide 7th Ed. — Delivery Performance Domain",
    authoritativeText: null,
    interpretationSummary:
      "Confirm deliverables, acceptance criteria, and business value outcomes are clearly defined and traceable.",
    assessmentQuestions: ["Are deliverables and value outcomes clear?"],
    evidenceRequirements: ["Deliverables and acceptance criteria section"],
    deterministicRules: [
      {
        kind: "required_section",
        id: "pmbok-del-01-sec",
        headingPattern: "Deliverables|Outcomes|Objectives|Scope",
        minCharsAfterHeading: 30,
        mandatory: true,
      },
    ],
    mandatory: true,
    severity: "medium",
    weight: 1,
  },
  {
    id: "sys-ctrl-pmbok-dom-unc",
    packageId: "sys-pkg-pmbok-7",
    controlCode: "PMBOK-UNC-01",
    dimension: "risk_exposure",
    category: "Uncertainty",
    title: "Uncertainty and risk navigation",
    authoritativeRef: "PMBOK Guide 7th Ed. — Uncertainty Performance Domain",
    authoritativeText: null,
    interpretationSummary:
      "Identify delivery uncertainties, assumptions, and concrete mitigation/contingency actions.",
    assessmentQuestions: [
      "Are key assumptions, risks, and contingencies captured?",
    ],
    evidenceRequirements: ["Risk and assumption summary"],
    deterministicRules: [
      {
        kind: "regex_match",
        id: "pmbok-unc-01-reg",
        pattern: "assumption|risk|uncertaint|mitigat",
        mandatory: false,
      },
    ],
    mandatory: false,
    severity: "medium",
    weight: 1,
  },
  {
    id: "sys-ctrl-pmbok-dom-meas",
    packageId: "sys-pkg-pmbok-7",
    controlCode: "PMBOK-MEAS-01",
    dimension: "operational_effectiveness",
    category: "Measurement",
    title: "Measurement and KPI tracking",
    authoritativeRef: "PMBOK Guide 7th Ed. — Measurement Performance Domain",
    authoritativeText: null,
    interpretationSummary:
      "Define measurable KPIs or quantitative formulas linking execution progress to expected benefits.",
    assessmentQuestions: [
      "Are quantitative KPIs or spreadsheet formulas provided?",
    ],
    evidenceRequirements: ["KPI table or formula-backed model"],
    deterministicRules: [
      {
        kind: "sheet_formula_required",
        id: "pmbok-meas-01-form",
        minFormulaCount: 1,
        mandatory: false,
      },
    ],
    mandatory: false,
    severity: "low",
    weight: 1,
  },

  // EU AI Act (Reg. 2024/1689) (public_authoritative)
  {
    id: "sys-ctrl-euai-art-9",
    packageId: "sys-pkg-eu-ai-act-2024",
    controlCode: "Art.9",
    dimension: "regulatory_compliance",
    category: "High-Risk AI",
    title: "Risk management system",
    authoritativeRef: "Regulation (EU) 2024/1689 Article 9",
    authoritativeText:
      "A risk management system shall be established, implemented, documented and maintained in relation to high-risk AI systems.",
    interpretationSummary:
      "Maintain a documented lifecycle AI risk management system covering reasonably foreseeable risks and mitigations.",
    assessmentQuestions: [
      "Does the artifact document continuous lifecycle AI risk identification and mitigation?",
    ],
    evidenceRequirements: ["Lifecycle AI risk management documentation"],
    deterministicRules: [
      {
        kind: "required_section",
        id: "euai-art-9-sec",
        headingPattern: "Risk\\s+Management|Risk\\s+Assessment|AI\\s+Risk",
        minCharsAfterHeading: 50,
        mandatory: true,
      },
    ],
    mandatory: true,
    severity: "critical",
    weight: 1.5,
  },
  {
    id: "sys-ctrl-euai-art-11",
    packageId: "sys-pkg-eu-ai-act-2024",
    controlCode: "Art.11",
    dimension: "completeness",
    category: "High-Risk AI",
    title: "Technical documentation",
    authoritativeRef: "Regulation (EU) 2024/1689 Article 11",
    authoritativeText:
      "The technical documentation of a high-risk AI system shall be drawn up before that system is placed on the market or put into service and shall be kept up-to date.",
    interpretationSummary:
      "Provide up-to-date technical documentation detailing intended purpose, architecture, data governance, and evidence citations.",
    assessmentQuestions: [
      "Is technical documentation complete and linked to evidence sources?",
    ],
    evidenceRequirements: ["Technical documentation with citations"],
    deterministicRules: [
      {
        kind: "min_citations",
        id: "euai-art-11-cit",
        minCount: 2,
        mandatory: false,
      },
    ],
    mandatory: true,
    severity: "high",
    weight: 1.25,
  },
  {
    id: "sys-ctrl-euai-art-14",
    packageId: "sys-pkg-eu-ai-act-2024",
    controlCode: "Art.14",
    dimension: "regulatory_compliance",
    category: "High-Risk AI",
    title: "Human oversight",
    authoritativeRef: "Regulation (EU) 2024/1689 Article 14",
    authoritativeText:
      "High-risk AI systems shall be designed and developed in such a way that they can be effectively overseen by natural persons during the period in which they are in use.",
    interpretationSummary:
      "Document human-in-the-loop oversight controls, escalation thresholds, and override/stop authority.",
    assessmentQuestions: [
      "Are human oversight, escalation, and stop/override controls described?",
    ],
    evidenceRequirements: ["Human oversight procedure"],
    deterministicRules: [
      {
        kind: "regex_match",
        id: "euai-art-14-oversight",
        pattern: "human\\s+oversight|human-in-the-loop|override|approval",
        mandatory: true,
      },
    ],
    mandatory: true,
    severity: "critical",
    weight: 1.5,
  },

  // GDPR (Reg. 2016/679) (public_authoritative)
  {
    id: "sys-ctrl-gdpr-art-5",
    packageId: "sys-pkg-gdpr-2016",
    controlCode: "Art.5",
    dimension: "regulatory_compliance",
    category: "Principles",
    title: "Lawfulness, fairness, transparency, and data minimization",
    authoritativeRef: "Regulation (EU) 2016/679 Article 5",
    authoritativeText:
      "Personal data shall be processed lawfully, fairly and in a transparent manner and be adequate, relevant and limited to what is necessary.",
    interpretationSummary:
      "Confirm personal data processing specifies purpose limitation, minimization, retention bounds, and transparency.",
    assessmentQuestions: [
      "Are data minimization, purpose limitation, and retention addressed?",
    ],
    evidenceRequirements: ["Data handling and retention statement"],
    deterministicRules: [
      {
        kind: "required_section",
        id: "gdpr-art-5-sec",
        headingPattern: "Privacy|Personal\\s+Data|Data\\s+Protection|Retention",
        minCharsAfterHeading: 40,
        mandatory: true,
      },
    ],
    mandatory: true,
    severity: "critical",
    weight: 1.5,
  },
  {
    id: "sys-ctrl-gdpr-art-32",
    packageId: "sys-pkg-gdpr-2016",
    controlCode: "Art.32",
    dimension: "evidence_quality",
    category: "Security",
    title: "Security of processing",
    authoritativeRef: "Regulation (EU) 2016/679 Article 32",
    authoritativeText:
      "The controller and the processor shall implement appropriate technical and organisational measures to ensure a level of security appropriate to the risk.",
    interpretationSummary:
      "Document technical and organizational security controls commensurate with privacy risk, supported by current evidence.",
    assessmentQuestions: [
      "Are appropriate security safeguards documented with fresh evidence?",
    ],
    evidenceRequirements: ["Security measures and review evidence"],
    deterministicRules: [
      {
        kind: "freshness_max_days",
        id: "gdpr-art-32-fresh",
        maxDays: 365,
        mandatory: false,
      },
    ],
    mandatory: true,
    severity: "high",
    weight: 1.25,
  },
  {
    id: "sys-ctrl-gdpr-art-35",
    packageId: "sys-pkg-gdpr-2016",
    controlCode: "Art.35",
    dimension: "risk_exposure",
    category: "Impact Assessment",
    title: "Data protection impact assessment (DPIA)",
    authoritativeRef: "Regulation (EU) 2016/679 Article 35",
    authoritativeText:
      "Where a type of processing is likely to result in a high risk to the rights and freedoms of natural persons, the controller shall carry out an assessment of the impact.",
    interpretationSummary:
      "Evaluate whether high-risk personal data processing triggers a DPIA and document necessity, proportionality, and mitigations.",
    assessmentQuestions: [
      "Is DPIA applicability assessed and documented when high-risk processing exists?",
    ],
    evidenceRequirements: ["DPIA screening or full DPIA report"],
    deterministicRules: [
      {
        kind: "regex_match",
        id: "gdpr-art-35-dpia",
        pattern: "dpia|impact\\s+assessment|data\\s+protection\\s+impact",
        mandatory: false,
      },
    ],
    mandatory: false,
    severity: "high",
    weight: 1.25,
  },
];

export const STARTER_CONTROL_MAPPINGS: readonly StandardControlMappingDef[] = [
  {
    id: "sys-map-iso42001-nistai-map",
    sourceControlId: "sys-ctrl-iso42001-6-1-2",
    targetControlId: "sys-ctrl-nistai-map-1-1",
    relationship: "equivalent_intent",
    rationale:
      "Both require documenting intended AI use, context, and impact considerations; evaluate each package's criteria independently.",
  },
  {
    id: "sys-map-iso42001-euai-art9",
    sourceControlId: "sys-ctrl-iso42001-6-1-2",
    targetControlId: "sys-ctrl-euai-art-9",
    relationship: "stricter_than",
    rationale:
      "EU AI Act Article 9 imposes statutory lifecycle risk management obligations beyond general impact assessment summaries.",
  },
  {
    id: "sys-map-iso42001-gdpr-dpia",
    sourceControlId: "sys-ctrl-iso42001-6-1-2",
    targetControlId: "sys-ctrl-gdpr-art-35",
    relationship: "partial_overlap",
    rationale:
      "AI impact assessments may inform DPIA screening, but personal data rights and proportionality still require independent GDPR evaluation.",
  },
  {
    id: "sys-map-iso27001-nistai-gov",
    sourceControlId: "sys-ctrl-iso27001-5-31",
    targetControlId: "sys-ctrl-nistai-gov-1-1",
    relationship: "supports",
    rationale:
      "An ISMS legal/regulatory register supports AI-specific regulatory mapping in NIST AI RMF GOVERN 1.1.",
  },
  {
    id: "sys-map-iso27001-cobit-mea03",
    sourceControlId: "sys-ctrl-iso27001-5-31",
    targetControlId: "sys-ctrl-cobit-mea03",
    relationship: "equivalent_intent",
    rationale:
      "Both track compliance with external legal, regulatory, and contractual obligations.",
  },
  {
    id: "sys-map-iso27001-nistcsf-gv-oc",
    sourceControlId: "sys-ctrl-iso27001-5-1",
    targetControlId: "sys-ctrl-nistcsf-gv-oc-01",
    relationship: "partial_overlap",
    rationale:
      "Information security policy governance informs mission-aligned cybersecurity context.",
  },
  {
    id: "sys-map-iso27001-gdpr-art32",
    sourceControlId: "sys-ctrl-iso27001-8-24",
    targetControlId: "sys-ctrl-gdpr-art-32",
    relationship: "supports",
    rationale:
      "Cryptographic and integrity controls contribute evidence toward GDPR Article 32 security measures.",
  },
  {
    id: "sys-map-iso31000-nist80053-ra3",
    sourceControlId: "sys-ctrl-iso31000-6-4",
    targetControlId: "sys-ctrl-nist80053-ra-3",
    relationship: "partial_overlap",
    rationale:
      "General risk identification and analysis overlaps security risk assessment mechanics.",
  },
  {
    id: "sys-map-iso31000-euai-art9",
    sourceControlId: "sys-ctrl-iso31000-6-4",
    targetControlId: "sys-ctrl-euai-art-9",
    relationship: "supports",
    rationale:
      "ISO 31000 risk methodology can support, but does not satisfy on its own, EU AI Act Article 9 lifecycle controls.",
  },
  {
    id: "sys-map-iso31000-cobit-edm03",
    sourceControlId: "sys-ctrl-iso31000-5-2",
    targetControlId: "sys-ctrl-cobit-edm03",
    relationship: "equivalent_intent",
    rationale:
      "Both emphasize leadership accountability and enterprise risk appetite definition.",
  },
  {
    id: "sys-map-iso42001-nist80053-au2",
    sourceControlId: "sys-ctrl-iso42001-6-2-6",
    targetControlId: "sys-ctrl-nist80053-au-2",
    relationship: "equivalent_intent",
    rationale:
      "Both require specifying auditable operational event logs supporting accountability and investigation.",
  },
  {
    id: "sys-map-iso9001-iso21502-scope",
    sourceControlId: "sys-ctrl-iso9001-4-1",
    targetControlId: "sys-ctrl-iso21502-7-4",
    relationship: "supports",
    rationale:
      "Organizational context definition informs project scope boundaries and acceptance baselines.",
  },
  {
    id: "sys-map-iso21502-pmbok-del",
    sourceControlId: "sys-ctrl-iso21502-6-2",
    targetControlId: "sys-ctrl-pmbok-dom-del",
    relationship: "partial_overlap",
    rationale:
      "Project governance alignment overlaps delivery domain outcome traceability.",
  },
  {
    id: "sys-map-iso21502-pmbok-unc",
    sourceControlId: "sys-ctrl-iso21502-7-10",
    targetControlId: "sys-ctrl-pmbok-dom-unc",
    relationship: "equivalent_intent",
    rationale:
      "Both focus on managing project uncertainty, risks, issues, and contingency planning.",
  },
  {
    id: "sys-map-nistcsf-iso31000-rm",
    sourceControlId: "sys-ctrl-nistcsf-gv-rm-01",
    targetControlId: "sys-ctrl-iso31000-6-5",
    relationship: "partial_overlap",
    rationale:
      "Agreed risk objectives guide risk treatment selection and residual risk acceptance.",
  },
  {
    id: "sys-map-iso9001-euai-art11",
    sourceControlId: "sys-ctrl-iso9001-7-5",
    targetControlId: "sys-ctrl-euai-art-11",
    relationship: "stricter_than",
    rationale:
      "EU AI Act Article 11 mandates AI-specific technical documentation beyond general documented information control.",
  },
];

export type StarterCatalogBundle = {
  readonly packages: readonly StandardPackageDef[];
  readonly controls: readonly StandardControlDef[];
  readonly mappings: readonly StandardControlMappingDef[];
};

export function getStarterCatalogBundle(): StarterCatalogBundle {
  return {
    packages: STARTER_STANDARD_PACKAGES,
    controls: STARTER_STANDARD_CONTROLS,
    mappings: STARTER_CONTROL_MAPPINGS,
  };
}
