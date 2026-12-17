import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing, Search, X, UserPlus, AlertTriangle, Check } from 'lucide-react';
import { api } from '../../lib/api';
import { toast } from '../../store/useToastStore';
import { errorMessage } from '../../lib/useAction';

interface PickedUser {
  _id: string;
  name: string;
  username: string;
  whatsappNumber?: string;
  status?: string;
  designation?: string;
  departmentId?: { name?: string } | null;
}

const hasNumber = (u: PickedUser) => Boolean(u.whatsappNumber && u.whatsappNumber.trim());

/**
 * Admin → Master → Alert recipients. Pick the people (by username, no roles) who get the recorded
 * WhatsApp alert whenever a new incident is reported. A person with no WhatsApp number is still
 * saved, but their alert will be recorded as "Not sent" on the WhatsApp Delivery screen.
 */
export function AlertRecipientsTab() {
  const queryClient = useQueryClient();

  const { data: current, isLoading } = useQuery({
    queryKey: ['alertRecipients'],
    queryFn: () => api.get('/alert-recipients'),
  });

  const [selected, setSelected] = useState<PickedUser[]>([]);
  // Load the saved list into local state once it arrives (and whenever the server copy changes).
  const loaded = (current as any)?.data as PickedUser[] | undefined;
  const loadedKey = useMemo(() => (loaded ? loaded.map((u) => u._id).join(',') : null), [loaded]);
  useEffect(() => {
    if (loaded) setSelected(loaded);
  }, [loadedKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  // Close the results dropdown when clicking outside.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  const { data: results, isFetching } = useQuery({
    queryKey: ['alertRecipients', 'search', debounced],
    queryFn: () => api.get('/users', { params: { search: debounced, limit: 15 } }),
    enabled: debounced.length > 0,
  });
  const matches = ((results as any)?.data as PickedUser[] | undefined) ?? [];
  const selectedIds = useMemo(() => new Set(selected.map((u) => u._id)), [selected]);
  const unselectedMatches = matches.filter((u) => !selectedIds.has(u._id));

  const add = (u: PickedUser) => {
    setSelected((prev) => (prev.some((p) => p._id === u._id) ? prev : [...prev, u]));
    setSearch('');
    setOpen(false);
  };
  const remove = (id: string) => setSelected((prev) => prev.filter((u) => u._id !== id));

  const savedIds = (loaded ?? []).map((u) => u._id).join(',');
  const currentIds = selected.map((u) => u._id).join(',');
  const dirty = savedIds !== currentIds;

  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      await api.put('/alert-recipients', { userIds: selected.map((u) => u._id) });
      await queryClient.invalidateQueries({ queryKey: ['alertRecipients'] });
      toast.success('Alert recipients saved');
    } catch (err) {
      toast.error(errorMessage(err, 'Could not save alert recipients'));
    } finally {
      setSaving(false);
    }
  };

  const missingNumbers = selected.filter((u) => !hasNumber(u)).length;

  return (
    <div key="alerts" className="space-y-4 animate-tab-panel-in">
      <div className="bg-white rounded-2xl border border-clinicalBorder shadow-card p-5 sm:p-6 space-y-5">
        <div className="flex items-start gap-3">
          <div className="shrink-0 w-10 h-10 rounded-xl bg-[#FAF3EC] text-maroon-700 ring-1 ring-[#5C1A22]/10 flex items-center justify-center">
            <BellRing className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-bold text-clinicalText-primary">New-incident alert recipients</h3>
            <p className="text-[13px] text-clinicalText-secondary mt-0.5 max-w-2xl">
              These people get a WhatsApp alert the moment any new incident is reported. Pick them by
              name or username — this is a direct list, not tied to any role. Each alert is recorded on
              the WhatsApp Delivery screen.
            </p>
          </div>
        </div>

        {/* Search + add */}
        <div ref={boxRef} className="relative max-w-xl">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-clinicalText-muted" />
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setOpen(true);
              }}
              onFocus={() => setOpen(true)}
              placeholder="Search a person by name, username or employee ID"
              className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-clinicalBorder bg-white text-sm focus:outline-none focus:ring-2 focus:ring-maroon-200 focus:border-maroon-300"
            />
          </div>
          {open && debounced.length > 0 && (
            <div className="absolute z-20 mt-1 w-full bg-white rounded-xl border border-clinicalBorder shadow-lg max-h-72 overflow-y-auto">
              {isFetching && <div className="px-4 py-3 text-sm text-clinicalText-muted">Searching…</div>}
              {!isFetching && unselectedMatches.length === 0 && (
                <div className="px-4 py-3 text-sm text-clinicalText-muted">No matching people.</div>
              )}
              {unselectedMatches.map((u) => (
                <button
                  key={u._id}
                  type="button"
                  onClick={() => add(u)}
                  className="w-full flex items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-slate-50 transition"
                >
                  <span className="min-w-0">
                    <span className="block font-semibold text-sm text-clinicalText-primary truncate">{u.name}</span>
                    <span className="block text-[12px] text-clinicalText-muted truncate">
                      {u.username}
                      {u.departmentId?.name ? ` · ${u.departmentId.name}` : ''}
                      {u.status && u.status !== 'ACTIVE' ? ` · ${u.status}` : ''}
                    </span>
                  </span>
                  {hasNumber(u) ? (
                    <UserPlus className="w-4 h-4 text-maroon-700 shrink-0" />
                  ) : (
                    <span className="shrink-0 inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700">
                      <AlertTriangle className="w-3.5 h-3.5" /> no number
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Selected chips */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <span className="text-[12.5px] font-bold uppercase tracking-wider text-clinicalText-secondary">
              Selected ({selected.length})
            </span>
            {missingNumbers > 0 && (
              <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-full px-2.5 py-1">
                <AlertTriangle className="w-3.5 h-3.5" />
                {missingNumbers} without a WhatsApp number — recorded as “Not sent”
              </span>
            )}
          </div>

          {isLoading ? (
            <div className="text-sm text-clinicalText-muted py-6 text-center">Loading…</div>
          ) : selected.length === 0 ? (
            <div className="text-sm text-clinicalText-muted py-8 text-center border border-dashed border-clinicalBorder rounded-xl">
              No one is set yet. Search above to add the first person.
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {selected.map((u) => {
                const ok = hasNumber(u);
                return (
                  <span
                    key={u._id}
                    className={`inline-flex items-center gap-2 rounded-full border pl-3 pr-1.5 py-1.5 text-sm ${
                      ok
                        ? 'bg-[#FAF3EC] border-[#E9D3BC] text-[#5C1A22]'
                        : 'bg-amber-50 border-amber-200 text-amber-800'
                    }`}
                    title={ok ? u.whatsappNumber : 'No WhatsApp number on their profile'}
                  >
                    {!ok && <AlertTriangle className="w-3.5 h-3.5 shrink-0" />}
                    <span className="font-semibold">{u.name}</span>
                    <span className="opacity-70 text-[12px]">{u.username}</span>
                    <button
                      type="button"
                      onClick={() => remove(u._id)}
                      className="w-5 h-5 rounded-full flex items-center justify-center hover:bg-black/10 transition"
                      aria-label={`Remove ${u.name}`}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </span>
                );
              })}
            </div>
          )}
        </div>

        {/* Save */}
        <div className="flex items-center gap-3 pt-1">
          <button
            type="button"
            onClick={save}
            disabled={!dirty || saving}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl font-semibold text-xs text-white bg-gradient-to-r from-[#5C1A22] via-[#6B1F29] to-[#7A2430] hover:from-[#431219] hover:via-[#5C1A22] hover:to-[#4F161C] shadow-button-red hover:shadow-lg transition disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Check className="w-4 h-4" />
            {saving ? 'Saving…' : 'Save recipients'}
          </button>
          {dirty && !saving && <span className="text-[12.5px] text-clinicalText-muted">You have unsaved changes.</span>}
        </div>
      </div>
    </div>
  );
}
