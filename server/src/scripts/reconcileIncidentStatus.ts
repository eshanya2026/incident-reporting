/**
 * Reconcile each incident's stored `status` with the real per-department stages — the same rollup the
 * live app applies after every working-phase action (incidentWorkflow.service.ts:398 →
 * rollupWorkingStatus). This repairs incidents whose stored status drifted out of sync with their
 * department lane — e.g. ones that show "Quality Review" in the stepper but whose department never
 * actually submitted its CAPA (so they're really still CAPA_IN_PROGRESS, like INC-2026-000178).
 *
 * SAFE BY DEFAULT: runs as a DRY RUN (reports what would change, writes nothing). Pass `apply` to
 * actually update. Only the three rollup-produced working statuses are ever touched:
 *   UNDER_INVESTIGATION, CAPA_IN_PROGRESS, PENDING_QUALITY_REVIEW
 * Every other status (SUBMITTED, ASSIGNED, INFO_REQUESTED, REJECTED, RCA_REQUESTED, CLOSED, DRAFT) is
 * driven by the ordinary state machine, never by the rollup, and is left completely alone.
 *
 *   tsx server/src/scripts/reconcileIncidentStatus.ts          # dry run (report only)
 *   tsx server/src/scripts/reconcileIncidentStatus.ts apply    # apply the fixes
 */
import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { Incident } from '../modules/incidents/incident.model.js';
import { Investigation } from '../modules/investigations/investigation.model.js';
import { Department } from '../modules/departments/department.model.js';
import { User } from '../modules/users/user.model.js';
import { expectedDepartmentIds, rollupWorkingStatus, departmentStageOf } from '../modules/incidents/incidentProgress.js';

// The only statuses the rollup produces, and therefore the only ones we may recompute.
const RECONCILABLE = new Set(['UNDER_INVESTIGATION', 'CAPA_IN_PROGRESS', 'PENDING_QUALITY_REVIEW']);

const sid = (v: any): string => String(v?._id ?? v ?? '');

async function run() {
  const apply = (process.argv[2] || '').toLowerCase() === 'apply';
  await mongoose.connect(env.MONGO_URI);
  console.log(`Connected to ${env.MONGO_URI}`);
  console.log(apply ? 'Mode: APPLY (will write changes)\n' : 'Mode: DRY RUN (no changes written)\n');

  const incidents = await Incident.find({ status: { $in: [...RECONCILABLE] } })
    .select('incidentNumber status departmentId notifiedDepartmentIds departmentReviews')
    .lean();

  const changes: Array<{ num: string; from: string; to: string; detail: string }> = [];
  const anomalies: string[] = [];
  let examined = 0;

  for (const inc of incidents) {
    examined++;
    const notified = (inc.notifiedDepartmentIds || []).map((d: any) => sid(d));
    // Match the live app: involved departments with no active HOD can never progress, so they are
    // excluded from the rolled-up status (see rollupIncidentStatus in incidentWorkflow.service.ts).
    let noHod: string[] = [];
    if (notified.length) {
      const depts = await Department.find({ _id: { $in: notified } }).select('hodUserId').lean();
      const hodIds = depts.map((d: any) => d.hodUserId).filter(Boolean);
      const activeHods = hodIds.length ? await User.find({ _id: { $in: hodIds }, status: 'ACTIVE' }).select('_id').lean() : [];
      const activeSet = new Set(activeHods.map((u: any) => sid(u._id)));
      noHod = depts.filter((d: any) => !d.hodUserId || !activeSet.has(sid(d.hodUserId))).map((d: any) => sid(d._id));
    }
    const expected = expectedDepartmentIds({
      departmentId: sid(inc.departmentId) || undefined,
      notifiedDepartmentIds: notified,
    }).filter((d) => !noHod.includes(d));
    if (expected.length === 0) {
      anomalies.push(`${inc.incidentNumber}: status ${inc.status} but no department assigned — left unchanged`);
      continue;
    }

    const investigations = (await Investigation.find({ incidentId: inc._id })
      .select('departmentId status findings')
      .lean()).map((i: any) => ({ departmentId: sid(i.departmentId), status: i.status, findings: i.findings }));
    const reviews = (inc.departmentReviews || []).map((r: any) => ({ departmentId: sid(r.departmentId), stage: r.stage }));

    const correct = rollupWorkingStatus(expected, investigations, reviews);
    if (correct !== inc.status) {
      const stages = expected.map((d) => departmentStageOf(d, investigations, reviews)).join(', ');
      changes.push({ num: inc.incidentNumber, from: inc.status, to: correct, detail: `dept stages: ${stages}` });
    }
  }

  console.log(`Examined ${examined} incident(s) in a working status.`);
  if (anomalies.length) {
    console.log(`\n${anomalies.length} anomaly(ies) (not changed):`);
    anomalies.forEach((a) => console.log('  ! ' + a));
  }

  if (changes.length === 0) {
    console.log('\n✓ No mismatches — every working-phase status already matches its department stages.');
  } else {
    console.log(`\n${changes.length} incident(s) ${apply ? 'being corrected' : 'that WOULD be corrected'}:`);
    for (const c of changes) {
      console.log(`  ${c.num}:  ${c.from}  →  ${c.to}   (${c.detail})`);
    }
    if (apply) {
      for (const c of changes) {
        await Incident.updateOne({ incidentNumber: c.num }, { $set: { status: c.to } });
      }
      console.log(`\n✓ Applied ${changes.length} status correction(s).`);
    } else {
      console.log('\nDRY RUN — nothing written. Re-run with `apply` to make these changes.');
    }
  }

  await mongoose.disconnect();
}

run().catch(async (err) => {
  console.error('Reconciliation failed:', err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
