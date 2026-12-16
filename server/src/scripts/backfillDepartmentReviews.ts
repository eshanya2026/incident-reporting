/**
 * One-off migration for the per-department CAPA review feature. Incidents that were already in
 * flight before the feature have no per-department review lane (departmentReviews), so Quality
 * can't accept/return them individually. This backfills that lane from their current state:
 *
 *   - PENDING_QUALITY_REVIEW incidents  → every involved department that has completed its
 *     investigation is marked SUBMITTED (awaiting review), carrying the old closure summary.
 *   - CLOSED incidents                  → every involved department is marked ACCEPTED, so their
 *     history and comparison badges read correctly.
 *
 * Incidents still being worked (UNDER_INVESTIGATION / CAPA_IN_PROGRESS) need nothing: an empty lane
 * already means "still working". Idempotent — an incident that already has a review lane is skipped.
 *
 * Usage (inside the backend container, or from server/ with tsx):
 *   node dist/scripts/backfillDepartmentReviews.js            show what would change (nothing written)
 *   node dist/scripts/backfillDepartmentReviews.js --apply    write the changes
 */

import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { Incident } from '../modules/incidents/incident.model.js';
import { Investigation } from '../modules/investigations/investigation.model.js';

const APPLY = process.argv.includes('--apply');
const idOf = (v: any): string | undefined => (v ? (v._id ?? v).toString() : undefined);

const run = async () => {
  await mongoose.connect(env.MONGO_URI);
  const incidents = await Incident.find({ status: { $in: ['PENDING_QUALITY_REVIEW', 'CLOSED'] } });
  let changed = 0;

  for (const incident of incidents) {
    if ((incident.departmentReviews || []).length > 0) continue; // already migrated

    const expected = [...new Set([incident.departmentId, ...(incident.notifiedDepartmentIds || [])].filter(Boolean).map(idOf))] as string[];
    if (expected.length === 0) continue;

    const investigations = await Investigation.find({ incidentId: incident._id }).select('departmentId status');
    const completedDepts = new Set(
      investigations.filter((i) => i.status === 'COMPLETED').map((i) => idOf(i.departmentId))
    );

    const closed = incident.status === 'CLOSED';
    const submission: any = incident.closureSubmission;
    const lastReview: any = [...(incident.qualityReviews || [])].slice(-1)[0];

    const reviews = expected
      // For a closed incident every department is accepted; for one awaiting review, only the
      // departments that actually finished their investigation count as submitted.
      .filter((deptId) => closed || completedDepts.has(deptId))
      .map((deptId) => ({
        departmentId: new mongoose.Types.ObjectId(deptId),
        stage: (closed ? 'ACCEPTED' : 'SUBMITTED') as 'ACCEPTED' | 'SUBMITTED',
        summary: submission?.summary,
        submittedBy: submission?.by,
        submittedAt: submission?.at,
        ...(closed
          ? { reviewRemarks: lastReview?.remarks, reviewedBy: lastReview?.by, reviewedAt: lastReview?.at }
          : {}),
      }));

    if (reviews.length === 0) continue;

    console.log(`${incident.incidentNumber} [${incident.status}] → ${reviews.map((r) => `${idOf(r.departmentId)}:${r.stage}`).join(', ')}`);
    changed += 1;

    if (APPLY) {
      incident.departmentReviews = reviews as any;
      await incident.save();
    }
  }

  console.log(`\n${APPLY ? 'Updated' : 'Would update'} ${changed} incident(s).`);
  await mongoose.disconnect();
};

run().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect().catch(() => undefined);
  process.exit(1);
});
