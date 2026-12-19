import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useIsPhone } from '../lib/useMediaQuery';
import { heroButtonClass } from '../components/ui/primitives';
import {
  Activity,
  AlertTriangle,
  Clock,
  CheckCircle2,
  ShieldAlert,
  BarChart2,
  RotateCw,
  TrendingUp,
  Building2,
  Inbox,
  ClipboardCheck,
  Layers,
  FileCheck,
  PlusCircle,
  PieChart as PieChartIcon,
  MapPin,
  Tag,
  Users,
  UserCog,
  Hourglass,
  Repeat,
  ArrowUp,
  ArrowDown,
  Gauge,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Legend,
} from 'recharts';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import { api } from '../lib/api';
import { useAuthStore } from '../store/useAuthStore';
import { hasPermission } from '../lib/rbac';
import { STATUS_META, STATUS_ORDER } from '../lib/incidentMeta';

/** Chart colour per status — STATUS_META's `dot` is a Tailwind class, not a paintable colour. */
const STATUS_CHART_COLORS: Record<string, string> = {
  SUBMITTED: '#3B82F6',
  INFO_REQUESTED: '#F59E0B',
  REJECTED: '#94A3B8',
  ASSIGNED: '#8B5CF6',
  UNDER_INVESTIGATION: '#0EA5E9',
  CAPA_IN_PROGRESS: '#F97316',
  PENDING_QUALITY_REVIEW: '#6366F1',
  RCA_REQUESTED: '#A855F7',
  CLOSED: '#10B981',
};

/** Matches server/src/modules/incidents/incident.model.ts AFFECTED_PERSON_TYPES. */
const AFFECTED_PERSON_LABELS: Record<string, { label: string; color: string }> = {
  INPATIENT: { label: 'Inpatient', color: '#0EA5E9' },
  OUTPATIENT: { label: 'Outpatient', color: '#F97316' },
  VISITOR_FAMILY: { label: 'Visitor/Family', color: '#6366F1' },
  EMPLOYEE: { label: 'Employee', color: '#10B981' },
  OTHER: { label: 'Other', color: '#94A3B8' },
};

/**
 * Validated categorical palette (dataviz skill) for charts with a dynamic, data-driven number of
 * series (the location x type / sub-type stacked bars) — fixed order, never cycled; a 9th series
 * folds into "Other" (last slot, a neutral) rather than generating a new hue.
 */
const SERIES_PALETTE = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'];
const SERIES_OTHER_COLOR = '#94A3B8';

dayjs.extend(relativeTime);

/**
 * A Recharts axis tick that truncates long labels instead of letting them collide with the
 * chart edge or a neighboring bar. The full label is still reachable: as a native title
 * tooltip on the tick text, and (for the bar itself) via the chart's own hover tooltip.
 */
const truncatedTick =
  (maxChars: number, opts: { angle?: number; textAnchor?: 'end' | 'middle' | 'start' } = {}) =>
  ({ x, y, payload }: any) => {
    const label = String(payload.value ?? '');
    const short = label.length > maxChars ? `${label.slice(0, maxChars - 1)}…` : label;
    return (
      <g transform={`translate(${x},${y})`}>
        <text
          dy={opts.angle ? 12 : 4}
          dx={opts.textAnchor === 'end' && !opts.angle ? -6 : 0}
          textAnchor={opts.textAnchor ?? 'middle'}
          transform={opts.angle ? `rotate(${opts.angle})` : undefined}
          fontSize={opts.textAnchor === 'end' && !opts.angle ? 12 : 11}
          fill={opts.textAnchor === 'end' && !opts.angle ? '#475569' : '#64748B'}
        >
          {short}
          {short !== label && <title>{label}</title>}
        </text>
      </g>
    );
  };

/**
 * Horizontal stacked bar for a location crossed with a second dimension (incident type / sub-type).
 * Horizontal avoids the rotated, colliding location labels a vertical layout forces; a custom
 * legend (small swatch + label, ink-coloured text) replaces recharts' default, which otherwise
 * wraps into a cramped multi-line block that collides with the axis above it.
 */
function StackedLocationChart({
  data,
  seriesKeys,
  seriesColor,
}: {
  data: Array<Record<string, number | string>>;
  seriesKeys: string[];
  seriesColor: (key: string, index: number) => string;
}) {
  if (data.length === 0) {
    return <div className="h-60 flex items-center justify-center text-xs text-[#94A3B8]">No location data recorded in this period</div>;
  }
  const isPhone = useIsPhone();
  const rowHeight = 40;
  const chartHeight = Math.max(220, data.length * rowHeight + 20);

  return (
    <div>
      <div style={{ height: chartHeight }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} layout="vertical" barSize={22} margin={{ top: 4, right: 24, left: 4, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#F1F5F9" />
            <XAxis type="number" tick={{ fontSize: 12, fill: '#64748B' }} allowDecimals={false} axisLine={false} tickLine={false} />
            <YAxis
              type="category"
              dataKey="location"
              tick={truncatedTick(isPhone ? 14 : 22, { textAnchor: 'end' })}
              width={isPhone ? 112 : 150}
              axisLine={{ stroke: '#E2E8F0' }}
              tickLine={false}
            />
            <Tooltip
              contentStyle={{
                backgroundColor: '#FFFFFF',
                borderRadius: '10px',
                border: '1px solid #E2E8F0',
                boxShadow: '0 4px 12px rgba(15,23,42,0.08)',
                fontSize: '13px',
              }}
            />
            {seriesKeys.map((key, i) => (
              <Bar key={key} dataKey={key} stackId="loc" fill={seriesColor(key, i)} stroke="#FFFFFF" strokeWidth={2} />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* Custom legend — text stays in ink tokens, the swatch alone carries colour */}
      <div className="flex flex-wrap gap-x-4 gap-y-1.5 mt-3 pt-3 border-t border-[#F1F5F9]">
        {seriesKeys.map((key, i) => (
          <div key={key} className="flex items-center gap-1.5 text-[11.5px] text-[#475569]">
            <span className="w-2.5 h-2.5 rounded-[3px] shrink-0" style={{ backgroundColor: seriesColor(key, i) }}></span>
            <span className="truncate max-w-[14rem]" title={key}>
              {key}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Horizontal single-series bar — same rationale as StackedLocationChart: avoids rotated,
 * truncated category-name labels. A single series needs no legend; the card title names it.
 */
function HorizontalBarChart({
  data,
  color,
}: {
  data: Array<{ name: string; count: number }>;
  color: string;
}) {
  if (data.length === 0) {
    return <div className="h-60 flex items-center justify-center text-xs text-[#94A3B8]">No data recorded in this period</div>;
  }
  const isPhone = useIsPhone();
  const rowHeight = 34;
  const chartHeight = Math.max(200, data.length * rowHeight + 20);

  return (
    <div style={{ height: chartHeight }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" barSize={18} margin={{ top: 4, right: 24, left: 4, bottom: 4 }}>
          <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#F1F5F9" />
          <XAxis type="number" tick={{ fontSize: 12, fill: '#64748B' }} allowDecimals={false} axisLine={false} tickLine={false} />
          <YAxis
            type="category"
            dataKey="name"
            tick={truncatedTick(isPhone ? 14 : 22, { textAnchor: 'end' })}
            width={isPhone ? 112 : 150}
            axisLine={{ stroke: '#E2E8F0' }}
            tickLine={false}
          />
          <Tooltip
            contentStyle={{
              backgroundColor: '#FFFFFF',
              borderRadius: '10px',
              border: '1px solid #E2E8F0',
              boxShadow: '0 4px 12px rgba(15,23,42,0.08)',
              fontSize: '13px',
            }}
          />
          <Bar dataKey="count" fill={color} radius={[0, 4, 4, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/**
 * Minimal KPI tile: one flat, solid-color icon badge carries the card's identity; the number
 * stays neutral dark ink unless it's genuinely alert-worthy (valueColor), keeping color reserved
 * for meaning rather than decoration.
 */
function KpiCard({
  to,
  icon: Icon,
  badgeColor,
  label,
  value,
  valueColor = '#1E293B',
  caption,
  captionColor = '#94A3B8',
}: {
  to?: string;
  icon: React.ComponentType<{ className?: string }>;
  badgeColor: string;
  label: string;
  value: React.ReactNode;
  valueColor?: string;
  caption: React.ReactNode;
  captionColor?: string;
}) {
  const className =
    'bg-white p-3.5 sm:p-5 rounded-2xl border border-slate-100 shadow-sm hover:shadow-md hover:-translate-y-0.5 transition-all duration-200 group block min-w-0';
  const content = (
    <>
      <div
        className="w-8 h-8 sm:w-10 sm:h-10 rounded-lg sm:rounded-xl flex items-center justify-center mb-2.5 sm:mb-4 group-hover:scale-105 transition"
        style={{ backgroundColor: badgeColor }}
      >
        <Icon className="w-4 h-4 sm:w-5 sm:h-5 text-white" />
      </div>
      <div className="text-xs font-semibold text-slate-500 leading-snug">{label}</div>
      <div className="text-2xl sm:text-[28px] font-bold leading-none mt-1.5 sm:mt-2 tracking-tight" style={{ color: valueColor }}>
        {value}
      </div>
      <div className="text-[12px] sm:text-[12.5px] mt-1.5 sm:mt-2 font-medium leading-snug sm:truncate" style={{ color: captionColor }}>
        {caption}
      </div>
    </>
  );
  return to ? (
    <Link to={to} className={className}>
      {content}
    </Link>
  ) : (
    <div className={className}>{content}</div>
  );
}

const SEVERITY_CONFIG: Record<number, { color: string; label: string; short: string }> = {
  1: { color: '#10B981', label: 'Severity 1 – Near Miss', short: 'Near Miss' },
  2: { color: '#0284C7', label: 'Severity 2 – No Harm', short: 'No Harm' },
  3: { color: '#F59E0B', label: 'Severity 3 – Adverse Event', short: 'Adverse Event' },
  4: { color: '#DC2626', label: 'Severity 4 – Permanent Harm', short: 'Permanent Harm' },
  5: { color: '#6B1418', label: 'Severity 5 – Sentinel Event', short: 'Sentinel' },
};

/** short: the label on phones, where the four buttons share the banner's width. */
const PERIOD_OPTIONS: Array<{ key: '3m' | '6m' | '12m' | 'all'; label: string; short: string }> = [
  { key: '3m', label: '3 Months', short: '3 mo' },
  { key: '6m', label: '6 Months', short: '6 mo' },
  { key: '12m', label: '12 Months', short: '12 mo' },
  { key: 'all', label: 'All Time', short: 'All time' },
];

export default function DashboardPage() {
  const user = useAuthStore((state) => state.user);
  const [period, setPeriod] = useState<'3m' | '6m' | '12m' | 'all'>('12m');
  // An HOD may head more than one department; 'all' aggregates across every department they head.
  const [dept, setDept] = useState<string>('all');

  const isHospitalWide = hasPermission(user, 'incident.read_all');
  // Reporter confidentiality: only Quality, Admin and Super Admin see who reports
  const canSeeReporters = hasPermission(user, 'incident.reporter_view');
  const isHod = hasPermission(user, 'incident.read_assigned') && !isHospitalWide;
  const canReport = hasPermission(user, 'incident.create');

  const { data, isLoading, refetch, isFetching } = useQuery({
    queryKey: ['dashboard-overview', period, dept],
    queryFn: () => api.get(`/dashboard/overview?period=${period}${dept !== 'all' ? `&departmentId=${dept}` : ''}`),
    staleTime: 30_000,
  });

  const overview = (data as any)?.data;
  const headedDepartments: Array<{ id: string; name: string; code: string }> = overview?.departments || [];
  // Header label: the single department in scope, else "All Departments" for a multi-department HOD.
  const hodScopeLabel = overview?.department?.name || (headedDepartments.length > 1 ? 'All Departments' : 'Department');
  const nowStats = overview?.now || {
    byStatus: {},
    open: 0,
    oldestAwaitingTriage: null,
    oldestAwaitingReview: null,
    activeRework: 0,
    capa: { OPEN: 0, DONE: 0, EFFECTIVE: 0, overdue: 0 },
  };
  const inPeriod = overview?.inPeriod || {
    reported: 0,
    rejected: 0,
    closed: 0,
    turnaroundDays: { reportToAssign: null, assignToSubmit: null, submitToClose: null, reportToClose: null },
    rework: { closed: 0, sentBack: 0, rate: null, activeRework: 0 },
    severity: [],
    categories: [],
    departments: [],
    monthly: [],
  };

  // Severity Chart Data
  const severityChartData = [1, 2, 3, 4, 5].map((lvl) => {
    const found = inPeriod.severity?.find((s: any) => s.severity === lvl);
    const conf = SEVERITY_CONFIG[lvl];
    return {
      severity: lvl,
      name: conf.short,
      fullName: conf.label,
      value: found?.count || 0,
      color: conf.color,
    };
  });
  const totalSeverityCount = severityChartData.reduce((acc, cur) => acc + cur.value, 0);

  // Monthly Trend Data
  const monthlyChartData = (inPeriod.monthly || []).map((m: any) => ({
    month: m.month,
    Reported: m.reported,
    Closed: m.closed,
  }));

  // Departments Chart Data (Top 8 for clarity)
  const departmentChartData = (inPeriod.departments || []).slice(0, 8);

  // Categories Chart Data (Top 8)
  const categoryChartData = (inPeriod.categories || []).slice(0, 8);

  // Domain (incident type group) Chart Data — Top 6
  const domainChartData = (inPeriod.domains || []).slice(0, 6);

  // Location Chart Data — server already returns the top 10
  const locationChartData = inPeriod.locations || [];

  // Status Breakdown Chart Data — every status this period's reports are in right now,
  // including terminal ones (closed / rejected); zero-count statuses are kept so the legend
  // still lists them (e.g. "RCA Requested: 0") rather than silently disappearing.
  const statusChartData = STATUS_ORDER.map((status) => {
    const found = (inPeriod.statuses || []).find((s: any) => s.status === status);
    return {
      status,
      name: STATUS_META[status].label,
      value: found?.count || 0,
      color: STATUS_CHART_COLORS[status] || '#94A3B8',
    };
  });
  const totalStatusCount = statusChartData.reduce((acc, cur) => acc + cur.value, 0);

  // Affected Victims Chart Data
  const affectedPersonChartData = Object.entries(AFFECTED_PERSON_LABELS).map(([type, meta]) => {
    const found = (inPeriod.affectedPersons || []).find((a: any) => a.type === type);
    return { type, name: meta.label, value: found?.count || 0, color: meta.color };
  });
  const totalAffectedPersonCount = affectedPersonChartData.reduce((acc, cur) => acc + cur.value, 0);

  // Overdue Incidents Chart Data (cumulative age buckets)
  const overdueChartData = (inPeriod.overdueBuckets || []).map((b: any) => ({
    label: `More than ${b.days} Days`,
    count: b.count,
  }));

  // Location x Type / Sub-Type Chart Data (stacked bars, dynamic series)
  const locationByTypeData = inPeriod.locationByType || { data: [], seriesKeys: [] };
  const locationBySubtypeData = inPeriod.locationBySubtype || { data: [], seriesKeys: [] };
  const seriesColor = (key: string, index: number) => (key === 'Other' ? SERIES_OTHER_COLOR : SERIES_PALETTE[index % SERIES_PALETTE.length]);

  // Top Reporters / HODs with Pending CAPA (not period-scoped — a current snapshot, like the KPI cards)
  const topReporters = nowStats.topReporters || [];
  const hodsPendingCapa = nowStats.hodsPendingCapa || [];

  // Resolved vs Unresolved Chart Data — of each month's reports, how many have since closed
  const resolutionChartData = (inPeriod.resolvedVsUnresolved || []).map((m: any) => ({
    month: m.month,
    Resolved: m.resolved,
    Unresolved: m.unresolved,
  }));

  // CAPA Effectiveness
  const capaEffectiveness = inPeriod.capaEffectiveness || { effective: 0, notEffective: 0, rate: null };

  // Recurring Incident Hotspots — same location + category repeating 2+ times in the period
  const recurringHotspots = inPeriod.recurringHotspots || [];

  // Risk rating Quality recorded when closing (docs/NABH_Incident_Risk_Scoring_Logic.md)
  const risk = inPeriod.risk || { assessed: 0, avgScore: null, bands: [], byDepartment: [], highRiskIncidents: [] };
  const riskBandColor: Record<string, string> = { LOW: '#15803D', MODERATE: '#D97706', HIGH: '#DC2626', EXTREME: '#6B1418' };
  const riskByDeptChartData = (risk.byDepartment || [])
    .filter((d: any) => d.high > 0)
    .slice(0, 10)
    .map((d: any) => ({ name: d.name, count: d.high }));

  // Month-over-month change on reports — compares the last two months actually in the series,
  // not a value judgement (more reports can mean a healthier reporting culture, not a worse one)
  const momMonths = (inPeriod.monthly || []).filter((m: any) => m.reported > 0 || m.closed > 0);
  const momDelta =
    momMonths.length >= 2
      ? Math.round(((momMonths[momMonths.length - 1].reported - momMonths[momMonths.length - 2].reported) / Math.max(1, momMonths[momMonths.length - 2].reported)) * 100)
      : null;

  const formatAge = (dateStr: string | null | undefined) => {
    if (!dateStr) return 'None waiting';
    return `Oldest: ${dayjs(dateStr).fromNow()}`;
  };

  return (
    <div className="space-y-4 sm:space-y-7 text-[#172033]">
      {/* Hero Banner with Role-Specific Title and Period Controls - dark theme */}
      <div className="hero-banner rounded-2xl p-4 sm:p-7 flex flex-col lg:flex-row lg:items-center justify-between gap-4 sm:gap-6">
        {/* Editorial Content */}
        <div className="max-w-2xl">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 text-[#E8C988] text-[11px] sm:text-[12.5px] font-bold tracking-wide uppercase mb-2.5 sm:mb-3">
            <span className="w-1.5 h-1.5 rounded-full bg-[#D4A954]"></span>
            <span>
              {isHod ? `${hodScopeLabel} Incident Tracking` : 'Hospital-Wide Safety & Compliance Overview'}
            </span>
          </div>
          <h2 className="text-xl sm:text-[28px] font-bold tracking-tight text-white leading-tight">
            {isHod ? `${hodScopeLabel} Safety Dashboard` : 'Quality & Incident Analytics Dashboard'}
          </h2>
          <p className="text-[13px] sm:text-sm text-slate-300/80 mt-1.5 leading-relaxed">
            {isHod
              ? 'Real-time investigation progress, root cause analysis, and CAPA resolution for incidents assigned to your department.'
              : 'Continuous monitoring of hospital incidents across triage, investigation, RCA, CAPA closure, and NABH compliance.'}
          </p>
        </div>

        {/* Right Controls: Department Switcher (multi-dept HODs), Period Selector & Refresh */}
        <div className="flex flex-wrap items-center gap-2 sm:gap-3 shrink-0">
          {isHod && headedDepartments.length > 1 && (
            <div className="flex-1 sm:flex-none inline-flex flex-wrap p-1 bg-black/25 border border-white/15 rounded-xl backdrop-blur-sm shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]">
              {[{ id: 'all', name: 'All' }, ...headedDepartments].map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => setDept(d.id)}
                  aria-pressed={dept === d.id}
                  className={`px-2 sm:px-3 py-1.5 text-xs font-semibold whitespace-nowrap rounded-lg transition duration-150 cursor-pointer ${
                    dept === d.id
                      ? 'bg-gradient-to-b from-white to-[#FBF1E3] text-[#5C1A22] ring-1 ring-[#D4A954]/70 shadow-[0_4px_12px_-4px_rgba(0,0,0,0.55)]'
                      : 'text-slate-300 hover:text-white hover:bg-white/10'
                  }`}
                >
                  {d.name}
                </button>
              ))}
            </div>
          )}
          <div className="flex-1 sm:flex-none grid grid-cols-4 sm:inline-flex p-1 bg-black/25 border border-white/15 rounded-xl backdrop-blur-sm shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]">
            {PERIOD_OPTIONS.map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setPeriod(opt.key)}
                aria-pressed={period === opt.key}
                className={`px-2 sm:px-3 py-1.5 text-xs font-semibold whitespace-nowrap rounded-lg transition duration-150 cursor-pointer ${
                  period === opt.key
                    ? 'bg-gradient-to-b from-white to-[#FBF1E3] text-[#5C1A22] ring-1 ring-[#D4A954]/70 shadow-[0_4px_12px_-4px_rgba(0,0,0,0.55)]'
                    : 'text-slate-300 hover:text-white hover:bg-white/10'
                }`}
              >
                <span className="sm:hidden">{opt.short}</span>
                <span className="hidden sm:inline">{opt.label}</span>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => refetch()}
            disabled={isFetching}
            className="p-2.5 rounded-xl bg-black/25 border border-white/15 text-slate-300 hover:text-white hover:bg-white/15 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] transition duration-180 cursor-pointer disabled:opacity-50"
            title="Refresh dashboard metrics"
          >
            <RotateCw className={`w-4 h-4 ${isFetching ? 'animate-spin text-white' : ''}`} />
          </button>

          {canReport && (
            <Link
              to="/incidents/new"
              className={`${heroButtonClass} w-full sm:w-auto shrink-0`}
            >
              <PlusCircle className="w-4 h-4 text-[#7A2430]" />
              <span>Report Incident</span>
            </Link>
          )}
        </div>
      </div>

      {/* Loading Skeleton */}
      {isLoading && (
        <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3 sm:gap-4">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="bg-white p-5 rounded-2xl border border-slate-100 animate-pulse h-32">
              <div className="h-4 bg-slate-200 rounded w-24 mb-3"></div>
              <div className="h-8 bg-slate-200 rounded w-16 mb-2"></div>
              <div className="h-3 bg-slate-100 rounded w-20"></div>
            </div>
          ))}
        </div>
      )}

      {/* Main KPI Grid - Role-Tailored */}
      {!isLoading && (
        <>
          {isHospitalWide ? (
            /* Quality & Admin KPI Cards */
            <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3 sm:gap-5">
              <KpiCard
                to="/triage"
                icon={Inbox}
                badgeColor="#5C1A22"
                label="Awaiting Triage"
                value={nowStats.byStatus?.SUBMITTED || 0}
                caption={formatAge(nowStats.oldestAwaitingTriage)}
              />
              <KpiCard
                to="/review"
                icon={ClipboardCheck}
                badgeColor="#D97706"
                label="Awaiting Review"
                value={nowStats.byStatus?.PENDING_QUALITY_REVIEW || 0}
                caption={formatAge(nowStats.oldestAwaitingReview)}
              />
              <KpiCard
                to="/incidents"
                icon={Activity}
                badgeColor="#2563EB"
                label="Active Incidents"
                value={nowStats.open || 0}
                caption="Hospital-wide pipeline"
              />
              <KpiCard
                to="/capas"
                icon={AlertTriangle}
                badgeColor="#DC2626"
                label="Overdue CAPA"
                value={nowStats.capa?.overdue || 0}
                valueColor="#DC2626"
                caption={`${nowStats.capa?.OPEN || 0} open actions`}
                captionColor="#DC2626"
              />
              <KpiCard
                icon={Layers}
                badgeColor="#7C3AED"
                label="Rework Rate"
                value={inPeriod.rework?.rate !== null ? `${inPeriod.rework.rate}%` : '0%'}
                caption={`${inPeriod.rework?.sentBack || 0} sent back of ${inPeriod.rework?.closed || 0}`}
              />
              <KpiCard
                icon={CheckCircle2}
                badgeColor="#059669"
                label="Closed in Period"
                value={inPeriod.closed || 0}
                valueColor="#059669"
                caption={
                  inPeriod.reported ? `${Math.round(((inPeriod.closed || 0) / inPeriod.reported) * 100)}% resolution` : 'Completed'
                }
                captionColor="#059669"
              />
            </div>
          ) : (
            /* HOD Role-Specific KPI Cards */
            <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3 sm:gap-5">
              <KpiCard
                to="/my-department"
                icon={Building2}
                badgeColor="#5C1A22"
                label="Assigned to Dept"
                value={nowStats.open || 0}
                caption="Active department load"
              />
              <KpiCard
                icon={Clock}
                badgeColor="#2563EB"
                label="Investigation / RCA"
                value={(nowStats.byStatus?.ASSIGNED || 0) + (nowStats.byStatus?.UNDER_INVESTIGATION || 0)}
                caption={`${nowStats.byStatus?.ASSIGNED || 0} new, ${nowStats.byStatus?.UNDER_INVESTIGATION || 0} investigating`}
              />
              <KpiCard
                icon={Layers}
                badgeColor="#D97706"
                label="CAPA in Progress"
                value={nowStats.byStatus?.CAPA_IN_PROGRESS || 0}
                caption="Corrective actions ongoing"
              />
              <KpiCard
                icon={ClipboardCheck}
                badgeColor="#0D9488"
                label="Quality Review"
                value={nowStats.byStatus?.PENDING_QUALITY_REVIEW || 0}
                caption="Submitted for closure"
              />
              <KpiCard
                to="/capas"
                icon={AlertTriangle}
                badgeColor="#DC2626"
                label="Dept Overdue CAPA"
                value={nowStats.capa?.overdue || 0}
                valueColor="#DC2626"
                caption={`${nowStats.capa?.OPEN || 0} open CAPAs`}
                captionColor="#DC2626"
              />
              <KpiCard
                icon={FileCheck}
                badgeColor="#7C3AED"
                label="Quality Returns"
                value={inPeriod.rework?.sentBack || 0}
                caption={inPeriod.rework?.rate !== null ? `${inPeriod.rework.rate}% rework rate` : 'Zero returns'}
              />
            </div>
          )}

          {/* Turnaround Time Metric Strip (NABH Turnaround Benchmarks) */}
          <div className="bg-white rounded-2xl border border-[#E2E8F0] p-4 sm:p-5 shadow-card">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#F1F5F9] pb-3 mb-4">
              <div className="flex items-start sm:items-center gap-2">
                <Clock className="w-4.5 h-4.5 text-[#5C1A22]" />
                <h3 className="font-bold text-sm text-[#172033]">
                  Workflow Turnaround Times (Median Days over Closed Incidents)
                </h3>
              </div>
              <span className="text-xs text-[#64748B] font-medium">
                Hospital Benchmark: Total Cycle &lt; 14 Days
              </span>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex flex-col justify-between">
                <span className="text-[12.5px] font-semibold text-[#64748B] uppercase tracking-wider">
                  1. Staff Report → Quality Assign
                </span>
                <div className="text-2xl font-bold text-[#172033] mt-2">
                  {inPeriod.turnaroundDays?.reportToAssign !== null
                    ? `${inPeriod.turnaroundDays.reportToAssign} days`
                    : '—'}
                </div>
                <span className="text-[11.5px] text-[#94A3B8] mt-1">Triage & HOD routing</span>
              </div>

              <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex flex-col justify-between">
                <span className="text-[12.5px] font-semibold text-[#64748B] uppercase tracking-wider">
                  2. HOD Assign → Submit for Review
                </span>
                <div className="text-2xl font-bold text-[#172033] mt-2">
                  {inPeriod.turnaroundDays?.assignToSubmit !== null
                    ? `${inPeriod.turnaroundDays.assignToSubmit} days`
                    : '—'}
                </div>
                <span className="text-[11.5px] text-[#94A3B8] mt-1">Investigation, RCA & CAPA completion</span>
              </div>

              <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex flex-col justify-between">
                <span className="text-[12.5px] font-semibold text-[#64748B] uppercase tracking-wider">
                  3. Quality Review → Final Closure
                </span>
                <div className="text-2xl font-bold text-[#172033] mt-2">
                  {inPeriod.turnaroundDays?.submitToClose !== null
                    ? `${inPeriod.turnaroundDays.submitToClose} days`
                    : '—'}
                </div>
                <span className="text-[11.5px] text-[#94A3B8] mt-1">Effectiveness audit & sign-off</span>
              </div>

              <div className="p-3.5 rounded-xl bg-[#FAF3EC] border border-[#E9D3BC] flex flex-col justify-between">
                <span className="text-[12.5px] font-semibold text-[#5C1A22] uppercase tracking-wider">
                  Total End-to-End Cycle
                </span>
                <div className="text-2xl font-bold text-[#5C1A22] mt-2">
                  {inPeriod.turnaroundDays?.reportToClose !== null
                    ? `${inPeriod.turnaroundDays.reportToClose} days`
                    : '—'}
                </div>
                <span className="text-[11.5px] text-[#7A2430] mt-1">Report submission to closure</span>
              </div>
            </div>
          </div>

          {/* Analytics Charts Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
            {/* Monthly Trend: Reported vs Closed */}
            <div className="bg-white p-4 sm:p-6 rounded-2xl border border-[#E2E8F0] shadow-card min-w-0 flex flex-col justify-between">
              <div className="flex items-center justify-between gap-3 mb-4">
                <h3 className="font-bold text-[#172033] text-sm flex items-center space-x-2">
                  <TrendingUp className="w-4.5 h-4.5 text-[#5C1A22]" />
                  <span>Monthly Trend — Reported vs Closed</span>
                </h3>
                <div className="flex items-center gap-2">
                  {momDelta !== null && (
                    <span
                      className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-semibold text-[#475569] bg-[#F8FAFC] px-2.5 py-1 rounded-lg border border-[#E2E8F0]"
                      title="Reports in the latest month vs the month before"
                    >
                      {momDelta >= 0 ? <ArrowUp className="w-3.5 h-3.5" /> : <ArrowDown className="w-3.5 h-3.5" />}
                      {Math.abs(momDelta)}% vs last month
                    </span>
                  )}
                  <span className="hidden sm:inline-block shrink-0 whitespace-nowrap text-xs font-medium text-[#64748B] bg-[#F8FAFC] px-2.5 py-1 rounded-lg border border-[#E2E8F0]">
                    {period.toUpperCase()} View
                  </span>
                </div>
              </div>

              <div className="h-72">
                {monthlyChartData.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-xs text-[#94A3B8]">
                    No monthly incident history in this period
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={monthlyChartData} margin={{ top: 10, right: 10, left: -20, bottom: 5 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#F1F5F9" />
                      <XAxis dataKey="month" tick={{ fontSize: 12, fill: '#64748B' }} axisLine={{ stroke: '#E2E8F0' }} />
                      <YAxis tick={{ fontSize: 12, fill: '#64748B' }} allowDecimals={false} axisLine={false} tickLine={false} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#FFFFFF',
                          borderRadius: '10px',
                          border: '1px solid #E2E8F0',
                          boxShadow: '0 4px 12px rgba(15,23,42,0.08)',
                          fontSize: '13px',
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                      <Bar dataKey="Reported" fill="#5C1A22" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="Closed" fill="#10B981" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>

            {/* Severity Breakdown Donut Chart */}
            <div className="bg-white p-4 sm:p-6 rounded-2xl border border-[#E2E8F0] shadow-card min-w-0 flex flex-col justify-between">
              <div className="flex items-center justify-between gap-3 mb-4">
                <h3 className="font-bold text-[#172033] text-sm flex items-center space-x-2">
                  <ShieldAlert className="w-4.5 h-4.5 text-[#5C1A22]" />
                  <span>Severity Distribution (NABH Scale)</span>
                </h3>
                <span className="hidden sm:inline-block shrink-0 whitespace-nowrap text-xs font-medium text-[#64748B] bg-[#F8FAFC] px-2.5 py-1 rounded-lg border border-[#E2E8F0]">
                  Levels 1 – 5
                </span>
              </div>

              <div className="sm:h-72 flex flex-col sm:flex-row items-center justify-between gap-4">
                {totalSeverityCount === 0 ? (
                  <div className="w-full h-full flex items-center justify-center text-xs text-[#94A3B8]">
                    No incident severity records found in this period
                  </div>
                ) : (
                  <>
                    <div className="w-full sm:w-1/2 h-56 relative flex items-center justify-center">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={severityChartData}
                            cx="50%"
                            cy="50%"
                            innerRadius={55}
                            outerRadius={85}
                            paddingAngle={3}
                            dataKey="value"
                          >
                            {severityChartData.map((entry, index) => (
                              <Cell key={`cell-${index}`} fill={entry.color} />
                            ))}
                          </Pie>
                          <Tooltip
                            contentStyle={{
                              backgroundColor: '#FFFFFF',
                              borderRadius: '10px',
                              border: '1px solid #E2E8F0',
                              boxShadow: '0 4px 12px rgba(15,23,42,0.08)',
                              fontSize: '13px',
                            }}
                          />
                        </PieChart>
                      </ResponsiveContainer>
                      <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                        <span className="text-2xl font-bold text-[#172033] leading-none">{totalSeverityCount}</span>
                        <span className="text-[11.5px] text-[#64748B] uppercase font-semibold mt-0.5">Total</span>
                      </div>
                    </div>

                    <div className="w-full sm:w-1/2 space-y-2 px-1">
                      {[4, 3, 2, 1].map((lvl) => {
                        const item = severityChartData.find((d) => d.severity === lvl);
                        const conf = SEVERITY_CONFIG[lvl];
                        const count = item?.value || 0;
                        const percent = totalSeverityCount > 0 ? Math.round((count / totalSeverityCount) * 100) : 0;

                        return (
                          <div key={lvl} className="flex items-center justify-between text-xs py-0.5">
                            <div className="flex items-center space-x-2 truncate">
                              <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: conf.color }}></span>
                              <span className="font-medium text-[#475569] truncate">{conf.short}</span>
                            </div>
                            <div className="flex items-center space-x-1.5 font-mono shrink-0">
                              <span className="font-bold text-[#172033]">{count}</span>
                              <span className="text-[12.5px] text-[#94A3B8]">({percent}%)</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* All Incidents by Status */}
            <div className="bg-white p-4 sm:p-6 rounded-2xl border border-[#E2E8F0] shadow-card min-w-0 flex flex-col justify-between">
              <div className="flex items-center justify-between gap-3 mb-4">
                <h3 className="font-bold text-[#172033] text-sm flex items-center space-x-2">
                  <PieChartIcon className="w-4.5 h-4.5 text-[#5C1A22]" />
                  <span>All Incidents by Status</span>
                </h3>
                <span className="hidden sm:inline-block shrink-0 whitespace-nowrap text-xs font-medium text-[#64748B] bg-[#F8FAFC] px-2.5 py-1 rounded-lg border border-[#E2E8F0]">
                  {period.toUpperCase()} View
                </span>
              </div>

              <div className="sm:h-72 flex flex-col sm:flex-row items-center justify-between gap-4">
                {totalStatusCount === 0 ? (
                  <div className="w-full h-full flex items-center justify-center text-xs text-[#94A3B8]">
                    No incidents reported in this period
                  </div>
                ) : (
                  <>
                    <div className="w-full sm:w-1/2 h-56 relative flex items-center justify-center">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={statusChartData.filter((d) => d.value > 0)}
                            cx="50%"
                            cy="50%"
                            innerRadius={55}
                            outerRadius={85}
                            paddingAngle={3}
                            dataKey="value"
                          >
                            {statusChartData
                              .filter((d) => d.value > 0)
                              .map((entry) => (
                                <Cell key={entry.status} fill={entry.color} />
                              ))}
                          </Pie>
                          <Tooltip
                            contentStyle={{
                              backgroundColor: '#FFFFFF',
                              borderRadius: '10px',
                              border: '1px solid #E2E8F0',
                              boxShadow: '0 4px 12px rgba(15,23,42,0.08)',
                              fontSize: '13px',
                            }}
                          />
                        </PieChart>
                      </ResponsiveContainer>
                      <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                        <span className="text-2xl font-bold text-[#172033] leading-none">{totalStatusCount}</span>
                        <span className="text-[11.5px] text-[#64748B] uppercase font-semibold mt-0.5">Total</span>
                      </div>
                    </div>

                    <div className="w-full sm:w-1/2 space-y-1.5 px-1 max-h-56 overflow-y-auto">
                      {statusChartData.map((s) => {
                        const percent = totalStatusCount > 0 ? Math.round((s.value / totalStatusCount) * 100) : 0;
                        return (
                          <div key={s.status} className="flex items-center justify-between text-xs py-0.5">
                            <div className="flex items-center space-x-2 truncate">
                              <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: s.color }}></span>
                              <span className="font-medium text-[#475569] truncate">{s.name}</span>
                            </div>
                            <div className="flex items-center space-x-1.5 font-mono shrink-0">
                              <span className="font-bold text-[#172033]">{s.value}</span>
                              <span className="text-[12.5px] text-[#94A3B8]">({percent}%)</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Department Distribution (Hospital-Wide) */}
            {isHospitalWide && (
              <div className="bg-white p-4 sm:p-6 rounded-2xl border border-[#E2E8F0] shadow-card min-w-0 flex flex-col justify-between">
                <div className="flex items-center justify-between gap-3 mb-4">
                  <h3 className="font-bold text-[#172033] text-sm flex items-center space-x-2">
                    <Building2 className="w-4.5 h-4.5 text-[#5C1A22]" />
                    <span>Incidents by Responsible Department</span>
                  </h3>
                  <span className="hidden sm:inline-block shrink-0 whitespace-nowrap text-xs font-medium text-[#64748B] bg-[#F8FAFC] px-2.5 py-1 rounded-lg border border-[#E2E8F0]">
                    Top Departments
                  </span>
                </div>

                <HorizontalBarChart data={departmentChartData} color="#7A2430" />
              </div>
            )}

            {/* Incident Categories Breakdown */}
            <div className={`bg-white p-4 sm:p-6 rounded-2xl border border-[#E2E8F0] shadow-card min-w-0 flex flex-col justify-between ${!isHospitalWide ? 'lg:col-span-2' : ''}`}>
              <div className="flex items-center justify-between gap-3 mb-4">
                <h3 className="font-bold text-[#172033] text-sm flex items-center space-x-2">
                  <BarChart2 className="w-4.5 h-4.5 text-[#5C1A22]" />
                  <span>Top Incident Categories</span>
                </h3>
                <span className="hidden sm:inline-block shrink-0 whitespace-nowrap text-xs font-medium text-[#64748B] bg-[#F8FAFC] px-2.5 py-1 rounded-lg border border-[#E2E8F0]">
                  Frequency Analysis
                </span>
              </div>

              <div className="h-72">
                {categoryChartData.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-xs text-[#94A3B8]">
                    No category data recorded in this period
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={categoryChartData} layout="vertical" margin={{ top: 5, right: 20, left: 40, bottom: 5 }}>
                      <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#F1F5F9" />
                      <XAxis type="number" tick={{ fontSize: 12, fill: '#64748B' }} allowDecimals={false} axisLine={false} tickLine={false} />
                      <YAxis type="category" dataKey="name" tick={truncatedTick(18, { textAnchor: 'end' })} width={120} axisLine={{ stroke: '#E2E8F0' }} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#FFFFFF',
                          borderRadius: '10px',
                          border: '1px solid #E2E8F0',
                          boxShadow: '0 4px 12px rgba(15,23,42,0.08)',
                          fontSize: '13px',
                        }}
                      />
                      <Bar dataKey="count" fill="#475569" radius={[0, 4, 4, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>

            {/* Incidents by Type (Category Domain) */}
            <div className="bg-white p-4 sm:p-6 rounded-2xl border border-[#E2E8F0] shadow-card min-w-0 flex flex-col justify-between">
              <div className="flex items-center justify-between gap-3 mb-4">
                <h3 className="font-bold text-[#172033] text-sm flex items-center space-x-2">
                  <Tag className="w-4.5 h-4.5 text-[#5C1A22]" />
                  <span>Incidents by Type</span>
                </h3>
                <span className="hidden sm:inline-block shrink-0 whitespace-nowrap text-xs font-medium text-[#64748B] bg-[#F8FAFC] px-2.5 py-1 rounded-lg border border-[#E2E8F0]">
                  By Category Domain
                </span>
              </div>

              <div className="h-72">
                {domainChartData.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-xs text-[#94A3B8]">
                    No category data recorded in this period
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={domainChartData} layout="vertical" margin={{ top: 5, right: 20, left: 40, bottom: 5 }}>
                      <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#F1F5F9" />
                      <XAxis type="number" tick={{ fontSize: 12, fill: '#64748B' }} allowDecimals={false} axisLine={false} tickLine={false} />
                      <YAxis type="category" dataKey="name" tick={truncatedTick(20, { textAnchor: 'end' })} width={140} axisLine={{ stroke: '#E2E8F0' }} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#FFFFFF',
                          borderRadius: '10px',
                          border: '1px solid #E2E8F0',
                          boxShadow: '0 4px 12px rgba(15,23,42,0.08)',
                          fontSize: '13px',
                        }}
                      />
                      <Bar dataKey="count" fill="#0284C7" radius={[0, 4, 4, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>

            {/* Highest Incidents Reported — Location Wise */}
            <div className="bg-white p-4 sm:p-6 rounded-2xl border border-[#E2E8F0] shadow-card min-w-0 flex flex-col justify-between lg:col-span-2">
              <div className="flex items-center justify-between gap-3 mb-4">
                <h3 className="font-bold text-[#172033] text-sm flex items-center space-x-2">
                  <MapPin className="w-4.5 h-4.5 text-[#5C1A22]" />
                  <span>Highest Incidents Reported — Location Wise</span>
                </h3>
                <span className="hidden sm:inline-block shrink-0 whitespace-nowrap text-xs font-medium text-[#64748B] bg-[#F8FAFC] px-2.5 py-1 rounded-lg border border-[#E2E8F0]">
                  Top 10 Locations
                </span>
              </div>

              <HorizontalBarChart data={locationChartData} color="#C79A3E" />
            </div>

            {/* Overdue Incidents */}
            <div className="bg-white p-4 sm:p-6 rounded-2xl border border-[#E2E8F0] shadow-card min-w-0 flex flex-col justify-between">
              <div className="flex items-center justify-between gap-3 mb-4">
                <h3 className="font-bold text-[#172033] text-sm flex items-center space-x-2">
                  <Hourglass className="w-4.5 h-4.5 text-[#5C1A22]" />
                  <span>Overdue Incidents</span>
                </h3>
                <span className="hidden sm:inline-block shrink-0 whitespace-nowrap text-xs font-medium text-[#64748B] bg-[#F8FAFC] px-2.5 py-1 rounded-lg border border-[#E2E8F0]">
                  Still Open
                </span>
              </div>

              <div className="h-72">
                {overdueChartData.every((b: any) => b.count === 0) ? (
                  <div className="h-full flex items-center justify-center text-xs text-[#94A3B8]">
                    No open incidents past these age thresholds
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={overdueChartData} layout="vertical" margin={{ top: 5, right: 20, left: 10, bottom: 5 }}>
                      <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#F1F5F9" />
                      <XAxis type="number" tick={{ fontSize: 12, fill: '#64748B' }} allowDecimals={false} axisLine={false} tickLine={false} />
                      <YAxis type="category" dataKey="label" tick={{ fontSize: 12, fill: '#475569' }} width={110} axisLine={{ stroke: '#E2E8F0' }} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#FFFFFF',
                          borderRadius: '10px',
                          border: '1px solid #E2E8F0',
                          boxShadow: '0 4px 12px rgba(15,23,42,0.08)',
                          fontSize: '13px',
                        }}
                      />
                      <Bar dataKey="count" fill="#5C1A22" radius={[0, 4, 4, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>

            {/* Resolved vs Unresolved Incidents */}
            <div className="bg-white p-4 sm:p-6 rounded-2xl border border-[#E2E8F0] shadow-card min-w-0 flex flex-col justify-between">
              <div className="flex items-center justify-between gap-3 mb-4">
                <h3 className="font-bold text-[#172033] text-sm flex items-center space-x-2">
                  <CheckCircle2 className="w-4.5 h-4.5 text-[#5C1A22]" />
                  <span>Resolved vs Unresolved Incidents</span>
                </h3>
                <span className="hidden sm:inline-block shrink-0 whitespace-nowrap text-xs font-medium text-[#64748B] bg-[#F8FAFC] px-2.5 py-1 rounded-lg border border-[#E2E8F0]">
                  By Month Reported
                </span>
              </div>

              <div className="h-72">
                {resolutionChartData.every((m: any) => m.Resolved === 0 && m.Unresolved === 0) ? (
                  <div className="h-full flex items-center justify-center text-xs text-[#94A3B8]">
                    No monthly incident history in this period
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={resolutionChartData} margin={{ top: 10, right: 10, left: -20, bottom: 5 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#F1F5F9" />
                      <XAxis dataKey="month" tick={{ fontSize: 12, fill: '#64748B' }} axisLine={{ stroke: '#E2E8F0' }} />
                      <YAxis tick={{ fontSize: 12, fill: '#64748B' }} allowDecimals={false} axisLine={false} tickLine={false} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#FFFFFF',
                          borderRadius: '10px',
                          border: '1px solid #E2E8F0',
                          boxShadow: '0 4px 12px rgba(15,23,42,0.08)',
                          fontSize: '13px',
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                      <Bar dataKey="Resolved" fill="#15803D" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="Unresolved" fill="#D97706" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
              <p className="text-[11px] text-[#94A3B8] mt-2">
                Of the incidents reported in each month, how many have since reached Closed versus how many are still somewhere in the workflow.
              </p>
            </div>

            {/* CAPA Effectiveness */}
            <div className="bg-white p-4 sm:p-6 rounded-2xl border border-[#E2E8F0] shadow-card min-w-0 flex flex-col justify-center">
              <div className="flex items-center justify-between gap-3 mb-4">
                <h3 className="font-bold text-[#172033] text-sm flex items-center space-x-2">
                  <CheckCircle2 className="w-4.5 h-4.5 text-[#5C1A22]" />
                  <span>CAPA Effectiveness</span>
                </h3>
                <span className="hidden sm:inline-block shrink-0 whitespace-nowrap text-xs font-medium text-[#64748B] bg-[#F8FAFC] px-2.5 py-1 rounded-lg border border-[#E2E8F0]">
                  Reviewed This Period
                </span>
              </div>

              {capaEffectiveness.rate === null ? (
                <div className="h-48 flex items-center justify-center text-xs text-[#94A3B8]">
                  No CAPAs have been reviewed by Quality in this period yet
                </div>
              ) : (
                <div className="py-4">
                  <div className="flex items-baseline gap-2">
                    <span className="text-5xl font-extrabold text-[#5C1A22] leading-none">{capaEffectiveness.rate}%</span>
                    <span className="text-xs text-[#64748B] font-medium">accepted as effective</span>
                  </div>

                  <div className="mt-5 h-2.5 rounded-full bg-[#F3E6D7] overflow-hidden flex">
                    <div className="h-full bg-[#15803D]" style={{ width: `${capaEffectiveness.rate}%` }}></div>
                    <div className="h-full bg-[#D97706]" style={{ width: `${100 - capaEffectiveness.rate}%` }}></div>
                  </div>

                  <div className="mt-4 flex items-center justify-between text-xs">
                    <div className="flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#15803D] shrink-0"></span>
                      <span className="text-[#475569]">Effective</span>
                      <span className="font-bold text-[#172033]">{capaEffectiveness.effective}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#D97706] shrink-0"></span>
                      <span className="text-[#475569]">Sent back</span>
                      <span className="font-bold text-[#172033]">{capaEffectiveness.notEffective}</span>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Recurring Incident Hotspots */}
            <div className="bg-white p-4 sm:p-6 rounded-2xl border border-[#E2E8F0] shadow-card min-w-0 flex flex-col justify-between lg:col-span-2">
              <div className="flex items-center justify-between gap-3 mb-4">
                <h3 className="font-bold text-[#172033] text-sm flex items-center space-x-2">
                  <Repeat className="w-4.5 h-4.5 text-[#5C1A22]" />
                  <span>Recurring Incident Hotspots</span>
                </h3>
                <span className="hidden sm:inline-block shrink-0 whitespace-nowrap text-xs font-medium text-[#64748B] bg-[#F8FAFC] px-2.5 py-1 rounded-lg border border-[#E2E8F0]">
                  Same Location & Category, 2+ Times
                </span>
              </div>

              {recurringHotspots.length === 0 ? (
                <div className="h-24 flex items-center justify-center text-xs text-[#94A3B8]">
                  No category has repeated at the same location in this period
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="text-[11px] uppercase tracking-wide text-[#94A3B8] border-b border-[#F1F5F9]">
                        <th className="py-2 pr-2 font-semibold w-8">#</th>
                        <th className="py-2 pr-2 font-semibold">Location</th>
                        <th className="py-2 pr-2 font-semibold">Category</th>
                        <th className="py-2 pl-2 font-semibold text-right">Times</th>
                      </tr>
                    </thead>
                    <tbody>
                      {recurringHotspots.map((h: any, i: number) => (
                        <tr key={i} className="border-b border-[#F8FAFC] last:border-0">
                          <td className="py-2 pr-2">
                            <span className="w-5 h-5 rounded-full bg-[#F4E6D7] text-[#5C1A22] text-[10.5px] font-bold flex items-center justify-center">
                              {i + 1}
                            </span>
                          </td>
                          <td className="py-2 pr-2 font-semibold text-[#172033]">{h.location}</td>
                          <td className="py-2 pr-2 text-[#475569]">{h.category}</td>
                          <td className="py-2 pl-2 text-right font-bold text-[#5C1A22]">{h.count}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Risk Rating Distribution */}
            <div className="bg-white p-4 sm:p-6 rounded-2xl border border-[#E2E8F0] shadow-card min-w-0 flex flex-col justify-center">
              <div className="flex items-center justify-between gap-3 mb-4">
                <h3 className="font-bold text-[#172033] text-sm flex items-center space-x-2">
                  <Gauge className="w-4.5 h-4.5 text-[#5C1A22]" />
                  <span>Risk Rating Distribution</span>
                </h3>
                <span className="hidden sm:inline-block shrink-0 whitespace-nowrap text-xs font-medium text-[#64748B] bg-[#F8FAFC] px-2.5 py-1 rounded-lg border border-[#E2E8F0]">
                  Closed This Period
                </span>
              </div>

              {risk.assessed === 0 ? (
                <div className="h-48 flex items-center justify-center text-xs text-[#94A3B8] text-center px-4">
                  No risk-rated incidents closed in this period yet
                </div>
              ) : (
                <div className="py-4">
                  <div className="flex items-baseline gap-2">
                    <span className="text-5xl font-extrabold text-[#5C1A22] leading-none">{risk.avgScore}</span>
                    <span className="text-xs text-[#64748B] font-medium">avg risk score, out of 25 ({risk.assessed} rated)</span>
                  </div>

                  <div className="mt-5 h-2.5 rounded-full bg-[#F3E6D7] overflow-hidden flex">
                    {risk.bands.map((b: any) => (
                      <div
                        key={b.band}
                        className="h-full"
                        style={{ width: `${(b.count / risk.assessed) * 100}%`, backgroundColor: riskBandColor[b.band] }}
                      ></div>
                    ))}
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                    {risk.bands.map((b: any) => (
                      <div key={b.band} className="flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: riskBandColor[b.band] }}></span>
                        <span className="text-[#475569] capitalize">{b.band.toLowerCase()}</span>
                        <span className="font-bold text-[#172033]">{b.count}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Highest-Risk Incidents */}
            <div className="bg-white p-4 sm:p-6 rounded-2xl border border-[#E2E8F0] shadow-card min-w-0 flex flex-col justify-between lg:col-span-2">
              <div className="flex items-center justify-between gap-3 mb-4">
                <h3 className="font-bold text-[#172033] text-sm flex items-center space-x-2">
                  <ShieldAlert className="w-4.5 h-4.5 text-[#5C1A22]" />
                  <span>Highest-Risk Incidents</span>
                </h3>
                <span className="hidden sm:inline-block shrink-0 whitespace-nowrap text-xs font-medium text-[#64748B] bg-[#F8FAFC] px-2.5 py-1 rounded-lg border border-[#E2E8F0]">
                  High &amp; Extreme Band
                </span>
              </div>

              {risk.highRiskIncidents.length === 0 ? (
                <div className="h-24 flex items-center justify-center text-xs text-[#94A3B8]">
                  No High or Extreme risk-rated incidents closed in this period
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="text-[11px] uppercase tracking-wide text-[#94A3B8] border-b border-[#F1F5F9]">
                        <th className="py-2 pr-2 font-semibold">Incident</th>
                        <th className="py-2 pr-2 font-semibold">Title</th>
                        <th className="py-2 pr-2 font-semibold text-right">Score</th>
                        <th className="py-2 pl-2 font-semibold text-right">Band</th>
                      </tr>
                    </thead>
                    <tbody>
                      {risk.highRiskIncidents.map((r: any) => (
                        <tr key={r.incidentNumber} className="border-b border-[#F8FAFC] last:border-0">
                          <td className="py-2 pr-2 font-mono text-[#5C1A22] whitespace-nowrap">{r.incidentNumber}</td>
                          <td className="py-2 pr-2 text-[#475569] sm:max-w-[320px] sm:truncate">{r.title}</td>
                          <td className="py-2 pr-2 text-right font-bold text-[#172033]">{r.score}/25</td>
                          <td className="py-2 pl-2 text-right">
                            <span
                              className="px-2 py-0.5 rounded-full text-[11px] font-bold text-white whitespace-nowrap"
                              style={{ backgroundColor: riskBandColor[r.band] }}
                            >
                              {r.band}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Risk by Department — hospital-wide view only */}
            {riskByDeptChartData.length > 0 && (
              <div className="bg-white p-4 sm:p-6 rounded-2xl border border-[#E2E8F0] shadow-card min-w-0 flex flex-col justify-between lg:col-span-2">
                <div className="flex items-center justify-between gap-3 mb-4">
                  <h3 className="font-bold text-[#172033] text-sm flex items-center space-x-2">
                    <Building2 className="w-4.5 h-4.5 text-[#5C1A22]" />
                    <span>High/Extreme Risk Incidents by Department</span>
                  </h3>
                  <span className="hidden sm:inline-block shrink-0 whitespace-nowrap text-xs font-medium text-[#64748B] bg-[#F8FAFC] px-2.5 py-1 rounded-lg border border-[#E2E8F0]">
                    Closed This Period
                  </span>
                </div>

                <HorizontalBarChart data={riskByDeptChartData} color="#DC2626" />
              </div>
            )}

            {/* All Incidents by Affected Victims */}
            <div className="bg-white p-4 sm:p-6 rounded-2xl border border-[#E2E8F0] shadow-card min-w-0 flex flex-col justify-between">
              <div className="flex items-center justify-between gap-3 mb-4">
                <h3 className="font-bold text-[#172033] text-sm flex items-center space-x-2">
                  <Users className="w-4.5 h-4.5 text-[#5C1A22]" />
                  <span>All Incidents by Affected Victims</span>
                </h3>
                <span className="hidden sm:inline-block shrink-0 whitespace-nowrap text-xs font-medium text-[#64748B] bg-[#F8FAFC] px-2.5 py-1 rounded-lg border border-[#E2E8F0]">
                  {period.toUpperCase()} View
                </span>
              </div>

              <div className="sm:h-72 flex flex-col sm:flex-row items-center justify-between gap-4">
                {totalAffectedPersonCount === 0 ? (
                  <div className="w-full h-full flex items-center justify-center text-xs text-[#94A3B8]">
                    No incidents reported in this period
                  </div>
                ) : (
                  <>
                    <div className="w-full sm:w-1/2 h-56 relative flex items-center justify-center">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={affectedPersonChartData.filter((d) => d.value > 0)}
                            cx="50%"
                            cy="50%"
                            innerRadius={55}
                            outerRadius={85}
                            paddingAngle={3}
                            dataKey="value"
                          >
                            {affectedPersonChartData
                              .filter((d) => d.value > 0)
                              .map((entry) => (
                                <Cell key={entry.type} fill={entry.color} />
                              ))}
                          </Pie>
                          <Tooltip
                            contentStyle={{
                              backgroundColor: '#FFFFFF',
                              borderRadius: '10px',
                              border: '1px solid #E2E8F0',
                              boxShadow: '0 4px 12px rgba(15,23,42,0.08)',
                              fontSize: '13px',
                            }}
                          />
                        </PieChart>
                      </ResponsiveContainer>
                      <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                        <span className="text-2xl font-bold text-[#172033] leading-none">{totalAffectedPersonCount}</span>
                        <span className="text-[11.5px] text-[#64748B] uppercase font-semibold mt-0.5">Total</span>
                      </div>
                    </div>

                    <div className="w-full sm:w-1/2 space-y-2 px-1">
                      {affectedPersonChartData.map((a) => {
                        const percent = totalAffectedPersonCount > 0 ? Math.round((a.value / totalAffectedPersonCount) * 100) : 0;
                        return (
                          <div key={a.type} className="flex items-center justify-between text-xs py-0.5">
                            <div className="flex items-center space-x-2 truncate">
                              <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: a.color }}></span>
                              <span className="font-medium text-[#475569] truncate">{a.name}</span>
                            </div>
                            <div className="flex items-center space-x-1.5 font-mono shrink-0">
                              <span className="font-bold text-[#172033]">{a.value}</span>
                              <span className="text-[12.5px] text-[#94A3B8]">({percent}%)</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Top 10 Incident Reporters — names are confidential outside Quality / Admin / Super Admin */}
            {canSeeReporters && (
            <div className="bg-white p-4 sm:p-6 rounded-2xl border border-[#E2E8F0] shadow-card min-w-0 flex flex-col justify-between">
              <div className="flex items-center justify-between gap-3 mb-4">
                <h3 className="font-bold text-[#172033] text-sm flex items-center space-x-2">
                  <Users className="w-4.5 h-4.5 text-[#5C1A22]" />
                  <span>Top 10 Incident Reporters</span>
                </h3>
                <span className="hidden sm:inline-block shrink-0 whitespace-nowrap text-xs font-medium text-[#64748B] bg-[#F8FAFC] px-2.5 py-1 rounded-lg border border-[#E2E8F0]">
                  All Time
                </span>
              </div>

              <div className="max-h-72 overflow-y-auto">
                {topReporters.length === 0 ? (
                  <div className="h-24 flex items-center justify-center text-xs text-[#94A3B8]">No reports recorded yet</div>
                ) : (
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="text-[11px] uppercase tracking-wide text-[#94A3B8] border-b border-[#F1F5F9]">
                        <th className="py-2 pr-2 font-semibold w-8">#</th>
                        <th className="py-2 pr-2 font-semibold">Reporter</th>
                        <th className="py-2 pl-2 font-semibold text-right">Reported</th>
                      </tr>
                    </thead>
                    <tbody>
                      {topReporters.map((r: any, i: number) => (
                        <tr key={i} className="border-b border-[#F8FAFC] last:border-0">
                          <td className="py-2 pr-2">
                            <span className="w-5 h-5 rounded-full bg-[#F0F9FF] text-[#0369A1] text-[10.5px] font-bold flex items-center justify-center">
                              {i + 1}
                            </span>
                          </td>
                          <td className="py-2 pr-2">
                            <div className="font-semibold text-[#172033]">{r.name}</div>
                            <div className="text-[11px] text-[#94A3B8]">
                              {r.employeeId} · {r.department}
                            </div>
                          </td>
                          <td className="py-2 pl-2 text-right font-bold text-[#0369A1]">{r.count}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
            )}

            {/* HODs With Most Pending CAPA */}
            <div className="bg-white p-4 sm:p-6 rounded-2xl border border-[#E2E8F0] shadow-card min-w-0 flex flex-col justify-between">
              <div className="flex items-center justify-between gap-3 mb-4">
                <h3 className="font-bold text-[#172033] text-sm flex items-center space-x-2">
                  <UserCog className="w-4.5 h-4.5 text-[#5C1A22]" />
                  <span>HODs With Most Pending CAPA</span>
                </h3>
                <span className="hidden sm:inline-block shrink-0 whitespace-nowrap text-xs font-medium text-[#64748B] bg-[#F8FAFC] px-2.5 py-1 rounded-lg border border-[#E2E8F0]">
                  Right Now
                </span>
              </div>

              <div className="max-h-72 overflow-y-auto">
                {hodsPendingCapa.length === 0 ? (
                  <div className="h-24 flex items-center justify-center text-xs text-[#94A3B8]">No pending CAPA actions</div>
                ) : (
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="text-[11px] uppercase tracking-wide text-[#94A3B8] border-b border-[#F1F5F9]">
                        <th className="py-2 pr-2 font-semibold w-8">#</th>
                        <th className="py-2 pr-2 font-semibold">HOD Name</th>
                        <th className="py-2 pl-2 font-semibold text-right">CAPA Pending</th>
                      </tr>
                    </thead>
                    <tbody>
                      {hodsPendingCapa.map((h: any, i: number) => (
                        <tr key={i} className="border-b border-[#F8FAFC] last:border-0">
                          <td className="py-2 pr-2">
                            <span className="w-5 h-5 rounded-full bg-[#FAF3EC] text-[#5C1A22] text-[10.5px] font-bold flex items-center justify-center">
                              {i + 1}
                            </span>
                          </td>
                          <td className="py-2 pr-2">
                            <div className="font-semibold text-[#172033]">{h.name}</div>
                            <div className="text-[11px] text-[#94A3B8]">{h.employeeId}</div>
                          </td>
                          <td className="py-2 pl-2 text-right font-bold text-[#5C1A22]">{h.count}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>

            {/* Number of Incidents by Location and Type */}
            <div className="bg-white p-4 sm:p-6 rounded-2xl border border-[#E2E8F0] shadow-card min-w-0 flex flex-col justify-between lg:col-span-2">
              <div className="flex items-center justify-between gap-3 mb-4">
                <h3 className="font-bold text-[#172033] text-sm flex items-center space-x-2">
                  <Tag className="w-4.5 h-4.5 text-[#5C1A22]" />
                  <span>Number of Incidents by Location and Type</span>
                </h3>
                <span className="hidden sm:inline-block shrink-0 whitespace-nowrap text-xs font-medium text-[#64748B] bg-[#F8FAFC] px-2.5 py-1 rounded-lg border border-[#E2E8F0]">
                  Top Locations & Categories
                </span>
              </div>

              <StackedLocationChart data={locationByTypeData.data} seriesKeys={locationByTypeData.seriesKeys} seriesColor={seriesColor} />
            </div>

            {/* Number of Incidents by Location and Sub-Type */}
            <div className="bg-white p-4 sm:p-6 rounded-2xl border border-[#E2E8F0] shadow-card min-w-0 flex flex-col justify-between lg:col-span-2">
              <div className="flex items-center justify-between gap-3 mb-4">
                <h3 className="font-bold text-[#172033] text-sm flex items-center space-x-2">
                  <Tag className="w-4.5 h-4.5 text-[#5C1A22]" />
                  <span>Number of Incidents by Location and Sub-Type</span>
                </h3>
                <span className="hidden sm:inline-block shrink-0 whitespace-nowrap text-xs font-medium text-[#64748B] bg-[#F8FAFC] px-2.5 py-1 rounded-lg border border-[#E2E8F0]">
                  Top Locations & Subcategories
                </span>
              </div>

              <StackedLocationChart data={locationBySubtypeData.data} seriesKeys={locationBySubtypeData.seriesKeys} seriesColor={seriesColor} />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
