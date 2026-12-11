'use client';

import SchemaDataViewer from '@/components/forms/SchemaDataViewer';
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useRole } from '@/hooks/useRole';
import type { MergedTitleBrowserEntry } from '@/lib/utils/pg-director-roster';
import { Icon } from '@iconify/react';
import { Loader2, Search, Filter, Download, Upload, FileSpreadsheet, Pencil, Trash2, X, AlertCircle } from 'lucide-react';
import { useToast } from '@/components/ui/Toast';
import { downloadXlsx } from '@/lib/utils/xlsx-export';
import { isRemovedDepartmentName } from '@/lib/config/departments';

const authorFont: React.CSSProperties = { fontFamily: "'Author', sans-serif" };
const poppinsFont: React.CSSProperties = { fontFamily: "'Poppins', sans-serif" };

interface Institute { id: string; name: string; }
interface Department { id: string; name: string; institute_id: string | null; }

const STATUS_LABELS: Record<string, string> = {
  not_registered: 'NOT REGISTERED',
  not_submitted: 'NOT SUBMITTED',
  submitted: 'SUBMITTED',
  guide_accepted: 'GUIDE ACCEPTED',
  hod_accepted: 'HOD ACCEPTED',
  finalized: 'FINALIZED',
  revision_requested: 'REVISION REQUESTED',
  guide_rejected: 'GUIDE REJECTED',
  hod_rejected: 'HOD REJECTED',
};

function statusBadgeClasses(status: string): string {
  switch (status) {
    case 'finalized':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'hod_accepted':
      return 'bg-blue-50 text-blue-700 border-blue-200';
    case 'submitted':
      return 'bg-amber-50 text-amber-700 border-amber-200';
    case 'not_registered':
      return 'bg-rose-50 text-rose-700 border-rose-200';
    case 'not_submitted':
      return 'bg-indigo-50 text-indigo-700 border-indigo-200';
    case 'guide_rejected':
    case 'hod_rejected':
      return 'bg-red-50 text-red-700 border-red-200';
    default:
      return 'bg-slate-50 text-slate-700 border-slate-200';
  }
}

export default function PgDirectorTitleBrowser() {
  const { profile } = useRole();
  const { success, error: showError, warning } = useToast();

  const [loading, setLoading] = useState(true);
  const [rosterReady, setRosterReady] = useState(true);
  const [entries, setEntries] = useState<MergedTitleBrowserEntry[]>([]);
  const [institutes, setInstitutes] = useState<Institute[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [instFilter, setInstFilter] = useState<string>('all');
  const [deptFilter, setDeptFilter] = useState<string>('all');

  // Submission review state
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [remarks, setRemarks] = useState<Record<string, string>>({});
  const [modalEntry, setModalEntry] = useState<MergedTitleBrowserEntry | null>(null);

  // Excel upload state
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadErrors, setUploadErrors] = useState<string[]>([]);

  // Edit student modal state
  const [editingEntry, setEditingEntry] = useState<MergedTitleBrowserEntry | null>(null);
  const [editEnrollment, setEditEnrollment] = useState('');
  const [editName, setEditName] = useState('');
  const [editInstId, setEditInstId] = useState('');
  const [editDeptId, setEditDeptId] = useState('');
  const [savingStudent, setSavingStudent] = useState(false);

  // Confirm delete modal state (individual or delete all)
  const [deleteTarget, setDeleteTarget] = useState<MergedTitleBrowserEntry | null>(null);
  const [deleteAllOpen, setDeleteAllOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const loadRoster = useCallback(async () => {
    const res = await fetch('/api/pg-director/students', { cache: 'no-store' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to load student entries.');
    return {
      entries: (data.entries as MergedTitleBrowserEntry[]) || [],
      institutes: (data.institutes as Institute[]) || [],
      departments: (data.departments as Department[]) || [],
      rosterReady: data.rosterReady !== false,
    };
  }, []);

  const refreshData = useCallback(async () => {
    try {
      const data = await loadRoster();
      setEntries(data.entries);
      setInstitutes(data.institutes);
      setDepartments(data.departments);
      setRosterReady(data.rosterReady);
    } catch (err: unknown) {
      console.warn('Error loading PG Director Title Browser:', err);
      showError(err instanceof Error ? err.message : 'Failed to load student records.', 'Error');
    } finally {
      setLoading(false);
    }
  }, [loadRoster, showError]);

  useEffect(() => {
    if (!profile) return;
    let active = true;
    loadRoster()
      .then((data) => {
        if (!active) return;
        setEntries(data.entries);
        setInstitutes(data.institutes);
        setDepartments(data.departments);
        setRosterReady(data.rosterReady);
      })
      .catch((err) => {
        console.warn('Error loading PG Director Title Browser:', err);
        if (active) showError(err instanceof Error ? err.message : 'Failed to load student records.', 'Error');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [profile, loadRoster, showError]);

  const filteredDepartments = useMemo(() => {
    if (instFilter === 'all') return [];
    return departments.filter((d) => d.institute_id === instFilter && !isRemovedDepartmentName(d.name));
  }, [departments, instFilter]);

  const editModalDepartments = useMemo(() => {
    if (!editInstId) return [];
    return departments.filter((d) => d.institute_id === editInstId && !isRemovedDepartmentName(d.name));
  }, [departments, editInstId]);

  const handleInstituteChange = (instId: string) => {
    setInstFilter(instId);
    setDeptFilter('all');
  };

  const handleDownloadTemplate = () => {
    window.location.assign('/api/pg-director/students/export?template=1');
  };

  const handleDownloadPreFilledSheet = () => {
    window.location.assign('/api/pg-director/students/export');
  };

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploading(true);
    setUploadErrors([]);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetch('/api/pg-director/students/upload', {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) {
        if (Array.isArray(data.errors) && data.errors.length > 0) {
          setUploadErrors(data.errors);
        }
        throw new Error(data.error || 'Upload failed.');
      }
      success(
        `Processed ${data.totalRows} student row(s): ${data.createdCount} added, ${data.updatedCount} updated.`,
        'Excel Uploaded'
      );
      await refreshData();
    } catch (err: unknown) {
      showError(err instanceof Error ? err.message : 'Failed to upload Excel sheet.', 'Upload Error');
    } finally {
      setUploading(false);
    }
  };

  const openEditModal = (entry: MergedTitleBrowserEntry) => {
    setEditingEntry(entry);
    setEditEnrollment(entry.enrollmentNumber);
    setEditName(entry.studentName);
    setEditInstId(entry.instituteId || '');
    setEditDeptId(entry.departmentId || '');
  };

  const handleSaveStudentEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEntry) return;
    setSavingStudent(true);
    try {
      const res = await fetch('/api/pg-director/students', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rosterId: editingEntry.rosterId,
          profileId: editingEntry.profileId,
          enrollmentNumber: editEnrollment.trim(),
          fullName: editName.trim(),
          instituteId: editInstId,
          departmentId: editDeptId,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update student record.');
      setEditingEntry(null);
      success('Student record updated successfully.', 'Saved');
      await refreshData();
    } catch (err: unknown) {
      showError(err instanceof Error ? err.message : 'Failed to update student record.', 'Error');
    } finally {
      setSavingStudent(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await fetch('/api/pg-director/students', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rosterId: deleteTarget.rosterId,
          profileId: deleteTarget.profileId,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to delete student.');
      setDeleteTarget(null);
      success('Student entry deleted.', 'Deleted');
      await refreshData();
    } catch (err: unknown) {
      showError(err instanceof Error ? err.message : 'Failed to delete student.', 'Error');
    } finally {
      setDeleting(false);
    }
  };

  const handleConfirmDeleteAll = async () => {
    setDeleting(true);
    try {
      const res = await fetch('/api/pg-director/students', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deleteAll: true }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to delete all entries.');
      setDeleteAllOpen(false);
      success('All Title Browser student entries have been deleted.', 'All Entries Deleted');
      await refreshData();
    } catch (err: unknown) {
      showError(err instanceof Error ? err.message : 'Failed to delete all entries.', 'Error');
    } finally {
      setDeleting(false);
    }
  };

  const handleToggleEditUnlock = async (submissionId: string, currentValue: boolean) => {
    if (!profile) return;
    try {
      const res = await fetch('/api/dean/titles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'toggle_edit_unlock', unlocked: !currentValue, submissionId, userId: profile.id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update edit access.');
      success(data.message || 'Edit access updated.', 'Access Changed');
      await refreshData();
    } catch (err: unknown) {
      showError(err instanceof Error ? err.message : 'Failed to update edit access.', 'Error');
    }
  };

  const handleSendBack = async (submissionId: string) => {
    if (!profile) return;
    if (!remarks[submissionId]?.trim()) {
      warning('Please provide remarks.', 'Warning');
      return;
    }
    setActionLoading(submissionId);
    try {
      const res = await fetch('/api/dean/titles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'send_back', submissionId, userId: profile.id, remarks: remarks[submissionId]?.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to send back.');
      setModalEntry(null);
      success('Title sent back for revisions.', 'Success');
      await refreshData();
    } catch (err: unknown) {
      showError(err instanceof Error ? err.message : 'Failed to send back.', 'Error');
    } finally {
      setActionLoading(null);
    }
  };

  const handleFinalize = async (submissionId: string) => {
    setActionLoading(submissionId);
    try {
      const res = await fetch('/api/finalize-submission', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ submissionId, userId: profile?.id }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({ error: 'Failed to finalize' }));
        throw new Error(errData.error || 'Failed to finalize');
      }
      setModalEntry(null);
      success('Submission finalized successfully!', 'Success');
      await refreshData();
    } catch (err: unknown) {
      showError(err instanceof Error ? err.message : 'Failed to finalize.', 'Error');
    } finally {
      setActionLoading(null);
    }
  };

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return entries.filter((entry) => {
      const matchesSearch =
        !q ||
        entry.title.toLowerCase().includes(q) ||
        entry.studentName.toLowerCase().includes(q) ||
        entry.enrollmentNumber.toLowerCase().includes(q) ||
        entry.email.toLowerCase().includes(q) ||
        entry.guideName.toLowerCase().includes(q);

      const matchesStatus = statusFilter === 'all' || entry.recordStatus === statusFilter;
      const matchesInst = instFilter === 'all' || entry.instituteId === instFilter;
      const matchesDept = deptFilter === 'all' || entry.departmentId === deptFilter;

      return matchesSearch && matchesStatus && matchesInst && matchesDept;
    });
  }, [entries, searchQuery, statusFilter, instFilter, deptFilter]);

  const handleExportTitleBrowser = () => {
    if (entries.length === 0) {
      warning('No entries available to export.', 'Nothing to Export');
      return;
    }

    downloadXlsx({
      filename: `title-browser-entries-${new Date().toISOString().slice(0, 10)}.xlsx`,
      sheetName: 'Title Browser',
      headers: ['Title', 'Student Name', 'ID', 'Guide', 'Status'],
      rows: entries.map((entry) => [
        entry.title || '',
        entry.studentName || '',
        entry.enrollmentNumber || '',
        entry.guideName || '',
        STATUS_LABELS[entry.recordStatus] || entry.recordStatus.replace(/_/g, ' ').toUpperCase(),
      ]),
    });

    success(`Exported ${entries.length} entries to Excel.`, 'Export Complete');
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[50vh]">
        <Loader2 className="w-10 h-10 text-[#4361EE] animate-spin" />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight" style={authorFont}>
            Title Browser
          </h1>
          <p className="text-sm text-slate-500 mt-1" style={authorFont}>
            Manage the authorized student roster, track registration &amp; title statuses, and review submitted titles.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx"
            className="hidden"
            onChange={handleUploadFile}
          />
          <button
            type="button"
            onClick={handleDownloadTemplate}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-white border border-slate-200 text-slate-700 text-xs font-bold rounded-xl hover:bg-slate-50 transition-all"
            style={authorFont}
          >
            <FileSpreadsheet className="w-4 h-4 text-[#4361EE]" />
            Download Template
          </button>

          <button
            type="button"
            onClick={handleDownloadPreFilledSheet}
            disabled={!rosterReady}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-white border border-slate-200 text-slate-700 text-xs font-bold rounded-xl hover:bg-slate-50 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            style={authorFont}
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
            Download Student Sheet
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading || !rosterReady}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-600 text-white text-xs font-bold rounded-xl hover:bg-emerald-700 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            style={authorFont}
          >
            {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
            {uploading ? 'Uploading...' : 'Upload Excel'}
          </button>

          <button
            type="button"
            onClick={handleExportTitleBrowser}
            disabled={entries.length === 0}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[#4361EE] text-white text-xs font-bold rounded-xl hover:bg-[#3651D4] transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            style={authorFont}
          >
            <Download className="w-4 h-4" />
            Export Excel
          </button>

          <button
            type="button"
            onClick={() => setDeleteAllOpen(true)}
            disabled={entries.length === 0}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-red-600 text-white text-xs font-bold rounded-xl hover:bg-red-700 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            style={authorFont}
          >
            <Trash2 className="w-4 h-4" />
            Delete All
          </button>
        </div>
      </div>

      {!rosterReady && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-amber-600 flex-shrink-0 mt-0.5" />
          <div className="text-xs text-amber-900 space-y-1" style={authorFont}>
            <p className="font-bold">Database migration required for Student Roster</p>
            <p>
              The <code>public.student_roster</code> table has not been created in Supabase yet. Run{' '}
              <code>supabase/migrations/20261210120000_student_roster_and_institute_guide_scope.sql</code> in your Supabase SQL Editor, then refresh this page to enable Excel upload/download and student roster management.
            </p>
          </div>
        </div>
      )}

      {uploadErrors.length > 0 && (
        <div className="bg-red-50 border border-red-200 rounded-2xl p-4 space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-red-800 text-xs font-bold" style={authorFont}>
              <AlertCircle className="w-4 h-4" />
              <span>Excel Upload Validation Errors ({uploadErrors.length})</span>
            </div>
            <button
              type="button"
              onClick={() => setUploadErrors([])}
              className="text-red-500 hover:text-red-700"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <ul className="list-disc pl-5 text-xs text-red-700 space-y-1 max-h-40 overflow-y-auto" style={authorFont}>
            {uploadErrors.map((errMsg, idx) => (
              <li key={idx}>{errMsg}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Stats overview */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <div className="bg-[#4361EE] rounded-2xl p-5 text-white">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-widest text-white/70" style={poppinsFont}>Total Students</p>
              <p className="text-3xl font-black mt-1" style={authorFont}>{entries.length}</p>
            </div>
            <div className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center">
              <Icon icon="solar:users-group-rounded-bold-duotone" className="w-5 h-5 text-white/80" />
            </div>
          </div>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200">
          <p className="text-[10px] font-black uppercase tracking-widest text-slate-500" style={poppinsFont}>Not Registered</p>
          <p className="text-3xl font-black text-rose-600 mt-1" style={authorFont}>
            {entries.filter((e) => e.recordStatus === 'not_registered').length}
          </p>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200">
          <p className="text-[10px] font-black uppercase tracking-widest text-slate-500" style={poppinsFont}>Pending Final Review</p>
          <p className="text-3xl font-black text-amber-600 mt-1" style={authorFont}>
            {entries.filter((e) => e.recordStatus === 'hod_accepted').length}
          </p>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200">
          <p className="text-[10px] font-black uppercase tracking-widest text-slate-500" style={poppinsFont}>Finalized</p>
          <p className="text-3xl font-black text-emerald-600 mt-1" style={authorFont}>
            {entries.filter((e) => e.recordStatus === 'finalized').length}
          </p>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-col lg:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by title, student name, enrollment, guide..."
            className="w-full pl-10 pr-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#4361EE]/30 focus:border-[#4361EE] transition-all"
            style={authorFont}
          />
        </div>

        <div className="flex flex-wrap gap-2">
          <div className="relative">
            <Filter className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
            <select
              value={instFilter}
              onChange={(e) => handleInstituteChange(e.target.value)}
              className="pl-10 pr-8 py-2.5 bg-white border border-slate-200 rounded-xl text-sm appearance-none cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#4361EE]/30 focus:border-[#4361EE]"
              style={authorFont}
            >
              <option value="all">All Institutes</option>
              {institutes.map((inst) => (
                <option key={inst.id} value={inst.id}>{inst.name}</option>
              ))}
            </select>
          </div>

          <div className="relative">
            <Filter className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
            <select
              value={deptFilter}
              onChange={(e) => setDeptFilter(e.target.value)}
              disabled={instFilter === 'all'}
              className="pl-10 pr-8 py-2.5 bg-white border border-slate-200 rounded-xl text-sm appearance-none cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#4361EE]/30 focus:border-[#4361EE] disabled:opacity-50 disabled:cursor-not-allowed disabled:bg-slate-50 transition-all"
              style={authorFont}
            >
              <option value="all">
                {instFilter === 'all'
                  ? '← Select Institute first'
                  : filteredDepartments.length === 0
                    ? 'No departments in this institute'
                    : 'All Departments'}
              </option>
              {filteredDepartments.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </select>
          </div>

          <div className="relative">
            <Filter className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="pl-10 pr-8 py-2.5 bg-white border border-slate-200 rounded-xl text-sm appearance-none cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#4361EE]/30 focus:border-[#4361EE]"
              style={authorFont}
            >
              <option value="all">All Statuses</option>
              <option value="not_registered">Not Registered</option>
              <option value="not_submitted">Registered (Title Not Submitted)</option>
              <option value="submitted">Submitted (Pending Guide)</option>
              <option value="guide_accepted">Guide Accepted (Pending HOD)</option>
              <option value="hod_accepted">HOD Accepted (Pending Final Review)</option>
              <option value="finalized">Finalized</option>
              <option value="revision_requested">Revision Requested</option>
              <option value="guide_rejected">Guide Rejected</option>
              <option value="hod_rejected">HOD Rejected</option>
            </select>
          </div>
        </div>
      </div>

      {/* Entries List */}
      {filtered.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center">
          <Icon icon="solar:document-bold-duotone" className="w-10 h-10 text-slate-300 mx-auto mb-3" />
          <p className="text-sm font-bold text-slate-900" style={authorFont}>No student records match your filters</p>
          <p className="text-xs text-slate-400 mt-1" style={authorFont}>
            Upload an Excel roster or adjust your search query, institute, department, or status filters.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((entry) => (
            <div key={entry.key} className="bg-white rounded-2xl border border-slate-200 p-5 hover:border-slate-300 transition-all flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
              <div className="min-w-0 flex-1">
                {entry.title ? (
                  <h3 className="text-sm font-extrabold text-slate-900 leading-snug" style={authorFont}>
                    {entry.title}
                  </h3>
                ) : (
                  <h3 className="text-sm font-bold text-slate-400 italic leading-snug" style={authorFont}>
                    {entry.registered ? 'Title not submitted yet' : 'Student has not logged in yet'}
                  </h3>
                )}

                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-1.5" style={poppinsFont}>
                  <span><strong>{entry.studentName}</strong></span>
                  {entry.enrollmentNumber && <span>• ID: {entry.enrollmentNumber}</span>}
                  {entry.instituteName && <span>• {entry.instituteName}</span>}
                  {entry.departmentName && <span>• {entry.departmentName}</span>}
                  {entry.guideName && <span>• Guide: {entry.guideName}</span>}
                </div>
              </div>

              <div className="flex items-center gap-2 flex-shrink-0">
                <button
                  type="button"
                  onClick={() => openEditModal(entry)}
                  className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors"
                  title="Edit Student Record"
                >
                  <Pencil className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => setDeleteTarget(entry)}
                  className="p-2 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                  title="Delete Student Entry"
                >
                  <Trash2 className="w-4 h-4" />
                </button>

                {entry.submission && (
                  <>
                    <button
                      type="button"
                      onClick={() => handleToggleEditUnlock(entry.submission!.id, entry.editUnlocked)}
                      className={`p-2 rounded-lg transition-colors ${
                        entry.editUnlocked ? 'text-amber-600 bg-amber-50' : 'text-slate-400 hover:text-slate-600 hover:bg-slate-100'
                      }`}
                      title={entry.editUnlocked ? 'Lock Title Edit Access' : 'Unlock Title Edit Access for Student'}
                    >
                      <Icon icon={entry.editUnlocked ? 'solar:lock-keyhole-minimalistic-unlocked-bold' : 'solar:lock-keyhole-minimalistic-bold'} className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => setModalEntry(entry)}
                      className="p-2 text-[#4361EE] hover:bg-[#4361EE]/10 rounded-lg transition-colors"
                      title="View Submission Details"
                    >
                      <Icon icon="solar:eye-bold" className="w-4 h-4" />
                    </button>
                  </>
                )}

                <span className={`px-3 py-1 rounded-full text-[10px] font-bold border ${statusBadgeClasses(entry.recordStatus)}`} style={poppinsFont}>
                  {STATUS_LABELS[entry.recordStatus] || entry.recordStatus.replace(/_/g, ' ').toUpperCase()}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Submission Detail Modal */}
      {modalEntry?.submission && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-200" onClick={() => setModalEntry(null)}>
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-2xl max-h-[85vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="sticky top-0 bg-white border-b border-slate-100 px-6 py-4 flex items-center justify-between rounded-t-3xl z-10">
              <h2 className="text-lg font-black text-slate-900" style={authorFont}>Submission Details</h2>
              <button onClick={() => setModalEntry(null)} className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-400 hover:text-red-500 hover:bg-red-50 transition-all">
                <Icon icon="solar:close-circle-bold-duotone" className="w-5 h-5" />
              </button>
            </div>
            <div className="px-6 py-5 space-y-4">
              <div className="bg-slate-50 p-4 rounded-xl">
                <p className="text-[10px] font-bold text-slate-400 uppercase" style={poppinsFont}>Title</p>
                <p className="text-base font-bold text-slate-900 mt-1" style={authorFont}>{modalEntry.submission.title}</p>
              </div>

              {typeof modalEntry.submission.criteria_details?.department === 'string' && (
                <SchemaDataViewer department={modalEntry.submission.criteria_details.department} data={modalEntry.submission.criteria_details} />
              )}

              {modalEntry.submission.status === 'hod_accepted' && (
                <div className="pt-4 border-t border-slate-100 space-y-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1" style={authorFont}>
                      Revision Remarks <span className="font-normal text-slate-400">(required when requesting revision)</span>
                    </label>
                    <textarea
                      rows={2}
                      value={remarks[modalEntry.submission.id] || ''}
                      onChange={(e) => setRemarks((prev) => ({ ...prev, [modalEntry.submission!.id]: e.target.value }))}
                      placeholder="Explain what needs to be revised..."
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#4361EE]/30 focus:border-[#4361EE] resize-none"
                      style={authorFont}
                    />
                  </div>
                  <div className="flex items-center justify-end gap-3">
                    <button
                      type="button"
                      onClick={() => handleSendBack(modalEntry.submission!.id)}
                      disabled={actionLoading === modalEntry.submission.id}
                      className="px-4 py-2 bg-amber-500 text-white text-xs font-bold rounded-xl hover:bg-amber-600 transition-all disabled:opacity-50"
                      style={authorFont}
                    >
                      Request Revision
                    </button>
                    <button
                      type="button"
                      onClick={() => handleFinalize(modalEntry.submission!.id)}
                      disabled={actionLoading === modalEntry.submission.id}
                      className="px-4 py-2 bg-emerald-600 text-white text-xs font-bold rounded-xl hover:bg-emerald-700 transition-all disabled:opacity-50"
                      style={authorFont}
                    >
                      {actionLoading === modalEntry.submission.id ? 'Finalizing...' : 'Finalize Title'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Edit Student Record Modal */}
      {editingEntry && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" onClick={() => setEditingEntry(null)}>
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-lg" onClick={(e) => e.stopPropagation()}>
            <div className="border-b border-slate-100 px-6 py-4 flex items-center justify-between">
              <h2 className="text-lg font-black text-slate-900" style={authorFont}>Edit Student Record</h2>
              <button type="button" onClick={() => setEditingEntry(null)} className="w-8 h-8 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveStudentEdit} className="px-6 py-5 space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1" style={authorFont}>Enrollment Number</label>
                <input
                  type="text"
                  value={editEnrollment}
                  onChange={(e) => setEditEnrollment(e.target.value)}
                  required
                  className="w-full px-3 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#4361EE]/30 focus:border-[#4361EE]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1" style={authorFont}>Student Name</label>
                <input
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  required
                  className="w-full px-3 py-2.5 bg-white border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[#4361EE]/30 focus:border-[#4361EE]"
                  style={authorFont}
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1" style={authorFont}>Institute</label>
                <select
                  value={editInstId}
                  onChange={(e) => {
                    setEditInstId(e.target.value);
                    setEditDeptId('');
                  }}
                  required
                  className="w-full px-3 py-2.5 bg-white border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[#4361EE]/30 focus:border-[#4361EE]"
                  style={authorFont}
                >
                  <option value="">Select Institute</option>
                  {institutes.map((inst) => (
                    <option key={inst.id} value={inst.id}>{inst.name}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1" style={authorFont}>Department</label>
                <select
                  value={editDeptId}
                  onChange={(e) => setEditDeptId(e.target.value)}
                  disabled={!editInstId}
                  required
                  className="w-full px-3 py-2.5 bg-white border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[#4361EE]/30 focus:border-[#4361EE] disabled:bg-slate-50"
                  style={authorFont}
                >
                  <option value="">{editInstId ? 'Select Department' : 'Select Institute first'}</option>
                  {editModalDepartments.map((dept) => (
                    <option key={dept.id} value={dept.id}>{dept.name}</option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingEntry(null)}
                  className="px-4 py-2 bg-slate-100 text-slate-700 text-xs font-bold rounded-xl hover:bg-slate-200"
                  style={authorFont}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingStudent}
                  className="px-4 py-2 bg-[#4361EE] text-white text-xs font-bold rounded-xl hover:bg-[#3651D4] disabled:opacity-50"
                  style={authorFont}
                >
                  {savingStudent ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirm Delete Individual Student Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" onClick={() => setDeleteTarget(null)}>
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-md p-6 space-y-4" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-lg font-black text-slate-900" style={authorFont}>Confirm Delete</h2>
            <p className="text-sm text-slate-600" style={authorFont}>
              Delete <strong>{deleteTarget.studentName}</strong> ({deleteTarget.enrollmentNumber})?
              {deleteTarget.submission
                ? ' This will permanently remove the student account, their roster entry, and their submitted title.'
                : deleteTarget.registered
                  ? ' This will permanently remove the student account and their roster entry.'
                  : ' This will remove them from the student roster.'}
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                disabled={deleting}
                className="px-4 py-2 bg-slate-100 text-slate-700 text-xs font-bold rounded-xl hover:bg-slate-200"
                style={authorFont}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={deleting}
                className="px-4 py-2 bg-red-600 text-white text-xs font-bold rounded-xl hover:bg-red-700 disabled:opacity-50"
                style={authorFont}
              >
                {deleting ? 'Deleting...' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Delete All Modal */}
      {deleteAllOpen && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" onClick={() => setDeleteAllOpen(false)}>
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-md p-6 space-y-4" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-lg font-black text-red-700" style={authorFont}>Confirm Delete All</h2>
            <p className="text-sm text-slate-600" style={authorFont}>
              Are you sure you want to permanently delete all <strong>{entries.length}</strong> student records, student login accounts, and their submitted titles from Title Browser? Staff accounts will not be affected.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteAllOpen(false)}
                disabled={deleting}
                className="px-4 py-2 bg-slate-100 text-slate-700 text-xs font-bold rounded-xl hover:bg-slate-200"
                style={authorFont}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteAll}
                disabled={deleting}
                className="px-4 py-2 bg-red-600 text-white text-xs font-bold rounded-xl hover:bg-red-700 disabled:opacity-50"
                style={authorFont}
              >
                {deleting ? 'Deleting All...' : 'Confirm Delete All'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
