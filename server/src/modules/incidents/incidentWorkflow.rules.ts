import { ROLE_CODES, actsAsQuality } from '../../common/enums/permissions.js';
import type { IncidentStatus, DepartmentReviewStage } from './incident.model.js';
import type { CapaStatus } from '../capa/capa.model.js';
import { departmentStageOf, expectedDepartmentIds } from './incidentProgress.js';

// Pure workflow rules: which action may move an incident from which status to which,
// who may perform it, and which conditions (gates) must hold. No database access here —
// IncidentWorkflowService loads the context and applies the result.

export const WORKFLOW_ACTIONS = [
  'REQUEST_INFO',
  'RESPOND_INFO',
  'REJECT',
  'ASSIGN',
  'RETURN_TO_QUALITY',
  'START_INVESTIGATION',
  'COMPLETE_INVESTIGATION',
  'SUBMIT_CLOSURE',
  'REVIEW_RETURN',
  'REVIEW_ACCEPT_DEPT',
  'REVIEW_ACCEPT',
  'REQUEST_RCA',
  'SUBMIT_RCA',
] as const;

export type WorkflowAction = (typeof WORKFLOW_ACTIONS)[number];

/** Who may perform an action. */
export type WorkflowActor =
  | 'QUALITY' // any Quality user, or an Admin (backup for Quality)
  | 'REPORTER' // the Staff member who reported the incident
  | 'RESPONSIBLE_HOD' // HOD of the department the incident is currently assigned to
  | 'INVOLVED_HOD'; // RESPONSIBLE_HOD, or the HOD of a department marked as involved on the incident

export interface WorkflowContext {
  incident: {
    status: IncidentStatus;
    reportedBy: string;
    departmentId?: string;
    /** Other departments Quality marked as involved at assignment — their HODs co-work this incident too. */
    notifiedDepartmentIds?: string[];
    /** Involved departments with no active HOD: they can never complete their lane, so they are left
     *  out of the rolled-up status and may be skipped at close via an explicit override. */
    departmentsWithoutHod?: string[];
    requiresRca: boolean;
    requiresCapa: boolean;
  };
  actor: {
    userId: string;
    roles: string[];
    departmentId?: string;
  };
  /** One per department that has started investigating (lead and/or involved departments). */
  investigations?: Array<{ departmentId: string; status: string; findings?: string }>;
  /** Per-department review lane, one entry per department that has submitted its CAPA at least once. */
  departmentReviews?: Array<{ departmentId: string; stage: DepartmentReviewStage }>;
  /** Investigation-stage RCA (HOD's 5-Why, required for severity 4–5) — see rca.model.ts. */
  rca?: { status: string } | null;
  /** Review-stage RCA meeting, scheduled by the RCA Head when Quality requests one — see rcaMeeting.model.ts. */
  rcaMeeting?: { status: string } | null;
  capas: Array<{ id: string; status: CapaStatus; ownerDepartmentId?: string }>;
  input: {
    /** Question, response, reason, summary or remarks, depending on the action. */
    text?: string;
    /** ASSIGN: severity Quality confirms (1–5). */
    severity?: number;
    /** ASSIGN: whether the chosen department has an active HOD. */
    departmentHasActiveHod?: boolean;
    /** REVIEW_RETURN: which department(s) need rework; omitted/empty returns every department. */
    departmentIds?: string[];
    /** REVIEW_ACCEPT: likelihood × severity risk assessment, required before closing. */
    riskLikelihood?: number;
    riskSeverity?: number;
    riskRationale?: string;
    /** REVIEW_ACCEPT: Quality clicked "Close anyway", deliberately skipping involved departments
     *  that have no active HOD (named in the audit log). */
    overrideSkipNoHod?: boolean;
  };
}

export interface TransitionRule {
  from: IncidentStatus[];
  to: IncidentStatus;
  actor: WorkflowActor;
  /** Human-readable description, used in docs and errors. */
  label: string;
  /** Returns an error message when a condition fails, or null when the action may proceed. */
  gate?: (ctx: WorkflowContext) => string | null;
}

const requireText = (what: string) => (ctx: WorkflowContext) => (ctx.input.text?.trim() ? null : `${what} is required`);

/** The lead department, plus every department Quality marked as involved — each runs its own lane. */
const expectedDepartments = (ctx: WorkflowContext): string[] => expectedDepartmentIds(ctx.incident);

const invLite = (ctx: WorkflowContext) => ctx.investigations || [];
const reviewLite = (ctx: WorkflowContext) => ctx.departmentReviews || [];
const stageOf = (ctx: WorkflowContext, deptId: string) => departmentStageOf(deptId, invLite(ctx), reviewLite(ctx));

/** The acting HOD's own department's current stage (for its own investigation/CAPA/submit actions). */
const actorStage = (ctx: WorkflowContext): string | null =>
  ctx.actor.departmentId ? stageOf(ctx, ctx.actor.departmentId) : null;

/** The single department Quality is reviewing (accept/return one department at a time). */
const targetDepartment = (ctx: WorkflowContext): string | undefined => ctx.input.departmentIds?.[0];

const rcaIfRequired = (ctx: WorkflowContext): string | null =>
  ctx.incident.requiresRca && ctx.rca?.status !== 'COMPLETED'
    ? 'A completed RCA is required for Permanent Harm and Sentinel Event incidents'
    : null;

// Likelihood × severity risk score, required before closing — see docs/NABH_Incident_Risk_Scoring_Logic.md.
const validScore = (n: number | undefined): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 5;
const riskAssessmentRequired = (ctx: WorkflowContext): string | null => {
  const { riskLikelihood, riskSeverity, riskRationale } = ctx.input;
  if (!validScore(riskLikelihood) || !validScore(riskSeverity)) {
    return 'A likelihood and severity rating (1–5) are required to close the incident';
  }
  if (riskSeverity >= 4 && !riskRationale?.trim()) {
    return 'A rationale is required for a severity rating of 4 or 5';
  }
  return null;
};

const firstError = (...checks: Array<string | null>): string | null => checks.find((c) => c) ?? null;

export const TRANSITIONS: Record<WorkflowAction, TransitionRule> = {
  REQUEST_INFO: {
    from: ['SUBMITTED'],
    to: 'INFO_REQUESTED',
    actor: 'QUALITY',
    label: 'Quality asks the reporter for more information',
    gate: requireText('A question for the reporter'),
  },
  RESPOND_INFO: {
    from: ['INFO_REQUESTED'],
    to: 'SUBMITTED',
    actor: 'REPORTER',
    label: 'Reporter answers and resubmits',
    gate: requireText('A response'),
  },
  REJECT: {
    from: ['SUBMITTED'],
    to: 'REJECTED',
    actor: 'QUALITY',
    label: 'Quality rejects the report',
    gate: requireText('A rejection reason'),
  },
  ASSIGN: {
    from: ['SUBMITTED'],
    to: 'ASSIGNED',
    actor: 'QUALITY',
    label: "Quality assigns the responsible department's HOD",
    gate: (ctx) => {
      const s = ctx.input.severity;
      if (!s || !Number.isInteger(s) || s < 1 || s > 5) return 'Severity must be between 1 and 5';
      if (!ctx.input.departmentHasActiveHod) return 'The selected department has no active HOD';
      return null;
    },
  },
  RETURN_TO_QUALITY: {
    // The responsible HOD can hand the incident back to Quality while they still hold it — before
    // starting, mid-investigation, or after writing CAPA (not once any department's CAPA is with
    // Quality for review). Returning only clears the lead assignment and surfaces the incident in
    // Quality's triage inbox for reassignment — it discards nothing, and every involved department
    // and all recorded work is kept (see the service).
    from: ['ASSIGNED', 'UNDER_INVESTIGATION', 'CAPA_IN_PROGRESS'],
    to: 'SUBMITTED',
    actor: 'RESPONSIBLE_HOD',
    label: 'HOD returns the incident to Quality (wrong department)',
    gate: requireText('A reason'),
  },
  START_INVESTIGATION: {
    from: ['ASSIGNED'],
    to: 'UNDER_INVESTIGATION',
    actor: 'INVOLVED_HOD',
    label: 'HOD starts the investigation',
  },
  COMPLETE_INVESTIGATION: {
    // Each department completes its own investigation independently; the overall status is then
    // rolled up from every department's stage (see DYNAMIC_STATUS_ACTIONS in the service), so this
    // may run while another department is still investigating, writing CAPA or under review.
    from: ['UNDER_INVESTIGATION', 'CAPA_IN_PROGRESS', 'PENDING_QUALITY_REVIEW'],
    to: 'CAPA_IN_PROGRESS',
    actor: 'INVOLVED_HOD',
    label: 'HOD completes its department’s investigation',
    // The acting department's investigation is set COMPLETED (with findings) by the /complete
    // endpoint before this runs, so here we only guard the incident-wide RCA when one is required.
    gate: (ctx) => {
      const dept = ctx.actor.departmentId;
      const inv = dept ? invLite(ctx).find((i) => i.departmentId === dept) : undefined;
      if (!inv || inv.status !== 'COMPLETED' || !inv.findings?.trim()) {
        return 'The investigation must be completed with findings first';
      }
      return rcaIfRequired(ctx);
    },
  },
  SUBMIT_CLOSURE: {
    // A department submits its OWN CAPA for review as soon as it is ready, independent of the
    // others. The incident may already be PENDING_QUALITY_REVIEW because another department is
    // under review; this department can still submit. Status is rolled up afterwards.
    from: ['UNDER_INVESTIGATION', 'CAPA_IN_PROGRESS', 'PENDING_QUALITY_REVIEW'],
    to: 'PENDING_QUALITY_REVIEW',
    actor: 'INVOLVED_HOD',
    label: 'HOD submits its department’s CAPA for Quality review',
    gate: (ctx) => {
      const dept = ctx.actor.departmentId;
      if (!dept) return 'Only an involved department’s HOD can submit its CAPA';
      const stage = actorStage(ctx);
      if (stage === 'INVESTIGATING') return 'Complete your department’s investigation first';
      if (stage === 'UNDER_REVIEW') return 'Your department’s CAPA is already with Quality for review';
      if (stage === 'ACCEPTED') return 'Your department’s CAPA has already been accepted';
      const myCapas = ctx.capas.filter((c) => c.ownerDepartmentId === dept);
      const open = myCapas.filter((c) => c.status === 'OPEN').length;
      return firstError(
        rcaIfRequired(ctx),
        myCapas.length === 0 ? 'Write your department’s CAPA action(s) first' : null,
        open ? `${open} CAPA action(s) are not marked done` : null,
        requireText('A closure summary')(ctx)
      );
    },
  },
  REVIEW_RETURN: {
    // Quality returns ONE department's CAPA for rework; the other departments are untouched. Its
    // completed CAPA goes back to OPEN and the department re-works and re-submits (see the service).
    from: ['PENDING_QUALITY_REVIEW'],
    to: 'CAPA_IN_PROGRESS',
    actor: 'QUALITY',
    label: 'Quality sends a department’s CAPA back to its HOD',
    gate: (ctx) => {
      const target = targetDepartment(ctx);
      if (!target) return 'Select the department to send back';
      if (!expectedDepartments(ctx).includes(target)) return 'Selected department is not part of this incident';
      if (stageOf(ctx, target) !== 'UNDER_REVIEW') return 'That department is not awaiting review';
      return requireText('Review remarks')(ctx);
    },
  },
  REVIEW_ACCEPT_DEPT: {
    // Quality accepts ONE department's CAPA (its actions become EFFECTIVE). The incident is not
    // closed here — it closes only once every department is accepted, via REVIEW_ACCEPT.
    from: ['PENDING_QUALITY_REVIEW'],
    to: 'PENDING_QUALITY_REVIEW',
    actor: 'QUALITY',
    label: 'Quality accepts a department’s CAPA',
    gate: (ctx) => {
      const target = targetDepartment(ctx);
      if (!target) return 'Select the department to accept';
      if (!expectedDepartments(ctx).includes(target)) return 'Selected department is not part of this incident';
      if (stageOf(ctx, target) !== 'UNDER_REVIEW') return 'That department is not awaiting review';
      return requireText('Review remarks')(ctx);
    },
  },
  REVIEW_ACCEPT: {
    // Final close: allowed only once every involved department's CAPA has been accepted. Captures
    // the one incident-wide risk assessment and closure summary.
    from: ['PENDING_QUALITY_REVIEW'],
    to: 'CLOSED',
    actor: 'QUALITY',
    label: 'Quality completes and closes the incident',
    gate: (ctx) => {
      const notAccepted = expectedDepartments(ctx).filter((d) => stageOf(ctx, d) !== 'ACCEPTED');
      if (notAccepted.length > 0) {
        const noHod = new Set(ctx.incident.departmentsWithoutHod || []);
        const blocking = notAccepted.filter((d) => !noHod.has(d));
        if (blocking.length > 0) {
          return 'Every involved department’s CAPA must be accepted before the incident can be closed';
        }
        // The only departments left have no active HOD, so they can never complete their review.
        // Quality may close anyway, but must make that choice explicitly ("Close anyway").
        if (!ctx.input.overrideSkipNoHod) {
          return 'Some involved departments have no active HOD and cannot complete their review — use “Close anyway” to close while skipping them';
        }
      }
      return firstError(requireText('Closure remarks')(ctx), riskAssessmentRequired(ctx));
    },
  },
  REQUEST_RCA: {
    from: ['PENDING_QUALITY_REVIEW'],
    to: 'RCA_REQUESTED',
    actor: 'QUALITY',
    label: 'Quality requests an RCA, assigns an RCA Head and schedules the meeting',
    gate: requireText('Reason for requesting RCA'),
  },
  SUBMIT_RCA: {
    from: ['RCA_REQUESTED'],
    to: 'PENDING_QUALITY_REVIEW',
    actor: 'QUALITY',
    // The RCA Head only investigates and hands their findings to Quality outside the system;
    // Quality uploads the report here and then closes the incident like any other review.
    label: 'Quality uploads the RCA meeting report',
    gate: (ctx) => {
      if (ctx.rcaMeeting?.status !== 'COMPLETED') {
        return 'The RCA meeting report must be uploaded before reporting to Quality';
      }
      return null;
    },
  },
};

export type TransitionCheck =
  | { ok: true; to: IncidentStatus }
  | { ok: false; code: 'INVALID_STATE' | 'NOT_ALLOWED' | 'GATE_FAILED'; message: string };

export const isActor = (actor: WorkflowActor, ctx: WorkflowContext): boolean => {
  const { roles = [], userId, departmentId } = ctx.actor || {};
  switch (actor) {
    case 'QUALITY':
      return actsAsQuality(roles);
    case 'REPORTER':
      return roles.includes(ROLE_CODES.STAFF) && userId === ctx.incident.reportedBy;
    case 'RESPONSIBLE_HOD':
      return (
        roles.includes(ROLE_CODES.HOD) && Boolean(departmentId) && departmentId === ctx.incident.departmentId
      );
    case 'INVOLVED_HOD':
      return (
        roles.includes(ROLE_CODES.HOD) &&
        Boolean(departmentId) &&
        (departmentId === ctx.incident.departmentId || (ctx.incident.notifiedDepartmentIds || []).includes(departmentId!))
      );
  }
};

const ACTOR_NAMES: Record<WorkflowActor, string> = {
  QUALITY: 'Quality or an Admin',
  REPORTER: 'the staff member who reported the incident',
  RESPONSIBLE_HOD: 'the HOD of the responsible department',
  INVOLVED_HOD: 'the HOD of the responsible or an involved department',
};

/** Checks, in order, the current status, the actor and the gate. */
export const checkTransition = (action: WorkflowAction, ctx: WorkflowContext): TransitionCheck => {
  const rule = TRANSITIONS[action];
  if (!rule.from.includes(ctx.incident.status)) {
    return {
      ok: false,
      code: 'INVALID_STATE',
      message: `Cannot ${rule.label.toLowerCase()} while the incident is ${ctx.incident.status}`,
    };
  }
  if (!isActor(rule.actor, ctx)) {
    return { ok: false, code: 'NOT_ALLOWED', message: `Only ${ACTOR_NAMES[rule.actor]} can do this` };
  }
  const gateError = rule.gate?.(ctx) ?? null;
  if (gateError) {
    return { ok: false, code: 'GATE_FAILED', message: gateError };
  }
  return { ok: true, to: rule.to };
};

/** Actions the actor could attempt from the incident's current status (ignoring gates). Used by the UI. */
export const availableActions = (ctx: Omit<WorkflowContext, 'input'>): WorkflowAction[] =>
  WORKFLOW_ACTIONS.filter((action) => {
    const rule = TRANSITIONS[action];
    return rule.from.includes(ctx.incident.status) && isActor(rule.actor, { ...ctx, input: {} });
  });
