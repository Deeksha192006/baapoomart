import React, { useState, useEffect, useCallback } from 'react';
import {
  PhoneCall,
  Search,
  RefreshCw,
  Mail,
  Phone,
  Clock,
  CheckCircle2,
  XCircle,
  MessageSquare,
  Trash2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
} from 'lucide-react';
import { superAdminService } from '../../services/superAdminService';
import { subscribeSocketEvent } from '../../utils/socketClient';

const STATUS_TABS = [
  { id: 'ALL', label: 'All Requests' },
  { id: 'NEW', label: 'New / Pending' },
  { id: 'CONTACTED', label: 'Contacted' },
  { id: 'CLOSED', label: 'Closed' },
];

const STATUS_BADGE = {
  NEW: 'bg-amber-50 text-amber-800 border-amber-200',
  CONTACTED: 'bg-blue-50 text-blue-800 border-blue-200',
  CLOSED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
};

export const SuperAdminFranchiseInquiries = () => {
  const [inquiries, setInquiries] = useState([]);
  const [counts, setCounts] = useState({ TOTAL: 0, NEW: 0, CONTACTED: 0, CLOSED: 0 });
  const [pagination, setPagination] = useState({ page: 1, pages: 1, total: 0 });
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [updatingId, setUpdatingId] = useState(null);
  const [notesDraft, setNotesDraft] = useState({});
  const [toast, setToast] = useState(null);

  const showToast = (message, type = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 4000);
  };

  const fetchInquiries = useCallback(async (targetPage = 1) => {
    try {
      setLoading(true);
      const data = await superAdminService.getFranchiseInquiries({
        status: statusFilter,
        search: search.trim(),
        page: targetPage,
        limit: 15,
      });
      setInquiries(data?.inquiries || []);
      setCounts(data?.counts || { TOTAL: 0, NEW: 0, CONTACTED: 0, CLOSED: 0 });
      setPagination(data?.pagination || { page: targetPage, pages: 1, total: 0 });
    } catch (err) {
      showToast(err.response?.data?.message || 'Failed to load franchise inquiries', 'error');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search]);

  useEffect(() => {
    fetchInquiries(1);
  }, [fetchInquiries]);

  useEffect(() => {
    const unsub = subscribeSocketEvent('franchise:inquiry', (payload) => {
      showToast(`New franchise call request from ${payload?.name || 'visitor'} (${payload?.phone || ''})`);
      fetchInquiries(1);
    });
    return () => unsub();
  }, [fetchInquiries]);

  const handleStatusUpdate = async (id, nextStatus) => {
    try {
      setUpdatingId(id);
      const draftNote = notesDraft[id];
      const payload = { status: nextStatus };
      if (draftNote !== undefined) {
        payload.adminNotes = draftNote;
      }
      await superAdminService.updateFranchiseInquiry(id, payload);
      showToast(`Marked inquiry as ${nextStatus}`);
      await fetchInquiries(pagination.page);
    } catch (err) {
      showToast(err.response?.data?.message || 'Failed to update inquiry status', 'error');
    } finally {
      setUpdatingId(null);
    }
  };

  const handleSaveNotes = async (inquiry) => {
    try {
      setUpdatingId(inquiry._id);
      await superAdminService.updateFranchiseInquiry(inquiry._id, {
        status: inquiry.status,
        adminNotes: notesDraft[inquiry._id] ?? inquiry.adminNotes ?? '',
      });
      showToast('Call notes saved');
      await fetchInquiries(pagination.page);
    } catch (err) {
      showToast(err.response?.data?.message || 'Failed to save notes', 'error');
    } finally {
      setUpdatingId(null);
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Delete this franchise callback request permanently?')) return;
    try {
      setUpdatingId(id);
      await superAdminService.deleteFranchiseInquiry(id);
      showToast('Inquiry deleted');
      await fetchInquiries(pagination.page);
    } catch (err) {
      showToast(err.response?.data?.message || 'Failed to delete inquiry', 'error');
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {toast && (
        <div
          className={`fixed top-5 right-5 z-50 px-4 py-3 rounded-2xl shadow-lg border text-xs font-bold flex items-center gap-2 ${
            toast.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          {toast.type === 'error' ? <XCircle className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4" />}
          <span>{toast.message}</span>
        </div>
      )}

      {/* Header */}
      <div className="bg-white border border-slate-200/80 rounded-3xl p-6 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-indigo-50 border border-indigo-100 text-[#30358F] flex items-center justify-center shrink-0">
            <PhoneCall className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
              Franchise Call Requests
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Callback inquiries submitted from the public <span className="font-mono text-slate-700">/franchise</span> landing page.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <a
            href="/franchise"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition"
          >
            <span>Open Landing Page</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
          <button
            type="button"
            onClick={() => fetchInquiries(pagination.page)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#30358F] hover:bg-[#23276d] text-white text-xs font-bold transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Summary Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Total Requests</div>
          <div className="text-2xl font-black text-slate-900 mt-1">{counts.TOTAL || 0}</div>
        </div>
        <div className="bg-amber-50/70 border border-amber-200 rounded-2xl p-4 shadow-2xs">
          <div className="text-[11px] font-bold uppercase tracking-wider text-amber-700">New / Pending Call</div>
          <div className="text-2xl font-black text-amber-900 mt-1">{counts.NEW || 0}</div>
        </div>
        <div className="bg-blue-50/70 border border-blue-200 rounded-2xl p-4 shadow-2xs">
          <div className="text-[11px] font-bold uppercase tracking-wider text-blue-700">Contacted</div>
          <div className="text-2xl font-black text-blue-900 mt-1">{counts.CONTACTED || 0}</div>
        </div>
        <div className="bg-emerald-50/70 border border-emerald-200 rounded-2xl p-4 shadow-2xs">
          <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">Closed</div>
          <div className="text-2xl font-black text-emerald-900 mt-1">{counts.CLOSED || 0}</div>
        </div>
      </div>

      {/* Filters & Search */}
      <div className="bg-white border border-slate-200/80 rounded-3xl p-4 sm:p-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          {STATUS_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition ${
                statusFilter === tab.id
                  ? 'bg-[#30358F] text-white shadow-xs'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, email, phone..."
            className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-9 pr-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-[#30358F] focus:bg-white"
          />
        </div>
      </div>

      {/* Inquiry Cards List */}
      <div className="space-y-4">
        {loading ? (
          <div className="bg-white border border-slate-200/80 rounded-3xl p-10 text-center text-xs text-slate-500">
            Loading franchise call requests...
          </div>
        ) : inquiries.length === 0 ? (
          <div className="bg-white border border-slate-200/80 rounded-3xl p-12 text-center space-y-2">
            <PhoneCall className="w-10 h-10 text-slate-300 mx-auto" />
            <h3 className="text-sm font-bold text-slate-800">No franchise call requests found</h3>
            <p className="text-xs text-slate-500">
              When visitors submit the form on <span className="font-mono">/franchise</span>, you will get a notification and see them here.
            </p>
          </div>
        ) : (
          inquiries.map((item) => {
            const currentNote = notesDraft[item._id] !== undefined ? notesDraft[item._id] : (item.adminNotes || '');
            return (
              <div
                key={item._id}
                className="bg-white border border-slate-200/90 rounded-3xl p-5 sm:p-6 shadow-xs space-y-4"
              >
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h3 className="text-base font-black text-slate-900">{item.name}</h3>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider border ${
                          STATUS_BADGE[item.status] || STATUS_BADGE.NEW
                        }`}
                      >
                        {item.status}
                      </span>
                      <span className="text-[11px] text-slate-400 inline-flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5" />
                        {new Date(item.createdAt).toLocaleString('en-IN')}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
                      <a href={`tel:${item.phone}`} className="inline-flex items-center gap-1.5 font-bold text-[#30358F] hover:underline">
                        <Phone className="w-3.5 h-3.5" />
                        <span>{item.phone}</span>
                      </a>
                      <a href={`mailto:${item.email}`} className="inline-flex items-center gap-1.5 text-slate-700 hover:underline">
                        <Mail className="w-3.5 h-3.5 text-slate-400" />
                        <span>{item.email}</span>
                      </a>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {item.status !== 'CONTACTED' && (
                      <button
                        type="button"
                        disabled={updatingId === item._id}
                        onClick={() => handleStatusUpdate(item._id, 'CONTACTED')}
                        className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold transition"
                      >
                        Mark Contacted
                      </button>
                    )}
                    {item.status !== 'CLOSED' && (
                      <button
                        type="button"
                        disabled={updatingId === item._id}
                        onClick={() => handleStatusUpdate(item._id, 'CLOSED')}
                        className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold transition"
                      >
                        Mark Closed
                      </button>
                    )}
                    {item.status !== 'NEW' && (
                      <button
                        type="button"
                        disabled={updatingId === item._id}
                        onClick={() => handleStatusUpdate(item._id, 'NEW')}
                        className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-700 text-xs font-bold transition"
                      >
                        Reopen
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={updatingId === item._id}
                      onClick={() => handleDelete(item._id)}
                      className="p-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition"
                      title="Delete Request"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Reason for the call */}
                <div className="bg-slate-50 border border-slate-200/70 rounded-2xl p-3.5 text-xs text-slate-700 space-y-1">
                  <div className="text-[10px] font-black uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                    <MessageSquare className="w-3.5 h-3.5" />
                    <span>Reason for the Call</span>
                  </div>
                  <p className="leading-relaxed whitespace-pre-line">{item.reason}</p>
                </div>

                {/* Internal Call Notes */}
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={currentNote}
                    onChange={(e) => setNotesDraft({ ...notesDraft, [item._id]: e.target.value })}
                    placeholder="Add internal follow-up notes..."
                    className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2 text-xs text-slate-800 focus:outline-none focus:border-[#30358F] focus:bg-white"
                  />
                  <button
                    type="button"
                    disabled={updatingId === item._id}
                    onClick={() => handleSaveNotes(item)}
                    className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold transition shrink-0"
                  >
                    Save Note
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Pagination */}
      {pagination.pages > 1 && (
        <div className="flex items-center justify-between bg-white border border-slate-200/80 rounded-2xl px-4 py-3 text-xs">
          <span className="text-slate-500 font-semibold">
            Page {pagination.page} of {pagination.pages} ({pagination.total} total)
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={pagination.page <= 1}
              onClick={() => fetchInquiries(pagination.page - 1)}
              className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-40"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={pagination.page >= pagination.pages}
              onClick={() => fetchInquiries(pagination.page + 1)}
              className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-40"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default SuperAdminFranchiseInquiries;
