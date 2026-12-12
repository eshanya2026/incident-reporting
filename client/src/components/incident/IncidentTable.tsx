import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, MapPin, Clock, FileSearch, AlarmClock } from 'lucide-react';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import { ConfidentialReporter, SeverityBadge, StatusBadge } from './Badges';
import { SEVERITY_COLOR, PRIORITY_META, PRIORITY_DEADLINE_LABEL, IncidentPriority } from '../../lib/incidentMeta';
import { EmptyState, TableSkeleton } from '../ui/listKit';

dayjs.extend(relativeTime);

export type IncidentColumn =
  | 'number'
  | 'occurred'
  | 'reported'
  | 'title'
  | 'occurredIn'
  | 'responsible'
  | 'reporter'
  | 'severity'
  | 'reportedSeverity'
  | 'status'
  | 'waiting'
  | 'priority'
  | 'deadline'
  | 'copied';

const HEADERS: Record<IncidentColumn, string> = {
  copied: 'Copied to you',
  number: 'Incident No',
  occurred: 'Occurred',
  reported: 'Reported',
  title: 'Title & Category',
  occurredIn: 'Where it occurred',
  responsible: 'Responsible Dept / HOD',
  reporter: 'Reported by',
  severity: 'Severity',
  reportedSeverity: 'Reported severity',
  status: 'Status',
  waiting: 'Waiting since',
  priority: 'Priority',
  deadline: 'Deadline',
};

const initials = (name?: string) =>
  (name || '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0])
    .join('')
    .toUpperCase();

/** Date on one line, time underneath. */
const DateCell = ({ value }: { value: string }) => (
  <div className="whitespace-nowrap">
    <div className="font-semibold text-slate-800">{dayjs(value).format('DD MMM YYYY')}</div>
    <div className="text-xs text-slate-500 mt-0.5">{dayjs(value).format('HH:mm')}</div>
  </div>
);

/** Shared incident list used by the register and all work queues. */
export default function IncidentTable({
  incidents,
  columns,
  loading,
  empty = 'No incidents found.',
  waitingSince,
  highlight,
}: {
  incidents: any[];
  columns: IncidentColumn[];
  loading?: boolean;
  empty?: string;
  /** Date shown in the "Waiting since" column. */
  waitingSince?: (incident: any) => string | undefined;
  /** Returns a short label to flag a row (e.g. "Action needed"). */
  highlight?: (incident: any) => string | undefined;
}) {
  const navigate = useNavigate();

  const cell = (inc: any, column: IncidentColumn): React.ReactNode => {
    switch (column) {
      case 'number':
        return (
          <span className="inline-block px-2.5 py-1 rounded-lg bg-[#FAF3EC] border border-[#E9D3BC] font-mono font-bold text-[#5C1A22] text-xs whitespace-nowrap">
            {inc.incidentNumber}
          </span>
        );
      case 'occurred':
        return <DateCell value={inc.incidentDateTime} />;
      case 'reported':
        return <DateCell value={inc.reportedAt} />;
      case 'title': {
        const flag = highlight?.(inc);
        return (
          <div className="md:min-w-[14rem] max-w-md">
            <div className="font-bold text-slate-900 text-sm leading-snug line-clamp-2">{inc.title}</div>
            <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
              {flag && (
                <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[11.5px] font-bold border border-amber-300">
                  {flag}
                </span>
              )}
              {inc.categoryId?.name && (
                <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[11.5px] font-semibold">
                  {inc.categoryId.name}
                </span>
              )}
              {inc.patientInvolved && (
                <span className="text-xs text-slate-500">
                  Patient: {inc.patient?.name || 'Involved'} {inc.patient?.uhid ? `(${inc.patient.uhid})` : ''}
                </span>
              )}
            </div>
          </div>
        );
      }
      case 'occurredIn': {
        const floor = inc.floor || inc.locationId?.floor || '';
        const zone = inc.zone || inc.locationId?.zone || '';
        const room = inc.locationId?.name && !inc.locationId.code?.startsWith('FL') ? ` (${inc.locationId.name})` : '';
        return (
          <div>
            <div className="text-slate-900 font-semibold">{inc.occurredInDepartmentId?.name || '—'}</div>
            {(floor || zone || room) && (
              <div className="text-xs text-slate-500 flex items-center gap-1 mt-0.5">
                <MapPin className="w-3 h-3 shrink-0 text-[#7A2430]" />
                <span>
                  {floor}
                  {floor && zone ? ' • ' : ''}
                  {zone}
                  {room}
                </span>
              </div>
            )}
          </div>
        );
      }
      case 'responsible':
        return inc.departmentId ? (
          <div>
            <div className="font-semibold text-slate-900">{inc.departmentId.name}</div>
            {inc.notifiedDepartmentIds?.length > 0 && (
              <div
                className="text-[11px] text-[#5C1A22] font-medium"
                title={`Involved: ${inc.notifiedDepartmentIds.map((d: any) => d.name || d).join(', ')}`}
              >
                +{inc.notifiedDepartmentIds.length} involved
              </div>
            )}
            {inc.intimatedUserIds?.length > 0 && (
              <div
                className="text-[11px] text-amber-700 font-medium"
                title={`Intimated: ${inc.intimatedUserIds.map((u: any) => `${u.name || u}${u.designation ? ` (${u.designation})` : ''}`).join(', ')}`}
              >
                CC: {inc.intimatedUserIds.length} {inc.intimatedUserIds.length === 1 ? 'person' : 'people'}
              </div>
            )}
            {inc.assignedHod?.name && <div className="text-xs text-slate-500 mt-0.5">{inc.assignedHod.name}</div>}
          </div>
        ) : (
          <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-500">Not assigned</span>
        );
      case 'reporter':
        if (inc.reporterHidden) return <ConfidentialReporter />;
        return (
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-full bg-gradient-to-br from-[#5C1A22] to-[#9C3A42] text-white text-[11px] font-bold flex items-center justify-center shrink-0">
              {initials(inc.reportedBy?.name)}
            </span>
            <span className="font-medium text-slate-800">{inc.reportedBy?.name || '—'}</span>
          </div>
        );
      case 'severity':
        return <SeverityBadge severity={inc.severity} provisional={['SUBMITTED', 'INFO_REQUESTED', 'REJECTED'].includes(inc.status)} />;
      case 'reportedSeverity':
        return <SeverityBadge severity={inc.initialSeverity ?? inc.severity} provisional />;
      case 'status':
        return <StatusBadge status={inc.status} />;
      case 'priority': {
        const p = inc.priority as IncidentPriority | undefined;
        if (!p || !PRIORITY_META[p]) return '—';
        return (
          <div className="whitespace-nowrap">
            <span className={`inline-flex px-2.5 py-1 rounded-full border text-xs font-semibold ${PRIORITY_META[p].classes}`}>{PRIORITY_META[p].label}</span>
            <div className="text-[11px] text-slate-500 mt-1">Within {PRIORITY_DEADLINE_LABEL[p]}</div>
          </div>
        );
      }
      case 'deadline': {
        if (!inc.actionDueAt) return '—';
        const due = dayjs(inc.actionDueAt);
        const late = due.isBefore(dayjs());
        return (
          <div className="whitespace-nowrap" title={due.format('DD MMM YYYY HH:mm')}>
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-semibold ${
                late ? 'text-red-700 bg-red-50 border-red-200' : 'text-slate-600 bg-slate-50 border-slate-200'
              }`}
            >
              <AlarmClock className="w-3 h-3" />
              {late ? `Overdue by ${due.fromNow(true)}` : `Due ${due.fromNow()}`}
            </span>
            <div className="text-[11px] text-slate-500 mt-1">Was due {due.format('DD MMM, HH:mm')}</div>
          </div>
        );
      }
      case 'copied':
        return inc.copiedAt ? (
          <div className="whitespace-nowrap" title={dayjs(inc.copiedAt).format('DD MMM YYYY HH:mm')}>
            <div className="text-sm text-slate-700">{dayjs(inc.copiedAt).format('DD MMM YYYY')}</div>
            <div className="text-[11px] text-slate-500">{inc.copiedBy ? `by ${inc.copiedBy}` : dayjs(inc.copiedAt).fromNow()}</div>
          </div>
        ) : (
          '—'
        );
      case 'waiting': {
        const since = waitingSince?.(inc);
        if (!since) return '—';
        const days = dayjs().diff(dayjs(since), 'day');
        const tone = days >= 7 ? 'text-red-700 bg-red-50 border-red-200' : days >= 2 ? 'text-amber-800 bg-amber-50 border-amber-200' : 'text-slate-600 bg-slate-50 border-slate-200';
        return (
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-semibold whitespace-nowrap ${tone}`}
            title={dayjs(since).format('DD MMM YYYY HH:mm')}
          >
            <Clock className="w-3 h-3" />
            {dayjs(since).fromNow()}
          </span>
        );
      }
    }
  };

  const colSpan = columns.length + 1;
  // Phones: number and status head the card, the title follows, everything else sits in a grid
  const cardDetails = columns.filter((c) => c !== 'number' && c !== 'status' && c !== 'title');

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-card overflow-hidden">
      <div className="md:hidden">
        {loading ? (
          <div className="divide-y divide-[#eee3d2]">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="px-4 py-4 animate-pulse space-y-2.5">
                <div className="flex justify-between">
                  <div className="h-6 w-32 rounded-lg bg-slate-100"></div>
                  <div className="h-6 w-24 rounded-full bg-slate-100"></div>
                </div>
                <div className="h-4 w-4/5 rounded-md bg-slate-100"></div>
                <div className="h-3 w-1/2 rounded-md bg-slate-100"></div>
              </div>
            ))}
          </div>
        ) : incidents.length === 0 ? (
          <EmptyState icon={FileSearch} message={empty} />
        ) : (
          <ul className="divide-y divide-[#eee3d2]">
            {incidents.map((inc) => {
              const flagged = Boolean(highlight?.(inc));
              const stripe = SEVERITY_COLOR[inc.severity] ?? '#CBD5E1';
              return (
                <li key={inc._id}>
                  <Link
                    to={`/incidents/${inc._id}`}
                    className={`block px-4 py-3.5 transition-colors active:bg-[#fbf6ee] ${flagged ? 'bg-amber-50/60' : ''}`}
                    style={{ boxShadow: `inset 4px 0 0 ${stripe}` }}
                  >
                    {(columns.includes('number') || columns.includes('status')) && (
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        {columns.includes('number') ? cell(inc, 'number') : <span />}
                        {columns.includes('status') && cell(inc, 'status')}
                      </div>
                    )}
                    {columns.includes('title') && <div className="mt-2">{cell(inc, 'title')}</div>}
                    {cardDetails.length > 0 && (
                      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 mt-3">
                        {cardDetails.map((c) => (
                          <div key={c} className="min-w-0 text-[13px]">
                            <dt className="text-[10.5px] font-bold uppercase tracking-wider text-slate-400">{HEADERS[c]}</dt>
                            <dd className="mt-1 break-words">{cell(inc, c)}</dd>
                          </div>
                        ))}
                      </dl>
                    )}
                    <div className="mt-3 flex items-center justify-end gap-1 text-[13px] font-semibold text-[#7A2430]">
                      Open <ArrowRight className="w-3.5 h-3.5" />
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <div className="hidden md:block overflow-x-auto">
        <table className="data-table">
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c}>{HEADERS[c]}</th>
              ))}
              <th className="text-right">Details</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <TableSkeleton columns={colSpan} />
            ) : incidents.length === 0 ? (
              <tr>
                <td colSpan={colSpan} className="!p-0">
                  <EmptyState icon={FileSearch} message={empty} />
                </td>
              </tr>
            ) : (
              incidents.map((inc) => {
                const flagged = Boolean(highlight?.(inc));
                const stripe = SEVERITY_COLOR[inc.severity] ?? '#CBD5E1';
                return (
                  <tr
                    key={inc._id}
                    onClick={() => navigate(`/incidents/${inc._id}`)}
                    className="cursor-pointer group"
                  >
                    {columns.map((c, i) => (
                      <td
                        key={c}
                        className={flagged ? '!bg-amber-50/50' : undefined}
                        style={i === 0 ? { boxShadow: `inset 4px 0 0 ${stripe}` } : undefined}
                      >
                        {cell(inc, c)}
                      </td>
                    ))}
                    <td className={`text-right ${flagged ? '!bg-amber-50/50' : ''}`}>
                      <Link
                        to={`/incidents/${inc._id}`}
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex items-center gap-1.5 h-9 px-3.5 bg-white group-hover:bg-gradient-to-b group-hover:from-[#7A2430] group-hover:to-[#5C1A22] text-slate-700 group-hover:text-white rounded-xl font-semibold text-[13px] transition border border-slate-200 group-hover:border-transparent shadow-xs"
                      >
                        <span>Open</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </Link>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
