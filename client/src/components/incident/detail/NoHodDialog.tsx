import { useState } from 'react';
import { AlertTriangle, X, UserPlus } from 'lucide-react';
import { DepartmentHodDialog } from '../../admin/DepartmentHodDialog';

const primaryBtn =
  'px-5 py-2 bg-gradient-to-r from-[#5C1A22] via-[#6B1F29] to-[#7A2430] hover:brightness-110 active:scale-[0.99] text-white font-semibold text-sm rounded-xl shadow-button-red transition disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer';
const secondaryBtn =
  'px-4 py-2 bg-white hover:bg-slate-50 text-clinicalText-secondary hover:text-clinicalText-primary border border-clinicalBorder font-medium text-sm rounded-xl transition cursor-pointer';

/**
 * Shown when Quality tries to pick a department that has no active HOD, for either the lead or an
 * involved department. A department with no HOD cannot act on an incident — its workflow lane would
 * be stuck with no one able to investigate, raise CAPA or submit for review — so the selection is
 * blocked here. Users who can manage departments (admin.department_manage) can assign an HOD right
 * away; everyone else is told to ask an administrator. `onAssigned` fires only after an HOD is set,
 * so the caller can then apply the selection it had blocked.
 */
export function NoHodDialog({
  department,
  canManage,
  onClose,
  onAssigned,
}: {
  department: any;
  canManage: boolean;
  onClose: () => void;
  onAssigned: () => void;
}) {
  const [assigning, setAssigning] = useState(false);

  // Reuse the admin HOD picker. Its onAssigned bubbles up so the triage panel can select the
  // department now that it has an HOD; onClose handles cancel without a selection.
  if (assigning) {
    return <DepartmentHodDialog department={department} mode="change" onClose={onClose} onAssigned={onAssigned} />;
  }

  return (
    <div
      className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm modal-overlay flex p-3 sm:p-4 z-50 overflow-y-auto"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="bg-white rounded-2xl max-w-md w-full shadow-2xl border border-clinicalBorder flex flex-col max-h-[90vh] m-auto">
        <div className="flex items-start justify-between gap-3 p-5 border-b border-clinicalBorder">
          <div className="flex items-center gap-2.5">
            <span className="grid place-items-center w-9 h-9 rounded-full bg-amber-100 text-amber-700 shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </span>
            <div>
              <h3 className="font-bold text-base text-clinicalText-primary">No HOD assigned</h3>
              <p className="text-sm text-clinicalText-secondary mt-0.5">{department?.name}</p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1 rounded-lg hover:bg-slate-100 cursor-pointer">
            <X className="w-5 h-5 text-clinicalText-muted" />
          </button>
        </div>

        <div className="p-5 space-y-3 text-sm text-clinicalText-secondary">
          <p>
            <b className="text-clinicalText-primary">{department?.name}</b> has no active HOD, so it cannot be part of
            this incident — there would be no one to investigate, raise CAPA or submit it for review.
          </p>
          <p>
            {canManage
              ? 'Assign an HOD to this department first, then it can be selected.'
              : 'Please ask an administrator to assign an HOD to this department before assigning the incident to it.'}
          </p>
        </div>

        <div className="flex justify-end gap-2 p-5 border-t border-clinicalBorder">
          <button type="button" onClick={onClose} className={secondaryBtn}>
            {canManage ? 'Cancel' : 'OK'}
          </button>
          {canManage && (
            <button type="button" onClick={() => setAssigning(true)} className={primaryBtn}>
              <span className="inline-flex items-center gap-1.5">
                <UserPlus className="w-4 h-4" /> Assign HOD
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
