import React, { useState, useEffect, useRef } from 'react';
import { Link, useLocation, useNavigate, Outlet } from 'react-router-dom';
import {
  LayoutDashboard,
  PlusCircle,
  FileSpreadsheet,
  CheckSquare,
  BarChart3,
  Settings,
  Bell,
  LogOut,
  User as UserIcon,
  Check,
  Sparkles,
  ShieldCheck,
  MessageCircle,
  History,
  MessageSquareText,
  KeyRound,
  ChevronDown,
  Forward,
  Maximize,
  Minimize,
  Menu,
  X,
} from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, Inbox, ClipboardCheck, Building2 } from 'lucide-react';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import { useAuthStore } from '../../store/useAuthStore';
import { api } from '../../lib/api';
import { hasAnyPermission, hasPermission } from '../../lib/rbac';
import BrandLogo from '../ui/BrandLogo';
import { useActivityTracker } from '../../lib/activityTracker';
import NavMenu, { navPillClass } from './NavMenu';
import { COPIED_SEEN_KEY } from '../../pages/CopiedToMePage';

dayjs.extend(relativeTime);

export default function AppLayout() {
  const { user, logout } = useAuthStore();
  const location = useLocation();
  const navigate = useNavigate();
  // Screens opened and active / idle / away time, for the Super Admin audit log
  useActivityTracker();

  const [notifications, setNotifications] = useState<any[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [showNotifications, setShowNotifications] = useState(false);
  const bellRef = useRef<HTMLDivElement>(null);
  const [showUserMenu, setShowUserMenu] = useState(false);
  const userMenuRef = useRef<HTMLDivElement>(null);
  // Phones: the navigation opens as a side drawer instead of the sideways-scrolling bar
  const [showMobileNav, setShowMobileNav] = useState(false);
  useEffect(() => setShowMobileNav(false), [location.pathname]);
  useEffect(() => {
    if (!showMobileNav) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setShowMobileNav(false);
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previous;
      document.removeEventListener('keydown', onKey);
    };
  }, [showMobileNav]);

  // Close the account menu when clicking anywhere else
  useEffect(() => {
    if (!showUserMenu) return;
    const close = (e: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) setShowUserMenu(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [showUserMenu]);

  // Full screen for the whole app (browser full-screen mode; Esc or the same button exits)
  const canFullscreen = typeof document !== 'undefined' && Boolean(document.fullscreenEnabled);
  const [isFullscreen, setIsFullscreen] = useState(() => typeof document !== 'undefined' && Boolean(document.fullscreenElement));
  useEffect(() => {
    const onChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else void document.documentElement.requestFullscreen().catch(() => undefined);
  };

  /** Ends the session on the server too (audit log), then clears this browser. */
  const signOut = () => {
    api.post('/auth/logout').catch(() => undefined);
    logout();
    navigate('/login');
  };
  const queryClient = useQueryClient();

  // Close the notification menu when clicking anywhere else
  useEffect(() => {
    if (!showNotifications) return;
    const close = (e: MouseEvent) => {
      if (bellRef.current && !bellRef.current.contains(e.target as Node)) setShowNotifications(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [showNotifications]);

  // Waiting work per role, shown as counts in the navigation (refreshed every minute)
  const { data: countsData } = useQuery({
    queryKey: ['queue-counts', user?.id],
    enabled: Boolean(user),
    refetchInterval: 60_000,
    queryFn: async () => {
      const count = async (url: string, params?: any, filter?: (i: any) => boolean) => {
        try {
          const res: any = await api.get(url, { params });
          const list: any[] = res?.data || [];
          return filter ? list.filter(filter).length : list.length;
        } catch {
          return 0;
        }
      };
      return {
        triage: hasPermission(user, 'incident.triage') ? await count('/incidents/triage-queue') : 0,
        review: hasPermission(user, 'review_queue.view')
          ? (await count('/incidents/review-queue')) + (await count('/incidents/review-queue', { status: 'RCA_REQUESTED' }))
          : 0,
        department: hasPermission(user, 'incident.read_assigned')
          ? await count('/incidents/my-department', undefined, (i) => ['ASSIGNED', 'UNDER_INVESTIGATION', 'CAPA_IN_PROGRESS'].includes(i.status))
          : 0,
        myReports: hasPermission(user, 'incident.read_own')
          ? await count('/incidents', { mine: true, status: 'INFO_REQUESTED', limit: 200 })
          : 0,
        ...(await (async () => {
          // Copied (CC) on any incident: the menu item shows, with how many arrived since last looked
          try {
            const res: any = await api.get('/incidents/copied-to-me');
            const list: any[] = res?.data || [];
            let seenAt = 0;
            try {
              seenAt = Date.parse(localStorage.getItem(COPIED_SEEN_KEY) || '') || 0;
            } catch {
              seenAt = 0;
            }
            return { copiedTotal: list.length, copiedNew: list.filter((i) => Date.parse(i.copiedAt) > seenAt).length };
          } catch {
            return { copiedTotal: 0, copiedNew: 0 };
          }
        })()),
      };
    },
  });
  const queueCounts = countsData ?? { triage: 0, review: 0, department: 0, myReports: 0, copiedTotal: 0, copiedNew: 0 };

  const fetchNotifications = async () => {
    try {
      const res: any = await api.get('/notifications');
      if (res.data) {
        setNotifications(res.data.notifications || []);
        setUnreadCount(res.data.unreadCount || 0);
      }
    } catch (err) {
      // Ignore if unauthenticated
    }
  };

  useEffect(() => {
    fetchNotifications();
    const interval = setInterval(fetchNotifications, 30000);
    return () => clearInterval(interval);
  }, []);

  /** Opens the incident a notification is about and marks it read. */
  const openNotification = async (n: any) => {
    setShowNotifications(false);
    if (!n.read) {
      setNotifications((prev) => prev.map((x) => (x._id === n._id ? { ...x, read: true } : x)));
      setUnreadCount((c) => Math.max(0, c - 1));
      api.patch(`/notifications/${n._id}/read`).catch(() => undefined);
    }
    if (n.entityType === 'INCIDENT' && n.entityId) {
      // The incident may have moved on since the notification; load fresh data
      queryClient.invalidateQueries({ queryKey: ['incident', n.entityId] });
      navigate(`/incidents/${n.entityId}`);
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await api.post('/notifications/mark-all-read');
      setUnreadCount(0);
      setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    } catch (err) {
      // Ignore
    }
  };

  // Opened from a WhatsApp short link (?via=<code>): tell the server who opened it, then tidy the URL
  const reportedVia = useRef<Set<string>>(new Set());
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const via = params.get('via');
    if (!via) return;
    params.delete('via');
    const rest = params.toString();
    navigate(`${location.pathname}${rest ? `?${rest}` : ''}${location.hash}`, { replace: true });
    if (!/^[A-Za-z0-9]{6,16}$/.test(via) || reportedVia.current.has(via)) return;
    reportedVia.current.add(via);
    let timezone: string | undefined;
    try {
      timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      timezone = undefined;
    }
    api
      .post(`/links/${via}/opened`, {
        screen: { width: window.screen?.width, height: window.screen?.height, pixelRatio: Math.round((window.devicePixelRatio || 1) * 100) / 100 },
        timezone,
        installedApp: window.matchMedia?.('(display-mode: standalone)').matches || false,
      })
      .catch(() => undefined);
  }, [location.search, location.pathname, location.hash, navigate]);

  // Items appear only for users with the permission (see lib/rbac.ts); counts show waiting work
  const navItems: Array<{
    label: string;
    path: string;
    icon: any;
    permission?: string;
    anyPermissions?: string[];
    count?: number;
    /** Shown inside a dropdown with the other items of the same group (when there are 2+). */
    group?: 'admin';
    /** Shown only when true (on top of any permission). */
    when?: boolean;
  }> = [
    { label: 'Dashboard', path: '/dashboard', icon: LayoutDashboard, permission: 'dashboard.view' },
    { label: 'Report Incident', path: '/incidents/new', icon: PlusCircle, permission: 'incident.create' },
    { label: 'My Reports', path: '/my-reports', icon: FileText, permission: 'incident.read_own', count: queueCounts.myReports },
    { label: 'Triage Inbox', path: '/triage', icon: Inbox, permission: 'incident.triage', count: queueCounts.triage },
    { label: 'Review & RCA Queue', path: '/review', icon: ClipboardCheck, permission: 'review_queue.view', count: queueCounts.review },
    { label: "My Department's Incidents", path: '/my-department', icon: Building2, permission: 'incident.read_assigned', count: queueCounts.department },
    { label: 'All Incidents', path: '/incidents', icon: FileSpreadsheet, permission: 'incident.read_all' },
    { label: 'Copied to me', path: '/copied-to-me', icon: Forward, when: queueCounts.copiedTotal > 0, count: queueCounts.copiedNew },
    { label: 'CAPA', path: '/capas', icon: CheckSquare, permission: 'capa.read' },
    { label: 'Reports', path: '/reports', icon: BarChart3, anyPermissions: ['report.view_all', 'report.view_department'] },
    { label: 'AI Insights', path: '/insights', icon: Sparkles, anyPermissions: ['insights.view_all', 'insights.view_department'] },
    { label: 'Administration', path: '/admin', icon: Settings, permission: 'admin.user_manage', group: 'admin' },
    { label: 'Access Control', path: '/access-control', icon: ShieldCheck, permission: 'admin.access_control', group: 'admin' },
    { label: 'WhatsApp Messages', path: '/whatsapp-messages', icon: MessageCircle, permission: 'admin.whatsapp_templates', group: 'admin' },
    { label: 'WhatsApp Delivery', path: '/whatsapp-delivery', icon: MessageSquareText, permission: 'admin.access_control', group: 'admin' },
    { label: 'Audit Log', path: '/audit-log', icon: History, permission: 'admin.access_control', group: 'admin' },
  ];

  const visibleNavItems = navItems.filter((item) => {
    if (item.when === false) return false;
    if (item.permission) return hasPermission(user, item.permission);
    if (item.anyPermissions) return hasAnyPermission(user, item.anyPermissions);
    return true;
  });
  // Admin pages fold into one "Admin" menu when there are two or more, so the bar fits in one row
  const adminItems = visibleNavItems.filter((i) => i.group === 'admin');
  const groupAdmin = adminItems.length >= 2;
  const topLevelItems = groupAdmin ? visibleNavItems.filter((i) => i.group !== 'admin') : visibleNavItems;
  // The active pill glides to the current tab instead of snapping (no match on a sub-route, e.g.
  // /incidents/:id, just collapses the indicator to width 0 — nothing to glide to).

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col font-sans text-[#172033]">
      {/* Top Header Bar */}
      <header className="bg-white/95 backdrop-blur border-b border-[#E3D5BE] shadow-[0_4px_18px_-8px_rgba(61,15,22,0.18)] sticky top-0 z-40">
        {/* Brand accent strip */}
        <div className="h-[3px] brand-gradient"></div>

        <div className="w-full px-3 sm:px-6 lg:px-8 h-[64px] sm:h-[76px] flex items-center justify-between gap-2">
          {/* Phones: opens the navigation drawer */}
          <button
            type="button"
            onClick={() => setShowMobileNav(true)}
            aria-label="Open menu"
            aria-expanded={showMobileNav}
            className="md:hidden relative h-10 w-10 shrink-0 rounded-xl bg-white hover:bg-[#FAF3EC] text-[#5C1A22] border border-[#E2E8F0] flex items-center justify-center cursor-pointer"
          >
            <Menu className="w-5 h-5" />
            {topLevelItems.some((i) => i.count) && (
              <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-[#9C3A42] ring-2 ring-white"></span>
            )}
          </button>
          <Link to="/" className="flex items-center gap-2 sm:gap-4 group min-w-0 flex-1">
            <img
              src="/logo.png"
              alt="Adhiparasakthi Hospital"
              className="h-8 sm:h-[52px] w-auto shrink-0 transition-transform duration-200 group-hover:scale-105"
            />
            <span
              className="hidden sm:block h-10 w-px bg-gradient-to-b from-transparent via-[#D6C09A] to-transparent shrink-0"
              aria-hidden="true"
            ></span>
            <div className="min-w-0 flex flex-col gap-1.5">
              <h1 className="leading-none">
                <BrandLogo className="text-[15px] min-[400px]:text-[17px] sm:text-[23px]" />
              </h1>
              <p className="hidden sm:flex items-center gap-1.5 text-[11.5px] text-[#64748B] uppercase tracking-[0.14em] font-semibold truncate">
                <span>Patient Safety</span>
                <span className="w-1 h-1 rounded-full bg-[#7A2430]/60 shrink-0"></span>
                <span>Adhiparasakthi Hospitals</span>
              </p>
            </div>
          </Link>

          {/* Right Header Navigation & Actions */}
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {/* Full screen toggle (hidden where the browser does not support it, e.g. iPhone Safari) */}
            {canFullscreen && (
              <button
                type="button"
                onClick={toggleFullscreen}
                title={isFullscreen ? 'Exit full screen (Esc)' : 'Full screen'}
                aria-label={isFullscreen ? 'Exit full screen' : 'Full screen'}
                aria-pressed={isFullscreen}
                className="hidden md:flex h-10 w-10 rounded-xl bg-white hover:bg-[#FAF3EC] text-[#64748B] hover:text-[#7A2430] border border-[#E2E8F0] hover:border-[#DDBD9A] transition cursor-pointer items-center justify-center"
              >
                {isFullscreen ? <Minimize className="w-[18px] h-[18px]" /> : <Maximize className="w-[18px] h-[18px]" />}
              </button>
            )}

            {/* Notification Bell */}
            <div className="relative" ref={bellRef}>
              <button
                onClick={() => {
                  if (!showNotifications) fetchNotifications();
                  setShowNotifications(!showNotifications);
                }}
                className={`w-10 h-10 rounded-xl border flex items-center justify-center relative transition duration-180 cursor-pointer ${
                  showNotifications
                    ? 'bg-[#F4E6D7] border-[#DDBD9A] text-[#5C1A22]'
                    : 'bg-white hover:bg-[#FAF3EC] border-[#E2E8F0] hover:border-[#DDBD9A] text-[#64748B] hover:text-[#5C1A22]'
                }`}
                title="Notifications"
              >
                <Bell className="w-5 h-5" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 min-w-[20px] h-5 px-1 rounded-full bg-gradient-to-br from-[#9C3A42] to-[#4F161C] text-white text-[11.5px] font-bold flex items-center justify-center ring-2 ring-white shadow-sm">
                    {unreadCount > 99 ? '99+' : unreadCount}
                  </span>
                )}
              </button>

              {showNotifications && (
                <div className="fixed left-3 right-3 top-[4.25rem] sm:absolute sm:left-auto sm:top-auto sm:right-0 sm:mt-2 sm:w-[22rem] sm:max-w-[calc(100vw-2rem)] bg-white rounded-2xl shadow-xl border border-[#E2E8F0] z-50 text-[#172033] overflow-hidden">
                  <div className="px-4 py-3 bg-[#FAF3EC] border-b border-[#F4E6D7] flex items-center justify-between">
                    <span className="font-bold text-xs uppercase tracking-wider text-[#5C1A22]">Notifications</span>
                    {unreadCount > 0 && (
                      <button
                        onClick={handleMarkAllRead}
                        className="text-xs text-[#5C1A22] hover:text-[#3D0F16] font-semibold hover:underline flex items-center space-x-1 cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5 text-[#159A68]" />
                        <span>Mark all read</span>
                      </button>
                    )}
                  </div>
                  <div className="max-h-[min(18rem,calc(100dvh-9rem))] sm:max-h-72 overflow-y-auto divide-y divide-[#F1F5F9]">
                    {notifications.length === 0 ? (
                      <div className="p-4 text-center text-xs text-[#64748B]">No recent notifications</div>
                    ) : (
                      notifications.map((n) => (
                        <button
                          key={n._id}
                          type="button"
                          onClick={() => openNotification(n)}
                          className={`w-full text-left p-3.5 text-xs transition cursor-pointer hover:bg-[#F8FAFC] ${n.read ? 'bg-white' : 'bg-[#FAF3EC]/60 border-l-4 border-[#7A2430] font-medium'}`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className="font-semibold text-[#172033]">{n.title}</span>
                            <span className="text-[11.5px] text-[#94A3B8] whitespace-nowrap">{dayjs(n.createdAt).fromNow()}</span>
                          </div>
                          <div className="text-[#64748B] mt-0.5">{n.message}</div>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* User Profile Capsule: opens the account menu (My profile, Logout) */}
            <div className="relative" ref={userMenuRef}>
              <button
                type="button"
                onClick={() => setShowUserMenu((o) => !o)}
                aria-haspopup="menu"
                aria-expanded={showUserMenu}
                title="Account"
                className="flex items-center gap-2.5 bg-white hover:bg-[#FAF3EC] pl-1.5 pr-1.5 sm:pr-3 h-10 rounded-xl border border-[#E2E8F0] hover:border-[#DDBD9A] transition cursor-pointer"
              >
                <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-[#5C1A22] to-[#9C3A42] text-white flex items-center justify-center font-bold text-xs uppercase shadow-sm">
                  {user?.name?.charAt(0) || <UserIcon className="w-4 h-4" />}
                </div>
                <div className="hidden sm:flex flex-col items-start gap-0.5 text-left">
                  <div className="text-xs font-bold leading-none text-[#172033]">{user?.name || 'User'}</div>
                  <div className="text-[11px] leading-none px-1.5 py-[3px] rounded-full bg-[#F4E6D7] text-[#5C1A22] font-bold uppercase tracking-wider">
                    {user?.roles?.[0]?.replace(/_/g, ' ') || 'User'}
                  </div>
                </div>
                <ChevronDown className={`hidden sm:block w-4 h-4 text-[#94A3B8] transition-transform ${showUserMenu ? 'rotate-180' : ''}`} />
              </button>
              {showUserMenu && (
                <div role="menu" className="absolute right-0 mt-2 w-60 max-w-[calc(100vw-1.5rem)] bg-white border border-[#E2E8F0] rounded-xl shadow-xl z-50 overflow-hidden">
                  <div className="px-4 py-3 border-b border-[#F1F5F9]">
                    <p className="text-sm font-bold text-[#172033] truncate">{user?.name}</p>
                    <p className="text-xs text-[#64748B] truncate">{[user?.employeeId && `ID ${user.employeeId}`, user?.designation].filter(Boolean).join(' · ')}</p>
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowUserMenu(false);
                      navigate('/profile');
                    }}
                    className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-[#172033] hover:bg-[#FAF3EC] cursor-pointer"
                  >
                    <UserIcon className="w-4 h-4 text-[#7A2430]" /> My profile
                    <span className="ml-auto text-[11px] text-[#94A3B8] inline-flex items-center gap-1">
                      <KeyRound className="w-3 h-3" /> password
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={signOut}
                    className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-[#172033] hover:bg-[#FAF3EC] border-t border-[#F1F5F9] cursor-pointer"
                  >
                    <LogOut className="w-4 h-4 text-[#64748B]" /> Logout
                  </button>
                </div>
              )}
            </div>

            {/* Logout Button */}
            <button
              onClick={signOut}
              className="hidden md:flex h-10 px-3.5 rounded-xl bg-white hover:bg-[#FAF3EC] text-[#64748B] hover:text-[#7A2430] border border-[#E2E8F0] hover:border-[#DDBD9A] transition duration-180 cursor-pointer items-center gap-2 text-xs font-semibold"
              title="Logout"
            >
              <LogOut className="w-[18px] h-[18px]" />
              <span className="hidden lg:inline">Logout</span>
            </button>
          </div>
        </div>

        {/* Navigation Bar - soft tinted tray with pill items */}
        <div className="hidden md:block bg-gradient-to-b from-[#FAF4E9] to-[#FAF4E9] border-t border-[#E9DDC9]">
          {/* Scrolls sideways on narrow screens. The inner row is centred with mx-auto rather than
              justify-center, which would cut off the first items once the row is wider than the screen. */}
          <div className="w-full px-4 sm:px-6 lg:px-8 py-2 overflow-x-auto scrollbar-none">
            <nav className="flex w-max mx-auto gap-1.5" aria-label="Main">
            {/*
              The active pill's background lives directly on the Link, not as a separate element
              tracking its position via JS measurement — that approach could drift out of sync
              with the text (e.g. right after the visible items change, as they do per role),
              leaving white active-state text rendered outside the pill and unreadable.
            */}
            {topLevelItems.map((item) => {
              const Icon = item.icon;
              const isActive = location.pathname === item.path;
              return (
                <Link
                  key={item.path}
                  to={item.path}
                  className={navPillClass(isActive)}
                >
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-0 rounded-full bg-gradient-to-tr from-transparent via-white/20 to-transparent pointer-events-none"
                    ></span>
                  )}
                  <Icon
                    className={`relative w-4 h-4 transition-colors ${isActive ? 'text-white' : 'text-[#94A3B8] group-hover/nav:text-[#7A2430]'}`}
                  />
                  <span className="relative">{item.label}</span>
                  {Boolean(item.count) && (
                    <span
                      className={`relative min-w-[18px] px-1.5 py-0.5 rounded-full text-[11.5px] font-bold text-center ${
                        isActive ? 'bg-white text-[#5C1A22]' : 'bg-[#5C1A22] text-white'
                      }`}
                    >
                      {item.count}
                    </span>
                  )}
                </Link>
              );
            })}
            {groupAdmin && <NavMenu label="Admin" icon={Settings} items={adminItems} />}
            </nav>
          </div>
        </div>
      </header>

      {/* Phones: navigation drawer */}
      {showMobileNav && (
        <div className="md:hidden fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="Menu">
          <div className="absolute inset-0 bg-[#200809]/45 backdrop-blur-[2px] animate-fade-in" onClick={() => setShowMobileNav(false)}></div>
          <aside className="absolute inset-y-0 left-0 w-[86%] max-w-[20rem] bg-white shadow-2xl flex flex-col animate-drawer-in">
            <div className="h-[3px] brand-gradient shrink-0"></div>
            <div className="flex items-center justify-between gap-2 px-4 h-[60px] border-b border-[#F1E7D8] shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <img src="/logo.png" alt="" className="h-8 w-auto shrink-0" />
                <BrandLogo className="text-[16px]" />
              </div>
              <button
                type="button"
                onClick={() => setShowMobileNav(false)}
                aria-label="Close menu"
                className="h-9 w-9 shrink-0 rounded-xl text-[#64748B] hover:bg-[#FAF3EC] hover:text-[#5C1A22] flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="px-4 py-3 border-b border-[#F1F5F9] flex items-center gap-3 shrink-0">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#5C1A22] to-[#9C3A42] text-white flex items-center justify-center font-bold text-sm uppercase shrink-0">
                {user?.name?.charAt(0) || <UserIcon className="w-4 h-4" />}
              </div>
              <div className="min-w-0">
                <p className="text-sm font-bold text-[#172033] truncate">{user?.name || 'User'}</p>
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#7A2430] truncate">
                  {user?.roles?.[0]?.replace(/_/g, ' ') || 'User'}
                </p>
              </div>
            </div>
            <nav className="flex-1 overflow-y-auto p-2.5 space-y-0.5" aria-label="Main">
              {[
                { heading: undefined as string | undefined, items: topLevelItems },
                ...(groupAdmin ? [{ heading: 'Admin', items: adminItems }] : []),
              ].map((section) => (
                <div key={section.heading || 'main'} className={section.heading ? 'pt-3 mt-2 border-t border-[#F1F5F9]' : ''}>
                  {section.heading && (
                    <p className="px-3 pb-1.5 text-[11px] font-bold uppercase tracking-wider text-[#94A3B8]">{section.heading}</p>
                  )}
                  {section.items.map((item) => {
                    const Icon = item.icon;
                    const isActive = location.pathname === item.path;
                    return (
                      <Link
                        key={item.path}
                        to={item.path}
                        className={`flex items-center gap-3 px-3 h-11 rounded-xl text-[15px] transition-colors ${
                          isActive
                            ? 'bg-gradient-to-r from-[#5C1A22] via-[#7A2430] to-[#9C3A42] text-white font-semibold shadow-[0_6px_14px_-6px_rgba(92,26,34,0.6)]'
                            : 'text-[#334155] font-medium hover:bg-[#FAF3EC] hover:text-[#3D0F16]'
                        }`}
                      >
                        <Icon className={`w-[18px] h-[18px] shrink-0 ${isActive ? 'text-white' : 'text-[#94A3B8]'}`} />
                        <span className="flex-1 truncate">{item.label}</span>
                        {Boolean(item.count) && (
                          <span
                            className={`min-w-[22px] px-1.5 py-0.5 rounded-full text-[11.5px] font-bold text-center ${
                              isActive ? 'bg-white text-[#5C1A22]' : 'bg-[#5C1A22] text-white'
                            }`}
                          >
                            {item.count}
                          </span>
                        )}
                      </Link>
                    );
                  })}
                </div>
              ))}
            </nav>
            <div className="border-t border-[#F1F5F9] p-2.5 space-y-0.5 shrink-0 pb-[max(0.625rem,env(safe-area-inset-bottom))]">
              <Link to="/profile" className="flex items-center gap-3 px-3 h-11 rounded-xl text-[15px] font-medium text-[#334155] hover:bg-[#FAF3EC]">
                <UserIcon className="w-[18px] h-[18px] text-[#7A2430]" /> My profile & password
              </Link>
              <button
                type="button"
                onClick={signOut}
                className="w-full flex items-center gap-3 px-3 h-11 rounded-xl text-[15px] font-medium text-[#334155] hover:bg-[#FAF3EC] cursor-pointer"
              >
                <LogOut className="w-[18px] h-[18px] text-[#64748B]" /> Logout
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Viewport */}
      <main className="flex-1 w-full min-w-0 px-3 sm:px-6 lg:px-8 py-4 sm:py-7">
        <Outlet />
      </main>

      {/* Footer */}
      <footer className="bg-white border-t border-[#E2E8F0] py-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <div className="w-full px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between text-xs text-[#64748B] gap-2 text-center sm:text-left">
          <span>© 2026 Adhiparasakthi Hospitals – Incident Reporting & Patient Safety</span>
          <div className="flex items-center space-x-4 text-[12.5px] text-[#94A3B8]">
            <span>Privacy</span>
            <span>•</span>
            <span>Help Center</span>
            <span>•</span>
            <span>Version 1.0</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
