import React, { useState, useEffect } from 'react';
import { Outlet, useNavigate, useLocation, Link } from 'react-router-dom';
import { useSelector, useDispatch } from 'react-redux';
import { logoutUser } from '../store/authSlice';
import { fetchNotifications } from '../store/notificationSlice';
import { PortalSidebar } from '../components/navigation/PortalSidebar';
import { superAdminNavGroups } from '../config/navigation';
import { subscribeSocketEvent } from '../utils/socketClient';
import { Menu, PhoneCall, X } from 'lucide-react';

export const SuperAdminLayout = () => {
  const { user } = useSelector((state) => state.auth);
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const location = useLocation();

  const [isCollapsed, setIsCollapsed] = useState(() => {
    return localStorage.getItem('fk_super_admin_sidebar_collapsed') === 'true';
  });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [liveInquiryAlert, setLiveInquiryAlert] = useState(null);

  useEffect(() => {
    const unsub = subscribeSocketEvent('franchise:inquiry', (payload) => {
      setLiveInquiryAlert(payload);
      dispatch(fetchNotifications({ page: 1, limit: 10 }));
    });
    return () => unsub();
  }, [dispatch]);

  const handleToggleCollapse = () => {
    setIsCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem('fk_super_admin_sidebar_collapsed', String(next));
      return next;
    });
  };

  const handleLogout = async () => {
    await dispatch(logoutUser());
    navigate('/super-admin/login');
  };

  const pathSegments = location.pathname.split('/').filter(Boolean);
  const currentTitle = pathSegments.length > 0 
    ? pathSegments[pathSegments.length - 1].replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
    : 'Super Admin Overview';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-800 flex flex-col lg:flex-row antialiased">
      {/* 1. Left Sidebar (Privileged Command Center) */}
      <PortalSidebar
        portal="super-admin"
        title="BAAPOO MART HQ"
        subtitle="Super Admin Command Center"
        navGroups={superAdminNavGroups}
        isCollapsed={isCollapsed}
        onToggleCollapse={handleToggleCollapse}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
        onLogout={handleLogout}
        user={user}
      />

      {/* 2. Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Minimal Mobile Header Control (Drawer Toggle Only - NOT a Navbar) */}
        <div className="lg:hidden sticky top-0 z-20 bg-white/95 backdrop-blur-md border-b border-slate-200/80 px-3 sm:px-4 py-2.5 flex items-center justify-between gap-2 shadow-xs">
          <div className="flex items-center gap-2 min-w-0">
            <button
              onClick={() => setMobileOpen(true)}
              className="p-2 -ml-1 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition shrink-0"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 min-w-0">
              <img src="/images/baapoo-mart-logo.png" alt="BAAPOO MART" className="h-12 sm:h-14 w-auto object-contain shrink-0" />
              <span className="font-extrabold text-sm text-slate-900 truncate">{currentTitle}</span>
            </div>
          </div>
          <span className="text-[10px] font-black text-amber-900 bg-amber-100 border border-amber-300 px-2 py-0.5 rounded-full uppercase tracking-wider shrink-0">
            HQ Privileged
          </span>
        </div>

        {/* Page Content */}
        <main className="flex-1 p-3 sm:p-5 lg:p-6 max-w-[1680px] w-full mx-auto">
          {liveInquiryAlert && (
            <div className="mb-4 p-4 rounded-2xl bg-indigo-50 border border-indigo-200 flex items-center justify-between gap-3 shadow-xs">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-[#30358F] text-white flex items-center justify-center shrink-0">
                  <PhoneCall className="w-4 h-4" />
                </div>
                <div className="text-xs text-slate-800 min-w-0">
                  <div className="font-black text-[#30358F]">New Franchise Call Request</div>
                  <div className="truncate">
                    <strong>{liveInquiryAlert.name}</strong> ({liveInquiryAlert.phone}) — {liveInquiryAlert.reason}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Link
                  to="/super-admin/franchise-inquiries"
                  onClick={() => setLiveInquiryAlert(null)}
                  className="px-3 py-1.5 rounded-xl bg-[#30358F] hover:bg-[#23276d] text-white text-xs font-bold transition"
                >
                  View Request
                </Link>
                <button
                  type="button"
                  onClick={() => setLiveInquiryAlert(null)}
                  className="p-1 text-slate-400 hover:text-slate-700"
                  aria-label="Dismiss notification"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
          <Outlet />
        </main>
      </div>
    </div>
  );
};

export default SuperAdminLayout;
