import type { ReactNode } from 'react';
import dayjs from 'dayjs';
import { AlignLeft, Clock, FileText, MapPin, MessagesSquare, Paperclip, ShieldCheck, StickyNote, Tag, UserRound, Users, type LucideIcon } from 'lucide-react';
import { openAttachment } from '../../../lib/files';
import { Card, Field } from '../../ui/primitives';
import { toast } from '../../../store/useToastStore';

const fmt = (d?: string) => (d ? dayjs(d).format('DD MMM YYYY HH:mm') : '');

// Matches server/src/modules/incidents/incident.model.ts AFFECTED_PERSON_TYPES
const AFFECTED_PERSON_LABELS: Record<string, string> = {
  INPATIENT: 'Inpatient',
  OUTPATIENT: 'Outpatient',
  VISITOR_FAMILY: 'Visitor/Family',
  EMPLOYEE: 'Employee',
  OTHER: 'Other',
};

/** One labelled detail with a small icon chip, for the Report grid. */
function DetailRow({ icon: Icon, label, children }: { icon: LucideIcon; label: string; children: ReactNode }) {
  return (
    <div className="flex gap-3">
      <span className="mt-0.5 shrink-0 w-8 h-8 rounded-lg bg-[#FAF3EC] text-maroon-700 flex items-center justify-center ring-1 ring-[#5C1A22]/10">
        <Icon className="w-4 h-4" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-[11px] font-bold uppercase tracking-wider text-clinicalText-muted">{label}</div>
        <div className="text-[13px] text-clinicalText-primary mt-0.5 whitespace-pre-wrap break-words leading-snug">{children || <span className="text-clinicalText-muted">—</span>}</div>
      </div>
    </div>
  );
}

/** Full-width panel for the affected person's details (name / id / ward, etc.). */
function AffectedPanel({ children }: { children: ReactNode }) {
  return <div className="rounded-xl bg-slate-50 border border-slate-100 p-3.5 grid grid-cols-2 md:grid-cols-3 gap-3">{children}</div>;
}

/** What the reporter wrote. */
export function ReportDetails({ incident }: { incident: any }) {
  const subcategory = incident.categoryId?.subcategories?.find((s: any) => s.code === incident.subcategoryCode)?.name;
  const p = incident.patient;

  return (
    <Card title="Report" icon={FileText}>
      {/* Lead: what happened, in the reporter's words */}
      <div className="rounded-xl bg-gradient-to-b from-[#FAF3EC]/70 to-white border border-[#5C1A22]/10 p-4">
        <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-maroon-700 mb-1.5">
          <AlignLeft className="w-3.5 h-3.5" /> Description
        </div>
        <p className="text-[13.5px] leading-relaxed text-clinicalText-primary whitespace-pre-wrap break-words">
          {incident.description || <span className="text-clinicalText-muted">—</span>}
        </p>
      </div>

      {/* Key facts */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-5">
        <DetailRow icon={Users} label="Witness(es)">{incident.witness}</DetailRow>
        <DetailRow icon={ShieldCheck} label="Immediate action taken">{incident.immediateAction}</DetailRow>
        <DetailRow icon={Tag} label="Category">
          <span>{incident.categoryId?.name}</span>
          {subcategory ? <span className="text-clinicalText-secondary"> — {subcategory}</span> : ''}
          {incident.categoryId?.domain && (
            <span className="block text-[12px] text-clinicalText-muted mt-0.5 font-normal">{incident.categoryId.domain}</span>
          )}
          {incident.reportedCategoryId && (
            <span className="block text-[12px] text-amber-700 mt-0.5 font-normal">
              Corrected by Quality. Reported as: {incident.reportedCategoryId.name}
              {(() => {
                const sc = incident.reportedCategoryId.subcategories?.find((x: any) => x.code === incident.reportedSubcategoryCode)?.name;
                return sc ? ` — ${sc}` : '';
              })()}
            </span>
          )}
        </DetailRow>
        <DetailRow icon={MapPin} label="Where it occurred">
          <span>{incident.occurredInDepartmentId?.name}</span>
          {(incident.floor || incident.zone || incident.locationId?.floor || incident.locationId?.zone) && (
            <span className="text-clinicalText-secondary">
              {' — '}
              {incident.floor || incident.locationId?.floor}
              {(incident.floor || incident.locationId?.floor) && (incident.zone || incident.locationId?.zone) ? ', ' : ''}
              {incident.zone || incident.locationId?.zone}
            </span>
          )}
          {incident.locationId?.name && !incident.locationId.code?.startsWith('FL') ? (
            <span className="block text-[12px] text-clinicalText-muted mt-0.5 font-normal">Specific Area: {incident.locationId.name}</span>
          ) : null}
          {incident.specificLocation ? (
            <span className="block text-[12px] text-clinicalText-muted mt-0.5 font-normal">Location detail: {incident.specificLocation}</span>
          ) : null}
        </DetailRow>
        <DetailRow icon={Clock} label="When it occurred">{fmt(incident.incidentDateTime)}</DetailRow>
        {incident.affectedPersonType && (
          <DetailRow icon={UserRound} label="Affected Person">
            <span className="inline-flex px-2 py-0.5 rounded-full bg-slate-100 text-clinicalText-primary text-[11.5px] font-semibold">
              {AFFECTED_PERSON_LABELS[incident.affectedPersonType] || incident.affectedPersonType}
            </span>
            {incident.affectedPersonType === 'OTHER' && incident.affectedOtherDetail && (
              <span className="block text-[12px] text-clinicalText-muted mt-1 font-normal">{incident.affectedOtherDetail}</span>
            )}
          </DetailRow>
        )}
      </div>

      {/* Affected person — details */}
      {incident.affectedPersonType === 'INPATIENT' && incident.patientInvolved && (
        <AffectedPanel>
          <Field label="Name">{p?.name}</Field>
          <Field label="UHID">{p?.uhid}</Field>
          <Field label="Ward">{p?.ward}</Field>
        </AffectedPanel>
      )}
      {incident.affectedPersonType === 'OUTPATIENT' && incident.patientInvolved && (
        <AffectedPanel>
          <Field label="Name">{p?.name}</Field>
          <Field label="UHID">{p?.uhid}</Field>
          <Field label="Consultant">{p?.consultant}</Field>
        </AffectedPanel>
      )}
      {incident.affectedPersonType === 'VISITOR_FAMILY' && incident.affectedPersonDetail && (
        <AffectedPanel>
          <Field label="Name">{incident.affectedPersonDetail.name}</Field>
          <Field label="Contact number">{incident.affectedPersonDetail.contactNumber}</Field>
        </AffectedPanel>
      )}
      {incident.affectedPersonType === 'EMPLOYEE' && incident.affectedPersonDetail && (
        <AffectedPanel>
          <Field label="Name">{incident.affectedPersonDetail.name}</Field>
          <Field label="Employee number">{incident.affectedPersonDetail.employeeId}</Field>
          <Field label="Department">{incident.affectedPersonDetail.departmentId?.name}</Field>
        </AffectedPanel>
      )}
      {incident.affectedPersonType === 'OTHER' && incident.affectedPersonDetail && (
        <AffectedPanel>
          <Field label="Name">{incident.affectedPersonDetail.name}</Field>
          <Field label="Contact number">{incident.affectedPersonDetail.contactNumber}</Field>
        </AffectedPanel>
      )}

      {/* Remarks — set apart as a callout */}
      {incident.remarks && (
        <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 flex gap-3">
          <StickyNote className="w-4 h-4 mt-0.5 shrink-0 text-slate-400" />
          <div className="min-w-0">
            <div className="text-[11px] font-bold uppercase tracking-wider text-clinicalText-muted mb-0.5">Remarks</div>
            <p className="text-[13px] text-clinicalText-primary whitespace-pre-wrap break-words leading-snug">{incident.remarks}</p>
          </div>
        </div>
      )}

      {/* Evidence */}
      {incident.attachments?.length > 0 && (
        <div className="pt-1 border-t border-clinicalBorder/60">
          <div className="text-[11px] font-bold uppercase tracking-wider text-clinicalText-muted mb-2 mt-3">Evidence</div>
          <div className="flex flex-wrap gap-2">
            {incident.attachments.map((a: any) => (
              <button
                key={a._id}
                type="button"
                onClick={() => openAttachment(a).catch(() => toast.error('Could not open the file'))}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-clinicalBorder rounded-lg text-xs text-[#5C1A22] hover:bg-[#FAF3EC] cursor-pointer transition-colors"
              >
                <Paperclip className="w-3.5 h-3.5" /> {a.originalName}
              </button>
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}

/**
 * Conversation and hand-overs: Quality's questions and the reporter's answers, assignments,
 * HOD returns and Quality reviews. Staff only receive the Q&A from the API.
 */
export function HistorySection({ incident }: { incident: any }) {
  type Entry = { at: string; who?: string; title: string; text?: string; tone: string };
  const entries: Entry[] = [];

  for (const r of incident.infoRequests || []) {
    entries.push({ at: r.askedAt, who: r.askedBy?.name, title: 'Quality asked', text: r.question, tone: 'border-amber-300' });
    if (r.response) entries.push({ at: r.respondedAt, title: 'Reporter answered', text: r.response, tone: 'border-amber-200' });
  }
  for (const a of incident.assignments || []) {
    const additional = a.notifiedDepartmentIds?.length
      ? ` + Involved: ${a.notifiedDepartmentIds.map((d: any) => d.name || d).join(', ')}`
      : '';
    const cc = a.intimatedUserIds?.length
      ? ` · CC: ${a.intimatedUserIds.map((u: any) => `${u.name || u}${u.designation ? ` (${u.designation})` : ''}`).join(', ')}`
      : '';
    entries.push({
      at: a.at,
      who: a.by?.name,
      title: `Assigned to ${a.departmentId?.name || 'department'}${additional}${a.hodUserId?.name ? ` (${a.hodUserId.name})` : ''} · severity ${a.severity}${cc}`,
      text: a.remarks,
      tone: 'border-violet-300',
    });
  }
  for (const r of incident.hodReturns || []) {
    entries.push({ at: r.at, who: r.by?.name, title: 'Returned to Quality by HOD', text: r.reason, tone: 'border-red-300' });
  }
  if (incident.closureSubmission) {
    // Only the latest submission is stored; earlier ones appear in the timeline
    entries.push({ at: incident.closureSubmission.at, who: incident.closureSubmission.by?.name, title: 'Submitted for review', text: incident.closureSubmission.summary, tone: 'border-indigo-300' });
  }
  for (const r of incident.qualityReviews || []) {
    const returnedDepts = (r.departmentIds || []).map((d: any) => d.name || d).join(', ');
    entries.push({
      at: r.at,
      who: r.by?.name,
      title:
        r.decision === 'ACCEPTED'
          ? 'Quality accepted and closed'
          : `Quality sent it back${returnedDepts ? ` — ${returnedDepts}` : ''}`,
      text: r.remarks,
      tone: r.decision === 'ACCEPTED' ? 'border-emerald-300' : 'border-red-300',
    });
  }
  if (entries.length === 0) return null;
  entries.sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());

  return (
    <Card title="Notes & hand-overs" icon={MessagesSquare}>
      <div className="space-y-2">
        {entries.map((e, i) => (
          <div key={i} className={`pl-3 border-l-4 ${e.tone}`}>
            <div className="text-xs font-semibold text-clinicalText-primary">{e.title}</div>
            <div className="text-[12.5px] text-clinicalText-muted">
              {fmt(e.at)}
              {e.who ? ` · ${e.who}` : ''}
            </div>
            {e.text && <div className="text-xs text-clinicalText-secondary mt-0.5 whitespace-pre-wrap">{e.text}</div>}
          </div>
        ))}
      </div>
    </Card>
  );
}
