import { useQuery } from '@tanstack/react-query';
import { Columns3, Microscope, Paperclip, Undo2 } from 'lucide-react';
import { api } from '../../../lib/api';
import { Card } from '../../ui/primitives';
import { openAttachment } from '../../../lib/files';
import { CAPA_SAVED_LABEL } from '../../../lib/incidentMeta';
import { toast } from '../../../store/useToastStore';

const idOf = (v: any): string | undefined => (v ? (v._id ?? v).toString() : undefined);

const INVESTIGATION_STATUS_META: Record<string, { label: string; classes: string }> = {
  COMPLETED: { label: 'Completed', classes: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  IN_PROGRESS: { label: 'In progress', classes: 'bg-sky-50 text-sky-700 border-sky-200' },
  DRAFT: { label: 'Draft', classes: 'bg-slate-100 text-slate-600 border-slate-200' },
};

// Each department's lane stage — Quality accepts/returns each one from the review panel; this
// comparison is read-only and just labels where every department currently stands.
const STAGE_META: Record<string, { label: string; classes: string }> = {
  INVESTIGATING: { label: 'Investigating', classes: 'bg-sky-50 text-sky-700 border-sky-200' },
  CAPA: { label: 'Writing CAPA', classes: 'bg-amber-50 text-amber-700 border-amber-200' },
  UNDER_REVIEW: { label: 'Awaiting review', classes: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  RETURNED: { label: 'Sent back', classes: 'bg-red-50 text-red-700 border-red-200' },
  ACCEPTED: { label: 'Accepted', classes: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
};

/**
 * What each department wrote — investigation and CAPA — for everyone who follows the incident
 * without working it (Quality, Admin, Super Admin, intimated people). With several departments they
 * are compared side by side; with one, this is the only place these viewers can read its work.
 * Read-only: accepting or returning a department happens in the Quality review panel below.
 */
export default function DepartmentComparisonSection({
  incident,
  capas,
  departmentProgress,
}: {
  incident: any;
  capas: any[];
  departmentProgress?: any[];
}) {
  const investigationsQuery = useQuery({
    queryKey: ['investigations', incident._id],
    queryFn: () => api.get(`/incidents/${incident._id}/investigations`),
  });
  const investigations: any[] = (investigationsQuery.data as any)?.data || [];

  if (!investigations.length && !capas.length) return null;

  const leadDeptId = idOf(incident.departmentId);
  const departments = [
    ...(incident.departmentId ? [incident.departmentId] : []),
    ...(incident.notifiedDepartmentIds || []),
  ];
  // Fall back to whatever departments actually wrote something, in case the roster above is incomplete.
  for (const inv of investigations) {
    if (inv.departmentId && !departments.some((d: any) => idOf(d) === idOf(inv.departmentId))) {
      departments.push(inv.departmentId);
    }
  }
  for (const c of capas) {
    if (c.ownerDepartmentId && !departments.some((d: any) => idOf(d) === idOf(c.ownerDepartmentId))) {
      departments.push(c.ownerDepartmentId);
    }
  }

  if (departments.length === 0) return null;
  const several = departments.length > 1;

  return (
    <Card title={several ? 'Department comparison — Investigation & CAPA' : 'Investigation & CAPA'} icon={Columns3}>
      {several && (
        <p className="text-[13px] text-clinicalText-secondary -mt-2">
          {departments.length} departments are working this incident. Each writes its own investigation and CAPA, compared here.
        </p>
      )}
      <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))' }}>
        {departments.map((dept: any) => {
          const deptId = idOf(dept);
          const inv = investigations.find((i) => idOf(i.departmentId) === deptId);
          const deptCapas = capas.filter((c) => idOf(c.ownerDepartmentId) === deptId);
          const ca = deptCapas.find((c) => c.type === 'CORRECTIVE');
          const pa = deptCapas.find((c) => c.type === 'PREVENTIVE');
          const evidence = [...(inv?.evidence || []), ...(ca?.evidence || []), ...(pa?.evidence || [])];
          const statusMeta = inv ? INVESTIGATION_STATUS_META[inv.status] || INVESTIGATION_STATUS_META.DRAFT : null;
          const needsRework = ca?.status === 'OPEN' || pa?.status === 'OPEN';
          const lastReturn = needsRework
            ? [...(incident.qualityReviews || [])]
                .filter((r: any) => r.decision === 'RETURNED' && (!r.departmentIds?.length || r.departmentIds.some((d: any) => idOf(d) === deptId)))
                .sort((a: any, b: any) => new Date(b.at).getTime() - new Date(a.at).getTime())[0]
            : undefined;

          return (
            <div key={deptId} className="min-w-0 rounded-xl border border-clinicalBorder bg-slate-50/60 p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13.5px] font-bold text-clinicalText-primary">{dept.name || 'Department'}</span>
                {deptId === leadDeptId ? (
                  <span className="text-[11px] font-bold uppercase px-2 py-0.5 rounded-full bg-[#5C1A22] text-white">Lead</span>
                ) : (
                  <span className="text-[11px] font-bold uppercase px-2 py-0.5 rounded-full bg-slate-200 text-slate-600">Involved</span>
                )}
              </div>

              {(() => {
                const stage = (departmentProgress || []).find((p) => p.departmentId === deptId)?.stage;
                const meta = stage ? STAGE_META[stage] : null;
                return meta ? (
                  <span className={`inline-block text-[11px] font-semibold px-2 py-0.5 rounded-full border ${meta.classes}`}>
                    {stage === 'CAPA' && deptCapas.length > 0 ? CAPA_SAVED_LABEL : meta.label}
                  </span>
                ) : null;
              })()}

              <div className="flex items-center gap-1.5 text-[12px]">
                <Microscope className="w-3.5 h-3.5 text-clinicalText-muted shrink-0" />
                {statusMeta ? (
                  <span className={`px-2 py-0.5 rounded-full border font-semibold ${statusMeta.classes}`}>{statusMeta.label}</span>
                ) : (
                  <span className="px-2 py-0.5 rounded-full border bg-slate-100 text-slate-500 border-slate-200 font-semibold">Not started</span>
                )}
                {inv?.investigatorId?.name && <span className="text-clinicalText-muted truncate">by {inv.investigatorId.name}</span>}
              </div>

              {inv?.facts && (
                <div>
                  <div className="text-[11.5px] font-bold uppercase tracking-wider text-clinicalText-muted mb-0.5">Established facts</div>
                  <p className="text-[13px] text-clinicalText-primary whitespace-pre-wrap">{inv.facts}</p>
                </div>
              )}

              {inv?.chronology && (
                <div>
                  <div className="text-[11.5px] font-bold uppercase tracking-wider text-clinicalText-muted mb-0.5">Timeline of events</div>
                  <p className="text-[13px] text-clinicalText-primary whitespace-pre-wrap">{inv.chronology}</p>
                </div>
              )}

              {inv?.findings && (
                <div>
                  <div className="text-[11.5px] font-bold uppercase tracking-wider text-clinicalText-muted mb-0.5">Findings</div>
                  <p className="text-[13px] text-clinicalText-primary whitespace-pre-wrap">{inv.findings}</p>
                </div>
              )}

              {(inv?.contributingFactors || []).length > 0 && (
                <div>
                  <div className="text-[11.5px] font-bold uppercase tracking-wider text-clinicalText-muted mb-0.5">Contributing factors</div>
                  <div className="flex flex-wrap gap-1">
                    {inv.contributingFactors.map((f: string) => (
                      <span key={f} className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200">
                        {f}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {(inv?.peopleInterviewed || []).length > 0 && (
                <div>
                  <div className="text-[11.5px] font-bold uppercase tracking-wider text-clinicalText-muted mb-0.5">People interviewed</div>
                  <ul className="text-[13px] text-clinicalText-primary space-y-0.5">
                    {inv.peopleInterviewed.map((p: any, idx: number) => (
                      <li key={idx}>
                        <span className="font-semibold">{p.name}</span>
                        {p.designation && <span className="text-clinicalText-muted"> — {p.designation}</span>}
                        {p.statement && <div className="text-clinicalText-muted italic">“{p.statement}”</div>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {(inv?.startedAt || inv?.completedAt) && (
                <div className="text-[12px] text-clinicalText-muted">
                  {inv?.startedAt && <div>Started {new Date(inv.startedAt).toLocaleString()}</div>}
                  {inv?.completedAt && <div>Completed {new Date(inv.completedAt).toLocaleString()}</div>}
                </div>
              )}

              <div className="space-y-2">
                <div className="p-2.5 rounded-lg bg-white border border-clinicalBorder">
                  <div className="text-[11.5px] font-bold uppercase tracking-wider text-blue-800 flex items-center gap-1 mb-0.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-blue-600 inline-block" /> Corrective Action
                  </div>
                  <p className="text-[13px] text-clinicalText-primary whitespace-pre-wrap">{ca?.action || '—'}</p>
                </div>
                <div className="p-2.5 rounded-lg bg-white border border-clinicalBorder">
                  <div className="text-[11.5px] font-bold uppercase tracking-wider text-purple-800 flex items-center gap-1 mb-0.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-purple-600 inline-block" /> Preventive Action
                  </div>
                  <p className="text-[13px] text-clinicalText-primary whitespace-pre-wrap">{pa?.action || '—'}</p>
                </div>
              </div>

              {lastReturn && (
                <div className="p-2.5 rounded-lg bg-red-50/80 border border-red-200 text-[12.5px] text-red-950">
                  <div className="flex items-center gap-1.5 font-bold text-red-800">
                    <Undo2 className="w-4 h-4 shrink-0" />
                    Sent back by {lastReturn.by?.name || 'Quality'}
                    {lastReturn.at ? ` · ${new Date(lastReturn.at).toLocaleString()}` : ''}
                  </div>
                  <p className="mt-0.5 whitespace-pre-wrap">{lastReturn.remarks}</p>
                </div>
              )}

              {evidence.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {evidence.map((f: any) => (
                    <button
                      key={f._id}
                      type="button"
                      onClick={() => openAttachment(f).catch(() => toast.error('Could not open the file'))}
                      className="inline-flex items-center gap-1 px-2 py-1 bg-white border border-clinicalBorder rounded-md text-[12px] text-[#5C1A22] hover:bg-[#FAF3EC] cursor-pointer"
                    >
                      <Paperclip className="w-3.5 h-3.5" /> {f.originalName}
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );
}
