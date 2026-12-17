import mongoose from 'mongoose';
import { Payment } from '../models/Payment.js';
import { Order } from '../models/Order.js';
import { WebhookEvent } from '../models/WebhookEvent.js';
import { ApiError } from '../utils/ApiError.js';
import { ERROR_CODES } from '../constants/responseCodes.js';
import { env } from '../config/env.js';
import { fairCoinService } from './fairCoinService.js';
import { mlmRewardService } from './mlmRewardService.js';
import { notificationService } from './notificationService.js';
import { taskQueue } from '../jobs/taskQueue.js';
import { emitToUser, emitToVendor, emitToAdmins } from '../realtime/socketServer.js';
import Razorpay from 'razorpay';
import crypto from 'crypto';

const getRazorpayClient = () => new Razorpay({
  key_id: env.RAZORPAY_KEY_ID || process.env.RAZORPAY_KEY_ID,
  key_secret: env.RAZORPAY_KEY_SECRET || process.env.RAZORPAY_KEY_SECRET,
});
const razorpay = getRazorpayClient();

export const paymentService = {
  async createPaymentOrder({ orderId, subscriptionId, customerSubscriptionId, userId }) {
    if (!orderId && !subscriptionId && !customerSubscriptionId) {
      throw new ApiError(400, 'Either orderId, subscriptionId, or customerSubscriptionId must be provided', ERROR_CODES.BAD_REQUEST);
    }

    let finalAmount = 0;
    let receiptId = '';

    if (orderId) {
      const order = await Order.findById(orderId);
      if (!order) {
        throw new ApiError(404, 'Order not found', ERROR_CODES.NOT_FOUND);
      }
      if (order.userId.toString() !== userId.toString()) {
        throw new ApiError(403, 'Access denied: You do not own this order', ERROR_CODES.FORBIDDEN);
      }
      if (order.paymentStatus === 'PAID') {
        throw new ApiError(400, 'Order has already been paid', ERROR_CODES.BAD_REQUEST);
      }
      if (order.orderStatus === 'CANCELLED') {
        throw new ApiError(400, 'Order has been cancelled', ERROR_CODES.BAD_REQUEST);
      }
      finalAmount = order.total;
      receiptId = order._id.toString();
    } else if (customerSubscriptionId) {
      const { CustomerSubscription } = await import('../models/CustomerSubscription.js');
      const customerSub = await CustomerSubscription.findById(customerSubscriptionId).populate('planId');
      if (!customerSub) {
        throw new ApiError(404, 'Customer subscription request not found', ERROR_CODES.NOT_FOUND);
      }
      if (customerSub.customerId.toString() !== userId.toString()) {
        throw new ApiError(403, 'Access denied: You do not own this subscription', ERROR_CODES.FORBIDDEN);
      }
      finalAmount = customerSub.planId.price;
      receiptId = customerSub._id.toString();
    } else {
      const { Subscription } = await import('../models/Subscription.js');
      const { SubscriptionPlan } = await import('../models/SubscriptionPlan.js');
      const subscription = await Subscription.findById(subscriptionId).populate('planId');
      if (!subscription) {
        throw new ApiError(404, 'Subscription not found', ERROR_CODES.NOT_FOUND);
      }
      if (subscription.ownerUserId.toString() !== userId.toString()) {
        throw new ApiError(403, 'Access denied: You do not own this subscription', ERROR_CODES.FORBIDDEN);
      }
      finalAmount = subscription.planId.price;
      receiptId = subscription._id.toString();
    }

    if (finalAmount <= 0) {
      throw new ApiError(400, 'Invalid total: Amount must be greater than zero for Razorpay payments', ERROR_CODES.BAD_REQUEST);
    }

    const amountInPaise = Math.round(finalAmount * 100);

    const options = {
      amount: amountInPaise,
      currency: 'INR',
      receipt: receiptId,
    };

    let razorpayOrder;
    try {
      razorpayOrder = await getRazorpayClient().orders.create(options);
    } catch (err) {
      if (env.NODE_ENV === 'development' || env.RAZORPAY_KEY_ID === 'rzp_test_demo') {
        razorpayOrder = {
          id: `order_mock_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`,
          amount: amountInPaise,
          currency: 'INR',
        };
      } else {
        console.error('[PaymentService] Razorpay order creation failed:', err.message);
        throw new ApiError(502, 'Unable to initialize payment gateway order. Please try again.', ERROR_CODES.INTERNAL_SERVER_ERROR);
      }
    }

    let payment;
    const targetQuery = orderId
      ? { orderId }
      : customerSubscriptionId
      ? { customerSubscriptionId }
      : { subscriptionId };

    payment = await Payment.findOneAndUpdate(
      { ...targetQuery, status: { $ne: 'CAPTURED' } },
      {
        $set: {
          transactionId: razorpayOrder.id,
          razorpayOrderId: razorpayOrder.id,
          amount: finalAmount,
          currency: 'INR',
          paymentMethod: 'RAZORPAY',
          status: 'CREATED',
        },
        $setOnInsert: {
          orderId: orderId || null,
          subscriptionId: subscriptionId || null,
          customerSubscriptionId: customerSubscriptionId || null,
          userId,
        },
      },
      { new: true, upsert: true }
    ).catch(async (err) => {
      if (err?.code === 11000) {
        const existingCaptured = await Payment.findOne({ ...targetQuery, status: 'CAPTURED' });
        if (existingCaptured) {
          throw new ApiError(400, 'Payment has already been captured for this transaction', ERROR_CODES.BAD_REQUEST);
        }
        return Payment.findOne(targetQuery);
      }
      throw err;
    });

    return {
      orderId: orderId || null,
      subscriptionId: subscriptionId || null,
      customerSubscriptionId: customerSubscriptionId || null,
      razorpayOrderId: razorpayOrder.id,
      amount: amountInPaise,
      currency: 'INR',
      keyId: env.RAZORPAY_KEY_ID || process.env.RAZORPAY_KEY_ID,
    };
  },

  async verifyPaymentSignature({ razorpayOrderId, razorpayPaymentId, razorpaySignature, requestingUser, isInternalWebhook = false }) {
    const isReplicaSet = Boolean(
      mongoose.connection?.client?.topology?.description?.setName ||
      ['ReplicaSetWithPrimary', 'Sharded'].includes(mongoose.connection?.client?.topology?.description?.type)
    );

    let session = null;
    let inTransaction = false;
    if (isReplicaSet) {
      try {
        session = await mongoose.startSession();
        session.startTransaction();
        inTransaction = true;
      } catch (_) {
        session = null;
        inTransaction = false;
      }
    }

    const withSession = (query) => (inTransaction && session ? query.session(session) : query);
    const sessionOption = (opts = {}) => (inTransaction && session ? { ...opts, session } : opts);
    const createOption = inTransaction && session ? { session } : undefined;

    try {
      // Atomically claim the Payment record before executing fulfillment/inventory/financial side effects
      // so concurrent verify calls and Razorpay webhooks cannot double-process the same payment.
      const payment = await withSession(
        Payment.findOneAndUpdate(
          { razorpayOrderId, status: { $nin: ['CAPTURED', 'SUCCESS', 'PROCESSING'] } },
          { $set: { status: 'PROCESSING', updatedAt: new Date() } },
          { new: true }
        )
      );

      if (!payment) {
        const existingPayment = await withSession(Payment.findOne({ razorpayOrderId }));
        if (!existingPayment) {
          throw new ApiError(404, 'Payment record not found for this Razorpay order ID', ERROR_CODES.NOT_FOUND);
        }
        // Enforce Payment Ownership before revealing idempotent status
        if (requestingUser && requestingUser.role !== 'SUPER_ADMIN') {
          const reqUserId = requestingUser._id ? requestingUser._id.toString() : String(requestingUser);
          const payUserId = existingPayment.userId ? existingPayment.userId.toString() : '';
          if (payUserId && reqUserId !== payUserId) {
            throw new ApiError(403, 'Unauthorized to verify payment for this order', ERROR_CODES.FORBIDDEN);
          }
        }
        if (existingPayment.status === 'CAPTURED' || existingPayment.status === 'SUCCESS') {
          if (inTransaction && session) {
            await session.commitTransaction();
            session.endSession();
          }
          return existingPayment;
        }
        throw new ApiError(409, 'Payment verification is already in progress', ERROR_CODES.CONFLICT);
      }

      // Enforce Payment Ownership: Customer cannot verify payment for another user's order
      if (requestingUser && requestingUser.role !== 'SUPER_ADMIN') {
        const reqUserId = requestingUser._id ? requestingUser._id.toString() : String(requestingUser);
        const payUserId = payment.userId ? payment.userId.toString() : '';
        if (payUserId && reqUserId !== payUserId) {
          await Payment.updateOne({ _id: payment._id, status: 'PROCESSING' }, { $set: { status: 'CREATED' } });
          throw new ApiError(403, 'Unauthorized to verify payment for this order', ERROR_CODES.FORBIDDEN);
        }
      }

      // Prohibit external users bypassing signature verification with 'webhook_verified' magic string (SEC-01)
      if (!isInternalWebhook && razorpaySignature === 'webhook_verified') {
        if (inTransaction && session) {
          await session.abortTransaction();
          session.endSession();
          inTransaction = false;
        }
        await Payment.updateOne(
          { _id: payment._id },
          { $set: { status: 'FAILED', failureReason: 'Unauthorized signature bypass attempt' } }
        );
        throw new ApiError(400, 'Invalid payment signature', ERROR_CODES.BAD_REQUEST);
      }

      const isMockDev = env.NODE_ENV === 'development' && (
        razorpayOrderId?.startsWith('order_mock_') || 
        razorpaySignature?.startsWith('mock_') ||
        env.RAZORPAY_KEY_ID === 'rzp_test_demo'
      );

      if (!isInternalWebhook && !isMockDev) {
        if (!razorpaySignature) {
          if (inTransaction && session) {
            await session.abortTransaction();
            session.endSession();
            inTransaction = false;
          }
          await Payment.updateOne(
            { _id: payment._id },
            { $set: { status: 'FAILED', failureReason: 'Missing payment signature' } }
          );
          throw new ApiError(400, 'Payment signature is required', ERROR_CODES.BAD_REQUEST);
        }

        const generatedSignature = crypto
          .createHmac('sha256', env.RAZORPAY_KEY_SECRET || process.env.RAZORPAY_KEY_SECRET)
          .update(`${payment.razorpayOrderId}|${razorpayPaymentId}`)
          .digest('hex');

        const gSigHash = crypto.createHash('sha256').update(generatedSignature).digest();
        const rSigHash = crypto.createHash('sha256').update(razorpaySignature).digest();

        const isSignatureValid = crypto.timingSafeEqual(gSigHash, rSigHash);

        if (!isSignatureValid) {
          if (inTransaction && session) {
            await session.abortTransaction();
            session.endSession();
            inTransaction = false;
          }
          await Payment.updateOne(
            { _id: payment._id },
            { $set: { status: 'FAILED', failureReason: 'Signature verification failed' } }
          );
          throw new ApiError(400, 'Payment signature verification failed', ERROR_CODES.BAD_REQUEST);
        }
      }

      if (payment.customerSubscriptionId) {
        payment.status = 'CAPTURED';
        payment.razorpayPaymentId = razorpayPaymentId;
        payment.gatewaySignature = razorpaySignature;
        payment.verifiedAt = new Date();
        await payment.save(sessionOption());

        const { premiumService } = await import('./premiumService.js');
        await premiumService.activateSubscription(payment._id, inTransaction ? session : null);

        try {
          await notificationService.createNotification({
            userId: payment.userId,
            title: 'Premium Subscription Activated',
            message: `Your payment of ₹${payment.amount} for Premium subscription was processed successfully.`,
            type: 'PAYMENT_SUCCESS',
            link: '/account/subscription'
          }, { dedupeKey: `${payment._id}:PREMIUM_ACTIVATED` });
        } catch (err) {
          console.error('Customer premium notification failed:', err);
        }

        if (inTransaction && session) {
          await session.commitTransaction();
          session.endSession();
        }
        return payment;
      }

      if (payment.subscriptionId) {
        payment.status = 'CAPTURED';
        payment.razorpayPaymentId = razorpayPaymentId;
        payment.gatewaySignature = razorpaySignature;
        payment.verifiedAt = new Date();
        await payment.save(sessionOption());

        const { subscriptionService } = await import('./subscriptionService.js');
        await subscriptionService.activateSubscription(payment.subscriptionId, payment._id);

        try {
          await notificationService.createNotification({
            userId: payment.userId,
            title: 'Payment Successful',
            message: `Your payment of ₹${payment.amount} was processed successfully.`,
            type: 'PAYMENT_SUCCESS',
            link: '/account/wallet'
          }, { dedupeKey: `${payment._id}:PAYMENT_SUCCESS` });

          const { emailService } = await import('./emailService.js');
          await emailService.sendPaymentReceipt(payment, null);
        } catch (err) {
          console.error('Subscription payment notification/email failed:', err);
        }

        if (inTransaction && session) {
          await session.commitTransaction();
          session.endSession();
        }
        return payment;
      }

      const order = await withSession(Order.findById(payment.orderId));
      if (!order) {
        throw new ApiError(404, 'Order not found for this payment record', ERROR_CODES.NOT_FOUND);
      }

      if (order.paymentStatus === 'PAID') {
        payment.status = 'CAPTURED';
        payment.razorpayPaymentId = razorpayPaymentId;
        payment.gatewaySignature = razorpaySignature;
        payment.verifiedAt = new Date();
        await payment.save(sessionOption());

        if (inTransaction && session) {
          await session.commitTransaction();
          session.endSession();
        }
        return payment;
      }

      payment.status = 'CAPTURED';
      payment.razorpayPaymentId = razorpayPaymentId;
      payment.gatewaySignature = razorpaySignature;
      payment.verifiedAt = new Date();
      await payment.save(sessionOption());

      order.paymentStatus = 'PAID';
      order.orderStatus = 'CONFIRMED';
      order.paymentId = razorpayPaymentId;
      await order.save(sessionOption());

      const { VendorOrder } = await import('../models/VendorOrder.js');
      const { Product } = await import('../models/Product.js');
      const { Vendor } = await import('../models/Vendor.js');
      const { Cart } = await import('../models/Cart.js');

      const itemsByVendor = {};
      for (const item of order.items) {
        const vId = item.vendorId ? item.vendorId.toString() : 'SUPER_ADMIN';
        if (!itemsByVendor[vId]) itemsByVendor[vId] = [];
        itemsByVendor[vId].push(item);
      }

      const orderShippingTotal = Number(order.shippingTotal || order.shippingFee || 0);
      const totalParcelCount = Object.keys(itemsByVendor).length;
      let allocatedShippingSoFar = 0;

      let vendorIndex = 1;
      let parcelIndex = 1;
      const vendorOrdersToNotify = [];
      for (const [vendorId, vItems] of Object.entries(itemsByVendor)) {
        const vSubtotal = vItems.reduce((acc, i) => acc + i.price * i.quantity, 0);
        const suborderShipping = totalParcelCount <= 1
          ? orderShippingTotal
          : (parcelIndex === totalParcelCount
            ? Math.max(0, Math.round((orderShippingTotal - allocatedShippingSoFar) * 100) / 100)
            : Math.round((orderShippingTotal / totalParcelCount) * 100) / 100);
        allocatedShippingSoFar = Math.round((allocatedShippingSoFar + suborderShipping) * 100) / 100;
        parcelIndex++;

        if (vendorId === 'SUPER_ADMIN') {
          const existingSaSuborder = await withSession(
            VendorOrder.findOne({ parentOrderId: order._id, $or: [{ sourceType: 'SUPER_ADMIN' }, { vendorId: null }] })
          );

          let saSuborderId = existingSaSuborder ? existingSaSuborder._id : null;
          if (!existingSaSuborder) {
            const saSuborderNum = `${order.publicOrderId || order.orderNumber}-SA01`;
            const saUnits = vItems.reduce((acc, i) => acc + (Number(i.quantity) || 1), 0);
            const createdSa = await VendorOrder.create([{
              publicSuborderId: saSuborderNum,
              subOrderNumber: saSuborderNum,
              parentOrderId: order._id,
              vendorId: null,
              sourceType: 'SUPER_ADMIN',
              vendorNameSnapshot: 'BAAPOO MART Direct',
              businessNameSnapshot: 'BAAPOO MART Official Store',
              userId: order.userId,
              items: vItems,
              subtotal: vSubtotal,
              itemsSubtotal: vSubtotal,
              taxTotal: 0,
              discountTotal: 0,
              shippingTotal: suborderShipping,
              grandTotal: vSubtotal,
              commissionRate: 0,
              eligibleItemCount: saUnits,
              platformCommission: 0,
              referrerVendorId: null,
              referralCommissionRate: 0,
              referralCommission: 0,
              referralSettlementStatus: 'NONE',
              vendorEarning: vSubtotal,
              status: 'CONFIRMED',
              settlementStatus: 'ELIGIBLE',
            }], createOption);
            saSuborderId = createdSa[0]._id;

            for (const item of vItems) {
              const hasVariantSku = Boolean(item.variantSku && String(item.variantSku).trim());
              let updatedProduct = null;
              if (hasVariantSku) {
                updatedProduct = await Product.findOneAndUpdate(
                  {
                    _id: item.productId,
                    isDeleted: false,
                    status: { $in: ['APPROVED', 'ACTIVE'] },
                    variants: {
                      $elemMatch: {
                        sku: item.variantSku,
                        stock: { $gte: item.quantity },
                      },
                    },
                  },
                  {
                    $inc: {
                      'variants.$.stock': -item.quantity,
                      stock: -item.quantity,
                      soldCount: item.quantity,
                    },
                  },
                  sessionOption({ new: true })
                );
              } else {
                updatedProduct = await Product.findOneAndUpdate(
                  {
                    _id: item.productId,
                    stock: { $gte: item.quantity },
                    isDeleted: false,
                    status: { $in: ['APPROVED', 'ACTIVE'] },
                  },
                  {
                    $inc: { stock: -item.quantity, soldCount: item.quantity },
                  },
                  sessionOption({ new: true })
                );
              }

              if (!updatedProduct) {
                throw new ApiError(
                  400,
                  `Insufficient stock for product "${item.productNameSnapshot || item.name || 'item'}". It is sold out or has fewer than ${item.quantity} available.`,
                  ERROR_CODES.BAD_REQUEST
                );
              }

              const { StockTransaction } = await import('../models/StockTransaction.js');
              await StockTransaction.create([{
                productId: item.productId,
                orderId: order._id,
                suborderId: saSuborderId,
                quantityChange: -item.quantity,
                transactionType: 'PURCHASE'
              }], createOption);
            }
          }
          continue;
        }

        const existingSuborder = await withSession(VendorOrder.findOne({ parentOrderId: order._id, vendorId }));
        
        let suborderId = existingSuborder ? existingSuborder._id : null;

        if (!existingSuborder) {
          const vendor = await withSession(Vendor.findById(vendorId));
          const suborderNum = `${order.publicOrderId || order.orderNumber}-V${String(vendorIndex).padStart(2, '0')}`;
          
          const vendorTotalUnits = vItems.reduce((acc, i) => acc + (Number(i.quantity) || 1), 0);
          const { platformCommissionService } = await import('./platformCommissionService.js');
          const directReferrerVendor = await platformCommissionService.getDirectReferrerVendor(vendorId, inTransaction ? session : null);
          const hasReferrer = Boolean(directReferrerVendor);

          // Use verified saved item breakdown only when matching v3 (0% platform fee); otherwise compute dynamically
          const hasSavedBreakdown = Boolean(
            order.commissionSummary &&
            order.commissionSummary.version === 3 &&
            Number(order.commissionSummary.platformFeeRate || 0) === 0
          );
          const fallbackCalc = hasSavedBreakdown
            ? null
            : platformCommissionService.calculateTwoStage(
                vSubtotal,
                order.items.reduce((acc, i) => acc + (Number(i.quantity) || 1), 0),
                hasReferrer
              );

          const platformFeeAmount = hasSavedBreakdown
            ? Number(vItems.reduce((acc, i) => acc + (Number(i.platformFeeAmount) || 0), 0).toFixed(2))
            : fallbackCalc.platformFeeAmount;
          const remainingAfterPlatformFee = hasSavedBreakdown
            ? Number(vItems.reduce((acc, i) => acc + (Number(i.remainingAfterPlatformFee) || 0), 0).toFixed(2))
            : fallbackCalc.remainingAfterPlatformFee;
          const productCommissionRate = hasSavedBreakdown
            ? (order.commissionSummary.productCommissionRate || 0)
            : fallbackCalc.productCommissionRate;
          const productCommissionAmount = hasSavedBreakdown
            ? Number(vItems.reduce((acc, i) => acc + (Number(i.productCommissionAmount) || 0), 0).toFixed(2))
            : fallbackCalc.productCommissionAmount;
          const platformCommission = hasSavedBreakdown
            ? Number(vItems.reduce((acc, i) => acc + (Number(i.platformCommission) || 0), 0).toFixed(2))
            : fallbackCalc.totalSuperAdminCommission;
          const referralRate = hasReferrer ? 3 : 0;
          const referralCommission = hasSavedBreakdown
            ? Number(vItems.reduce((acc, i) => acc + (Number(i.referralCommission) || 0), 0).toFixed(2))
            : fallbackCalc.referralCommission;
          const vendorShare = hasSavedBreakdown
            ? Number(vItems.reduce((acc, i) => acc + (Number(i.vendorShare) || 0), 0).toFixed(2))
            : fallbackCalc.sellerNetEarnings;
          const commissionRate = productCommissionRate;

          const newSuborders = await VendorOrder.create([{
            publicSuborderId: suborderNum,
            subOrderNumber: suborderNum,
            parentOrderId: order._id,
            vendorId,
            vendorNameSnapshot: vendor?.storeName || 'Vendor',
            businessNameSnapshot: vendor?.businessName || 'Business',
            userId: order.userId,
            items: vItems,
            subtotal: vSubtotal,
            itemsSubtotal: vSubtotal,
            taxTotal: 0,
            discountTotal: 0,
            shippingTotal: suborderShipping,
            grandTotal: vSubtotal,
            commissionRate,
            platformFeeRate: 0,
            platformFeeAmount,
            remainingAfterPlatformFee,
            productCommissionRate,
            productCommissionAmount,
            eligibleItemCount: vendorTotalUnits,
            platformCommission,
            referrerVendorId: directReferrerVendor ? directReferrerVendor._id : null,
            referralCommissionRate: referralRate,
            referralCommission,
            referralSettlementStatus: hasReferrer ? 'PENDING_DELIVERY' : 'NONE',
            vendorEarning: vendorShare,
            status: 'CONFIRMED',
            settlementStatus: 'PENDING_DELIVERY',
          }], createOption);
          const newSuborder = newSuborders[0];
          suborderId = newSuborder._id;
          vendorOrdersToNotify.push({ vendor, suborder: newSuborder });
          
          for (const item of vItems) {
            const hasVariantSku = Boolean(item.variantSku && String(item.variantSku).trim());
            let updatedProduct = null;
            if (hasVariantSku) {
              updatedProduct = await Product.findOneAndUpdate(
                {
                  _id: item.productId,
                  isDeleted: false,
                  status: { $in: ['APPROVED', 'ACTIVE'] },
                  variants: {
                    $elemMatch: {
                      sku: item.variantSku,
                      stock: { $gte: item.quantity },
                    },
                  },
                },
                {
                  $inc: {
                    'variants.$.stock': -item.quantity,
                    stock: -item.quantity,
                    soldCount: item.quantity,
                  },
                },
                sessionOption({ new: true })
              );
            } else {
              updatedProduct = await Product.findOneAndUpdate(
                {
                  _id: item.productId,
                  stock: { $gte: item.quantity },
                  isDeleted: false,
                  status: { $in: ['APPROVED', 'ACTIVE'] },
                },
                {
                  $inc: { stock: -item.quantity, soldCount: item.quantity },
                },
                sessionOption({ new: true })
              );
            }

            if (!updatedProduct) {
              throw new ApiError(
                400,
                `Insufficient stock for product "${item.productNameSnapshot || item.name || 'item'}". It is sold out or has fewer than ${item.quantity} available.`,
                ERROR_CODES.BAD_REQUEST
              );
            }
            
            const { StockTransaction } = await import('../models/StockTransaction.js');
            await StockTransaction.create([{
              productId: item.productId,
              orderId: order._id,
              suborderId: suborderId,
              quantityChange: -item.quantity,
              transactionType: 'PURCHASE'
            }], createOption);
          }
        }
        vendorIndex++;
      }

      if (order.couponCode) {
        try {
          const { Coupon } = await import('../models/Coupon.js');
          const { couponService } = await import('./couponService.js');
          const usedCoupon = await withSession(Coupon.findOne({ code: order.couponCode.toUpperCase() }));
          if (usedCoupon) {
            await couponService.incrementUsageAtomic(usedCoupon._id, inTransaction ? session : null);
          }
        } catch (couponErr) {
          if (couponErr?.statusCode === 400) throw couponErr;
          console.warn('[PaymentService] Coupon increment notice:', couponErr.message);
        }
      }

      const { financeService } = await import('./financeService.js');
      await financeService.allocateOrderFinances(order._id, inTransaction ? session : null);

      const { fulfillmentService } = await import('./fulfillmentService.js');
      await fulfillmentService.createFulfillmentForOrder(order._id, inTransaction ? session : null);

      if (order.fairCoinsUsed > 0) {
        await fairCoinService.commitRedemption({
          userId: order.userId,
          amount: order.fairCoinsUsed,
          orderId: order._id,
          orderNumber: order.orderNumber,
          description: `Redeemed ${order.fairCoinsUsed} Fair Coins for order discount`,
        }, inTransaction ? session : null);
      }

      if (!order.isBuyNow) {
        const cart = await withSession(Cart.findOne({ userId: order.userId }));
        if (cart) {
          const orderedProductIds = order.items
            .map((i) => (i.productId?._id ? i.productId._id.toString() : (i.productId ? i.productId.toString() : '')))
            .filter(Boolean);

          cart.items = cart.items.filter((item) => {
            const pId = item.productId?._id ? item.productId._id.toString() : (item.productId ? item.productId.toString() : '');
            return !pId || !orderedProductIds.includes(pId);
          });
          cart.couponCode = '';
          cart.discountAmount = 0;
          cart.fairCoinsUsed = 0;
          cart.coinDiscountAmount = 0;
          await cart.save(sessionOption());
        }
      }

      await fairCoinService.processPurchaseReward(order.userId, order._id, order.orderNumber, order.items);
      await mlmRewardService.processPurchaseCommission(order.userId, order._id, order.total);

      if (inTransaction && session) {
        await session.commitTransaction();
        session.endSession();
      }

      taskQueue.enqueue(
        `payment-post-process:${payment._id}`,
        async () => {
          await notificationService.createNotification({
            userId: payment.userId,
            title: 'Payment Successful',
            message: `Your payment of ₹${Number(payment.amount).toFixed(2)} for Order #${order.orderNumber} was processed successfully.`,
            type: 'PAYMENT_SUCCESS',
            link: `/account/orders/${order._id}`
          }, { dedupeKey: `${payment._id}:PAYMENT_SUCCESS` });

          await notificationService.createNotification({
            userId: order.userId,
            title: 'Order Confirmed',
            message: `Your order #${order.orderNumber} has been confirmed and is being processed.`,
            type: 'ORDER_CONFIRMED',
            link: `/account/orders/${order._id}`
          }, { dedupeKey: `${order._id}:ORDER_CONFIRMED` });

          const { emailService } = await import('./emailService.js');
          await Promise.allSettled([
            emailService.sendPaymentReceipt(payment, order),
            emailService.sendOrderConfirmation(order),
            import('./invoiceService.js').then(({ invoiceService }) =>
              invoiceService.generateInvoicesForOrder(order._id)
            ),
            ...vendorOrdersToNotify.map(({ vendor: notifVendor, suborder: notifSuborder }) =>
              emailService.sendVendorNewOrder({ vendor: notifVendor, suborder: notifSuborder, order })
            ),
          ]);
        },
        { dedupeKey: `payment-post:${payment._id}`, maxAttempts: 3, backoffMs: 1000 }
      );

      // Emit real-time Socket.IO events to authorized user, vendor, and admin rooms
      emitToUser(order.userId, 'order:confirmed', {
        orderId: order._id,
        orderNumber: order.orderNumber,
        paymentStatus: 'PAID',
        orderStatus: 'CONFIRMED',
      });
      for (const { vendor: notifVendor, suborder: notifSuborder } of vendorOrdersToNotify) {
        if (notifVendor?._id) {
          emitToVendor(notifVendor._id, 'vendor:new_order', {
            suborderId: notifSuborder._id,
            subOrderNumber: notifSuborder.subOrderNumber,
            orderId: order._id,
            total: notifSuborder.grandTotal,
          });
        }
      }
      emitToAdmins('admin:order_paid', {
        orderId: order._id,
        orderNumber: order.orderNumber,
        amount: payment.amount,
      });

      return payment;
    } catch (error) {
      if (inTransaction && session) {
        await session.abortTransaction();
        session.endSession();
      } else if (typeof payment !== 'undefined' && payment?._id && payment.status === 'PROCESSING') {
        await Payment.updateOne(
          { _id: payment._id, status: 'PROCESSING' },
          { $set: { status: 'FAILED', failureReason: error.message || 'Verification failed' } }
        ).catch(() => {});
      }
      throw error;
    }
  },

  async getPaymentById(paymentId, user) {
    const payment = await Payment.findById(paymentId);
    if (!payment) {
      throw new ApiError(404, 'Payment record not found', ERROR_CODES.NOT_FOUND);
    }

    const isAdmin = ['ADMIN', 'SUPER_ADMIN'].includes(user.role);
    if (!isAdmin && payment.userId.toString() !== user._id.toString()) {
      throw new ApiError(403, 'Access denied: You do not own this payment record', ERROR_CODES.FORBIDDEN);
    }

    return payment;
  },

  async handleWebhook(rawBody, signature) {
    const isValid = Razorpay.validateWebhookSignature(
      rawBody,
      signature,
      env.RAZORPAY_WEBHOOK_SECRET
    );

    if (!isValid) {
      throw new ApiError(400, 'Invalid webhook signature', ERROR_CODES.BAD_REQUEST);
    }

    const event = JSON.parse(rawBody);
    const eventName = event.event;
    const rawBodyHash = crypto.createHash('sha256').update(rawBody).digest('hex').slice(0, 16);
    const eventId = event.id || `${eventName}_${event.payload?.payment?.entity?.id || rawBodyHash}`;

    // Webhook Idempotency Check & Retry Recovery (allow re-processing only if previously FAILED)
    let webhookRecord;
    try {
      webhookRecord = await WebhookEvent.create({
        eventId,
        gateway: 'RAZORPAY',
        eventType: eventName,
        status: 'RECEIVED',
      });
    } catch (err) {
      if (err.code === 11000) {
        webhookRecord = await WebhookEvent.findOneAndUpdate(
          { eventId, gateway: 'RAZORPAY', status: 'FAILED' },
          { $set: { status: 'RECEIVED', error: '' } },
          { new: true }
        );
        if (!webhookRecord) {
          return { received: true, duplicate: true };
        }
      } else {
        throw err;
      }
    }

    try {
      if (eventName === 'payment.captured' || eventName === 'order.paid') {
        const paymentEntity = event.payload.payment.entity;
        const razorpayOrderId = paymentEntity.order_id;
        const razorpayPaymentId = paymentEntity.id;
        const razorpaySignature = 'webhook_verified';

        // Check amount consistency between gateway event and recorded payment order
        const existingPayment = await Payment.findOne({ razorpayOrderId });
        if (existingPayment) {
          const expectedPaise = Math.round(Number(existingPayment.amount) * 100);
          if (paymentEntity.amount && Number(paymentEntity.amount) !== expectedPaise) {
            existingPayment.status = 'FAILED';
            existingPayment.failureReason = `Captured amount mismatch: expected ${expectedPaise} paise, received ${paymentEntity.amount} paise`;
            await existingPayment.save();
            throw new ApiError(400, 'Payment amount mismatch between gateway and order', ERROR_CODES.BAD_REQUEST);
          }
        }

        await this.verifyPaymentSignature({
          razorpayOrderId,
          razorpayPaymentId,
          razorpaySignature,
          isInternalWebhook: true,
        });
      }

      if (eventName === 'payment.failed') {
        const paymentEntity = event.payload.payment.entity;
        const razorpayOrderId = paymentEntity.order_id;
        const failureReason = paymentEntity.error_description || 'Payment failed';

        const payment = await Payment.findOne({ razorpayOrderId });
        if (payment && payment.status !== 'CAPTURED' && payment.status !== 'SUCCESS') {
          payment.status = 'FAILED';
          payment.failureReason = failureReason;
          await payment.save();

          const order = await Order.findByIdAndUpdate(payment.orderId, {
            paymentStatus: 'FAILED',
          });

          // Release any reserved Fair Coins
          if (order && order.fairCoinsUsed > 0) {
            try {
              await fairCoinService.releaseReservedCoins({
                userId: order.userId,
                amount: order.fairCoinsUsed,
              });
            } catch (releaseErr) {
              console.error('Failed to release reserved coins on payment failure webhook:', releaseErr);
            }
          }

          try {
            await notificationService.createNotification({
              userId: payment.userId,
              title: 'Payment Failed',
              message: `Your payment of ₹${Number(payment.amount).toFixed(2)} failed. Reason: ${failureReason}`,
              type: 'PAYMENT_FAILED',
              link: payment.orderId ? `/account/orders/${payment.orderId}` : '/account/wallet'
            }, { dedupeKey: `${payment._id}:PAYMENT_FAILED` });
          } catch (err) {
            console.error('Payment failure notification failed:', err);
          }
        }
      }

      webhookRecord.status = 'PROCESSED';
      webhookRecord.processedAt = new Date();
      await webhookRecord.save();
    } catch (procErr) {
      webhookRecord.status = 'FAILED';
      webhookRecord.error = procErr.message;
      await webhookRecord.save();
      throw procErr;
    }

    return { received: true };
  }
};
