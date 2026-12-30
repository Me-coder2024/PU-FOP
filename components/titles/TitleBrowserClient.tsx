'use client';

import SchemaDataViewer from '@/components/forms/SchemaDataViewer';
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useRole } from '@/hooks/useRole';
import { createClient } from '@/lib/supabase/client';
import type { SubmissionRow } from '@/lib/supabase/types';
import { Icon } from '@iconify/react';
import { Loader2, Search, Filter, Download } from 'lucide-react';
import { useToast } from '@/components/ui/Toast';
import { downloadXlsx } from '@/lib/utils/xlsx-export';

const authorFont: React.CSSProperties = { fontFamily: "'Author', sans-serif" };
const poppinsFont: React.CSSProperties = { fontFamily: "'Poppins', sans-serif" };

interface SubmissionWithDetails extends SubmissionRow {
  student?: {
    full_name: string | null;
    email: string | null;
    university_id: string | null;
    institute_id: string | null;
    department_id: string | null;
  };
  guide?: { full_name: string | null; email?: string | null };
}

interface Institute { id: string; name: string; }
interface Department { id: string; name: string; institute_id: string; }

export default function TitleBrowserClient() {
  const { profile } = useRole();
  const supabase = useMemo(() => createClient(), []);
  const { success, error: showError, warning } = useToast();

  const [loading, setLoading] = useState(true);
  const [submissions, setSubmissions] = useState<SubmissionWithDetails[]>([]);
  const [institutes, setInstitutes] = useState<Institute[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [instFilter, setInstFilter] = useState<string>('all');
  const [deptFilter, setDeptFilter] = useState<string>('all');

  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [remarks, setRemarks] = useState<Record<string, string>>({});

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [saving, setSaving] = useState(false);

  const [modalSub, setModalSub] = useState<SubmissionWithDetails | null>(null);

  const canEditTitle = profile?.role === 'dean' || profile?.role === 'super_admin';

  const loadData = useCallback(async () => {
    const [{ data: subsData, error: subsErr }, { data: instData }, { data: deptData }] = await Promise.all([
      supabase
        .from('submissions')
        .select(`
          *,
          student:profiles!submissions_student_id_fkey(full_name, email, university_id, institute_id, department_id),
          guide:profiles!submissions_guide_id_fkey(full_name, email)
        `)
        .order('created_at', { ascending: false }),
      supabase
        .from('institutes')
        .select('id, name')
        .order('name', { ascending: true }),
      supabase
        .from('departments')
        .select('id, name, institute_id')
        .order('name', { ascending: true }),
    ]);

    if (subsErr) throw subsErr;
    return {
      subs: (subsData as SubmissionWithDetails[]) || [],
      insts: (instData as Institute[]) || [],
      depts: (deptData as Department[]) || [],
    };
  }, [supabase]);

  const fetchData = useCallback(async () => {
    if (!profile) return;
    try {
      const result = await loadData();
      setSubmissions(result.subs);
      setInstitutes(result.insts);
      setDepartments(result.depts);
    } catch (err) {
      console.error('Error fetching title browser data:', err);
    } finally {
      setLoading(false);
    }
  }, [profile, loadData]);

  useEffect(() => {
    if (!profile) return;
    let active = true;
    loadData()
      .then((result) => {
        if (!active) return;
        setSubmissions(result.subs);
        setInstitutes(result.insts);
        setDepartments(result.depts);
      })
      .catch((err) => {
        console.error('Error fetching title browser data:', err);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [profile, loadData]);

  const filteredDepartments = useMemo(() => {
    if (instFilter === 'all') return [];
    return departments.filter((d) => d.institute_id === instFilter);
  }, [departments, instFilter]);

  const handleInstituteChange = (instId: string) => {
    setInstFilter(instId);
    setDeptFilter('all');
  };

  const handleEditTitle = async (submissionId: string) => {
    if (!editTitle.trim() || !profile) return;
    setSaving(true);
    try {
      const res = await fetch('/api/dean/titles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'edit_title', submissionId, userId: profile.id, newTitle: editTitle.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save title.');
      setEditingId(null);
      success('Title saved successfully!', 'Success');
      await fetchData();
    } catch (err: unknown) {
      console.error('Error saving title', err);
      showError(err instanceof Error ? err.message : 'Failed to save title.', 'Error');
    } finally {
      setSaving(false);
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
      await fetchData();
    } catch (err: unknown) {
      console.error('Error toggling edit unlock', err);
      showError(err instanceof Error ? err.message : 'Failed to update edit access.', 'Error');
    }
  };

  const handleSendBack = async (submissionId: string) => {
    if (!profile) return;
    if (!remarks[submissionId]?.trim()) { warning('Please provide remarks.', 'Warning'); return; }
    setActionLoading(submissionId);
    try {
      const res = await fetch('/api/dean/titles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'send_back', submissionId, userId: profile.id, remarks: remarks[submissionId]?.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to send back.');
      setModalSub(null);
      success('Title sent back for revisions.', 'Success');
      await fetchData();
    } catch (err: unknown) {
      console.error('Error sending back', err);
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

      setModalSub(null);
      success('Submission finalized successfully!', 'Success');
      await fetchData();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to finalize.';
      showError(msg, 'Error');
    } finally {
      setActionLoading(null);
    }
  };

  const filtered = useMemo(() => {
    return submissions.filter((s) => {
      const matchesSearch = !searchQuery.trim()
        || s.title.toLowerCase().includes(searchQuery.toLowerCase())
        || s.student?.full_name?.toLowerCase().includes(searchQuery.toLowerCase())
        || s.student?.email?.toLowerCase().includes(searchQuery.toLowerCase())
        || s.student?.university_id?.toLowerCase().includes(searchQuery.toLowerCase());

      const matchesStatus = statusFilter === 'all' || s.status === statusFilter;
      const matchesInst = instFilter === 'all' || s.student?.institute_id === instFilter;
      const matchesDept = deptFilter === 'all' || s.student?.department_id === deptFilter;

      return matchesSearch && matchesStatus && matchesInst && matchesDept;
    });
  }, [submissions, searchQuery, statusFilter, instFilter, deptFilter]);

  const handleExportExcel = () => {
    if (submissions.length === 0) {
      warning('No entries available to export.', 'Nothing to Export');
      return;
    }

    downloadXlsx({
      filename: `title-browser-entries-${new Date().toISOString().slice(0, 10)}.xlsx`,
      sheetName: 'Title Browser',
      headers: ['Title', 'Student Name', 'ID', 'Guide'],
      rows: submissions.map((sub) => [
        sub.title || '',
        sub.student?.full_name || '',
        sub.student?.university_id || '',
        sub.guide?.full_name || '',
      ]),
    });

    success(`Exported ${submissions.length} entries to Excel.`, 'Export Complete');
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
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight" style={authorFont}>
            Title Browser
          </h1>
          <p className="text-sm text-slate-500 mt-1" style={authorFont}>
            Browse, review, filter, and finalize submitted dissertation titles across institutes and departments.
          </p>
        </div>

        <button
          type="button"
          onClick={handleExportExcel}
          disabled={submissions.length === 0}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[#4361EE] text-white text-xs font-bold rounded-xl hover:bg-[#3651D4] transition-all disabled:opacity-50 disabled:cursor-not-allowed self-start sm:self-auto flex-shrink-0"
          style={authorFont}
        >
          <Download className="w-4 h-4" />
          Export Excel
        </button>
      </div>

      {/* Stats overview */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <div className="bg-[#4361EE] rounded-2xl p-5 text-white">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-widest text-white/70" style={poppinsFont}>Total Submissions</p>
              <p className="text-3xl font-black mt-1" style={authorFont}>{submissions.length}</p>
            </div>
            <div className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center">
              <Icon icon="solar:document-bold-duotone" className="w-5 h-5 text-white/80" />
            </div>
          </div>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200">
          <p className="text-[10px] font-black uppercase tracking-widest text-slate-500" style={poppinsFont}>
            {profile?.role === 'pg_director' ? 'Pending Final Review' : 'Pending Dean Review'}
          </p>
          <p className="text-3xl font-black text-amber-600 mt-1" style={authorFont}>
            {submissions.filter(s => s.status === 'hod_accepted').length}
          </p>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200">
          <p className="text-[10px] font-black uppercase tracking-widest text-slate-500" style={poppinsFont}>Finalized</p>
          <p className="text-3xl font-black text-emerald-600 mt-1" style={authorFont}>
            {submissions.filter(s => s.status === 'finalized').length}
          </p>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200">
          <p className="text-[10px] font-black uppercase tracking-widest text-slate-500" style={poppinsFont}>Edit Granted</p>
          <p className="text-3xl font-black text-indigo-600 mt-1" style={authorFont}>
            {submissions.filter(s => s.edit_unlocked).length}
          </p>
        </div>
      </div>

      {/* Filter Bar with Institute and Institute Departments */}
      <div className="flex flex-col lg:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by title, student name, enrollment..."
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

      {/* Submissions List */}
      {filtered.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center">
          <Icon icon="solar:document-bold-duotone" className="w-10 h-10 text-slate-300 mx-auto mb-3" />
          <p className="text-sm font-bold text-slate-900" style={authorFont}>No submitted titles match your filters</p>
          <p className="text-xs text-slate-400 mt-1" style={authorFont}>Try adjusting your search query, institute, or department filters.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((sub, idx) => (
            <div key={sub.id} className="bg-white rounded-2xl border border-slate-200 p-5 hover:border-slate-300 transition-all flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
              <div className="flex items-start gap-3.5 min-w-0 flex-1">
                <span
                  className="min-w-[1.75rem] h-7 px-1.5 rounded-lg bg-slate-100 text-slate-600 text-xs font-bold flex items-center justify-center flex-shrink-0 mt-0.5 tabular-nums"
                  style={poppinsFont}
                >
                  {idx + 1}
                </span>
                <div className="min-w-0 flex-1">
                {editingId === sub.id ? (
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      className="flex-1 px-3 py-1.5 border border-slate-300 rounded-lg text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#4361EE]"
                      style={authorFont}
                    />
                    <button
                      onClick={() => handleEditTitle(sub.id)}
                      disabled={saving}
                      className="px-3 py-1.5 bg-emerald-600 text-white text-xs font-bold rounded-lg hover:bg-emerald-700"
                      style={authorFont}
                    >
                      {saving ? 'Saving...' : 'Save'}
                    </button>
                    <button
                      onClick={() => setEditingId(null)}
                      className="px-3 py-1.5 bg-slate-100 text-slate-600 text-xs font-bold rounded-lg hover:bg-slate-200"
                      style={authorFont}
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <h3 className="text-sm font-extrabold text-slate-900 leading-snug" style={authorFont}>
                    {sub.title}
                  </h3>
                )}

                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-1.5" style={poppinsFont}>
                  <span><strong>{sub.student?.full_name || 'Student'}</strong></span>
                  {sub.student?.university_id && <span>• ID: {sub.student.university_id}</span>}
                  {sub.guide?.full_name && <span>• Guide: {sub.guide.full_name}</span>}
                  {sub.created_at && (
                    <span className="text-slate-400">
                      • {new Date(sub.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                    </span>
                  )}
                </div>
                </div>
              </div>

              <div className="flex items-center gap-2 flex-shrink-0">
                {canEditTitle && (
                  <button
                    onClick={() => { setEditingId(sub.id); setEditTitle(sub.title); }}
                    className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
                    title="Edit Title"
                  >
                    <Icon icon="solar:pen-bold" className="w-4 h-4" />
                  </button>
                )}

                <button
                  onClick={() => handleToggleEditUnlock(sub.id, sub.edit_unlocked)}
                  className={`p-2 rounded-lg transition-colors ${
                    sub.edit_unlocked ? 'text-amber-600 bg-amber-50' : 'text-slate-400 hover:text-slate-600 hover:bg-slate-100'
                  }`}
                  title={sub.edit_unlocked ? 'Lock Title Edit Access' : 'Unlock Title Edit Access for Student'}
                >
                  <Icon icon={sub.edit_unlocked ? 'solar:lock-keyhole-minimalistic-unlocked-bold' : 'solar:lock-keyhole-minimalistic-bold'} className="w-4 h-4" />
                </button>

                <button
                  onClick={() => setModalSub(sub)}
                  className="p-2 text-[#4361EE] hover:bg-[#4361EE]/10 rounded-lg transition-colors"
                  title="View Details"
                >
                  <Icon icon="solar:eye-bold" className="w-4 h-4" />
                </button>

                <span className={`px-3 py-1 rounded-full text-[10px] font-bold border ${
                  sub.status === 'finalized'
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : sub.status === 'hod_accepted'
                    ? 'bg-blue-50 text-blue-700 border-blue-200'
                    : sub.status === 'submitted'
                    ? 'bg-amber-50 text-amber-700 border-amber-200'
                    : 'bg-slate-50 text-slate-700 border-slate-200'
                }`} style={poppinsFont}>
                  {sub.status.replace('_', ' ').toUpperCase()}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Detail Modal */}
      {modalSub && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-200" onClick={() => setModalSub(null)}>
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-2xl max-h-[85vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="sticky top-0 bg-white border-b border-slate-100 px-6 py-4 flex items-center justify-between rounded-t-3xl z-10">
              <h2 className="text-lg font-black text-slate-900" style={authorFont}>Submission Details</h2>
              <button onClick={() => setModalSub(null)} className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-400 hover:text-red-500 hover:bg-red-50 transition-all">
                <Icon icon="solar:close-circle-bold-duotone" className="w-5 h-5" />
              </button>
            </div>
            <div className="px-6 py-5 space-y-4">
              <div className="bg-slate-50 p-4 rounded-xl">
                <p className="text-[10px] font-bold text-slate-400 uppercase" style={poppinsFont}>Title</p>
                <p className="text-base font-bold text-slate-900 mt-1" style={authorFont}>{modalSub.title}</p>
              </div>

              {typeof modalSub.criteria_details?.department === 'string' && <SchemaDataViewer department={modalSub.criteria_details.department} data={modalSub.criteria_details} />}
              {modalSub.status === 'hod_accepted' && (
                <div className="pt-4 border-t border-slate-100 space-y-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1" style={authorFont}>
                      Revision Remarks <span className="font-normal text-slate-400">(required when requesting revision)</span>
                    </label>
                    <textarea
                      rows={2}
                      value={remarks[modalSub.id] || ''}
                      onChange={(e) => setRemarks((prev) => ({ ...prev, [modalSub.id]: e.target.value }))}
                      placeholder="Explain what needs to be revised..."
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#4361EE]/30 focus:border-[#4361EE] resize-none"
                      style={authorFont}
                    />
                  </div>
                  <div className="flex items-center justify-end gap-3">
                    <button
                      onClick={() => handleSendBack(modalSub.id)}
                      disabled={actionLoading === modalSub.id}
                      className="px-4 py-2 bg-amber-500 text-white text-xs font-bold rounded-xl hover:bg-amber-600 transition-all disabled:opacity-50"
                      style={authorFont}
                    >
                      Request Revision
                    </button>
                    <button
                      onClick={() => handleFinalize(modalSub.id)}
                      disabled={actionLoading === modalSub.id}
                      className="px-4 py-2 bg-emerald-600 text-white text-xs font-bold rounded-xl hover:bg-emerald-700 transition-all disabled:opacity-50"
                      style={authorFont}
                    >
                      {actionLoading === modalSub.id ? 'Finalizing...' : 'Finalize Title'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
