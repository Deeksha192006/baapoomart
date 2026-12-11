import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Package,
  MapPin,
  Truck,
  CheckCircle,
  Clock,
  FileText,
  Loader2,
  Download,
  XCircle,
  Crown,
} from 'lucide-react';
import { motion } from 'framer-motion';
import api from '../../services/api';
import { superAdminService } from '../../services/superAdminService';
import ShipmentTrackingModal from '../../components/shipping/ShipmentTrackingModal';

export const SuperAdminOrderDetail = () => {
  const { id } = useParams();
  const navigate = useNavigate();

  const [order, setOrder] = useState(null);
  const [suborder, setSuborder] = useState(null);
  const [shipment, setShipment] = useState(null);
  const [invoices, setInvoices] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isProcessing, setIsProcessing] = useState(false);
  const [shippingActionLoading, setShippingActionLoading] = useState(false);
  const [showTracking, setShowTracking] = useState(false);

  useEffect(() => {
    fetchOrderDetail();
  }, [id]);

  const fetchOrderDetail = async () => {
    try {
      const data = await superAdminService.getAdminOrderDetail(id);
      setOrder(data?.order || null);
      setSuborder(data?.suborder || null);
      setShipment(data?.shipment || null);
      setInvoices(data?.invoices || []);
    } catch (err) {
      console.error('Failed to fetch Super Admin order detail', err);
    } finally {
      setIsLoading(false);
    }
  };

  const updateStatus = async (action) => {
    if (!order && !suborder) return;
    if (action === 'cancel' && !window.confirm('Are you sure you want to cancel this Super Admin order?')) {
      return;
    }
    setIsProcessing(true);
    try {
      await superAdminService.updateAdminOrderStatus(suborder?._id || id, action);
      await fetchOrderDetail();
    } catch (err) {
      alert('Error: ' + (err.response?.data?.message || err.message));
    } finally {
      setIsProcessing(false);
    }
  };

  const handleCreateShipment = async () => {
    if (!suborder?._id) {
      alert('Super Admin suborder is not available for this order.');
      return;
    }
    try {
      setShippingActionLoading(true);
      await api.post('/shipping/admin/shipments', {
        suborderId: suborder._id,
        vendorId: suborder.vendorId || null,
      });
      await fetchOrderDetail();
    } catch (err) {
      alert(err.response?.data?.message || 'Failed to create Delhivery shipment');
    } finally {
      setShippingActionLoading(false);
    }
  };

  const handleAssignAWB = async () => {
    if (!shipment?._id) return;
    try {
      setShippingActionLoading(true);
      await api.post(`/shipping/admin/shipments/${shipment._id}/awb`, {});
      await fetchOrderDetail();
    } catch (err) {
      alert(err.response?.data?.message || 'Failed to assign AWB');
    } finally {
      setShippingActionLoading(false);
    }
  };

  const handleSchedulePickup = async () => {
    if (!shipment?._id) return;
    try {
      setShippingActionLoading(true);
      await api.post(`/shipping/admin/shipments/${shipment._id}/pickup`, {});
      alert('Pickup scheduled successfully with Delhivery Logistics!');
      await fetchOrderDetail();
    } catch (err) {
      alert(err.response?.data?.message || 'Failed to schedule pickup');
    } finally {
      setShippingActionLoading(false);
    }
  };

  const handleDownloadInvoice = async (invoiceId, invoiceNumber) => {
    try {
      const res = await api.get(`/invoices/${invoiceId}/pdf`, { responseType: 'blob' });
      const url = window.URL.createObjectURL(new Blob([res.data], { type: 'application/pdf' }));
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `${invoiceNumber || 'invoice'}.pdf`);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      alert(err.response?.data?.message || 'Failed to download tax invoice');
    }
  };

  if (isLoading) {
    return (
      <div className="p-16 flex flex-col items-center justify-center gap-3">
        <Loader2 className="w-10 h-10 animate-spin text-blue-600" />
        <p className="text-slate-500 text-sm font-medium">Loading order fulfillment details...</p>
      </div>
    );
  }

  if (!order) {
    return (
      <div className="p-16 text-center text-slate-600 font-medium">
        Order not found.
      </div>
    );
  }

  const activeStatus = suborder?.status || order.orderStatus || 'CONFIRMED';
  const displayItems = suborder?.items?.length > 0 ? suborder.items : (order.items || []);
  const deliveryAddr = order.shippingAddress || order.deliveryAddressSnapshot || shipment?.destinationAddressSnapshot;

  return (
    <motion.div
      initial={{ opacity: 0, y: 15 }}
      animate={{ opacity: 1, y: 0 }}
      className="space-y-6"
    >
      {/* Back & Title Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <button
            onClick={() => navigate('/super-admin/admin-orders')}
            className="p-3 bg-white hover:bg-slate-50 text-slate-700 rounded-2xl border border-slate-200/80 shadow-xs transition-colors"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
                Order #{suborder?.subOrderNumber || order.orderNumber || order.publicOrderId}
              </h1>
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black bg-indigo-100 text-indigo-800 border border-indigo-200">
                <Crown className="w-3 h-3 text-amber-500" />
                {suborder?.sourceType === 'SUPER_ADMIN' || !suborder?.vendorId ? 'BAAPOO MART DIRECT' : 'VENDOR ORDER'}
              </span>
            </div>
            <p className="text-sm text-slate-500 mt-1">
              Master Order: #{order.orderNumber} • Placed on {new Date(order.createdAt).toLocaleString()}
            </p>
          </div>
        </div>

        {invoices.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {invoices.map((inv) => (
              <button
                key={inv._id}
                onClick={() => handleDownloadInvoice(inv._id, inv.invoiceNumber)}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-xl shadow-xs transition"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Invoice {inv.invoiceNumber}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Column - Order details */}
        <div className="lg:col-span-2 space-y-6">
          <div className="bg-white border border-slate-200/80 rounded-3xl p-6 sm:p-7 shadow-xs">
            <h2 className="text-lg font-black text-slate-900 mb-4 flex items-center gap-2">
              <Package className="w-5 h-5 text-blue-600" />
              <span>Items to Fulfill</span>
            </h2>
            <div className="space-y-3.5">
              {displayItems.map((item, index) => (
                <div
                  key={index}
                  className="flex gap-4 p-4 bg-slate-50/70 border border-slate-100 rounded-2xl items-center"
                >
                  <div className="w-16 h-16 bg-white border border-slate-200 rounded-xl overflow-hidden shrink-0 flex items-center justify-center">
                    {item.productImageSnapshot || item.image || item.productImage ? (
                      <img
                        src={item.productImageSnapshot || item.image || item.productImage}
                        alt={item.productNameSnapshot || item.name}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <Package className="w-8 h-8 text-slate-400" />
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <h3 className="text-sm font-bold text-slate-900 truncate">
                      {item.productNameSnapshot || item.name || item.productName}
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Quantity: {item.quantity} {item.variantSku ? `• Variant: ${item.variantSku}` : ''}
                    </p>
                    <p className="text-sm font-bold text-blue-600 mt-0.5">₹{item.price}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-xs text-slate-400">Subtotal</p>
                    <p className="text-base font-black text-slate-900">
                      ₹{(Number(item.price || 0) * Number(item.quantity || 1)).toLocaleString('en-IN')}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white border border-slate-200/80 rounded-3xl p-6 sm:p-7 shadow-xs">
            <h2 className="text-lg font-black text-slate-900 mb-4 flex items-center gap-2">
              <Clock className="w-5 h-5 text-blue-600" />
              <span>Order Lifecycle Status</span>
            </h2>
            <div className="p-4 bg-blue-50/50 border border-blue-100 rounded-2xl flex items-center gap-3.5">
              <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center">
                <CheckCircle className="w-5 h-5" />
              </div>
              <div>
                <h4 className="text-sm font-bold text-slate-900">Current Phase: {activeStatus}</h4>
                <p className="text-xs text-slate-600 mt-0.5">
                  Update status as you process, pack, and dispatch Super Admin Direct items via Delhivery.
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column - Fulfillment, Delhivery & Info */}
        <div className="space-y-6">
          {/* Fulfillment Action Box (mirrors VendorOrderDetail) */}
          <div className="bg-white border border-slate-200/80 rounded-3xl p-6 shadow-xs space-y-4">
            <h2 className="text-lg font-black text-slate-900">Fulfillment Action</h2>

            <div className="flex items-center justify-between p-3.5 rounded-2xl bg-slate-50 border border-slate-100">
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Status:</span>
              <span className="px-3 py-1 text-xs font-bold rounded-full bg-blue-100 text-blue-800 border border-blue-200">
                {activeStatus}
              </span>
            </div>

            {suborder ? (
              <div className="space-y-3 pt-1">
                {activeStatus === 'PENDING' && (
                  <button
                    onClick={() => updateStatus('accept')}
                    disabled={isProcessing}
                    className="w-full py-3.5 bg-blue-600 hover:bg-blue-700 text-white rounded-2xl font-bold text-sm shadow-md shadow-blue-500/20 transition-all flex justify-center items-center gap-2"
                  >
                    {isProcessing ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle className="w-4 h-4" />}
                    <span>Accept Order</span>
                  </button>
                )}
                {activeStatus === 'CONFIRMED' && (
                  <button
                    onClick={() => updateStatus('process')}
                    disabled={isProcessing}
                    className="w-full py-3.5 bg-blue-600 hover:bg-blue-700 text-white rounded-2xl font-bold text-sm shadow-md shadow-blue-500/20 transition-all flex justify-center items-center gap-2"
                  >
                    {isProcessing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Package className="w-4 h-4" />}
                    <span>Start Processing</span>
                  </button>
                )}
                {activeStatus === 'PROCESSING' && (
                  <button
                    onClick={() => updateStatus('pack')}
                    disabled={isProcessing}
                    className="w-full py-3.5 bg-purple-600 hover:bg-purple-700 text-white rounded-2xl font-bold text-sm shadow-md shadow-purple-500/20 transition-all flex justify-center items-center gap-2"
                  >
                    {isProcessing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Package className="w-4 h-4" />}
                    <span>Mark as Packed</span>
                  </button>
                )}
                {activeStatus === 'PACKED' && (
                  <button
                    onClick={() => updateStatus('ready-to-ship')}
                    disabled={isProcessing}
                    className="w-full py-3.5 bg-orange-600 hover:bg-orange-700 text-white rounded-2xl font-bold text-sm shadow-md shadow-orange-500/20 transition-all flex justify-center items-center gap-2"
                  >
                    {isProcessing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Truck className="w-4 h-4" />}
                    <span>Request Courier Pickup</span>
                  </button>
                )}
                {['READY_TO_SHIP', 'PICKUP_SCHEDULED'].includes(activeStatus) && (
                  <div className="space-y-3">
                    <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-2xl text-center">
                      <CheckCircle className="w-5 h-5 text-emerald-600 mx-auto mb-1" />
                      <p className="text-xs font-bold text-emerald-800">Ready for Carrier Handover</p>
                      <p className="text-[11px] text-emerald-600 mt-0.5">Pickup scheduled. Hand over parcel upon courier arrival.</p>
                    </div>
                    <button
                      onClick={() => updateStatus('ship')}
                      disabled={isProcessing}
                      className="w-full py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-2xl font-bold text-xs shadow-md shadow-blue-500/20 transition-all flex justify-center items-center gap-2"
                    >
                      {isProcessing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Truck className="w-4 h-4" />}
                      <span>Handover to Courier (Mark In Transit)</span>
                    </button>
                  </div>
                )}
                {['SHIPPED', 'IN_TRANSIT', 'OUT_FOR_DELIVERY'].includes(activeStatus) && (
                  <div className="space-y-3">
                    <div className="p-3.5 bg-blue-50 border border-blue-200 rounded-2xl text-center">
                      <Truck className="w-5 h-5 text-blue-600 mx-auto mb-1 animate-pulse" />
                      <p className="text-xs font-bold text-blue-800">Parcel In Transit with Delhivery</p>
                      <p className="text-[11px] text-blue-600 mt-0.5">
                        {shipment?.awbNumber
                          ? `Tracking AWB #${shipment.awbNumber}. Delivery confirms automatically via Delhivery courier scan.`
                          : 'Courier partner is delivering the package to customer.'}
                      </p>
                    </div>
                    {!shipment?.awbNumber && (
                      <button
                        onClick={() => updateStatus('deliver')}
                        disabled={isProcessing}
                        className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-2xl font-bold text-xs shadow-md shadow-emerald-500/20 transition-all flex justify-center items-center gap-2"
                      >
                        {isProcessing ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle className="w-4 h-4" />}
                        <span>Mark as Delivered (Self Delivery Only)</span>
                      </button>
                    )}
                  </div>
                )}
                {activeStatus === 'DELIVERED' && (
                  <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-2xl text-center">
                    <CheckCircle className="w-6 h-6 text-emerald-600 mx-auto mb-1.5" />
                    <p className="text-sm font-bold text-emerald-800">Delivered to Customer</p>
                    <p className="text-xs text-emerald-600 mt-0.5">Order fulfillment completed successfully.</p>
                  </div>
                )}
                {activeStatus === 'CANCELLED' && (
                  <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl text-center">
                    <XCircle className="w-6 h-6 text-rose-600 mx-auto mb-1.5" />
                    <p className="text-sm font-bold text-rose-800">Order Cancelled</p>
                  </div>
                )}
                {['PENDING', 'CONFIRMED', 'PROCESSING', 'PACKED'].includes(activeStatus) && (
                  <button
                    onClick={() => updateStatus('cancel')}
                    disabled={isProcessing}
                    className="w-full py-2.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-2xl font-bold text-xs transition-all flex justify-center items-center gap-2"
                  >
                    <XCircle className="w-4 h-4" />
                    <span>Cancel Order</span>
                  </button>
                )}
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                This order only contains marketplace vendor products (managed by its respective vendor).
              </p>
            )}
          </div>

          {/* Delhivery Express Logistics Card */}
          {suborder && (
            <div className="bg-white border border-slate-200/80 rounded-3xl p-6 shadow-xs space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
                  <Truck className="w-4 h-4 text-indigo-600" />
                  <span>Delhivery Express Logistics</span>
                </h2>
                {shipment && (
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-indigo-50 text-indigo-700 border border-indigo-200">
                    {shipment.status?.replace(/_/g, ' ') || 'PREPARING'}
                  </span>
                )}
              </div>

              {shipment ? (
                <div className="space-y-3 text-xs">
                  <div>
                    <span className="text-slate-400 font-bold uppercase tracking-wider block">Courier & AWB</span>
                    <p className="font-bold text-slate-900 mt-0.5">{shipment.courierName || 'Delhivery Surface'}</p>
                    <p className="font-mono text-indigo-600 font-semibold">{shipment.awbNumber || 'No AWB assigned yet'}</p>
                  </div>

                  <div className="pt-2 border-t border-slate-100 flex flex-col gap-2">
                    {!shipment.awbNumber && (
                      <button
                        onClick={handleAssignAWB}
                        disabled={shippingActionLoading}
                        className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold flex items-center justify-center gap-2 transition"
                      >
                        {shippingActionLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Truck className="w-3.5 h-3.5" />}
                        <span>Assign Delhivery AWB</span>
                      </button>
                    )}

                    {shipment.awbNumber && ['CREATED', 'AWB_ASSIGNED'].includes(shipment.status) && (
                      <button
                        onClick={handleSchedulePickup}
                        disabled={shippingActionLoading}
                        className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold flex items-center justify-center gap-2 transition"
                      >
                        {shippingActionLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Clock className="w-3.5 h-3.5" />}
                        <span>Schedule Delhivery Pickup</span>
                      </button>
                    )}

                    {shipment.status === 'PICKUP_SCHEDULED' && (
                      <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-center">
                        <p className="text-xs font-bold text-emerald-800 flex items-center justify-center gap-1.5">
                          <CheckCircle className="w-3.5 h-3.5 text-emerald-600" />
                          Pickup Scheduled with Delhivery
                        </p>
                        <p className="text-[11px] text-emerald-600 mt-0.5">Awaiting courier arrival & parcel handover.</p>
                      </div>
                    )}

                    <div className="flex gap-2">
                      <button
                        onClick={() => setShowTracking(true)}
                        className="flex-1 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl font-bold flex items-center justify-center gap-1.5 transition"
                      >
                        <Truck className="w-3.5 h-3.5 text-indigo-600" />
                        <span>Live Track</span>
                      </button>

                      {shipment.labelUrl && (
                        <a
                          href={shipment.labelUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="flex-1 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-xl font-bold flex items-center justify-center gap-1.5 transition"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Print Label</span>
                        </a>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <p className="text-xs text-slate-500">
                    No Delhivery shipment generated for this Super Admin order yet. Make sure a default pickup address is configured under Pickup Locations, then create the shipment.
                  </p>
                  <button
                    onClick={handleCreateShipment}
                    disabled={shippingActionLoading}
                    className="w-full py-2.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition"
                  >
                    {shippingActionLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Package className="w-3.5 h-3.5" />}
                    <span>Create Delhivery Shipment</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Delivery Address */}
          <div className="bg-white border border-slate-200/80 rounded-3xl p-6 shadow-xs space-y-3">
            <h2 className="text-base font-black text-slate-900 flex items-center gap-2 border-b border-slate-100 pb-3">
              <MapPin className="w-4 h-4 text-blue-600" />
              <span>Customer Delivery</span>
            </h2>
            {deliveryAddr ? (
              <div className="space-y-1 text-sm text-slate-700">
                <p className="font-bold text-slate-900">{deliveryAddr.name || deliveryAddr.fullName || order.userId?.name || 'Customer'}</p>
                {(deliveryAddr.phone || order.userId?.phone) && <p className="text-slate-500">{deliveryAddr.phone || order.userId?.phone}</p>}
                {order.userId?.email && <p className="text-xs text-slate-400">{order.userId.email}</p>}
                <p className="pt-2 leading-relaxed">{deliveryAddr.streetAddress || deliveryAddr.street || deliveryAddr.addressLine1}</p>
                {deliveryAddr.landmark && <p className="text-slate-500 text-xs">Landmark: {deliveryAddr.landmark}</p>}
                <p>
                  {deliveryAddr.city}, {deliveryAddr.state}
                </p>
                <p className="font-medium text-slate-900">
                  PIN: {deliveryAddr.postalCode || deliveryAddr.zipCode || deliveryAddr.zip || deliveryAddr.pincode}
                </p>
              </div>
            ) : (
              <p className="text-xs text-slate-500">Delivery address on file</p>
            )}
          </div>

          {/* Financials */}
          <div className="bg-white border border-slate-200/80 rounded-3xl p-6 shadow-xs space-y-3">
            <h2 className="text-base font-black text-slate-900 flex items-center gap-2 border-b border-slate-100 pb-3">
              <FileText className="w-4 h-4 text-blue-600" />
              <span>Order Financials</span>
            </h2>
            <div className="space-y-2.5 text-sm">
              <div className="flex justify-between text-slate-600">
                <span>Items Subtotal</span>
                <span className="font-bold text-slate-900">₹{(suborder?.itemsSubtotal ?? order.subtotal ?? 0).toLocaleString('en-IN')}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Shipping Charge</span>
                <span className="font-bold text-slate-900">₹{(suborder?.shippingTotal ?? order.shippingTotal ?? order.shippingFee ?? 0).toLocaleString('en-IN')}</span>
              </div>
              {order.coinDiscount > 0 && (
                <div className="flex justify-between text-amber-700 font-medium">
                  <span>Fair Coins Discount</span>
                  <span>- ₹{order.coinDiscount}</span>
                </div>
              )}
              <div className="pt-3 border-t border-slate-100 flex justify-between items-baseline">
                <span className="font-black text-slate-900">Net Direct Revenue</span>
                <span className="font-black text-xl text-emerald-600">
                  ₹{((suborder?.grandTotal ?? ((suborder?.itemsSubtotal || 0) + (suborder?.shippingTotal || 0))) || order.grandTotal || order.total || 0).toLocaleString('en-IN')}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Live Tracking Modal */}
      {showTracking && shipment && (
        <ShipmentTrackingModal
          shipmentId={shipment._id}
          onClose={() => setShowTracking(false)}
        />
      )}
    </motion.div>
  );
};

export default SuperAdminOrderDetail;
