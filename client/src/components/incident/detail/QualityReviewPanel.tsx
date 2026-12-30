import { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ClipboardCheck, CheckCircle2, Undo2, GitBranch, AlertCircle, UserCheck, X, Calendar, Clock, MapPin, Gauge } from 'lucide-react';
import dayjs from 'dayjs';
import { api } from '../../../lib/api';
import { useAction } from '../../../lib/useAction';
import { CAPA_SAVED_LABEL, idOf, LIKELIHOOD_LABELS, RISK_SEVERITY_LABELS, RISK_BAND_META, riskBandFor } from '../../../lib/incidentMeta';
import { Button, Card, Notice, inputClass, labelClass, IconInput } from '../../ui/primitives';
import { SearchableSelect } from '../../ui/SearchableSelect';

interface RcaHeadOption {
  _id: string;
  name: string;
  designation?: string;
  employeeId?: string;
}

const STAGE_META: Record<string, { label: string; classes: string }> = {
  INVESTIGATING: { label: 'Investigating', classes: 'bg-sky-50 text-sky-700 border-sky-200' },
  CAPA: { label: 'Writing CAPA', classes: 'bg-amber-50 text-amber-700 border-amber-200' },
  UNDER_REVIEW: { label: 'Awaiting your review', classes: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  RETURNED: { label: 'Sent back for rework', classes: 'bg-red-50 text-red-700 border-red-200' },
  ACCEPTED: { label: 'Accepted', classes: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
};

/** One department awaiting Quality's review — accept its CAPA, or send it back to the HOD for rework. */
function DepartmentReviewCard({ incident, dept, capas }: { incident: any; dept: any; capas: any[] }) {
  const { run, busy, error } = useAction(incident._id);
  const [mode, setMode] = useState<'none' | 'accept' | 'return'>('none');
  const [remarks, setRemarks] = useState('');

  const deptCapas = capas.filter((c) => idOf(c.ownerDepartmentId) === dept.departmentId);
  const ca = deptCapas.find((c) => c.type === 'CORRECTIVE');
  const pa = deptCapas.find((c) => c.type === 'PREVENTIVE');
  const review = (incident.departmentReviews || []).find((r: any) => idOf(r.departmentId) === dept.departmentId);

  const post = (decision: 'ACCEPT_DEPT' | 'RETURN') =>
    run(() =>
      api.post(`/incidents/${incident._id}/review`, { decision, remarks: remarks.trim(), departmentIds: [dept.departmentId] })
    ).then((ok) => {
      if (ok) {
        setMode('none');
        setRemarks('');
      }
    });

  return (
    <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3.5 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13.5px] font-bold text-clinicalText-primary">{dept.name || 'Department'}</span>
        <span className="text-[11px] font-bold uppercase px-2 py-0.5 rounded-full border bg-indigo-50 text-indigo-700 border-indigo-200">
          Awaiting review
        </span>
      </div>
      {review?.summary && (
        <p className="text-[12.5px] text-clinicalText-secondary">
          <strong>HOD’s summary:</strong> {review.summary}
        </p>
      )}
      <div className="space-y-1.5">
        <div className="p-2 rounded-lg bg-white border border-clinicalBorder">
          <div className="text-[11px] font-bold uppercase tracking-wider text-blue-800 mb-0.5">Corrective action</div>
          <p className="text-[12.5px] text-clinicalText-primary whitespace-pre-wrap">{ca?.action || '—'}</p>
        </div>
        <div className="p-2 rounded-lg bg-white border border-clinicalBorder">
          <div className="text-[11px] font-bold uppercase tracking-wider text-purple-800 mb-0.5">Preventive action</div>
          <p className="text-[12.5px] text-clinicalText-primary whitespace-pre-wrap">{pa?.action || '—'}</p>
        </div>
      </div>

      {mode === 'none' ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="success" busy={busy} onClick={() => setMode('accept')} className="!px-2.5 !py-1 text-[12.5px]">
            <CheckCircle2 className="w-4 h-4" /> Accept this department
          </Button>
          <Button variant="danger" busy={busy} onClick={() => setMode('return')} className="!px-2.5 !py-1 text-[12.5px]">
            <Undo2 className="w-4 h-4" /> Send back to HOD
          </Button>
        </div>
      ) : (
        <div className="space-y-2">
          <textarea
            rows={2}
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            placeholder={mode === 'accept' ? 'Remarks on accepting this department’s CAPA...' : `Why does ${dept.name || 'this department'} need to rework this...`}
            className={`${inputClass} text-[13px]`}
          />
          <div className="flex items-center gap-2">
            <Button
              variant={mode === 'accept' ? 'success' : 'danger'}
              busy={busy}
              disabled={!remarks.trim()}
              onClick={() => post(mode === 'accept' ? 'ACCEPT_DEPT' : 'RETURN')}
              className="!px-2.5 !py-1 text-[12.5px]"
            >
              {mode === 'accept' ? <CheckCircle2 className="w-4 h-4" /> : <Undo2 className="w-4 h-4" />}
              {mode === 'accept' ? 'Confirm accept' : 'Send back'}
            </Button>
            <button
              type="button"
              onClick={() => {
                setMode('none');
                setRemarks('');
              }}
              className="text-[12.5px] font-semibold text-clinicalText-secondary hover:text-clinicalText-primary cursor-pointer"
            >
              Cancel
            </button>
          </div>
          {error && <p className="text-[12.5px] text-red-700">{error}</p>}
        </div>
      )}
    </div>
  );
}

/**
 * Quality's review panel, per department:
 * - Each department awaiting review is accepted or sent back to its HOD for rework, on its own.
 * - Once every involved department is accepted, Quality closes the whole incident with the one
 *   incident-wide closure summary and risk rating.
 * - At any point Quality can ask for an RCA instead — assign an RCA Head and schedule the meeting.
 *   The RCA Head investigates and hands findings to Quality, who uploads the report (see
 *   WorkflowPanels.tsx's RcaMeetingPanel) and then closes the incident the normal way.
 */
export default function QualityReviewPanel({
  incident,
  capas,
  departmentProgress,
  anyUnderReview,
  allDepartmentsAccepted,
}: {
  incident: any;
  capas: any[];
  departmentProgress: any[];
  anyUnderReview: boolean;
  allDepartmentsAccepted: boolean;
}) {
  const { run, busy, error } = useAction(incident._id);
  const [reviewMode, setReviewMode] = useState<'CLOSE' | 'REQUEST_RCA'>('CLOSE');
  const underReviewDepts = (departmentProgress || []).filter((p) => p.stage === 'UNDER_REVIEW');

  // Involved departments with no active HOD can never complete their review. If they are the ONLY
  // thing left not accepted, Quality may close with an explicit "Close anyway" (never automatic).
  const notAccepted = (departmentProgress || []).filter((p) => p.stage !== 'ACCEPTED');
  const skippableNoHod = notAccepted.filter((p) => p.hasHod === false);
  const blockingDepts = notAccepted.filter((p) => p.hasHod !== false);
  const canCloseAnyway =
    !allDepartmentsAccepted && (departmentProgress || []).length > 0 && blockingDepts.length === 0 && skippableNoHod.length > 0;
  const showCloseForm = allDepartmentsAccepted || canCloseAnyway;
  const [remarks, setRemarks] = useState('');
  const [riskLikelihood, setRiskLikelihood] = useState('');
  const [riskSeverity, setRiskSeverity] = useState('');
  const [riskRationale, setRiskRationale] = useState('');
  const [rcaRemarks, setRcaRemarks] = useState('');
  const [selectedRcaHeadId, setSelectedRcaHeadId] = useState('');
  const [rcaHeads, setRcaHeads] = useState<RcaHeadOption[]>([]);
  const [loadingMembers, setLoadingMembers] = useState(false);
  const [meetingDate, setMeetingDate] = useState('');
  const [meetingTime, setMeetingTime] = useState('');
  const [meetingLocation, setMeetingLocation] = useState('');
  const [extraHodIds, setExtraHodIds] = useState<string[]>([]);
  const [extraIntimationIds, setExtraIntimationIds] = useState<string[]>([]);

  // An RCA meeting already happened for this review cycle — asking for another doesn't apply anymore;
  // only closing (or re-requesting later if needed) does.
  const hasRcaReport = Boolean(incident.rcaSubmittedAt);

  useEffect(() => {
    if (hasRcaReport) setReviewMode('CLOSE');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasRcaReport]);

  useEffect(() => {
    setLoadingMembers(true);
    api
      .get('/incidents/rca-heads')
      .then((res: any) => {
        const list = res?.data || [];
        setRcaHeads(list);
      })
      .catch(() => undefined)
      .finally(() => setLoadingMembers(false));
  }, []);

  const { data: hodData } = useQuery({
    queryKey: ['users', 'HOD'],
    queryFn: () => api.get('/users?status=ACTIVE&limit=200&role=HOD'),
    enabled: reviewMode === 'REQUEST_RCA',
  });
  const { data: intimationData } = useQuery({
    queryKey: ['users', 'INTIMATION_MEMBER'],
    queryFn: () => api.get('/users?status=ACTIVE&limit=200&role=INTIMATION_MEMBER'),
    enabled: reviewMode === 'REQUEST_RCA',
  });
  const hodOptions: any[] = (hodData as any)?.data || [];
  const intimationOptions: any[] = (intimationData as any)?.data || [];

  const likelihoodNum = Number(riskLikelihood) || 0;
  const severityNum = Number(riskSeverity) || 0;
  const riskScorePreview = likelihoodNum && severityNum ? likelihoodNum * severityNum : 0;
  const riskRationaleNeeded = severityNum >= 4;
  const riskReady = Boolean(likelihoodNum && severityNum && (!riskRationaleNeeded || riskRationale.trim()));

  const submitClose = () =>
    run(() =>
      api.post(`/incidents/${incident._id}/review`, {
        decision: 'ACCEPT',
        remarks,
        riskLikelihood: likelihoodNum,
        riskSeverity: severityNum,
        riskRationale: riskRationale.trim() || undefined,
        // Quality is closing while skipping involved departments that have no active HOD.
        ...(canCloseAnyway ? { overrideSkipNoHod: true } : {}),
      })
    );

  const meetingScheduled = Boolean(meetingDate && meetingTime && meetingLocation.trim());

  const submitRequestRca = () =>
    run(() =>
      api.post(`/incidents/${incident._id}/request-rca`, {
        remarks: rcaRemarks,
        rcaHeadId: selectedRcaHeadId || undefined,
        proposedMeetingAt: new Date(`${meetingDate}T${meetingTime}`).toISOString(),
        proposedLocation: meetingLocation.trim(),
        additionalAttendeeIds: [...extraHodIds, ...extraIntimationIds],
      })
    );

  return (
    <Card title="Quality review" icon={ClipboardCheck} tone="action">
      {/* Progress across every involved department's lane */}
      {departmentProgress.length > 1 && (
        <div className="flex flex-wrap gap-1.5">
          {departmentProgress.map((p) => {
            const meta = STAGE_META[p.stage] || STAGE_META.INVESTIGATING;
            const capaSaved = p.stage === 'CAPA' && capas.some((c) => idOf(c.ownerDepartmentId) === p.departmentId);
            return (
              <span key={p.departmentId} className={`text-[11.5px] font-semibold px-2 py-0.5 rounded-full border ${meta.classes}`}>
                {p.name || 'Department'}: {capaSaved ? CAPA_SAVED_LABEL : meta.label}
              </span>
            );
          })}
        </div>
      )}

      {/* Review each department awaiting review, on its own */}
      {underReviewDepts.length > 0 && (
        <div className="space-y-2.5">
          <label className={labelClass}>
            {underReviewDepts.length === 1 ? 'Department awaiting your review' : 'Departments awaiting your review'}
          </label>
          {underReviewDepts.map((dept) => (
            <DepartmentReviewCard key={dept.departmentId} incident={incident} dept={dept} capas={capas} />
          ))}
        </div>
      )}

      {incident.rcaSubmittedAt && (
        <div className="p-3.5 rounded-xl bg-purple-50/80 border border-purple-200 text-xs text-purple-950 space-y-1">
          <div className="flex items-center gap-2 font-bold text-purple-900">
            <CheckCircle2 className="w-4 h-4 text-purple-600 shrink-0" />
            <span>
              RCA meeting report uploaded{incident.rcaSubmittedBy?.name ? ` by ${incident.rcaSubmittedBy.name}` : ''}
              {incident.rcaSubmittedAt ? ` on ${dayjs(incident.rcaSubmittedAt).format('DD MMM YYYY HH:mm')}` : ''}
            </span>
          </div>
          {incident.rcaSubmissionRemarks && (
            <p className="pl-6 text-[12.5px] text-purple-900/90 whitespace-pre-wrap">
              <strong>Summary:</strong> {incident.rcaSubmissionRemarks}
            </p>
          )}
        </div>
      )}

      {/* Decision choice buttons */}
      {hasRcaReport ? (
        <p className="text-[12.5px] text-clinicalText-secondary">An RCA meeting was already held for this review.</p>
      ) : (
        <div className="space-y-1.5">
          <label className={labelClass}>Finalise this incident</label>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => setReviewMode('CLOSE')}
              className={`p-3 rounded-xl border text-left cursor-pointer transition flex flex-col gap-1 ${
                reviewMode === 'CLOSE'
                  ? 'bg-emerald-50/80 border-emerald-500 ring-2 ring-emerald-500/20 text-emerald-950'
                  : 'bg-white hover:bg-slate-50 border-clinicalBorder text-clinicalText-secondary'
              }`}
            >
              <div className="flex items-center gap-2 font-bold text-xs">
                <CheckCircle2 className={`w-4 h-4 ${reviewMode === 'CLOSE' ? 'text-emerald-600' : 'text-slate-400'}`} />
                <span className={reviewMode === 'CLOSE' ? 'text-emerald-900' : 'text-clinicalText-primary'}>
                  Close incident
                </span>
              </div>
              <p className="text-[11.5px] leading-tight text-clinicalText-secondary">
                Record the risk rating and closure summary. Available once every department is accepted
                (or when the only ones left have no HOD — close anyway).
              </p>
            </button>

            <button
              type="button"
              onClick={() => setReviewMode('REQUEST_RCA')}
              className={`p-3 rounded-xl border text-left cursor-pointer transition flex flex-col gap-1 ${
                reviewMode === 'REQUEST_RCA'
                  ? 'bg-purple-50/80 border-purple-500 ring-2 ring-purple-500/20 text-purple-950'
                  : 'bg-white hover:bg-slate-50 border-clinicalBorder text-clinicalText-secondary'
              }`}
            >
              <div className="flex items-center gap-2 font-bold text-xs">
                <GitBranch className={`w-4 h-4 ${reviewMode === 'REQUEST_RCA' ? 'text-purple-600' : 'text-slate-400'}`} />
                <span className={reviewMode === 'REQUEST_RCA' ? 'text-purple-900' : 'text-clinicalText-primary'}>
                  Ask for RCA
                </span>
              </div>
              <p className="text-[11.5px] leading-tight text-clinicalText-secondary">
                Schedule a meeting and assign an RCA Head to investigate.
              </p>
            </button>
          </div>
          {anyUnderReview && (
            <p className="text-[12px] text-clinicalText-secondary">
              Accept or send back each department awaiting review above before closing the incident.
            </p>
          )}
        </div>
      )}

      {/* MODE 1: CLOSE — once every department is accepted, or (Close anyway) when the only ones left
          have no active HOD and so can never complete their review. */}
      {reviewMode === 'CLOSE' && !showCloseForm && (
        <Notice tone="info">
          The incident can be closed once every involved department’s CAPA has been accepted above.
        </Notice>
      )}
      {reviewMode === 'CLOSE' && showCloseForm && (
        <div className="space-y-4 pt-1">
          {canCloseAnyway && (
            <Notice tone="warning">
              <strong>No HOD for {skippableNoHod.length === 1 ? 'a department' : 'some departments'}:</strong>{' '}
              {skippableNoHod.map((p) => p.name || 'Department').join(', ')}
              {skippableNoHod.length === 1 ? ' has' : ' have'} no active HOD and cannot complete a review.
              Closing now will <strong>skip</strong> {skippableNoHod.length === 1 ? 'it' : 'them'} — the department
              stays on the incident record, and this choice is logged.
            </Notice>
          )}
          <div>
            <label className={labelClass}>Closure remarks *</label>
            <textarea
              rows={3}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="Provide final closure remarks and verification summary..."
              className={inputClass}
            />
            <p className="mt-1 text-[12.5px] text-clinicalText-secondary">
              These closure remarks are permanently recorded and visible to the reporting staff and department.
            </p>
          </div>

          <div className="p-3.5 rounded-xl border border-clinicalBorder bg-slate-50/60 space-y-3">
            <div className="flex items-center gap-1.5 text-xs font-bold text-clinicalText-primary">
              <Gauge className="w-4 h-4 text-maroon-700" /> Risk rating (required to close)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className={labelClass}>Likelihood of recurrence *</label>
                <select value={riskLikelihood} onChange={(e) => setRiskLikelihood(e.target.value)} className={inputClass}>
                  <option value="">Select...</option>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {n} — {LIKELIHOOD_LABELS[n]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelClass}>Credible severity if it recurs *</label>
                <select value={riskSeverity} onChange={(e) => setRiskSeverity(e.target.value)} className={inputClass}>
                  <option value="">Select...</option>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {n} — {RISK_SEVERITY_LABELS[n]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {riskScorePreview > 0 && (
              <div className="flex items-center gap-2 text-xs">
                <span className="text-clinicalText-secondary">Risk score:</span>
                <span className="font-bold text-clinicalText-primary">{riskScorePreview}/25</span>
                <span className={`px-2 py-0.5 rounded-full border text-[11.5px] ${RISK_BAND_META[riskBandFor(riskScorePreview)].classes}`}>
                  {RISK_BAND_META[riskBandFor(riskScorePreview)].label}
                </span>
              </div>
            )}

            {riskRationaleNeeded && (
              <div>
                <label className={labelClass}>Rationale (required for severity 4–5) *</label>
                <textarea
                  rows={2}
                  value={riskRationale}
                  onChange={(e) => setRiskRationale(e.target.value)}
                  placeholder="Why this severity is credible if the event recurs..."
                  className={inputClass}
                />
              </div>
            )}
          </div>

          <div className="pt-1">
            <Button
              variant="success"
              busy={busy}
              disabled={!remarks.trim() || !riskReady}
              onClick={submitClose}
            >
              <CheckCircle2 className="w-4 h-4" /> {canCloseAnyway ? 'Close anyway' : 'Close incident'}
            </Button>
          </div>
        </div>
      )}

      {/* MODE 2: NOT SATISFIED -> ASK FOR RCA AND ASSIGN AN RCA HEAD */}
      {reviewMode === 'REQUEST_RCA' && (
        <div className="space-y-4 pt-1">
          <Notice tone="warning">
            <strong>Request a Root Cause Analysis:</strong> schedule the meeting below and assign an RCA Head to investigate. They'll hand their findings to you after the meeting — upload the report here when they do, then close the incident as usual.
          </Notice>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className={labelClass}>Assign to RCA Head</label>
              <select
                value={selectedRcaHeadId}
                onChange={(e) => setSelectedRcaHeadId(e.target.value)}
                className={inputClass}
              >
                <option value="">Any RCA Head</option>
                {rcaHeads.map((m) => (
                  <option key={m._id} value={m._id}>
                    {m.name} {m.designation ? `(${m.designation})` : ''} {m.employeeId ? `· ${m.employeeId}` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className={labelClass}>Invite additional HODs (optional)</label>
              <SearchableSelect
                containerClassName="block w-full"
                value=""
                onChange={(addedId) => {
                  if (addedId && !extraHodIds.includes(addedId)) setExtraHodIds((prev) => [...prev, addedId]);
                }}
                options={[
                  { value: '', label: 'Add HOD...' },
                  ...hodOptions
                    .filter((u) => !extraHodIds.includes(u._id))
                    .map((u) => ({
                      value: u._id,
                      label: `${u.name}${u.departmentId?.name ? ` (${u.departmentId.name})` : ''}`,
                      group: u.departmentId?.name || 'HOD',
                    })),
                ]}
                searchPlaceholder="Search HODs..."
                className={inputClass}
              />
            </div>

            <div>
              <label className={labelClass}>Invite Intimation Members (optional)</label>
              <SearchableSelect
                containerClassName="block w-full"
                value=""
                onChange={(addedId) => {
                  if (addedId && !extraIntimationIds.includes(addedId)) setExtraIntimationIds((prev) => [...prev, addedId]);
                }}
                options={[
                  { value: '', label: 'Add Intimation Member...' },
                  ...intimationOptions
                    .filter((u) => !extraIntimationIds.includes(u._id))
                    .map((u) => ({
                      value: u._id,
                      label: `${u.name}${u.departmentId?.name ? ` (${u.departmentId.name})` : ''}`,
                      group: u.departmentId?.name || 'Intimation Member',
                    })),
                ]}
                searchPlaceholder="Search Intimation Members..."
                className={inputClass}
              />
            </div>
          </div>
          <p className="-mt-2 text-[12.5px] text-clinicalText-secondary">
            Select a specific RCA Head or leave unassigned to notify every RCA Head.
          </p>

          {(extraHodIds.length > 0 || extraIntimationIds.length > 0) && (
            <div className="flex flex-wrap gap-1.5 -mt-2">
              {[...extraHodIds, ...extraIntimationIds].map((uId) => {
                const userObj = [...hodOptions, ...intimationOptions].find((u) => idOf(u) === uId);
                const isHod = extraHodIds.includes(uId);
                return (
                  <span key={uId} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs bg-slate-100 text-slate-800">
                    {userObj?.name || 'User'}
                    <button
                      type="button"
                      onClick={() =>
                        isHod
                          ? setExtraHodIds((prev) => prev.filter((id) => id !== uId))
                          : setExtraIntimationIds((prev) => prev.filter((id) => id !== uId))
                      }
                      className="text-slate-400 hover:text-red-600 cursor-pointer"
                      title="Remove"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </span>
                );
              })}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className={labelClass}>Meeting date *</label>
              <IconInput icon={Calendar} type="date" value={meetingDate} onChange={(e) => setMeetingDate(e.target.value)} />
            </div>
            <div>
              <label className={labelClass}>Meeting time *</label>
              <IconInput icon={Clock} type="time" value={meetingTime} onChange={(e) => setMeetingTime(e.target.value)} />
            </div>
            <div>
              <label className={labelClass}>Location *</label>
              <IconInput
                icon={MapPin}
                value={meetingLocation}
                onChange={(e) => setMeetingLocation(e.target.value)}
                placeholder="e.g. Quality Office, Admin Block"
              />
            </div>
          </div>
          <p className="-mt-2 text-[12.5px] text-clinicalText-secondary">
            Attendees (HODs, RCA Head, you) are WhatsApp-notified as soon as you submit this request.
          </p>

          <div>
            <label className={labelClass}>Reason for requesting RCA *</label>
            <textarea
              rows={3}
              value={rcaRemarks}
              onChange={(e) => setRcaRemarks(e.target.value)}
              placeholder="Why is an RCA meeting needed? Specify what the meeting should dig into..."
              className={inputClass}
            />
          </div>

          <div className="pt-1">
            <Button
              variant="primary"
              busy={busy}
              disabled={!rcaRemarks.trim() || !meetingScheduled}
              onClick={submitRequestRca}
              className="bg-purple-700 hover:bg-purple-800 text-white"
            >
              <GitBranch className="w-4 h-4" /> Request RCA & Schedule Meeting
            </Button>
          </div>
        </div>
      )}

      {error && <Notice tone="error">{error}</Notice>}
    </Card>
  );
}
