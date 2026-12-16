import type { IncidentStatus } from './incident.model.js';
import type { DepartmentReviewStage } from './incident.model.js';

/**
 * Where one department sits across its whole investigation → CAPA → review lane. Investigation and
 * CAPA run per department and independently of the others; this collapses the per-department
 * investigation record and review lane into a single stage the UI and the rollup can key off.
 */
export type DepartmentStage = 'INVESTIGATING' | 'CAPA' | 'UNDER_REVIEW' | 'RETURNED' | 'ACCEPTED';

export interface InvestigationLite {
  departmentId: string;
  status: string;
  findings?: string;
}

export interface DepartmentReviewLite {
  departmentId: string;
  stage: DepartmentReviewStage;
}

/** The lead department plus every involved department — each runs its own lane. */
export const expectedDepartmentIds = (incident: {
  departmentId?: string;
  notifiedDepartmentIds?: string[];
}): string[] =>
  [...new Set([incident.departmentId, ...(incident.notifiedDepartmentIds || [])].filter(Boolean) as string[])];

/** This department's current stage, from its own investigation record and review-lane entry. */
export const departmentStageOf = (
  deptId: string,
  investigations: InvestigationLite[],
  reviews: DepartmentReviewLite[]
): DepartmentStage => {
  const review = reviews.find((r) => r.departmentId === deptId);
  if (review?.stage === 'ACCEPTED') return 'ACCEPTED';
  if (review?.stage === 'SUBMITTED') return 'UNDER_REVIEW';
  // Not currently under review (never submitted, or returned for rework): it's a working stage,
  // decided by whether this department's own investigation is complete.
  const inv = investigations.find((i) => i.departmentId === deptId);
  const investigationDone = inv?.status === 'COMPLETED' && Boolean(inv.findings && inv.findings.trim());
  if (investigationDone) return review?.stage === 'RETURNED' ? 'RETURNED' : 'CAPA';
  return 'INVESTIGATING';
};

/** A department may write/edit its CAPA while it is in a working stage (not under review, not accepted). */
export const isCapaWritingStage = (stage: DepartmentStage): boolean => stage === 'CAPA' || stage === 'RETURNED';

export const allDepartmentsAccepted = (
  expected: string[],
  investigations: InvestigationLite[],
  reviews: DepartmentReviewLite[]
): boolean =>
  expected.length > 0 && expected.every((d) => departmentStageOf(d, investigations, reviews) === 'ACCEPTED');

/**
 * The incident's overall status rolled up from its departments' stages, for the post-assignment
 * working phase only (the single-status pre-work and terminal states — SUBMITTED, ASSIGNED,
 * INFO_REQUESTED, REJECTED, RCA_REQUESTED, CLOSED — are driven by the ordinary state machine and
 * are never produced here). PENDING_QUALITY_REVIEW means Quality has something to do: at least one
 * department is awaiting review, or every department is accepted and only the final close remains.
 */
export const rollupWorkingStatus = (
  expected: string[],
  investigations: InvestigationLite[],
  reviews: DepartmentReviewLite[]
): IncidentStatus => {
  const stages = expected.map((d) => departmentStageOf(d, investigations, reviews));
  if (stages.length === 0) return 'UNDER_INVESTIGATION';
  if (stages.some((s) => s === 'UNDER_REVIEW')) return 'PENDING_QUALITY_REVIEW';
  if (stages.every((s) => s === 'ACCEPTED')) return 'PENDING_QUALITY_REVIEW';
  if (stages.some((s) => s === 'CAPA' || s === 'RETURNED')) return 'CAPA_IN_PROGRESS';
  return 'UNDER_INVESTIGATION';
};
