import React, { useEffect, useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Settings, Users, Building, MapPin, Tag, PlusCircle, Plus, Upload, Download, FileText, CheckCircle2, AlertCircle, X } from 'lucide-react';
import { api } from '../lib/api';
import { departmentOptions, DEPARTMENT_CATEGORIES } from '../components/ui/DepartmentOptions';
import { toast } from '../store/useToastStore';
import { errorMessage } from '../lib/useAction';
import { SearchableSelect } from '../components/ui/SearchableSelect';
import { PageHeader } from '../components/ui/primitives';
import { EmptyState, FilterBar, Pagination, SearchInput, TabBar, filterControlClass } from '../components/ui/listKit';
import { WhatsappInput, isValidMobile, toLocalMobile } from '../components/ui/WhatsappInput';
import { DepartmentHodDialog } from '../components/admin/DepartmentHodDialog';
import { AlertRecipientsTab } from '../components/admin/AlertRecipientsTab';
import { useAuthStore } from '../store/useAuthStore';
import { hasPermission } from '../lib/rbac';

/** Roles only a Super Admin may give out or manage (the server enforces this too). */
const PRIVILEGED_ROLE_CODES = ['ADMIN', 'SUPER_ADMIN'];


export default function AdminMasterPage() {
  const queryClient = useQueryClient();
  const me = useAuthStore((state) => state.user);
  const isSuperAdmin = hasPermission(me, 'admin.access_control');
  const canManageAlerts = hasPermission(me, 'admin.whatsapp_templates');
  const [activeTab, setActiveTab] = useState<'users' | 'departments' | 'wards' | 'categories' | 'alerts'>('users');

  // User form state (shared by create and edit; editingUser is null when creating)
  const [showUserModal, setShowUserModal] = useState(false);
  const [editingUser, setEditingUser] = useState<any>(null);
  const [empId, setEmpId] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [designation, setDesignation] = useState('');
  const [whatsappNumber, setWhatsappNumber] = useState('');
  const [deptId, setDeptId] = useState('');
  const [roleId, setRoleId] = useState('');
  const [userStatus, setUserStatus] = useState('ACTIVE');
  const [replaceHod, setReplaceHod] = useState(false);
  const [userSearch, setUserSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [userPage, setUserPage] = useState(1);
  // Search runs on the server; wait for a pause in typing
  const [debouncedSearch, setDebouncedSearch] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(userSearch.trim()), 300);
    return () => clearTimeout(t);
  }, [userSearch]);
  useEffect(() => setUserPage(1), [debouncedSearch, roleFilter, deptFilter]);

  // Password reset state
  const [resetUser, setResetUser] = useState<any>(null);
  const [newPassword, setNewPassword] = useState('');

  // Bulk import state
  const [showBulkImportModal, setShowBulkImportModal] = useState(false);
  const [csvRawText, setCsvRawText] = useState('');
  const [bulkUpdateExisting, setBulkUpdateExisting] = useState(false);
  const [bulkParsedRows, setBulkParsedRows] = useState<any[]>([]);
  const [bulkImportLoading, setBulkImportLoading] = useState(false);
  const [bulkImportResult, setBulkImportResult] = useState<any>(null);

  const parseCsvText = (text: string) => {
    const lines = text.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#'));
    if (lines.length < 2) return [];
    const headers = lines[0].split(',').map((h) => h.trim().toLowerCase().replace(/[^a-z0-9]/g, ''));
    const rows: any[] = [];
    for (let i = 1; i < lines.length; i++) {
      const values = lines[i].split(',').map((v) => v.trim().replace(/^"|"$/g, ''));
      const obj: any = {};
      headers.forEach((h, idx) => {
        const val = values[idx] || '';
        if (h.includes('empid') || h === 'employeeid') obj.employeeId = val;
        else if (h === 'name' || h === 'fullname') obj.name = val;
        else if (h === 'email') obj.email = val;
        else if (h === 'username') obj.username = val;
        else if (h.includes('dept') || h === 'departmentcode') obj.departmentCode = val;
        else if (h.includes('role') || h === 'rolecode') obj.roleCode = val || 'STAFF';
        else if (h.includes('designation') || h === 'title') obj.designation = val;
        else if (h.includes('phone') || h === 'mobile') obj.phone = val;
        else if (h.includes('password') || h === 'pwd') obj.password = val;
      });
      // Email is optional; the username defaults to the Employee ID
      if (obj.employeeId && obj.name) {
        obj.username = obj.username || obj.employeeId;
        rows.push(obj);
      }
    }
    return rows;
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      const text = (event.target?.result as string) || '';
      setCsvRawText(text);
      setBulkParsedRows(parseCsvText(text));
      setBulkImportResult(null);
    };
    reader.readAsText(file);
  };

  const handleCsvTextareaChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const text = e.target.value;
    setCsvRawText(text);
    setBulkParsedRows(parseCsvText(text));
    setBulkImportResult(null);
  };

  const downloadSampleCsv = () => {
    const csvContent = `# Adhiparasakthi Hospitals - staff bulk upload
# departmentCode: the department name exactly as in Administration > Departments (or its code)
# email and username are optional; username defaults to the Employee ID
# New staff start with the password mapims@123 and set their own on first login
employeeId,name,email,username,departmentCode,roleCode,designation,phone
10234,Kavitha M,,,Nursing Services,STAFF,Staff Nurse,9840112345
10235,Dr. Arun Kumar,arun.kumar@mapims.org,,General Medicine,STAFF,Duty Medical Officer,
`;
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', 'sample_staff_import.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleExecuteBulkImport = async () => {
    if (bulkParsedRows.length === 0) {
      toast.error('Please upload a CSV or paste valid CSV data with header and rows.');
      return;
    }
    setBulkImportLoading(true);
    try {
      const res = await api.post('/users/bulk-import', {
        users: bulkParsedRows,
        updateExisting: bulkUpdateExisting,
      });
      queryClient.invalidateQueries({ queryKey: ['users'] });
      setBulkImportResult((res as any)?.data || res);
    } catch (err: any) {
      toast.error(errorMessage(err, 'Bulk import failed'));
    } finally {
      setBulkImportLoading(false);
    }
  };

  // Ward form state
  const [showWardModal, setShowWardModal] = useState(false);
  const [editingWard, setEditingWard] = useState<any>(null);
  const [wardActive, setWardActive] = useState(true);
  const [wardCode, setWardCode] = useState('');
  const [wardName, setWardName] = useState('');
  const [wardSearch, setWardSearch] = useState('');

  // Department form state
  const [showDeptModal, setShowDeptModal] = useState(false);
  const [hodDialog, setHodDialog] = useState<{ dept: any; mode: 'change' | 'remove' } | null>(null);
  const [editingDept, setEditingDept] = useState<any>(null);
  const [deptActive, setDeptActive] = useState(true);
  const [deptCode, setDeptCode] = useState('');
  const [deptName, setDeptName] = useState('');
  const [deptCategory, setDeptCategory] = useState('');
  const [deptSearch, setDeptSearch] = useState('');
  const [deptCategoryFilter, setDeptCategoryFilter] = useState('');

  // Category form state
  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const [categoryCode, setCategoryCode] = useState('');
  const [categoryName, setCategoryName] = useState('');
  const [categoryDomain, setCategoryDomain] = useState('');
  const [categorySubcategories, setCategorySubcategories] = useState('');
  const [categorySearch, setCategorySearch] = useState('');
  const [categoryDomainFilter, setCategoryDomainFilter] = useState('');
  const [expandedCategoryIds, setExpandedCategoryIds] = useState<Set<string>>(new Set());
  const toggleCategoryExpanded = (id: string) =>
    setExpandedCategoryIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  // Subcategory form state
  const [showSubModal, setShowSubModal] = useState(false);
  const [targetCategory, setTargetCategory] = useState<any>(null);
  const [subName, setSubName] = useState('');
  const [subCode, setSubCode] = useState('');

  // Queries
  // Directory: one page at a time, searched and filtered on the server (there are thousands of staff)
  const USERS_PER_PAGE = 50;
  const { data: usersData, isFetching: usersLoading } = useQuery({
    queryKey: ['users', 'directory', userPage, debouncedSearch, roleFilter, deptFilter],
    queryFn: () =>
      api.get('/users', {
        params: {
          page: userPage,
          limit: USERS_PER_PAGE,
          search: debouncedSearch || undefined,
          role: roleFilter || undefined,
          departmentId: deptFilter || undefined,
        },
      }),
    placeholderData: keepPreviousData,
  });
  const { data: rolesData } = useQuery({
    queryKey: ['roles'],
    queryFn: () => api.get('/roles'),
  });

  const { data: departmentsData } = useQuery({
    queryKey: ['departments'],
    queryFn: () => api.get('/departments'),
  });

  const { data: locationsData } = useQuery({
    queryKey: ['locations'],
    queryFn: () => api.get('/locations'),
  });

  const { data: categoriesData } = useQuery({
    queryKey: ['categories', 'admin'],
    queryFn: () => api.get('/categories?includeInactive=true'),
  });

  const departments = (departmentsData as any)?.data || [];
  const departmentCategories: string[] = Array.from(new Set(departments.map((d: any) => d.category).filter(Boolean)));
  const filteredDepartments = departments.filter((d: any) => {
    if (deptCategoryFilter && d.category !== deptCategoryFilter) return false;
    if (!deptSearch) return true;
    const q = deptSearch.toLowerCase();
    return d.name?.toLowerCase().includes(q) || d.code?.toLowerCase().includes(q);
  });
  const locations = (locationsData as any)?.data || [];

  // The hospital's official ward master list: WARD-type locations with no floor/zone (those
  // belong to the handful of demo floor/zone room locations, not the real ward list).
  const wards = locations.filter((l: any) => l.type === 'WARD' && !l.floor);
  const filteredWards = wards.filter((w: any) => {
    if (!wardSearch) return true;
    const q = wardSearch.toLowerCase();
    return w.name?.toLowerCase().includes(q) || w.code?.toLowerCase().includes(q);
  });
  const categories = (categoriesData as any)?.data || [];
  const categoryDomains: string[] = Array.from(
    new Set(categories.map((c: any) => c.domain).filter(Boolean))
  );

  const filteredCategories = categories.filter((c: any) => {
    if (categoryDomainFilter && c.domain !== categoryDomainFilter) return false;
    if (!categorySearch) return true;
    const q = categorySearch.toLowerCase();
    const matchCategory =
      c.name?.toLowerCase().includes(q) ||
      c.code?.toLowerCase().includes(q) ||
      c.domain?.toLowerCase().includes(q);
    const matchSub = c.subcategories?.some(
      (sc: any) => sc.name?.toLowerCase().includes(q) || sc.code?.toLowerCase().includes(q)
    );
    return matchCategory || matchSub;
  });
  const users = (usersData as any)?.data || [];
  const usersMeta = (usersData as any)?.meta || { total: users.length, page: 1, totalPages: 1 };
  const roles = (rolesData as any)?.data || [];
  const roleById = (id: string) => roles.find((r: any) => r._id === id);
  const selectedRoleCode = roleById(roleId)?.code;
  const needsDepartment = selectedRoleCode === 'STAFF' || selectedRoleCode === 'HOD';
  const isHodRole = selectedRoleCode === 'HOD';
  const isIntimationRole = selectedRoleCode === 'INTIMATION_MEMBER';
  // HOD and Intimation Member are WhatsApped automatically by the workflow; everyone else can still
  // opt in so reporters, Quality, etc. get a WhatsApp alongside in-app notifications where applicable.
  const whatsappHint = isHodRole
    ? 'Sent a WhatsApp message whenever an incident is assigned to their department.'
    : isIntimationRole
    ? 'Sent a WhatsApp message whenever Quality intimates them on an incident.'
    : 'Used to WhatsApp them alongside in-app notifications, where applicable.';
  const selectedDept = departments.find((d: any) => d._id === deptId);
  const currentDeptHod = selectedDept?.hodUserId;
  const hodConflict =
    selectedRoleCode === 'HOD' &&
    currentDeptHod &&
    currentDeptHod.status === 'ACTIVE' &&
    currentDeptHod._id !== editingUser?._id;

  const filteredUsers = users;

  const openCreateUser = () => {
    setEditingUser(null);
    setEmpId('');
    setName('');
    setEmail('');
    setUsername('');
    setPassword('');
    setDesignation('');
    setWhatsappNumber('');
    setDeptId('');
    setRoleId(roles.find((r: any) => r.code === 'STAFF')?._id || '');
    setUserStatus('ACTIVE');
    setReplaceHod(false);
    setShowUserModal(true);
  };

  // The form's starting values, so a save sends only what was changed: a stale list (another admin
  // or the Departments screen changed this person meanwhile) or a second role the form cannot show
  // is never written back over the current record.
  const [editingStart, setEditingStart] = useState<Record<string, any> | null>(null);

  const fillEditForm = (u: any) => {
    // Shown role: HOD when they have it (it carries the department link), else their first role
    const shownRole = u.roles?.find((r: any) => r.code === 'HOD') || u.roles?.[0];
    const start = {
      name: u.name,
      email: u.email || '',
      designation: u.designation || '',
      whatsappNumber: toLocalMobile(u.whatsappNumber),
      deptId: u.departmentId?._id || '',
      roleId: shownRole?._id || '',
      status: u.status,
    };
    setEditingUser(u);
    setEditingStart(start);
    setEmpId(u.employeeId);
    setName(start.name);
    setEmail(start.email);
    setUsername(u.username);
    setPassword('');
    setDesignation(start.designation);
    setWhatsappNumber(start.whatsappNumber);
    setDeptId(start.deptId);
    setRoleId(start.roleId);
    setUserStatus(start.status);
    setReplaceHod(false);
  };

  const openEditUser = async (u: any) => {
    fillEditForm(u);
    setShowUserModal(true);
    // Refill from the server: the list on screen may be minutes old
    try {
      const res: any = await api.get(`/users/${u._id}`);
      if (res?.data?._id === u._id) fillEditForm(res.data);
    } catch {
      /* keep the list's values; the save still sends only what changed */
    }
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!roleId) {
      toast.error('Please choose a role');
      return;
    }
    if (!isValidMobile(whatsappNumber)) {
      toast.error('Enter a 10-digit WhatsApp mobile number, or leave it empty');
      return;
    }
    if (needsDepartment && !deptId) {
      toast.error('Please choose a department');
      return;
    }
    try {
      const common = {
        name,
        email,
        designation,
        whatsappNumber,
        departmentId: deptId || null,
        roles: [roleId],
        replaceDepartmentHod: replaceHod,
      };
      if (editingUser) {
        const start = editingStart || {};
        const changes: Record<string, any> = {};
        if (name !== start.name) changes.name = name;
        if (email !== start.email) changes.email = email;
        if (designation !== start.designation) changes.designation = designation;
        if (whatsappNumber !== start.whatsappNumber) changes.whatsappNumber = whatsappNumber;
        if (deptId !== start.deptId) changes.departmentId = deptId || null;
        if (roleId !== start.roleId) changes.roles = [roleId];
        if (userStatus !== start.status) changes.status = userStatus;
        if (replaceHod) changes.replaceDepartmentHod = true;
        await api.patch(`/users/${editingUser._id}`, changes);
      } else {
        await api.post('/users', { ...common, employeeId: empId, username, password });
      }
      queryClient.invalidateQueries({ queryKey: ['users'] });
      queryClient.invalidateQueries({ queryKey: ['departments'] });
      setShowUserModal(false);
      toast.success(editingUser ? 'User updated successfully' : 'User created successfully');
    } catch (err: any) {
      toast.error(errorMessage(err, 'Saving user failed'));
    }
  };

  // Lifts a 15-minute lock from wrong passwords (saving the user as Active clears it)
  const unlockUser = async (u: any) => {
    try {
      await api.patch(`/users/${u._id}`, { status: 'ACTIVE' });
      queryClient.invalidateQueries({ queryKey: ['users'] });
      toast.success(`${u.name} can sign in again`);
    } catch (err: any) {
      toast.error(errorMessage(err, 'Unlocking failed'));
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetUser) return;
    try {
      await api.post(`/users/${resetUser._id}/reset-password`, { password: newPassword });
      queryClient.invalidateQueries({ queryKey: ['users'] });
      setResetUser(null);
      setNewPassword('');
      toast.success('Password reset successfully');
    } catch (err: any) {
      toast.error(errorMessage(err, 'Password reset failed'));
    }
  };


  const openCreateWard = () => {
    setEditingWard(null);
    setWardCode('');
    setWardName('');
    setWardActive(true);
    setShowWardModal(true);
  };
  const openEditWard = (w: any) => {
    setEditingWard(w);
    setWardCode(w.code);
    setWardName(w.name);
    setWardActive(w.active !== false);
    setShowWardModal(true);
  };

  const handleCreateWard = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editingWard) {
        await api.patch(`/locations/${editingWard._id}`, { name: wardName.trim(), active: wardActive });
      } else {
        await api.post('/locations', {
          code: wardCode.toUpperCase(),
          name: wardName,
          type: 'WARD',
        });
      }
      queryClient.invalidateQueries({ queryKey: ['locations'] });
      setShowWardModal(false);
      toast.success(editingWard ? 'Ward updated' : 'Ward created successfully');
      setEditingWard(null);
      setWardCode('');
      setWardName('');
    } catch (err: any) {
      toast.error(errorMessage(err, editingWard ? 'Ward update failed' : 'Ward creation failed'));
    }
  };

  const openCreateDept = () => {
    setEditingDept(null);
    setDeptName('');
    setDeptCategory('');
    setDeptActive(true);
    setShowDeptModal(true);
  };
  const openEditDept = (d: any) => {
    setEditingDept(d);
    setDeptName(d.name);
    setDeptCategory(d.category || '');
    setDeptActive(d.active !== false);
    setShowDeptModal(true);
  };

  /** Internal code for a new department, made from its name (codes are not shown to users). */
  const codeFromName = (name: string) =>
    'DEPT_' +
    name
      .toUpperCase()
      .replace(/&/g, ' AND ')
      .replace(/[^A-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 50);

  const handleCreateDepartment = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editingDept) {
        await api.patch(`/departments/${editingDept._id}`, { name: deptName.trim(), category: deptCategory || null, active: deptActive });
      } else {
        await api.post('/departments', {
          code: codeFromName(deptName),
          name: deptName.trim(),
          category: deptCategory || undefined,
        });
      }
      queryClient.invalidateQueries({ queryKey: ['departments'] });
      setShowDeptModal(false);
      toast.success(editingDept ? 'Department updated' : 'Department created successfully');
      setEditingDept(null);
      setDeptName('');
      setDeptCategory('');
    } catch (err: any) {
      toast.error(errorMessage(err, editingDept ? 'Department update failed' : 'Department creation failed'));
    }
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const subArr = categorySubcategories
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((subNameStr) => ({
          name: subNameStr,
          code: subNameStr.toUpperCase().replace(/[^A-Z0-9]/g, '_'),
          active: true,
        }));

      await api.post('/categories', {
        code: categoryCode.toUpperCase(),
        name: categoryName,
        domain: categoryDomain.trim() || undefined,
        order: categories.length + 1,
        subcategories: subArr,
      });
      queryClient.invalidateQueries({ queryKey: ['categories'] });
      setShowCategoryModal(false);
      setCategoryCode('');
      setCategoryName('');
      setCategoryDomain('');
      setCategorySubcategories('');
      toast.success('Incident category created successfully!');
    } catch (err: any) {
      toast.error(errorMessage(err, 'Category creation failed'));
    }
  };

  const handleAddSubcategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetCategory) return;
    try {
      await api.post(`/categories/${targetCategory._id}/subcategories`, {
        name: subName.trim(),
        code: subCode.trim() ? subCode.toUpperCase() : undefined,
      });
      queryClient.invalidateQueries({ queryKey: ['categories'] });
      setShowSubModal(false);
      setSubName('');
      setSubCode('');
      setTargetCategory(null);
      toast.success('Subcategory added successfully!');
    } catch (err: any) {
      toast.error(errorMessage(err, 'Subcategory creation failed'));
    }
  };

  // Categories and subcategories can only be created or disabled, never deleted — one may already
  // be referenced by a past incident, so it must stay resolvable. Disabling removes it from the
  // report form immediately, so confirm first either way.
  const handleToggleCategoryActive = async (cat: any) => {
    const willDisable = cat.active !== false;
    const ok = window.confirm(
      willDisable
        ? `Disable category "${cat.name}"? It will no longer be selectable on new incident reports.`
        : `Re-enable category "${cat.name}"? It will become selectable on new incident reports again.`
    );
    if (!ok) return;
    try {
      await api.patch(`/categories/${cat._id}/active`, { active: !willDisable });
      queryClient.invalidateQueries({ queryKey: ['categories'] });
      toast.success(`Category ${willDisable ? 'disabled' : 'enabled'}`);
    } catch (err: any) {
      toast.error(errorMessage(err, 'Could not update category status'));
    }
  };

  const handleToggleSubcategoryActive = async (cat: any, sc: any) => {
    const willDisable = sc.active !== false;
    const ok = window.confirm(
      willDisable
        ? `Disable subcategory "${sc.name}"? It will no longer be selectable on new incident reports.`
        : `Re-enable subcategory "${sc.name}"? It will become selectable on new incident reports again.`
    );
    if (!ok) return;
    try {
      await api.patch(`/categories/${cat._id}/subcategories/${sc.code}/active`, { active: !willDisable });
      queryClient.invalidateQueries({ queryKey: ['categories'] });
      toast.success(`Subcategory ${willDisable ? 'disabled' : 'enabled'}`);
    } catch (err: any) {
      toast.error(errorMessage(err, 'Could not update subcategory status'));
    }
  };

  return (
    <div className="space-y-4 sm:space-y-6 text-clinicalText-primary">
      {/* Title Card - dark theme */}
      <PageHeader
        icon={Settings}
        title="Master Administration & Configurations"
        description="Manage users and their roles, departments and their HODs, wards, and incident categories."
      />

      {/* Tabs */}
      <TabBar
        active={activeTab}
        onChange={(key) => setActiveTab(key)}
        tabs={[
          { key: 'users' as const, label: 'User Directory', shortLabel: 'Users', count: usersMeta.total },
          { key: 'departments' as const, label: 'Departments', shortLabel: 'Depts', count: departments.length },
          { key: 'wards' as const, label: 'Wards', count: wards.length },
          { key: 'categories' as const, label: 'Categories', count: categories.length },
          ...(canManageAlerts
            ? [{ key: 'alerts' as const, label: 'Alert recipients', shortLabel: 'Alerts' }]
            : []),
        ]}
      />

      {/* Tab 1: Users */}
      {activeTab === 'users' && (
        <div key="users" className="space-y-4 animate-tab-panel-in">
          <div className="flex flex-col lg:flex-row gap-3 lg:items-center justify-between">
            <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2">
              <SearchInput
                value={userSearch}
                onChange={setUserSearch}
                placeholder="Search name, username, email, employee ID"
                className="col-span-2 sm:w-72 max-w-full"
              />
              <SearchableSelect
                value={roleFilter}
                onChange={setRoleFilter}
                options={[{ value: '', label: 'All roles' }, ...roles.map((r: any) => ({ value: r.code, label: r.name }))]}
                searchPlaceholder="Search roles..."
                containerClassName="block sm:inline-block min-w-0"
                className={`${filterControlClass} sm:min-w-[11rem]`}
              />
              <SearchableSelect
                value={deptFilter}
                onChange={setDeptFilter}
                options={[
                  { value: '', label: 'All departments' },
                  { value: 'NONE', label: 'No department yet' },
                  ...[...departments]
                    .filter((d: any) => d.active !== false)
                    .sort((a: any, b: any) => a.name.localeCompare(b.name))
                    .map((d: any) => ({ value: d._id, label: d.name, group: d.category })),
                ]}
                searchPlaceholder="Search departments..."
                containerClassName="block sm:inline-block min-w-0"
                className={`${filterControlClass} sm:min-w-[13rem]`}
              />
            </div>
            <div className="grid grid-cols-2 sm:flex items-center gap-2 sm:self-start">
              <button
                type="button"
                onClick={() => {
                  setShowBulkImportModal(true);
                  setBulkImportResult(null);
                }}
                className="px-3 sm:px-4 py-2.5 bg-white hover:bg-slate-50 text-maroon-700 border border-maroon-200 font-semibold text-xs rounded-xl shadow-sm hover:shadow flex items-center justify-center space-x-2 transition cursor-pointer"
              >
                <Upload className="w-4 h-4 text-maroon-700" />
                <span>Bulk Import (CSV)</span>
              </button>
              <button
                onClick={openCreateUser}
                className="group relative overflow-hidden px-5 py-2.5 bg-gradient-to-r from-[#5C1A22] via-[#6B1F29] to-[#7A2430] hover:from-[#431219] hover:via-[#5C1A22] hover:to-[#4F161C] active:scale-[0.99] text-white font-semibold text-xs rounded-xl shadow-button-red hover:shadow-lg flex items-center justify-center space-x-2 transition-all duration-200 cursor-pointer"
              >
                <span className="absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/20 to-transparent pointer-events-none rounded-t-xl" />
                <span className="relative z-10 flex items-center space-x-2">
                  <PlusCircle className="w-4 h-4 text-white" />
                  <span>Add New User</span>
                </span>
              </button>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-clinicalBorder shadow-card overflow-hidden overflow-x-auto">
            <table className="data-table">
              <thead className="bg-slate-50/80 border-b border-clinicalBorder font-bold uppercase text-[12.5px] tracking-wider text-clinicalText-secondary">
                <tr>
                  <th className="py-3 px-4">Emp ID</th>
                  <th className="py-3 px-4">Name</th>
                  <th className="py-3 px-4">Username / Email</th>
                  <th className="py-3 px-4">Department</th>
                  <th className="py-3 px-4">Role</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredUsers.map((u: any) => {
                  const isDeptHod = departments.some((d: any) => d.hodUserId?._id === u._id);
                  return (
                    <tr key={u._id} className="hover:bg-slate-50/80 transition">
                      <td><span className="inline-block px-2.5 py-1 rounded-lg bg-[#FAF3EC] border border-[#E9D3BC] font-mono font-bold text-[#5C1A22] text-xs whitespace-nowrap">{u.employeeId}</span></td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-clinicalText-primary">{u.name}</div>
                        <div className="text-[12.5px] text-clinicalText-muted">{u.designation}</div>
                      </td>
                      <td className="py-3 px-4 text-clinicalText-secondary">{u.username}{u.email ? ` (${u.email})` : ''}</td>
                      <td className="py-3 px-4 text-clinicalText-secondary">{u.departmentId?.name || '—'}</td>
                      <td className="py-3 px-4">
                        {u.roles?.map((r: any) => (
                          <span key={r._id} className="px-2.5 py-1 rounded-full bg-brandRed-50 text-maroon-700 border border-brandRed-200 font-semibold text-[11.5px] mr-1">
                            {r.name}
                          </span>
                        ))}
                        {isDeptHod && (
                          <span className="px-2.5 py-1 rounded-full bg-amber-50 text-amber-700 border border-amber-200 font-semibold text-[11.5px]">
                            Dept HOD
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`px-2.5 py-1 rounded-full border font-bold text-[11.5px] ${
                            u.status === 'ACTIVE'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-slate-100 text-slate-600 border-slate-200'
                          }`}
                        >
                          {u.status}
                        </span>
                        {u.lockUntil && new Date(u.lockUntil) > new Date() && (
                          <div className="mt-1.5 flex items-center gap-1.5 whitespace-nowrap">
                            <span
                              className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-semibold text-[11px]"
                              title="Locked after 5 wrong passwords; unlocks by itself"
                            >
                              Locked until {new Date(u.lockUntil).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}
                            </span>
                            {(isSuperAdmin || u._id === me?.id || !u.roles?.some((r: any) => PRIVILEGED_ROLE_CODES.includes(r.code))) && (
                              <button type="button" onClick={() => unlockUser(u)} className="text-[11.5px] font-semibold text-[#5C1A22] hover:underline cursor-pointer">
                                Unlock
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {!isSuperAdmin && u._id !== me?.id && u.roles?.some((r: any) => PRIVILEGED_ROLE_CODES.includes(r.code)) ? (
                          <span className="text-xs text-clinicalText-muted" title="Only a Super Admin can change Admin accounts">
                            Super Admin only
                          </span>
                        ) : (
                        <>
                        <button
                          type="button"
                          onClick={() => openEditUser(u)}
                          className="h-8 px-3 text-[13px] font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg transition cursor-pointer mr-1.5"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setResetUser(u);
                            setNewPassword('');
                          }}
                          className="h-8 px-3 text-[13px] font-semibold text-[#5C1A22] bg-[#FAF3EC] hover:bg-[#F4E6D7] border border-[#E9D3BC] rounded-lg transition cursor-pointer"
                        >
                          Reset Password
                        </button>
                        </>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {filteredUsers.length === 0 && (
                  <tr>
                    <td colSpan={7} className="!p-0"><EmptyState message={usersLoading ? 'Loading users…' : 'No users match the filter.'} /></td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className={`text-sm text-slate-500 transition-opacity ${usersLoading ? 'opacity-60' : ''}`}>
            <Pagination page={usersMeta.page} totalPages={usersMeta.totalPages} total={usersMeta.total} onChange={setUserPage} />
          </div>
        </div>
      )}

      {/* Tab 2: Departments */}
      {activeTab === 'departments' && (
        <div key="departments" className="space-y-4 animate-tab-panel-in">
          <div className="flex flex-col sm:flex-row gap-3 sm:items-center justify-between">
            <div className="grid grid-cols-1 min-[420px]:grid-cols-2 sm:flex gap-2">
              <SearchInput
                value={deptSearch}
                onChange={setDeptSearch}
                placeholder="Search name or code"
                className="sm:w-64 max-w-full"
              />
              <SearchableSelect
                value={deptCategoryFilter}
                onChange={setDeptCategoryFilter}
                options={[
                  { value: '', label: `All categories (${departments.length})` },
                  ...departmentCategories.map((c) => ({ value: c, label: c })),
                ]}
                searchPlaceholder="Search categories..."
                containerClassName="block sm:inline-block min-w-0"
                className={`${filterControlClass} sm:min-w-[11rem]`}
              />
            </div>
            <button
              onClick={openCreateDept}
              className="group relative overflow-hidden px-5 py-2.5 bg-gradient-to-r from-[#5C1A22] via-[#6B1F29] to-[#7A2430] hover:from-[#431219] hover:via-[#5C1A22] hover:to-[#4F161C] active:scale-[0.99] text-white font-semibold text-xs rounded-xl shadow-button-red hover:shadow-lg flex items-center justify-center space-x-2 transition-all duration-200 cursor-pointer"
            >
              <span className="absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/20 to-transparent pointer-events-none rounded-t-xl" />
              <span className="absolute inset-0 bg-gradient-to-tr from-transparent via-white/25 to-transparent -translate-x-full group-hover:translate-x-full transition-transform duration-700 pointer-events-none" />
              <span className="relative z-10 flex items-center space-x-2">
                <PlusCircle className="w-4 h-4 text-white" />
                <span>Add Department</span>
              </span>
            </button>
          </div>

          <div className="bg-white rounded-2xl border border-clinicalBorder shadow-card overflow-hidden">
            <table className="data-table">
              <thead className="bg-slate-50/80 border-b border-clinicalBorder font-bold uppercase text-[12.5px] tracking-wider text-clinicalText-secondary">
                <tr>
                  <th className="py-3 px-4">Department Name</th>
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4">Assigned HOD</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredDepartments.length === 0 && (
                  <tr>
                    <td colSpan={5} className="!p-0"><EmptyState message="No departments match the filter." /></td>
                  </tr>
                )}
                {filteredDepartments.map((d: any) => (
                  <tr key={d._id} className="hover:bg-slate-50/80 transition">
                    <td className="py-3 px-4 font-semibold text-clinicalText-primary">{d.name}</td>
                    <td className="py-3 px-4 text-clinicalText-secondary">{d.category || '—'}</td>
                    <td className="py-3 px-4">
                      {d.hodUserId ? (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-clinicalText-primary truncate">{d.hodUserId.name}</div>
                            {d.hodUserId.employeeId && <div className="text-xs text-clinicalText-muted">{d.hodUserId.employeeId}</div>}
                          </div>
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => setHodDialog({ dept: d, mode: 'change' })}
                              className="px-2.5 py-1 text-xs font-semibold rounded-lg border border-clinicalBorder bg-white hover:bg-slate-50 text-clinicalText-primary transition cursor-pointer"
                            >
                              Change
                            </button>
                            <button
                              type="button"
                              onClick={() => setHodDialog({ dept: d, mode: 'remove' })}
                              className="px-2.5 py-1 text-xs font-semibold rounded-lg border border-red-200 bg-white hover:bg-red-50 text-red-700 transition cursor-pointer"
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setHodDialog({ dept: d, mode: 'change' })}
                          className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-800 transition cursor-pointer"
                          title="Incidents cannot be assigned to this department until it has an HOD"
                        >
                          + Assign HOD
                        </button>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`px-2.5 py-1 rounded-full border font-bold text-[11.5px] ${
                          d.active !== false ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-500 border-slate-200'
                        }`}
                      >
                        {d.active !== false ? 'ACTIVE' : 'INACTIVE'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => openEditDept(d)}
                        className="px-3 py-1.5 bg-white hover:bg-slate-50 text-clinicalText-primary border border-clinicalBorder font-semibold text-xs rounded-lg transition cursor-pointer"
                      >
                        Edit
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab 3: Wards */}
      {activeTab === 'wards' && (
        <div key="wards" className="space-y-4 animate-tab-panel-in">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-gradient-to-r from-[#FBF6EE] to-white p-5 rounded-2xl border border-[#E6D7C3]">
            <div>
              <div className="font-bold text-xs text-clinicalText-primary flex items-center space-x-2">
                <MapPin className="w-4 h-4 text-maroon-700" />
                <span>Hospital Wards ({wards.length} Total)</span>
              </div>
              <p className="text-[12.5px] text-clinicalText-muted mt-0.5">
                The hospital's official ward master list, used wherever a report needs to record which ward an incident occurred in.
              </p>
            </div>
            <button
              onClick={openCreateWard}
              className="group relative overflow-hidden px-5 py-2.5 bg-gradient-to-r from-[#5C1A22] via-[#6B1F29] to-[#7A2430] hover:from-[#431219] hover:via-[#5C1A22] hover:to-[#4F161C] active:scale-[0.99] text-white font-semibold text-xs rounded-xl shadow-button-red hover:shadow-lg flex items-center space-x-2 transition-all duration-200 cursor-pointer self-start sm:self-auto"
            >
              <span className="absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/20 to-transparent pointer-events-none rounded-t-xl" />
              <span className="relative z-10 flex items-center space-x-2">
                <PlusCircle className="w-4 h-4 text-white" />
                <span>Add Ward</span>
              </span>
            </button>
          </div>

          {/* Search Bar */}
          <div className="flex flex-col sm:flex-row gap-3 items-center justify-between bg-white p-4 rounded-2xl border border-slate-200 shadow-card">
            <div className="flex-1 w-full sm:max-w-xs">
              <SearchInput
                value={wardSearch}
                onChange={setWardSearch}
                placeholder="Search ward code or name..." className="w-full"
              />
            </div>
            {wardSearch && (
              <button
                type="button"
                onClick={() => setWardSearch('')}
                className="px-2 py-1 text-xs text-clinicalText-muted hover:text-maroon-700 underline"
              >
                Clear
              </button>
            )}
          </div>

          <div className="bg-white rounded-2xl border border-clinicalBorder shadow-card overflow-hidden">
            <table className="data-table">
              <thead className="bg-slate-50/80 border-b border-clinicalBorder font-bold uppercase text-[12.5px] tracking-wider text-clinicalText-secondary">
                <tr>
                  <th className="py-3 px-4 w-36">Code</th>
                  <th className="py-3 px-4">Ward Name</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredWards.map((w: any) => (
                  <tr key={w._id} className="hover:bg-slate-50/80 transition">
                    <td><span className="inline-block px-2.5 py-1 rounded-lg bg-[#FAF3EC] border border-[#E9D3BC] font-mono font-bold text-[#5C1A22] text-xs whitespace-nowrap">{w.code}</span></td>
                    <td className="py-3 px-4 font-semibold text-clinicalText-primary">{w.name}</td>
                    <td className="py-3 px-4">
                      <span
                        className={`px-2.5 py-1 rounded-full border font-bold text-[11.5px] ${
                          w.active !== false ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-500 border-slate-200'
                        }`}
                      >
                        {w.active !== false ? 'ACTIVE' : 'INACTIVE'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => openEditWard(w)}
                        className="px-3 py-1.5 bg-white hover:bg-slate-50 text-clinicalText-primary border border-clinicalBorder font-semibold text-xs rounded-lg transition cursor-pointer"
                      >
                        Edit
                      </button>
                    </td>
                  </tr>
                ))}
                {filteredWards.length === 0 && (
                  <tr>
                    <td colSpan={4} className="!p-0"><EmptyState message="No wards found matching your search." /></td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab 4: Categories */}
      {activeTab === 'categories' && (
        <div key="categories" className="space-y-4 animate-tab-panel-in">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-gradient-to-r from-[#FBF6EE] to-white p-5 rounded-2xl border border-[#E6D7C3]">
            <div>
              <div className="font-bold text-xs text-clinicalText-primary flex items-center space-x-2">
                <Tag className="w-4 h-4 text-maroon-700" />
                <span>Incident Categories & Subcategories ({categories.length} Categories)</span>
              </div>
              <p className="text-[12.5px] text-clinicalText-muted mt-0.5">
                Standardized NABH hospital classification taxonomy with specialized subcategories across 5 clinical & operational domains.
              </p>
            </div>
            <button
              onClick={() => setShowCategoryModal(true)}
              className="group relative overflow-hidden px-4 py-2 bg-gradient-to-r from-[#5C1A22] via-[#6B1F29] to-[#7A2430] hover:from-[#431219] hover:via-[#5C1A22] hover:to-[#4F161C] active:scale-[0.99] text-white font-semibold text-xs rounded-xl shadow-button-red hover:shadow-lg flex items-center space-x-1.5 transition-all duration-200 cursor-pointer self-start sm:self-auto"
            >
              <span className="absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/20 to-transparent pointer-events-none rounded-t-xl" />
              <span className="absolute inset-0 bg-gradient-to-tr from-transparent via-white/25 to-transparent -translate-x-full group-hover:translate-x-full transition-transform duration-700 pointer-events-none" />
              <span className="relative z-10 flex items-center space-x-1.5">
                <PlusCircle className="w-4 h-4 text-white" />
                <span>Add Category</span>
              </span>
            </button>
          </div>

          {/* Search & Domain Filter Bar */}
          <div className="flex flex-col sm:flex-row gap-3 items-center justify-between bg-white p-4 rounded-2xl border border-slate-200 shadow-card">
            <div className="flex-1 w-full sm:max-w-xs">
              <SearchInput
                value={categorySearch}
                onChange={setCategorySearch}
                placeholder="Search category, code, or subcategory..." className="w-full"
              />
            </div>
            <div className="flex items-center gap-2 w-full sm:w-auto">
              <label className="hidden sm:block text-xs text-clinicalText-muted font-medium whitespace-nowrap">Filter Domain:</label>
              <SearchableSelect
                value={categoryDomainFilter}
                onChange={setCategoryDomainFilter}
                options={[
                  { value: '', label: `All Domains (${categories.length})` },
                  ...categoryDomains.map((dom) => ({
                    value: dom,
                    label: `${dom} (${categories.filter((c: any) => c.domain === dom).length})`,
                  })),
                ]}
                searchPlaceholder="Search domains..."
                containerClassName="block flex-1 sm:flex-none min-w-0"
                className={`${filterControlClass} sm:min-w-[11rem]`}
              />
              {(categorySearch || categoryDomainFilter) && (
                <button
                  type="button"
                  onClick={() => {
                    setCategorySearch('');
                    setCategoryDomainFilter('');
                  }}
                  className="px-2 py-1 text-xs text-clinicalText-muted hover:text-maroon-700 underline"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-clinicalBorder shadow-card overflow-hidden overflow-x-auto">
            <table className="data-table">
              <thead className="bg-slate-50/80 border-b border-clinicalBorder font-bold uppercase text-[12.5px] tracking-wider text-clinicalText-secondary">
                <tr>
                  <th className="py-3 px-4 w-12 text-center">#</th>
                  <th className="py-3 px-4 w-72">Category & Domain</th>
                  <th className="py-3 px-4 md:w-[28rem]">Subcategories ({filteredCategories.reduce((acc: number, c: any) => acc + (c.subcategories?.length || 0), 0)})</th>
                  <th className="py-3 px-4 w-28 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredCategories.map((c: any, index: number) => {
                  const subs = c.subcategories || [];
                  const expanded = expandedCategoryIds.has(c._id);
                  const visibleSubs = expanded ? subs : subs.slice(0, 5);
                  const hiddenCount = subs.length - visibleSubs.length;
                  const categoryActive = c.active !== false;
                  return (
                    <tr key={c._id} className={`hover:bg-slate-50/80 transition align-top ${categoryActive ? '' : 'opacity-60'}`}>
                      <td className="py-3 px-4 text-center font-bold text-clinicalText-muted">
                        {c.order || index + 1}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-clinicalText-primary">{c.name}</div>
                        <div className="flex flex-wrap items-center gap-1 mt-1">
                          {c.domain && (
                            <span className="inline-block px-2.5 py-1 rounded-full text-[11.5px] font-semibold bg-red-50 text-maroon-700 border border-red-100">
                              {c.domain}
                            </span>
                          )}
                          {!categoryActive && (
                            <span className="inline-block px-2.5 py-1 rounded-full text-[11.5px] font-semibold bg-slate-200 text-slate-600 border border-slate-300">
                              Disabled
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4 md:w-[28rem] md:max-w-[28rem]">
                        <div className="flex flex-wrap gap-1.5 items-center">
                          {visibleSubs.map((sc: any) => {
                            const subActive = sc.active !== false;
                            return (
                              <button
                                key={sc.code}
                                type="button"
                                onClick={() => handleToggleSubcategoryActive(c, sc)}
                                title={subActive ? 'Click to disable' : 'Click to enable'}
                                className={`px-2.5 py-1 rounded-full border text-[12.5px] transition cursor-pointer ${
                                  subActive
                                    ? 'bg-slate-100 border-slate-200 text-clinicalText-secondary hover:bg-slate-200'
                                    : 'bg-slate-50 border-dashed border-slate-300 text-slate-400 line-through hover:bg-slate-100'
                                }`}
                              >
                                {sc.name}
                              </button>
                            );
                          })}
                          {subs.length === 0 && <span className="text-clinicalText-muted text-[12.5px]">No subcategories yet</span>}
                          {(hiddenCount > 0 || expanded) && subs.length > 5 && (
                            <button
                              type="button"
                              onClick={() => toggleCategoryExpanded(c._id)}
                              className="px-2.5 py-1 rounded-full bg-[#FAF3EC] border border-[#E9D3BC] text-[#5C1A22] font-semibold text-[12.5px] hover:bg-[#F4E6D7] transition cursor-pointer"
                            >
                              {expanded ? 'Show less' : `+${hiddenCount} more`}
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="flex flex-col items-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setTargetCategory(c);
                              setShowSubModal(true);
                            }}
                            className="inline-flex items-center space-x-1 h-8 px-3 text-[13px] font-semibold text-[#5C1A22] bg-[#FAF3EC] hover:bg-[#F4E6D7] border border-[#E9D3BC] rounded-lg transition cursor-pointer"
                            title="Add subcategory to this category"
                          >
                            <Plus className="w-3 h-3" />
                            <span>Add Sub</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleCategoryActive(c)}
                            className={`inline-flex items-center space-x-1 h-8 px-3 text-[13px] font-semibold rounded-lg border transition cursor-pointer ${
                              categoryActive
                                ? 'text-slate-600 bg-white hover:bg-slate-50 border-clinicalBorder'
                                : 'text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border-emerald-200'
                            }`}
                            title={categoryActive ? 'Disable this category' : 'Re-enable this category'}
                          >
                            <span>{categoryActive ? 'Disable' : 'Enable'}</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {filteredCategories.length === 0 && (
                  <tr>
                    <td colSpan={4} className="!p-0"><EmptyState message="No categories found matching your filter criteria." /></td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab 5: Alert recipients */}
      {activeTab === 'alerts' && canManageAlerts && <AlertRecipientsTab />}

      {/* User Create / Edit Modal */}
      {showUserModal && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm modal-overlay flex p-3 sm:p-4 z-50 overflow-y-auto">
          <form onSubmit={handleSaveUser} className="bg-white rounded-2xl p-4 sm:p-6 max-w-lg w-full space-y-3 shadow-2xl border border-clinicalBorder">
            <h3 className="font-bold text-clinicalText-primary">{editingUser ? `Edit User — ${editingUser.username}` : 'Add New User'}</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-clinicalText-secondary mb-1">Role *</label>
                <SearchableSelect
                  value={roleId}
                  onChange={setRoleId}
                  options={[
                    { value: '', label: '-- Choose Role --' },
                    ...roles
                      // Only a Super Admin can make someone an Admin or Super Admin
                      .filter((r: any) => isSuperAdmin || !PRIVILEGED_ROLE_CODES.includes(r.code) || r._id === roleId)
                      .map((r: any) => ({ value: r._id, label: r.name })),
                  ]}
                  searchPlaceholder="Search roles..."
                  className="w-full px-3 py-1.5 bg-slate-50 border border-clinicalBorder rounded-lg text-xs focus:ring-2 focus:ring-brandRed-500/20 focus:border-maroon-600 focus:bg-white transition"
                />
                {editingUser && (editingUser.roles?.length ?? 0) > 1 && (
                  <p className="mt-1 text-[11.5px] text-clinicalText-muted">
                    Also has: {editingUser.roles.filter((r: any) => r._id !== editingStart?.roleId).map((r: any) => r.name).join(', ')}. These are kept
                    unless you choose a different role here, which replaces all of them.
                  </p>
                )}
              </div>
              <div>
                <label className="block text-xs font-semibold text-clinicalText-secondary mb-1">Employee ID *</label>
                <input type="text" required disabled={Boolean(editingUser)} value={empId} onChange={(e) => setEmpId(e.target.value)} className="w-full px-3 py-1.5 bg-slate-50 border border-clinicalBorder rounded-lg text-xs focus:ring-2 focus:ring-brandRed-500/20 focus:border-maroon-600 focus:bg-white transition disabled:opacity-60" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-clinicalText-secondary mb-1">Username *</label>
                <input type="text" required disabled={Boolean(editingUser)} value={username} onChange={(e) => setUsername(e.target.value)} className="w-full px-3 py-1.5 bg-slate-50 border border-clinicalBorder rounded-lg text-xs focus:ring-2 focus:ring-brandRed-500/20 focus:border-maroon-600 focus:bg-white transition disabled:opacity-60" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-clinicalText-secondary mb-1">Full Name *</label>
                <input type="text" required value={name} onChange={(e) => setName(e.target.value)} className="w-full px-3 py-1.5 bg-slate-50 border border-clinicalBorder rounded-lg text-xs focus:ring-2 focus:ring-brandRed-500/20 focus:border-maroon-600 focus:bg-white transition" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-clinicalText-secondary mb-1">Email (optional)</label>
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="w-full px-3 py-1.5 bg-slate-50 border border-clinicalBorder rounded-lg text-xs focus:ring-2 focus:ring-brandRed-500/20 focus:border-maroon-600 focus:bg-white transition" />
              </div>
              {!editingUser && (
                <div>
                  <label className="block text-xs font-semibold text-clinicalText-secondary mb-1">Initial Password * (min 8)</label>
                  <input type="text" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} className="w-full px-3 py-1.5 bg-slate-50 border border-clinicalBorder rounded-lg text-xs focus:ring-2 focus:ring-brandRed-500/20 focus:border-maroon-600 focus:bg-white transition" />
                </div>
              )}
              {roleId && (
                <div>
                  <label className="block text-xs font-semibold text-clinicalText-secondary mb-1">
                    Department {needsDepartment ? '*' : '(optional)'}
                  </label>
                  <SearchableSelect
                    value={deptId}
                    onChange={setDeptId}
                    options={[{ value: '', label: '-- Choose Department --' }, ...departmentOptions(departments)]}
                    searchPlaceholder="Search departments..."
                    className="w-full px-3 py-1.5 bg-slate-50 border border-clinicalBorder rounded-lg text-xs focus:ring-2 focus:ring-brandRed-500/20 focus:border-maroon-600 focus:bg-white transition"
                  />
                </div>
              )}
              {roleId && (
                <div>
                  <label className="block text-xs font-semibold text-clinicalText-secondary mb-1">
                    Designation {isHodRole ? '*' : '(optional)'}
                  </label>
                  <input type="text" required={isHodRole} value={designation} onChange={(e) => setDesignation(e.target.value)} className="w-full px-3 py-1.5 bg-slate-50 border border-clinicalBorder rounded-lg text-xs focus:ring-2 focus:ring-brandRed-500/20 focus:border-maroon-600 focus:bg-white transition" />
                </div>
              )}
              {roleId && (
                <div>
                  <label className="block text-xs font-semibold text-clinicalText-secondary mb-1">WhatsApp Number (optional)</label>
                  <WhatsappInput value={whatsappNumber} onChange={setWhatsappNumber} size="sm" />
                  {!isValidMobile(whatsappNumber) && <p className="mt-1 text-[11.5px] text-red-600">Enter a 10-digit mobile number.</p>}
                  <p className="mt-1 text-[11.5px] text-clinicalText-muted">{whatsappHint}</p>
                </div>
              )}
              {editingUser && (
                <div>
                  <label className="block text-xs font-semibold text-clinicalText-secondary mb-1">Status</label>
                  <SearchableSelect
                    value={userStatus}
                    onChange={setUserStatus}
                    options={[
                      { value: 'ACTIVE', label: 'ACTIVE' },
                      { value: 'INACTIVE', label: 'INACTIVE' },
                      { value: 'LOCKED', label: 'LOCKED' },
                    ]}
                    searchPlaceholder="Search status..."
                    className="w-full px-3 py-1.5 bg-slate-50 border border-clinicalBorder rounded-lg text-xs focus:ring-2 focus:ring-brandRed-500/20 focus:border-maroon-600 focus:bg-white transition"
                  />
                </div>
              )}
            </div>
            {hodConflict && (
              <label className="flex items-start space-x-2 p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800">
                <input type="checkbox" checked={replaceHod} onChange={(e) => setReplaceHod(e.target.checked)} className="mt-0.5" />
                <span>
                  {selectedDept?.name} already has an HOD ({currentDeptHod?.name}). Tick to replace them with this user as the
                  department HOD.
                </span>
              </label>
            )}
            <div className="flex justify-end space-x-2 pt-2">
              <button type="button" onClick={() => setShowUserModal(false)} className="px-4 py-2 bg-white hover:bg-slate-50 text-clinicalText-secondary hover:text-clinicalText-primary border border-clinicalBorder font-medium text-xs rounded-xl transition cursor-pointer">Cancel</button>
              <button
                type="submit"
                className="group relative overflow-hidden px-5 py-2 bg-gradient-to-r from-[#5C1A22] via-[#6B1F29] to-[#7A2430] hover:from-[#431219] hover:via-[#5C1A22] hover:to-[#4F161C] active:scale-[0.99] text-white font-semibold text-xs rounded-xl shadow-button-red hover:shadow-lg transition-all duration-200 cursor-pointer"
              >
                <span className="relative z-10">{editingUser ? 'Save Changes' : 'Create User'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Reset Password Modal */}
      {resetUser && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm modal-overlay flex p-3 sm:p-4 z-50 overflow-y-auto">
          <form onSubmit={handleResetPassword} className="bg-white rounded-2xl p-4 sm:p-6 max-w-sm w-full space-y-3 shadow-2xl border border-clinicalBorder">
            <h3 className="font-bold text-clinicalText-primary">Reset Password — {resetUser.name}</h3>
            <p className="text-xs text-clinicalText-secondary">This also unlocks the account if it was locked after failed logins.</p>
            <div>
              <label className="block text-xs font-semibold text-clinicalText-secondary mb-1">New Password * (min 8)</label>
              <input type="text" required minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className="w-full px-3 py-1.5 bg-slate-50 border border-clinicalBorder rounded-lg text-xs focus:ring-2 focus:ring-brandRed-500/20 focus:border-maroon-600 focus:bg-white transition" />
            </div>
            <div className="flex justify-end space-x-2 pt-2">
              <button type="button" onClick={() => setResetUser(null)} className="px-4 py-2 bg-white hover:bg-slate-50 text-clinicalText-secondary border border-clinicalBorder font-medium text-xs rounded-xl transition cursor-pointer">Cancel</button>
              <button type="submit" className="px-5 py-2 bg-gradient-to-r from-[#5C1A22] via-[#6B1F29] to-[#7A2430] text-white font-semibold text-xs rounded-xl shadow-button-red transition cursor-pointer">Reset Password</button>
            </div>
          </form>
        </div>
      )}

      {/* Ward Create Modal */}
      {showWardModal && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm modal-overlay flex p-3 sm:p-4 z-50 overflow-y-auto">
          <form onSubmit={handleCreateWard} className="bg-white rounded-2xl p-4 sm:p-6 max-w-md w-full space-y-3 shadow-2xl border border-clinicalBorder">
            <h3 className="font-bold text-clinicalText-primary">{editingWard ? 'Edit Ward' : 'Add New Ward'}</h3>
            <div>
              <label className="block text-xs font-semibold text-clinicalText-secondary mb-1">Ward Code {editingWard ? '' : '*'}</label>
              <input type="text" required={!editingWard} disabled={Boolean(editingWard)} placeholder="e.g. MMW" value={wardCode} onChange={(e) => setWardCode(e.target.value)} className="w-full px-3 py-1.5 bg-slate-50 border border-clinicalBorder rounded-lg text-xs focus:ring-2 focus:ring-brandRed-500/20 focus:border-maroon-600 focus:bg-white transition disabled:opacity-60" />
              {editingWard && <p className="mt-1 text-[11.5px] text-clinicalText-muted">The code cannot be changed.</p>}
            </div>
            <div>
              <label className="block text-xs font-semibold text-clinicalText-secondary mb-1">Ward Name *</label>
              <input type="text" required placeholder="e.g. MALE MEDICAL WARD" value={wardName} onChange={(e) => setWardName(e.target.value)} className="w-full px-3 py-1.5 bg-slate-50 border border-clinicalBorder rounded-lg text-xs focus:ring-2 focus:ring-brandRed-500/20 focus:border-maroon-600 focus:bg-white transition" />
            </div>
            {editingWard && (
              <label className="flex items-center gap-2 text-xs font-semibold text-clinicalText-secondary cursor-pointer select-none">
                <input type="checkbox" checked={wardActive} onChange={(e) => setWardActive(e.target.checked)} className="accent-[#7A2430]" />
                Active (inactive wards are hidden when reporting new incidents)
              </label>
            )}
            <div className="flex justify-end space-x-2 pt-2">
              <button type="button" onClick={() => setShowWardModal(false)} className="px-4 py-2 bg-white hover:bg-slate-50 text-clinicalText-secondary border border-clinicalBorder font-medium text-xs rounded-xl transition cursor-pointer">Cancel</button>
              <button type="submit" className="px-5 py-2 bg-gradient-to-r from-[#5C1A22] via-[#6B1F29] to-[#7A2430] text-white font-semibold text-xs rounded-xl shadow-button-red transition cursor-pointer">{editingWard ? 'Save Ward' : 'Create Ward'}</button>
            </div>
          </form>
        </div>
      )}

      {/* Dept Create Modal */}
      {hodDialog && (
        <DepartmentHodDialog department={hodDialog.dept} mode={hodDialog.mode} onClose={() => setHodDialog(null)} />
      )}

      {showDeptModal && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm modal-overlay flex p-3 sm:p-4 z-50 overflow-y-auto">
          <form onSubmit={handleCreateDepartment} className="bg-white rounded-2xl p-4 sm:p-6 max-w-md w-full space-y-3 shadow-2xl border border-clinicalBorder">
            <h3 className="font-bold text-clinicalText-primary">{editingDept ? 'Edit Department' : 'Add New Department'}</h3>
            <div>
              <label className="block text-xs font-semibold text-clinicalText-secondary mb-1">Department Name *</label>
              <input type="text" required placeholder="e.g. Intensive Care Unit" value={deptName} onChange={(e) => setDeptName(e.target.value)} className="w-full px-3 py-1.5 bg-slate-50 border border-clinicalBorder rounded-lg text-xs focus:ring-2 focus:ring-brandRed-500/20 focus:border-maroon-600 focus:bg-white transition" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-clinicalText-secondary mb-1">Category</label>
              <SearchableSelect
                value={deptCategory}
                onChange={setDeptCategory}
                options={[{ value: '', label: '— None —' }, ...DEPARTMENT_CATEGORIES.map((c) => ({ value: c, label: c }))]}
                searchPlaceholder="Search categories..."
                className="w-full px-3 py-1.5 bg-slate-50 border border-clinicalBorder rounded-lg text-xs focus:ring-2 focus:ring-brandRed-500/20 focus:border-maroon-600 focus:bg-white transition"
              />
            </div>
            {editingDept && (
              <label className="flex items-center gap-2 text-xs font-semibold text-clinicalText-secondary cursor-pointer select-none">
                <input type="checkbox" checked={deptActive} onChange={(e) => setDeptActive(e.target.checked)} className="accent-[#7A2430]" />
                Active (inactive departments cannot be chosen for new incidents or users)
              </label>
            )}
            <div className="flex justify-end space-x-2 pt-2">
              <button type="button" onClick={() => setShowDeptModal(false)} className="px-4 py-2 bg-white hover:bg-slate-50 text-clinicalText-secondary hover:text-clinicalText-primary border border-clinicalBorder font-medium text-xs rounded-xl transition cursor-pointer">Cancel</button>
              <button
                type="submit"
                className="group relative overflow-hidden px-5 py-2 bg-gradient-to-r from-[#5C1A22] via-[#6B1F29] to-[#7A2430] hover:from-[#431219] hover:via-[#5C1A22] hover:to-[#4F161C] active:scale-[0.99] text-white font-semibold text-xs rounded-xl shadow-button-red hover:shadow-lg transition-all duration-200 cursor-pointer"
              >
                <span className="absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/20 to-transparent pointer-events-none rounded-t-xl" />
                <span className="absolute inset-0 bg-gradient-to-tr from-transparent via-white/25 to-transparent -translate-x-full group-hover:translate-x-full transition-transform duration-700 pointer-events-none" />
                <span className="relative z-10">{editingDept ? 'Save Department' : 'Create Dept'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Category Create Modal */}
      {showCategoryModal && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm modal-overlay flex p-3 sm:p-4 z-50 overflow-y-auto">
          <form
            onSubmit={handleCreateCategory}
            className="bg-white rounded-2xl p-4 sm:p-6 max-w-md w-full space-y-3 shadow-2xl border border-clinicalBorder"
          >
            <h3 className="font-bold text-clinicalText-primary">Add New Incident Category</h3>
            <div>
              <label className="block text-xs font-semibold text-clinicalText-secondary mb-1">Category Code *</label>
              <input
                type="text"
                required
                placeholder="e.g. PATIENT_SAFETY"
                value={categoryCode}
                onChange={(e) => setCategoryCode(e.target.value)}
                className="w-full px-3 py-1.5 bg-slate-50 border border-clinicalBorder rounded-lg text-xs focus:ring-2 focus:ring-brandRed-500/20 focus:border-maroon-600 focus:bg-white transition"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-clinicalText-secondary mb-1">Category Name *</label>
              <input
                type="text"
                required
                placeholder="e.g. Patient Fall"
                value={categoryName}
                onChange={(e) => setCategoryName(e.target.value)}
                className="w-full px-3 py-1.5 bg-slate-50 border border-clinicalBorder rounded-lg text-xs focus:ring-2 focus:ring-brandRed-500/20 focus:border-maroon-600 focus:bg-white transition"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-clinicalText-secondary mb-1">Domain / Grouping</label>
              <input
                type="text"
                list="domain-options"
                placeholder="e.g. 1. Clinical and Patient-Care Incidents"
                value={categoryDomain}
                onChange={(e) => setCategoryDomain(e.target.value)}
                className="w-full px-3 py-1.5 bg-slate-50 border border-clinicalBorder rounded-lg text-xs focus:ring-2 focus:ring-brandRed-500/20 focus:border-maroon-600 focus:bg-white transition"
              />
              <datalist id="domain-options">
                {categoryDomains.map((d: string) => (
                  <option key={d} value={d} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="block text-xs font-semibold text-clinicalText-secondary mb-1">
                Subcategories (Comma separated)
              </label>
              <textarea
                rows={2}
                placeholder="e.g. Near Fall, Fall Without Injury, Fall With Injury"
                value={categorySubcategories}
                onChange={(e) => setCategorySubcategories(e.target.value)}
                className="w-full px-3 py-1.5 bg-slate-50 border border-clinicalBorder rounded-lg text-xs focus:ring-2 focus:ring-brandRed-500/20 focus:border-maroon-600 focus:bg-white transition"
              />
            </div>
            <div className="flex justify-end space-x-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCategoryModal(false)}
                className="px-4 py-2 bg-white hover:bg-slate-50 text-clinicalText-secondary hover:text-clinicalText-primary border border-clinicalBorder font-medium text-xs rounded-xl transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="group relative overflow-hidden px-5 py-2 bg-gradient-to-r from-[#5C1A22] via-[#6B1F29] to-[#7A2430] hover:from-[#431219] hover:via-[#5C1A22] hover:to-[#4F161C] active:scale-[0.99] text-white font-semibold text-xs rounded-xl shadow-button-red hover:shadow-lg transition-all duration-200 cursor-pointer"
              >
                <span className="absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/20 to-transparent pointer-events-none rounded-t-xl" />
                <span className="absolute inset-0 bg-gradient-to-tr from-transparent via-white/25 to-transparent -translate-x-full group-hover:translate-x-full transition-transform duration-700 pointer-events-none" />
                <span className="relative z-10">Create Category</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Subcategory Add Modal */}
      {showSubModal && targetCategory && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm modal-overlay flex p-3 sm:p-4 z-50 overflow-y-auto">
          <form
            onSubmit={handleAddSubcategory}
            className="bg-white rounded-2xl p-4 sm:p-6 max-w-md w-full space-y-3 shadow-2xl border border-clinicalBorder"
          >
            <h3 className="font-bold text-clinicalText-primary">
              Add Subcategory to {targetCategory.name}
            </h3>
            <div>
              <label className="block text-xs font-semibold text-clinicalText-secondary mb-1">Subcategory Name *</label>
              <input
                type="text"
                required
                placeholder="e.g. Near Fall"
                value={subName}
                onChange={(e) => setSubName(e.target.value)}
                className="w-full px-3 py-1.5 bg-slate-50 border border-clinicalBorder rounded-lg text-xs focus:ring-2 focus:ring-brandRed-500/20 focus:border-maroon-600 focus:bg-white transition"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-clinicalText-secondary mb-1">
                Subcategory Code (Optional)
              </label>
              <input
                type="text"
                placeholder="Auto-generated if blank (e.g. NEAR_FALL)"
                value={subCode}
                onChange={(e) => setSubCode(e.target.value)}
                className="w-full px-3 py-1.5 bg-slate-50 border border-clinicalBorder rounded-lg text-xs focus:ring-2 focus:ring-brandRed-500/20 focus:border-maroon-600 focus:bg-white transition"
              />
            </div>
            <div className="flex justify-end space-x-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setShowSubModal(false);
                  setTargetCategory(null);
                }}
                className="px-4 py-2 bg-white hover:bg-slate-50 text-clinicalText-secondary hover:text-clinicalText-primary border border-clinicalBorder font-medium text-xs rounded-xl transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="group relative overflow-hidden px-5 py-2 bg-gradient-to-r from-[#5C1A22] via-[#6B1F29] to-[#7A2430] hover:from-[#431219] hover:via-[#5C1A22] hover:to-[#4F161C] active:scale-[0.99] text-white font-semibold text-xs rounded-xl shadow-button-red hover:shadow-lg transition-all duration-200 cursor-pointer"
              >
                <span className="absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/20 to-transparent pointer-events-none rounded-t-xl" />
                <span className="absolute inset-0 bg-gradient-to-tr from-transparent via-white/25 to-transparent -translate-x-full group-hover:translate-x-full transition-transform duration-700 pointer-events-none" />
                <span className="relative z-10">Add Subcategory</span>
              </button>
            </div>
          </form>
        </div>
      )}
      {/* Bulk Import CSV Modal */}
      {showBulkImportModal && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm modal-overlay flex p-3 sm:p-4 z-50 overflow-y-auto">
          <div className="bg-white rounded-2xl p-4 sm:p-6 max-w-2xl w-full space-y-4 shadow-2xl border border-clinicalBorder sm:my-8">
            <div className="flex items-center justify-between pb-3 border-b border-clinicalBorder">
              <div className="flex items-center space-x-2">
                <div className="w-8 h-8 rounded-lg bg-red-50 text-maroon-700 flex items-center justify-center font-bold">
                  <Upload className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-clinicalText-primary">Staff Accounts Bulk Import</h3>
                  <p className="text-[12.5px] text-clinicalText-secondary">Upload an HR roster CSV file or paste formatted rows</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowBulkImportModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Template Download and Instructions */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex items-center justify-between">
              <div className="flex items-center space-x-2 text-xs text-clinicalText-secondary">
                <FileText className="w-4 h-4 text-maroon-700 flex-shrink-0" />
                <span>Required columns: <code className="text-maroon-700 font-semibold">employeeId, name, departmentCode</code> (email and username optional; username defaults to the Employee ID; new staff start with password mapims@123 and set their own on first login)</span>
              </div>
              <button
                type="button"
                onClick={downloadSampleCsv}
                className="flex items-center space-x-1.5 text-xs font-semibold text-maroon-700 hover:text-maroon-800 bg-white border border-brandRed-200 px-3 py-1.5 rounded-lg shadow-xs hover:bg-red-50 transition cursor-pointer flex-shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download Template</span>
              </button>
            </div>

            {/* Upload or Paste */}
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-clinicalText-secondary mb-1">
                  1. Select CSV File from Device
                </label>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={handleFileUpload}
                  className="w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-brandRed-50 file:text-maroon-700 hover:file:bg-brandRed-100 cursor-pointer border border-clinicalBorder rounded-lg p-1 bg-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-clinicalText-secondary mb-1">
                  Or Paste CSV Text
                </label>
                <textarea
                  rows={4}
                  value={csvRawText}
                  onChange={handleCsvTextareaChange}
                  placeholder="employeeId,name,email,username,departmentCode,roleCode,designation&#10;EMP101,Dr. John Doe,john@hospital.org,john.doe,EMERGENCY,STAFF,Medical Officer"
                  className="w-full px-3 py-2 bg-slate-50 border border-clinicalBorder rounded-lg text-xs font-mono focus:ring-2 focus:ring-brandRed-500/20 focus:border-maroon-600 focus:bg-white transition"
                />
              </div>

              <div className="flex items-center space-x-2 pt-1">
                <input
                  type="checkbox"
                  id="bulkUpdate"
                  checked={bulkUpdateExisting}
                  onChange={(e) => setBulkUpdateExisting(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-maroon-600 focus:ring-brandRed-500 cursor-pointer"
                />
                <label htmlFor="bulkUpdate" className="text-xs text-clinicalText-secondary cursor-pointer">
                  Update existing accounts if matching Employee ID, Email, or Username is found
                </label>
              </div>
            </div>

            {/* Preview Section */}
            {bulkParsedRows.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-clinicalText-primary">
                    Preview Data ({bulkParsedRows.length} rows detected)
                  </span>
                  <span className="text-[12.5px] text-clinicalText-muted">
                    Showing top {Math.min(bulkParsedRows.length, 5)} rows
                  </span>
                </div>
                <div className="border border-clinicalBorder rounded-xl overflow-hidden overflow-x-auto max-h-40">
                  <table className="w-full text-left text-[12.5px]">
                    <thead className="bg-slate-100 border-b border-clinicalBorder text-clinicalText-secondary uppercase">
                      <tr>
                        <th className="py-1.5 px-3">Emp ID</th>
                        <th className="py-1.5 px-3">Name</th>
                        <th className="py-1.5 px-3">Username</th>
                        <th className="py-1.5 px-3">Dept</th>
                        <th className="py-1.5 px-3">Role</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white">
                      {bulkParsedRows.slice(0, 5).map((row, idx) => (
                        <tr key={idx}>
                          <td className="py-1.5 px-3 font-mono text-maroon-700 font-semibold">{row.employeeId}</td>
                          <td className="py-1.5 px-3">{row.name}</td>
                          <td className="py-1.5 px-3 text-slate-500">{row.username}</td>
                          <td className="py-1.5 px-3">{row.departmentCode || '—'}</td>
                          <td className="py-1.5 px-3 font-semibold text-slate-700">{row.roleCode || 'STAFF'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Result Display */}
            {bulkImportResult && (
              <div className={`p-3 rounded-xl border text-xs space-y-2 ${
                bulkImportResult.failed > 0
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-900'
              }`}>
                <div className="flex items-center space-x-2 font-bold">
                  {bulkImportResult.failed > 0 ? (
                    <AlertCircle className="w-4 h-4 text-amber-600" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  )}
                  <span>Import Completed</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[12.5px]">
                  <div className="bg-white/80 p-1.5 rounded border border-current/20">
                    <span className="block text-slate-500">Imported</span>
                    <span className="font-bold text-emerald-700 text-sm">{bulkImportResult.imported}</span>
                  </div>
                  <div className="bg-white/80 p-1.5 rounded border border-current/20">
                    <span className="block text-slate-500">Updated</span>
                    <span className="font-bold text-blue-700 text-sm">{bulkImportResult.updated}</span>
                  </div>
                  <div className="bg-white/80 p-1.5 rounded border border-current/20">
                    <span className="block text-slate-500">Skipped</span>
                    <span className="font-bold text-slate-700 text-sm">{bulkImportResult.skipped}</span>
                  </div>
                  <div className="bg-white/80 p-1.5 rounded border border-current/20">
                    <span className="block text-slate-500">Failed</span>
                    <span className="font-bold text-red-700 text-sm">{bulkImportResult.failed}</span>
                  </div>
                </div>
                {bulkImportResult.errors?.length > 0 && (
                  <div className="mt-2 text-[12.5px] text-red-700 max-h-24 overflow-y-auto space-y-1">
                    <span className="font-semibold block">Row Errors:</span>
                    {bulkImportResult.errors.map((e: any, idx: number) => (
                      <div key={idx} className="bg-white/90 p-1 rounded border border-red-200">
                        Row {e.row} ({e.employeeId}): {e.error}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="flex justify-end space-x-2 pt-2 border-t border-clinicalBorder">
              <button
                type="button"
                onClick={() => setShowBulkImportModal(false)}
                className="px-4 py-2 bg-white hover:bg-slate-50 text-clinicalText-secondary hover:text-clinicalText-primary border border-clinicalBorder font-medium text-xs rounded-xl transition cursor-pointer"
              >
                {bulkImportResult ? 'Close' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={bulkImportLoading || bulkParsedRows.length === 0}
                onClick={handleExecuteBulkImport}
                className="group relative overflow-hidden px-5 py-2 bg-gradient-to-r from-[#5C1A22] via-[#6B1F29] to-[#7A2430] hover:from-[#431219] hover:via-[#5C1A22] hover:to-[#4F161C] disabled:opacity-50 active:scale-[0.99] text-white font-semibold text-xs rounded-xl shadow-button-red hover:shadow-lg transition-all duration-200 cursor-pointer"
              >
                <span className="absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/20 to-transparent pointer-events-none rounded-t-xl" />
                <span className="relative z-10 flex items-center space-x-1.5">
                  <Upload className="w-3.5 h-3.5" />
                  <span>{bulkImportLoading ? 'Importing...' : `Import ${bulkParsedRows.length} Accounts`}</span>
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
