import mongoose from 'mongoose';

const vendorOrderSchema = new mongoose.Schema(
  {
    publicSuborderId: { type: String, required: true, unique: true, index: true },
    subOrderNumber: { type: String, required: true, unique: true, index: true }, // Keep
    parentOrderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
    vendorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Vendor', default: null, index: true },
    sourceType: { type: String, enum: ['VENDOR', 'SUPER_ADMIN'], default: 'VENDOR', index: true },
    vendorNameSnapshot: { type: String, required: true },
    businessNameSnapshot: { type: String, required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    items: [
      {
        productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
        vendorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Vendor' },
        name: String,
        productNameSnapshot: String,
        skuSnapshot: String,
        price: Number,
        unitPrice: Number,
        quantity: Number,
        taxSnapshot: { type: Number, default: 0 },
        discountSnapshot: { type: Number, default: 0 },
        lineTotal: Number,
        variantSku: String,
        image: String,
        productImageSnapshot: String,
      },
    ],
    subtotal: { type: Number, required: true }, // Keep
    itemsSubtotal: { type: Number, required: true },
    taxTotal: { type: Number, default: 0 },
    discountTotal: { type: Number, default: 0 },
    shippingTotal: { type: Number, default: 0 },
    grandTotal: { type: Number, required: true },
    platformCommission: { type: Number, required: true }, // Total Super Admin Commission (Platform Fee + Product Commission)
    vendorEarning: { type: Number, required: true }, // Net payout to seller after all commissions
    commissionRate: { type: Number, default: 5 },
    platformFeeRate: { type: Number, default: 0 },
    platformFeeAmount: { type: Number, default: 0 },
    remainingAfterPlatformFee: { type: Number, default: 0 },
    productCommissionRate: { type: Number, default: 5 },
    productCommissionAmount: { type: Number, default: 0 },
    // Direct Vendor Referrer 3% Commission
    referrerVendorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Vendor', default: null, index: true },
    referralCommissionRate: { type: Number, default: 0 },
    referralCommission: { type: Number, default: 0 },
    referralSettlementStatus: {
      type: String,
      enum: ['NONE', 'PENDING_DELIVERY', 'ELIGIBLE', 'PROCESSING', 'PAID', 'CANCELLED', 'REVERSED'],
      default: 'NONE',
      index: true,
    },
    referralSettlementPaidAt: { type: Date, default: null },
    referralPayoutReference: { type: String, default: '' },
    eligibleItemCount: { type: Number, default: 1 },
    status: {
      type: String,
      enum: [
        'PENDING',
        'CONFIRMED',
        'PROCESSING',
        'PACKED',
        'READY_TO_SHIP',
        'SHIPMENT_CREATED',
        'PICKUP_REQUESTED',
        'PICKUP_SCHEDULED',
        'PICKED_UP',
        'SHIPPED',
        'IN_TRANSIT',
        'OUT_FOR_DELIVERY',
        'DELIVERED',
        'DELIVERY_FAILED',
        'CANCELLED',
        'RETURN_INITIATED',
        'RETURN_IN_TRANSIT',
        'RETURN_REQUESTED',
        'RETURNED',
        'REFUNDED',
      ],
      default: 'PENDING',
      index: true,
    },
    settlementStatus: {
      type: String,
      enum: ['PENDING_DELIVERY', 'ELIGIBLE', 'PROCESSING', 'PAID', 'CANCELLED', 'REVERSED'],
      default: 'PENDING_DELIVERY',
      index: true,
    },
    deliveredAt: { type: Date, default: null },
    settlementPaidAt: { type: Date, default: null },
    payoutReference: { type: String, default: '' },
  },
  { timestamps: true }
);

vendorOrderSchema.index({ vendorId: 1, createdAt: -1 });
vendorOrderSchema.index({ vendorId: 1, status: 1, createdAt: -1 });
vendorOrderSchema.index({ parentOrderId: 1, vendorId: 1 });
vendorOrderSchema.index({ parentOrderId: 1, sourceType: 1 });
vendorOrderSchema.index({ settlementStatus: 1, deliveredAt: 1 });
vendorOrderSchema.index({ referrerVendorId: 1, referralSettlementStatus: 1 });

export const VendorOrder = mongoose.model('VendorOrder', vendorOrderSchema);
