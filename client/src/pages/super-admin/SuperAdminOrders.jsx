import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  ShoppingBag,
  Search,
  Eye,
  CheckCircle,
  Clock,
  XCircle,
  Crown,
  Store,
  RefreshCw,
  Coins,
  Package,
  Truck,
  ArrowUpRight,
} from 'lucide-react';
import { superAdminService } from '../../services/superAdminService';

const containerVariants = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { staggerChildren: 0.05 } },
};

const itemVariants = {
  hidden: { opacity: 0, y: 10 },
  show: { opacity: 1, y: 0, transition: { duration: 0.25 } },
};

export const SuperAdminOrders = () => {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [sourceFilter, setSourceFilter] = useState('SUPER_ADMIN'); // 'ALL' | 'SUPER_ADMIN' | 'VENDOR'
  const [statusFilter, setStatusFilter] = useState('ALL');

  const fetchOrders = async () => {
    try {
      setLoading(true);
      setError('');
      const params = { limit: 100 };
      if (sourceFilter && sourceFilter !== 'ALL') {
        params.sourceType = sourceFilter;
      }
      const res = await superAdminService.getAdminOrders(params);
      setOrders(res.orders || []);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to fetch orders');
      setOrders([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchOrders();
  }, [sourceFilter]);

  const getOrderStageStatus = (o) => o.superAdminSuborder?.status || o.orderStatus || 'CONFIRMED';

  const filteredOrders = orders.filter((o) => {
    if (searchTerm.trim()) {
      const term = searchTerm.toLowerCase();
      const num = o.orderNumber?.toLowerCase() || '';
      const subNum = o.superAdminSuborder?.subOrderNumber?.toLowerCase() || '';
      const name = o.userId?.name?.toLowerCase() || '';
      const email = o.userId?.email?.toLowerCase() || '';
      if (!num.includes(term) && !subNum.includes(term) && !name.includes(term) && !email.includes(term)) return false;
    }

    if (sourceFilter === 'SUPER_ADMIN') {
      const hasSA = o.items?.some((i) => i.sourceType === 'SUPER_ADMIN' || !i.vendorId);
      if (!hasSA) return false;
    }
    if (sourceFilter === 'VENDOR') {
      const hasVendor = o.items?.some((i) => i.sourceType === 'VENDOR' || Boolean(i.vendorId));
      if (!hasVendor) return false;
    }

    if (statusFilter !== 'ALL') {
      const st = getOrderStageStatus(o);
      if (statusFilter === 'PROCESSING_GROUP') {
        if (!['CONFIRMED', 'PROCESSING', 'PACKED'].includes(st)) return false;
      } else if (statusFilter === 'SHIPPED_GROUP') {
        if (!['READY_TO_SHIP', 'PICKUP_SCHEDULED', 'PICKED_UP', 'SHIPPED', 'IN_TRANSIT', 'OUT_FOR_DELIVERY'].includes(st)) return false;
      } else if (st !== statusFilter) {
        return false;
      }
    }

    return true;
  });

  const saOrders = orders.filter((o) => o.items?.some((i) => i.sourceType === 'SUPER_ADMIN' || !i.vendorId));

  return (
    <motion.div
      variants={containerVariants}
      initial="hidden"
      animate="show"
      className="space-y-8"
    >
      {/* Header */}
      <motion.div
        variants={itemVariants}
        className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-6 rounded-3xl border border-slate-200/80 shadow-sm"
      >
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-2xl bg-gradient-to-tr from-sky-600 to-blue-600 text-white shadow-md">
            <ShoppingBag className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-2xl font-black text-slate-900 tracking-tight">Super Admin Product Sales & Orders</h1>
            <p className="text-xs text-slate-500">
              Manage, pack, ship with Delhivery, and fulfill Super Admin Direct orders just like a Vendor store.
            </p>
          </div>
        </div>

        <button
          onClick={fetchOrders}
          className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 transition"
        >
          <RefreshCw className="w-4 h-4" />
          <span>Refresh Orders</span>
        </button>
      </motion.div>

      {/* Stats Row (mirrors VendorOrders) */}
      <motion.div variants={itemVariants} className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          {
            label: 'Pending Confirmation',
            count: saOrders.filter((o) => getOrderStageStatus(o) === 'PENDING').length,
            icon: Clock,
            color: 'text-amber-600 bg-amber-50 border-amber-200',
            targetFilter: 'PENDING',
          },
          {
            label: 'Confirmed / Packing',
            count: saOrders.filter((o) => ['CONFIRMED', 'PROCESSING', 'PACKED'].includes(getOrderStageStatus(o))).length,
            icon: Package,
            color: 'text-blue-600 bg-blue-50 border-blue-200',
            targetFilter: 'PROCESSING_GROUP',
          },
          {
            label: 'Ready / In Transit',
            count: saOrders.filter((o) => ['READY_TO_SHIP', 'PICKUP_SCHEDULED', 'PICKED_UP', 'SHIPPED', 'IN_TRANSIT', 'OUT_FOR_DELIVERY'].includes(getOrderStageStatus(o))).length,
            icon: Truck,
            color: 'text-indigo-600 bg-indigo-50 border-indigo-200',
            targetFilter: 'SHIPPED_GROUP',
          },
          {
            label: 'Delivered',
            count: saOrders.filter((o) => getOrderStageStatus(o) === 'DELIVERED').length,
            icon: CheckCircle,
            color: 'text-emerald-600 bg-emerald-50 border-emerald-200',
            targetFilter: 'DELIVERED',
          },
        ].map((stat, idx) => (
          <button
            key={idx}
            type="button"
            onClick={() => setStatusFilter(statusFilter === stat.targetFilter ? 'ALL' : stat.targetFilter)}
            className="text-left bg-white border border-slate-200/80 p-5 rounded-2xl flex items-center gap-4 shadow-xs hover:border-blue-300 transition"
          >
            <div className={`p-3 rounded-2xl border ${stat.color}`}>
              <stat.icon className="w-6 h-6" />
            </div>
            <div>
              <p className="text-xs text-slate-500 font-semibold">{stat.label}</p>
              <h3 className="text-2xl font-black text-slate-900 mt-0.5">{stat.count}</h3>
            </div>
          </button>
        ))}
      </motion.div>

      {/* Search & Filter Toolbar */}
      <motion.div variants={itemVariants} className="bg-white p-5 rounded-3xl border border-slate-200/80 shadow-sm space-y-4">
        {error && (
          <div className="bg-rose-50 border border-rose-200 text-rose-700 px-4 py-3 rounded-2xl text-xs font-bold flex items-center justify-between gap-2">
            <span>{error}</span>
            <button onClick={fetchOrders} className="underline font-bold">Retry</button>
          </div>
        )}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
            <input
              type="text"
              placeholder="Search order number, customer name, email..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-10 pr-4 py-2 text-xs border border-slate-200 rounded-2xl bg-slate-50/80 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>

          <div className="flex flex-wrap items-center bg-slate-100 p-1 rounded-xl gap-1 text-xs font-bold">
            <button
              onClick={() => setSourceFilter('SUPER_ADMIN')}
              className={`px-3 py-1.5 rounded-lg transition flex items-center gap-1 ${
                sourceFilter === 'SUPER_ADMIN' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600'
              }`}
            >
              <Crown className="w-3.5 h-3.5 text-amber-500" /> Super Admin Direct{sourceFilter !== 'VENDOR' ? ` (${saOrders.length})` : ''}
            </button>
            <button
              onClick={() => setSourceFilter('ALL')}
              className={`px-3 py-1.5 rounded-lg transition ${
                sourceFilter === 'ALL' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600'
              }`}
            >
              All Orders{sourceFilter === 'ALL' ? ` (${orders.length})` : ''}
            </button>
            <button
              onClick={() => setSourceFilter('VENDOR')}
              className={`px-3 py-1.5 rounded-lg transition flex items-center gap-1 ${
                sourceFilter === 'VENDOR' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600'
              }`}
            >
              <Store className="w-3.5 h-3.5" /> Vendor Sales
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5 text-[11px] font-bold">
          {[
            { id: 'ALL', label: 'All Statuses' },
            { id: 'CONFIRMED', label: 'Confirmed' },
            { id: 'PROCESSING', label: 'Processing' },
            { id: 'PACKED', label: 'Packed' },
            { id: 'READY_TO_SHIP', label: 'Ready to Ship' },
            { id: 'IN_TRANSIT', label: 'In Transit' },
            { id: 'DELIVERED', label: 'Delivered' },
            { id: 'CANCELLED', label: 'Cancelled' },
          ].map((s) => (
            <button
              key={s.id}
              onClick={() => setStatusFilter(s.id)}
              className={`px-3 py-1 rounded-lg border transition ${
                statusFilter === s.id
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>
      </motion.div>

      {/* Orders Table */}
      <motion.div variants={itemVariants} className="bg-white border border-slate-200/80 rounded-3xl p-6 shadow-sm space-y-4">
        <h3 className="text-sm font-black text-slate-900 uppercase tracking-wider">
          Product Sales Ledger ({filteredOrders.length})
        </h3>

        {loading ? (
          <div className="py-12 text-center text-slate-500">
            <RefreshCw className="w-8 h-8 animate-spin text-blue-600 mx-auto mb-2" />
            <p className="text-xs font-bold text-slate-700">Loading order records...</p>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-slate-100 text-xs">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50/80 border-b border-slate-200/80 text-[11px] font-extrabold text-slate-500 uppercase tracking-wider">
                  <th className="py-3 px-4">Order Number & Date</th>
                  <th className="py-3 px-4">Customer</th>
                  <th className="py-3 px-4">Purchased Items</th>
                  <th className="py-3 px-4">Fair Coins Used</th>
                  <th className="py-3 px-4">Total Amount</th>
                  <th className="py-3 px-4">Payment Status</th>
                  <th className="py-3 px-4">Order Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {filteredOrders.length > 0 ? (
                  filteredOrders.map((o) => (
                    <tr key={o._id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <p className="font-mono font-bold text-slate-900">{o.orderNumber || o.publicOrderId}</p>
                        <p className="text-[10px] text-slate-400 font-mono mt-0.5">
                          {new Date(o.createdAt).toLocaleDateString()} {new Date(o.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </p>
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-bold text-slate-900">{o.userId?.name || o.deliveryAddressSnapshot?.name || 'Customer'}</p>
                        <p className="text-[11px] text-slate-500">{o.userId?.email || 'N/A'}</p>
                      </td>
                      <td className="py-3 px-4 max-w-xs">
                        <p className="font-semibold text-slate-800 truncate">
                          {o.items?.map((i) => i.name || i.productNameSnapshot).join(', ')}
                        </p>
                        <span className="text-[10px] text-slate-400 font-bold block mt-0.5">
                          {o.items?.length || 1} Item(s)
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono font-bold text-amber-700">
                        {o.fairCoinsUsed > 0 ? (
                          <span className="flex items-center gap-1">
                            <Coins className="w-3.5 h-3.5 text-amber-500" />
                            {o.fairCoinsUsed} Coins
                          </span>
                        ) : (
                          <span className="text-slate-400 font-normal">0 Coins</span>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono font-black text-slate-900">
                        ₹{(o.grandTotal || o.total || 0).toLocaleString('en-IN')}
                      </td>
                      <td className="py-3 px-4">
                        {(() => {
                          const payStatus = o.paymentStatus || 'PENDING';
                          const badgeStyle =
                            payStatus === 'PAID'
                              ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                              : payStatus === 'FAILED' || payStatus === 'REFUNDED'
                                ? 'bg-rose-100 text-rose-800 border-rose-200'
                                : 'bg-amber-100 text-amber-800 border-amber-200';
                          const StatusIcon =
                            payStatus === 'PAID'
                              ? CheckCircle
                              : payStatus === 'FAILED' || payStatus === 'REFUNDED'
                                ? XCircle
                                : Clock;
                          return (
                            <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black border ${badgeStyle}`}>
                              <StatusIcon className="w-3 h-3" /> {payStatus}
                            </span>
                          );
                        })()}
                      </td>
                      <td className="py-3 px-4">
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200 uppercase">
                          {getOrderStageStatus(o).replace(/_/g, ' ')}
                        </span>
                        {o.superAdminShipment?.awbNumber && (
                          <span className="block font-mono text-[10px] text-indigo-600 mt-0.5">
                            AWB: {o.superAdminShipment.awbNumber}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <Link
                          to={`/super-admin/admin-orders/${o.superAdminSuborder?._id || o._id}`}
                          className="inline-flex items-center gap-1 px-3 py-1.5 bg-slate-900 text-white rounded-lg text-xs font-bold hover:bg-blue-700 transition"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Fulfill & Ship</span>
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </Link>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-500">
                      No orders found for the selected filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </motion.div>
    </motion.div>
  );
};

export default SuperAdminOrders;
