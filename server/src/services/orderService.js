import mongoose from 'mongoose';
import { Order } from '../models/Order.js';
import { VendorOrder } from '../models/VendorOrder.js';
import { Product } from '../models/Product.js';
import { Cart } from '../models/Cart.js';
import { Vendor } from '../models/Vendor.js';
import { User } from '../models/User.js';
import { UserAddress } from '../models/UserAddress.js';
import { StockTransaction } from '../models/StockTransaction.js';
import { CustomerShopAttribution } from '../models/CustomerShopAttribution.js';
import { VendorLedger } from '../models/VendorLedger.js';
import { PlatformLedger } from '../models/PlatformLedger.js';
import { Settings } from '../models/Settings.js';
import { fairCoinService } from './fairCoinService.js';
import { mlmRewardService } from './mlmRewardService.js';
import { priceService } from './priceService.js';
import { couponService } from './couponService.js';
import { cartService } from './cartService.js';
import { moneyUtils } from '../utils/moneyUtils.js';
import { ApiError } from '../utils/ApiError.js';
import { ERROR_CODES } from '../constants/responseCodes.js';
import { platformCommissionService } from './platformCommissionService.js';
import { taskQueue } from '../jobs/taskQueue.js';
import { emitToUser, emitToVendor, emitToAdmins } from '../realtime/socketServer.js';

async function restoreItemsStockAtomic(items = [], { orderId = null, suborderId = null } = {}) {
  if (!Array.isArray(items) || items.length === 0) return;
  for (const item of items) {
    const qty = Number(item.quantity) || 0;
    if (!item.productId || qty <= 0) continue;
    const hasVariantSku = Boolean(item.variantSku && String(item.variantSku).trim());
    if (hasVariantSku) {
      await Product.updateOne(
        { _id: item.productId, 'variants.sku': item.variantSku },
        { $inc: { 'variants.$.stock': qty, stock: qty } }
      );
    } else {
      await Product.updateOne(
        { _id: item.productId },
        { $inc: { stock: qty } }
      );
    }
    await StockTransaction.create({
      productId: item.productId,
      orderId,
      suborderId,
      quantityChange: qty,
      transactionType: 'RETURN',
    });
  }
}

export const orderService = {
  async createOrder(userId, { shippingAddressId, shippingAddress, paymentMethod = 'RAZORPAY', fairCoinsToRedeem = 0, selectedItemKeys = [], buyNowItem = null, idempotencyKey }) {
    const normalizedIdempotencyKey = idempotencyKey
      ? String(idempotencyKey).trim().slice(0, 128)
      : undefined;

    if (normalizedIdempotencyKey) {
      const existingOrder = await Order.findOne({
        userId,
        idempotencyKey: normalizedIdempotencyKey,
        orderStatus: { $ne: 'CANCELLED' },
      });
      if (existingOrder) {
        return existingOrder;
      }
    }
    // Reject Cash on Delivery — only online payments (UPI / NetBanking / Cards via Razorpay) are permitted
    if (String(paymentMethod || 'RAZORPAY').toUpperCase() === 'COD') {
      throw new ApiError(
        400,
        'Cash on Delivery (COD) is not available. Please complete your purchase using UPI, NetBanking, or Card.',
        ERROR_CODES.BAD_REQUEST
      );
    }

    // 0. Validate Fair Coins redemption limit and user ownership
    let coinsNum = Number(fairCoinsToRedeem) || 0;
    let coinsReserved = false;
    if (isNaN(coinsNum) || coinsNum < 0 || !Number.isInteger(coinsNum)) {
      throw new ApiError(
        400,
        'Invalid Fair Coins amount. Must be a non-negative whole number.',
        ERROR_CODES.BAD_REQUEST
      );
    }

    if (coinsNum > 0) {
      const userDoc = await User.findById(userId).select('fairCoinBalance fairCoinReserved');
      if (!userDoc) {
        throw new ApiError(404, 'User not found', ERROR_CODES.NOT_FOUND);
      }
      const availableBalance = Math.max(0, (userDoc.fairCoinBalance || 0) - (userDoc.fairCoinReserved || 0));
      if (coinsNum > availableBalance) {
        throw new ApiError(
          400,
          `You cannot redeem more than your available balance of ${availableBalance} Fair Coins.`,
          ERROR_CODES.BAD_REQUEST
        );
      }
    }

    const isBuyNow = Boolean(buyNowItem?.productId);
    let cart = null;
    let itemsToProcess = [];

    if (isBuyNow) {
      const directQty = Number(buyNowItem.quantity || 1);
      if (!Number.isInteger(directQty) || directQty < 1) {
        throw new ApiError(400, 'Invalid quantity for Buy Now order.', ERROR_CODES.BAD_REQUEST);
      }
      const directProd = await Product.findById(buyNowItem.productId).populate('vendorId');
      if (!directProd || !['APPROVED', 'ACTIVE'].includes(directProd.status)) {
        throw new ApiError(400, 'Product is no longer available', ERROR_CODES.BAD_REQUEST);
      }
      const directPricing = priceService.getEffectiveProductPrice(directProd, buyNowItem.variantSku || '');
      if (directPricing.stock < directQty) {
        throw new ApiError(400, `Insufficient stock. Only ${directPricing.stock} available.`, ERROR_CODES.BAD_REQUEST);
      }
      itemsToProcess = [
        {
          productId: directProd,
          variantSku: buyNowItem.variantSku || '',
          quantity: directQty,
          price: directPricing.sellingPrice,
        },
      ];
    } else {
      // 1. Get raw cart
      cart = await Cart.findOne({ userId }).populate('items.productId');
      if (!cart || cart.items.length === 0) {
        throw new ApiError(400, 'Your cart is empty', ERROR_CODES.BAD_REQUEST);
      }

      const getProductIdStr = (item) => {
        if (!item || !item.productId) return '';
        if (typeof item.productId === 'object') {
          return item.productId._id ? item.productId._id.toString() : (item.productId.id ? item.productId.id.toString() : '');
        }
        return String(item.productId);
      };

      // Filter items based on selectedItemKeys if provided
      itemsToProcess = cart.items;
      if (Array.isArray(selectedItemKeys) && selectedItemKeys.length > 0) {
        itemsToProcess = cart.items.filter((item) => {
          const pId = getProductIdStr(item);
          const key = `${pId}-${item.variantSku || ''}`;
          return selectedItemKeys.includes(key) || (pId && selectedItemKeys.includes(pId));
        });
        if (itemsToProcess.length === 0) {
          throw new ApiError(400, 'No selected items found in your cart to checkout', ERROR_CODES.BAD_REQUEST);
        }
      }
    }

    // 2. Fetch the delivery address snapshot
    let addressSnapshot = null;
    if (shippingAddressId) {
      const addressDoc = await UserAddress.findOne({ _id: shippingAddressId, userId });
      if (!addressDoc) throw new ApiError(400, 'Invalid delivery address selected', ERROR_CODES.BAD_REQUEST);
      addressSnapshot = addressDoc.toObject();
      delete addressSnapshot._id;
      delete addressSnapshot.__v;
    } else if (shippingAddress) {
      addressSnapshot = shippingAddress;
    } else {
      throw new ApiError(400, 'Delivery address is required', ERROR_CODES.BAD_REQUEST);
    }

    const maxTxAttempts = 3;
    for (let txAttempt = 1; txAttempt <= maxTxAttempts; txAttempt += 1) {
      const orderNumber = `FK${Date.now()}${Math.floor(100 + Math.random() * 900)}`;
      const publicOrderId = `ORD-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
      coinsReserved = false;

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
      // 3. Calculate items and validate stock strictly inside transaction (single batched Product lookup)
      let itemsSubtotal = 0;
      const items = [];
      const itemsByVendor = {};

      const productIds = [
        ...new Set(
          itemsToProcess
            .map((it) => (it.productId?._id || it.productId)?.toString())
            .filter(Boolean)
        ),
      ];
      const fetchedProducts = await withSession(
        Product.find({ _id: { $in: productIds } }).populate('vendorId')
      );
      const productMap = new Map(fetchedProducts.map((p) => [p._id.toString(), p]));

      for (const item of itemsToProcess) {
        const lookupId = (item.productId?._id || item.productId)?.toString();
        const prod = lookupId ? productMap.get(lookupId) : null;
        
        if (!prod || !['APPROVED', 'ACTIVE'].includes(prod.status)) {
          throw new ApiError(400, `Product is no longer available: ${prod?.name || 'Item'}`, ERROR_CODES.BAD_REQUEST);
        }

        const isSuperAdminProduct = prod.sourceType === 'SUPER_ADMIN' || !prod.vendorId;
        if (!isSuperAdminProduct) {
          const vStatus = prod.vendorId?.status;
          if (!prod.vendorId || (vStatus !== 'APPROVED' && vStatus !== 'ACTIVE')) {
            throw new ApiError(400, `Vendor for ${prod.name} is currently not eligible to sell`, ERROR_CODES.BAD_REQUEST);
          }
        }

        const pricing = priceService.getEffectiveProductPrice(prod, item.variantSku);
        
        if (item.price !== pricing.sellingPrice) {
          throw new ApiError(
            400,
            `Prices have changed for some items (e.g. ${prod.name}). Please review your cart.`,
            ERROR_CODES.BAD_REQUEST
          );
        }

        if (pricing.stock < item.quantity) {
          throw new ApiError(400, `Insufficient stock for product: ${prod.name}`, ERROR_CODES.BAD_REQUEST);
        }

        const lineTotal = pricing.sellingPrice * item.quantity;
        itemsSubtotal += lineTotal;

        const vendorIdStr = isSuperAdminProduct ? 'SUPER_ADMIN' : (prod.vendorId?._id?.toString() || prod.vendorId?.toString() || 'SUPER_ADMIN');
        const vendorData = prod.vendorId;

        const orderItem = {
          productId: prod._id,
          vendorId: isSuperAdminProduct ? null : (prod.vendorId?._id || prod.vendorId),
          name: prod.name,
          productNameSnapshot: prod.name,
          skuSnapshot: prod.sku,
          price: pricing.sellingPrice,
          unitPrice: pricing.sellingPrice,
          quantity: item.quantity,
          taxSnapshot: prod.taxRate || 0,
          discountSnapshot: pricing.discountAmount || 0,
          lineTotal,
          commissionRate: 6,
          platformFeeRate: 0,
          platformFeeAmount: 0,
          remainingAfterPlatformFee: lineTotal,
          productCommissionRate: 6,
          productCommissionAmount: 0,
          platformCommission: 0,
          vendorShare: lineTotal,
          settlementStatus: 'PENDING_DELIVERY',
          variantSku: item.variantSku,
          image: prod.images?.[0] || '',
          productImageSnapshot: prod.images?.[0] || '',
        };

        items.push(orderItem);

        if (!itemsByVendor[vendorIdStr]) {
          itemsByVendor[vendorIdStr] = {
            vendorId: isSuperAdminProduct ? null : (prod.vendorId?._id || prod.vendorId),
            vendorNameSnapshot: isSuperAdminProduct ? 'BAAPOO MART Direct' : (vendorData?.storeName || 'Vendor'),
            businessNameSnapshot: isSuperAdminProduct ? 'BAAPOO MART Super Admin' : (vendorData?.businessName || 'Business'),
            items: [],
            vendorSubtotal: 0
          };
        }
        itemsByVendor[vendorIdStr].items.push(orderItem);
        itemsByVendor[vendorIdStr].vendorSubtotal += lineTotal;
      }

      // Two-stage order commission calculation:
      // Stage 1: Fixed 5% Platform Fee on total order sales
      // Stage 2: (Total Number of Products * 5%) on remaining amount after platform fee
      const hasReferrerByVendor = {};
      for (const vId of Object.keys(itemsByVendor)) {
        if (vId === 'SUPER_ADMIN') continue;
        const directReferrerVendor = await platformCommissionService.getDirectReferrerVendor(vId, session);
        if (directReferrerVendor) {
          hasReferrerByVendor[vId] = directReferrerVendor;
        }
      }

      const { summary: orderCommissionSummary, itemBreakdowns } = platformCommissionService.calculateOrderCommission(
        items,
        hasReferrerByVendor
      );

      items.forEach((item, idx) => {
        const b = itemBreakdowns[idx];
        if (!b) return;
        const vId = item.vendorId ? item.vendorId.toString() : null;
        const refV = vId ? hasReferrerByVendor[vId] : null;
        item.platformFeeRate = b.platformFeeRate;
        item.platformFeeAmount = b.platformFeeAmount;
        item.remainingAfterPlatformFee = b.remainingAfterPlatformFee;
        item.productCommissionRate = b.productCommissionRate;
        item.productCommissionAmount = b.productCommissionAmount;
        item.commissionRate = b.commissionRate;
        item.platformCommission = b.platformCommission;
        item.vendorShare = b.vendorShare;
        item.referrerVendorId = refV ? refV._id : null;
        item.referralCommissionRate = b.referralRate;
        item.referralCommission = b.referralCommission;
        if (refV) {
          item.referralSettlementStatus = 'PENDING_DELIVERY';
        }
      });

      // 4. Handle Coupon discount verification
      let discountTotal = 0;
      let targetCouponId = null;
      if (!isBuyNow && cart?.couponCode) {
        const validation = await couponService.validateCoupon({
          code: cart.couponCode,
          userId,
          items: itemsToProcess,
        }, inTransaction ? session : null);

        if (cart.discountAmount !== validation.discountAmount) {
          throw new ApiError(
            400,
            'Coupon discount has changed. Please review your cart.',
            ERROR_CODES.BAD_REQUEST
          );
        }
        discountTotal = validation.discountAmount;
        targetCouponId = validation.coupon._id;
      }

      // 5. Handle Fair Coins redemption discount (Fixed rate: 10 Fair Coins = ₹1)
      let coinDiscount = 0;
      if (coinsNum > 0) {
        const { FAIR_COIN_CONVERSION } = await import('../constants/coinConstants.js');
        const coinsPerRupee = FAIR_COIN_CONVERSION.COINS_PER_RUPEE; // 10
        coinDiscount = Math.floor(coinsNum / coinsPerRupee);

        // Redemption validation: payable amount must never become negative
        const netOrderValue = Math.max(0, itemsSubtotal - discountTotal);
        if (coinDiscount > netOrderValue) {
          coinDiscount = netOrderValue;
          coinsNum = coinDiscount * coinsPerRupee;
        }

        // Reserve coins safely for online checkout to prevent concurrent orders from spending the same balance
        if (paymentMethod !== 'COD' && coinsNum > 0) {
          await fairCoinService.reserveCoins({ userId, amount: coinsNum }, inTransaction ? session : null);
          coinsReserved = true;
        }
      }

      // Dynamic live Delhivery delivery fee calculation per vendor parcel so customer covers 100% of courier charges
      let shippingTotal = 45; // Fallback base fee if pincode missing
      const shippingByVendor = {};
      const destPin = addressSnapshot.postalCode || addressSnapshot.zip || addressSnapshot.pincode;
      if (destPin && String(destPin).trim().length === 6) {
        try {
          const { delhiveryProvider } = await import('./courier/delhiveryProvider.js');
          const { VendorShippingAddress } = await import('../models/VendorShippingAddress.js');
          let computedShipping = 0;

          const vendorEntries = Object.entries(itemsByVendor);
          const shippingResults = await Promise.all(
            vendorEntries.map(async ([vId, vData]) => {
              let originPin = '628502';
              if (vId && vId !== 'SUPER_ADMIN') {
                const vAddr = await VendorShippingAddress.findOne({ vendorId: vId, isDefault: true, status: 'ACTIVE' }).select('pincode').lean();
                if (vAddr?.pincode) originPin = vAddr.pincode;
              } else if (vId === 'SUPER_ADMIN') {
                const saAddr = await VendorShippingAddress.findOne({ sourceType: 'SUPER_ADMIN', status: 'ACTIVE' }).sort({ isDefault: -1, createdAt: -1 }).select('pincode').lean();
                if (saAddr?.pincode) originPin = saAddr.pincode;
              }

              let vendorWeightKg = 0;
              for (const it of vData.items) {
                const prod = productMap.get(it.productId.toString());
                let unitKg = 0.5;
                if (prod?.weight > 0) {
                  const unit = (prod.weightUnit || 'KG').toUpperCase();
                  unitKg = unit === 'GRAM' ? prod.weight / 1000 : unit === 'LBS' ? prod.weight * 0.453592 : unit === 'OZ' ? prod.weight * 0.0283495 : prod.weight;
                }
                vendorWeightKg += unitKg * (Number(it.quantity) || 1);
              }
              vendorWeightKg = Math.max(vendorWeightKg, 0.5);

              const serv = await delhiveryProvider.getServiceability(originPin, String(destPin).trim(), vendorWeightKg, 0);
              const vendorRate = serv?.availableCouriers?.[0]?.rate ? Number(serv.availableCouriers[0].rate) : 45;
              return { vId, rate: Math.round(vendorRate * 100) / 100 };
            })
          );

          for (const { vId, rate } of shippingResults) {
            shippingByVendor[vId] = rate;
            computedShipping += rate;
          }

          if (computedShipping > 0) {
            shippingTotal = Math.round(computedShipping * 100) / 100;
          }
        } catch (e) {
          console.warn('[orderService] Failed to calculate dynamic shipping rate, using standard base fee:', e.message);
        }
      }

      const taxTotal = 0; // Future module compatibility
      const grandTotal = Math.max(0, itemsSubtotal + taxTotal + shippingTotal - discountTotal - coinDiscount);

      const attribution = await CustomerShopAttribution.findOne({ customerUserId: userId, status: 'ACTIVE' });
      const customerAttributionId = attribution ? attribution._id : null;
      const attributedShopId = attribution ? attribution.shopId : null;

      const normalizedAddress = {
        name: addressSnapshot.name || addressSnapshot.recipientName || '',
        phone: addressSnapshot.phone || '',
        street: addressSnapshot.street || addressSnapshot.streetAddress || addressSnapshot.addressLine1 || '',
        streetAddress: addressSnapshot.streetAddress || addressSnapshot.street || addressSnapshot.addressLine1 || '',
        city: addressSnapshot.city || '',
        state: addressSnapshot.state || '',
        zip: addressSnapshot.zip || addressSnapshot.postalCode || '',
        postalCode: addressSnapshot.postalCode || addressSnapshot.zip || '',
        country: addressSnapshot.country || 'India',
      };

      // 6. Create Master Order
      const parentOrder = await Order.create([{
        orderNumber,
        publicOrderId,
        userId,
        items,
        shippingAddress: normalizedAddress, // backward compat
        billingAddress: normalizedAddress, // backward compat
        deliveryAddressSnapshot: addressSnapshot,
        subtotal: itemsSubtotal,
        itemsSubtotal,
        discount: discountTotal,
        discountTotal,
        coinDiscount,
        fairCoinsUsed: coinsNum,
        shippingFee: shippingTotal,
        shippingTotal,
        tax: taxTotal,
        taxTotal,
        total: grandTotal,
        grandTotal,
        paymentMethod,
        paymentStatus: 'PENDING',
        orderStatus: paymentMethod === 'COD' ? 'CONFIRMED' : 'PENDING',
        ...(normalizedIdempotencyKey ? { idempotencyKey: normalizedIdempotencyKey } : {}),
        couponCode: !isBuyNow && cart?.couponCode ? cart.couponCode : '',
        isBuyNow,
        customerAttributionId,
        attributedShopId, // backward compat
        commissionSummary: orderCommissionSummary,
      }], createOption);

      const masterOrder = parentOrder[0];

      // 7. Post-order processing for COD immediately
      if (paymentMethod === 'COD') {
        if (targetCouponId) {
          await couponService.incrementUsageAtomic(targetCouponId, inTransaction ? session : null);
        }

        if (coinsNum > 0) {
          await fairCoinService.debitCoinsCod({
            userId,
            amount: coinsNum,
            orderId: masterOrder._id,
            orderNumber: masterOrder.orderNumber,
          }, inTransaction ? session : null);
        }

        let vendorIndex = 1;
        const parcelKeys = Object.keys(itemsByVendor);
        const totalParcelCount = parcelKeys.length;
        let allocatedShippingSoFar = 0;

        // Split Multi-Vendor (and Super Admin Direct) Sub-Orders
        for (const [vId, vData] of Object.entries(itemsByVendor)) {
          if (vId === 'SUPER_ADMIN') {
            const saSuborderNum = `${publicOrderId}-SA01`;
            const saShipping = shippingByVendor[vId] !== undefined
              ? shippingByVendor[vId]
              : (totalParcelCount <= 1
                ? shippingTotal
                : Math.max(0, Math.round((shippingTotal / totalParcelCount) * 100) / 100));
            allocatedShippingSoFar = Math.round((allocatedShippingSoFar + saShipping) * 100) / 100;

            const saSubOrder = await VendorOrder.create([{
              publicSuborderId: saSuborderNum,
              subOrderNumber: saSuborderNum,
              parentOrderId: masterOrder._id,
              vendorId: null,
              sourceType: 'SUPER_ADMIN',
              vendorNameSnapshot: 'BAAPOO MART Direct',
              businessNameSnapshot: 'BAAPOO MART Official Store',
              userId,
              items: vData.items,
              subtotal: vData.vendorSubtotal,
              itemsSubtotal: vData.vendorSubtotal,
              taxTotal: 0,
              discountTotal: 0,
              shippingTotal: saShipping,
              grandTotal: vData.vendorSubtotal,
              commissionRate: 0,
              eligibleItemCount: vData.items.reduce((sum, item) => sum + (Number(item.quantity) || 1), 0),
              platformCommission: 0,
              referrerVendorId: null,
              referralCommissionRate: 0,
              referralCommission: 0,
              referralSettlementStatus: 'NONE',
              vendorEarning: vData.vendorSubtotal,
              status: 'CONFIRMED',
              settlementStatus: 'ELIGIBLE',
            }], createOption);

            for (const item of vData.items) {
              const updatedProduct = await Product.findOneAndUpdate(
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

              if (!updatedProduct) {
                throw new ApiError(
                  400,
                  `Insufficient stock for product "${item.productNameSnapshot || item.name || 'item'}". Only limited stock available.`,
                  ERROR_CODES.BAD_REQUEST
                );
              }

              await StockTransaction.create([{
                productId: item.productId,
                orderId: masterOrder._id,
                suborderId: saSubOrder[0]._id,
                quantityChange: -item.quantity,
                transactionType: 'PURCHASE'
              }], createOption);
            }
            continue;
          }
          
          const directReferrerVendor = hasReferrerByVendor[vId] || null;
          const hasReferrer = Boolean(directReferrerVendor);
          const vendorTotalUnits = vData.items.reduce((sum, item) => sum + (Number(item.quantity) || 1), 0);
          const platformFeeAmount = Number(vData.items.reduce((sum, item) => sum + (Number(item.platformFeeAmount) || 0), 0).toFixed(2));
          const remainingAfterPlatformFee = Number(vData.items.reduce((sum, item) => sum + (Number(item.remainingAfterPlatformFee) || 0), 0).toFixed(2));
          const productCommissionRate = orderCommissionSummary.productCommissionRate;
          const productCommissionAmount = Number(vData.items.reduce((sum, item) => sum + (Number(item.productCommissionAmount) || 0), 0).toFixed(2));
          const platformCommission = Number(vData.items.reduce((sum, item) => sum + (Number(item.platformCommission) || 0), 0).toFixed(2));
          const referralRate = hasReferrer ? 3 : 0;
          const referralCommission = Number(vData.items.reduce((sum, item) => sum + (Number(item.referralCommission) || 0), 0).toFixed(2));
          const vendorEarning = Number(vData.items.reduce((sum, item) => sum + (Number(item.vendorShare) || 0), 0).toFixed(2));
          const commissionRate = productCommissionRate;

          const suborderNum = `${publicOrderId}-V${String(vendorIndex).padStart(2, '0')}`;
          const nonAdminTotalCount = parcelKeys.filter((id) => id !== 'SUPER_ADMIN').length;
          const suborderShipping = shippingByVendor[vId] !== undefined
            ? shippingByVendor[vId]
            : (nonAdminTotalCount <= 1 && totalParcelCount <= 1
              ? shippingTotal
              : (vendorIndex === nonAdminTotalCount
                ? Math.max(0, Math.round((shippingTotal - allocatedShippingSoFar) * 100) / 100)
                : Math.round((shippingTotal / Math.max(1, totalParcelCount)) * 100) / 100));
          allocatedShippingSoFar = Math.round((allocatedShippingSoFar + suborderShipping) * 100) / 100;

          const subOrder = await VendorOrder.create([{
            publicSuborderId: suborderNum,
            subOrderNumber: suborderNum,
            parentOrderId: masterOrder._id,
            vendorId: vId,
            vendorNameSnapshot: vData.vendorNameSnapshot,
            businessNameSnapshot: vData.businessNameSnapshot,
            userId,
            items: vData.items,
            subtotal: vData.vendorSubtotal,
            itemsSubtotal: vData.vendorSubtotal,
            taxTotal: 0,
            discountTotal: 0,
            shippingTotal: suborderShipping,
            grandTotal: vData.vendorSubtotal,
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
            vendorEarning,
            status: 'CONFIRMED',
            settlementStatus: 'PENDING_DELIVERY',
          }], createOption);

          vendorIndex++;

          // Reduce product stock atomically with concurrency lock & track history
          for (const item of vData.items) {
            const hasVariantSku = Boolean(item.variantSku && String(item.variantSku).trim());
            const updatedProduct = hasVariantSku
              ? await Product.findOneAndUpdate(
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
                )
              : await Product.findOneAndUpdate(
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

            if (!updatedProduct) {
              throw new ApiError(
                400,
                `Insufficient stock for product "${item.productNameSnapshot || item.name || 'item'}". Only limited stock available.`,
                ERROR_CODES.BAD_REQUEST
              );
            }

            await StockTransaction.create([{
              productId: item.productId,
              orderId: masterOrder._id,
              suborderId: subOrder[0]._id,
              quantityChange: -item.quantity,
              transactionType: 'PURCHASE'
            }], createOption);
          }
        }

        // Clear only ordered items from User Cart, keeping unselected items intact
        const orderedProductIds = itemsToProcess
          .map((i) => getProductIdStr(i))
          .filter(Boolean);

        const remainingItems = cart.items.filter((i) => {
          const pId = getProductIdStr(i);
          return !pId || !orderedProductIds.includes(pId);
        });

        await Cart.findOneAndUpdate(
          { userId },
          {
            $set: {
              items: remainingItems,
              couponCode: '',
              discountAmount: 0,
              fairCoinsUsed: 0,
              coinDiscountAmount: 0,
            },
          },
          sessionOption()
        );

        // Record 5% platform commission snapshot and pending settlements
        await platformCommissionService.recordOrderCommission(masterOrder._id, inTransaction ? session : null);
      }

      if (inTransaction && session) {
        await session.commitTransaction();
        session.endSession();
      }

      if (paymentMethod === 'COD') {
        taskQueue.enqueue(
          `cod-post-process:${masterOrder._id}`,
          async () => {
            const { fulfillmentService } = await import('./fulfillmentService.js');
            const { emailService } = await import('./emailService.js');
            await fulfillmentService.createFulfillmentForOrder(masterOrder._id);
            const createdSuborders = await VendorOrder.find({
              parentOrderId: masterOrder._id,
              vendorId: { $ne: null },
            }).lean();
            for (const so of createdSuborders) {
              await emailService.sendVendorNewOrder({ suborder: so, order: masterOrder });
            }
            await fairCoinService.processPurchaseReward(
              userId,
              masterOrder._id,
              masterOrder.orderNumber,
              masterOrder.items || items
            );
            await mlmRewardService.processPurchaseCommission(userId, masterOrder._id, grandTotal);
          },
          { dedupeKey: `cod-post:${masterOrder._id}`, maxAttempts: 3, backoffMs: 1000 }
        );
      }

      emitToUser(userId, 'order:created', {
        orderId: masterOrder._id,
        orderNumber: masterOrder.orderNumber,
        orderStatus: masterOrder.orderStatus,
      });
      emitToAdmins('admin:order_created', {
        orderId: masterOrder._id,
        orderNumber: masterOrder.orderNumber,
        total: masterOrder.grandTotal,
      });

      return masterOrder;

      } catch (error) {
        if (coinsReserved && !inTransaction) {
          try {
            await fairCoinService.releaseReservedCoins({ userId, amount: coinsNum });
          } catch (releaseErr) {
            console.error('Failed to release reserved coins on order creation error:', releaseErr);
          }
        }
        if (inTransaction && session) {
          try {
            await session.abortTransaction();
          } catch (_) {}
          session.endSession();
        }

        // Duplicate idempotencyKey raced concurrently: return the winner order cleanly
        if (error?.code === 11000 && normalizedIdempotencyKey) {
          const winnerOrder = await Order.findOne({
            userId,
            idempotencyKey: normalizedIdempotencyKey,
            orderStatus: { $ne: 'CANCELLED' },
          });
          if (winnerOrder) {
            return winnerOrder;
          }
        }

        // Transient MongoDB write conflict (code 112) or TransientTransactionError: retry cleanly
        const isTransientTx =
          error?.code === 112 ||
          (Array.isArray(error?.errorLabels) &&
            (error.errorLabels.includes('TransientTransactionError') ||
              error.errorLabels.includes('UnknownTransactionCommitResult')));

        if (isTransientTx && txAttempt < maxTxAttempts) {
          await new Promise((r) => setTimeout(r, 30 * txAttempt + Math.floor(Math.random() * 40)));
          continue;
        }

        throw error;
      }
    }
  },

  async getUserOrders(userId, { limit = 100 } = {}) {
    const safeLimit = Math.min(200, Math.max(1, Number(limit) || 100));
    const orders = await Order.find({ userId }).sort({ createdAt: -1 }).limit(safeLimit).lean();
    if (orders.length === 0) return [];

    const orderIds = orders.map((o) => o._id);
    const suborders = await VendorOrder.find({ parentOrderId: { $in: orderIds } })
      .select('parentOrderId publicSuborderId vendorNameSnapshot grandTotal status items')
      .lean();

    const subordersByParent = new Map();
    for (const sub of suborders) {
      const key = sub.parentOrderId.toString();
      if (!subordersByParent.has(key)) subordersByParent.set(key, []);
      subordersByParent.get(key).push(sub);
    }

    for (const order of orders) {
      order.vendorSuborders = subordersByParent.get(order._id.toString()) || [];
    }
    return orders;
  },

  async getOrderById(orderId, userId) {
    const order = await Order.findOne({ _id: orderId, userId }).lean();
    if (!order) throw new ApiError(404, 'Order not found', ERROR_CODES.NOT_FOUND);

    const vendorOrders = await VendorOrder.find({ parentOrderId: order._id }).lean();
    return { order, vendorOrders };
  },

  async updateOrderStatus(id, status, user, ip = '') {
    const validStatuses = [
      'PENDING', 'CONFIRMED', 'PROCESSING', 'PACKED', 'SHIPPED', 
      'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED', 'RETURN_REQUESTED', 
      'RETURNED', 'REFUNDED'
    ];

    if (!validStatuses.includes(status)) {
      throw new ApiError(400, 'Invalid status value', ERROR_CODES.BAD_REQUEST);
    }

    const ALLOWED_ORDER_TRANSITIONS = {
      PENDING: ['CONFIRMED', 'CANCELLED'],
      CONFIRMED: ['PROCESSING', 'CANCELLED'],
      PROCESSING: ['PACKED', 'CANCELLED'],
      PACKED: ['SHIPPED', 'CANCELLED'],
      SHIPPED: ['OUT_FOR_DELIVERY', 'DELIVERED', 'RETURNED'],
      OUT_FOR_DELIVERY: ['DELIVERED', 'PROCESSING', 'CANCELLED', 'RETURNED'],
      DELIVERED: ['RETURN_REQUESTED', 'RETURNED'],
      RETURN_REQUESTED: ['RETURNED', 'DELIVERED'],
      RETURNED: ['REFUNDED'],
      CANCELLED: [],
      REFUNDED: [],
    };

    let parentOrder = await Order.findById(id);
    let vendorOrder = await VendorOrder.findById(id);

    if (!parentOrder && !vendorOrder) {
      throw new ApiError(404, 'Order not found', ERROR_CODES.NOT_FOUND);
    }

    const currentStatus = parentOrder ? parentOrder.orderStatus : vendorOrder.status;

    // Idempotency: if already in desired status, return immediately
    if (currentStatus === status) {
      return parentOrder ? { order: parentOrder } : { vendorOrder };
    }

    const allowed = ALLOWED_ORDER_TRANSITIONS[currentStatus] || [];
    if (!allowed.includes(status)) {
      throw new ApiError(400, `Invalid order status transition from ${currentStatus} to ${status}`, ERROR_CODES.BAD_REQUEST);
    }

    const { AuditLog } = await import('../models/AuditLog.js');
    const { Vendor } = await import('../models/Vendor.js');
    const { SuborderStatusHistory } = await import('../models/SuborderStatusHistory.js');

    const isAdmin = ['ADMIN', 'SUPER_ADMIN'].includes(user.role);

    if (isAdmin) {
      if (parentOrder) {
        parentOrder.orderStatus = status;
        await parentOrder.save();

        const suborders = await VendorOrder.find({ parentOrderId: parentOrder._id });
        for (const so of suborders) {
          const oldStatus = so.status;
          so.status = status;
          await so.save();
          await SuborderStatusHistory.create({
            suborderId: so._id,
            previousStatus: oldStatus,
            newStatus: status,
            changedBy: user._id,
            reason: 'Admin bulk update'
          });
        }

        if (status === 'DELIVERED') {
          await platformCommissionService.onOrderDelivered(parentOrder._id);
        } else if (status === 'CANCELLED') {
          if (parentOrder.paymentStatus === 'PAID' || parentOrder.paymentMethod === 'COD') {
            await restoreItemsStockAtomic(parentOrder.items, { orderId: parentOrder._id });
          } else if (parentOrder.fairCoinsUsed > 0) {
            await fairCoinService.releaseReservedCoins({ userId: parentOrder.userId, amount: parentOrder.fairCoinsUsed });
          }
          await platformCommissionService.onOrderCancelled(parentOrder._id);
        }

        await AuditLog.create({
          userId: user._id,
          action: `ADMIN_UPDATE_ORDER_STATUS_${status}`,
          entity: 'Order',
          newValue: status,
          ipAddress: ip,
        });

        emitToUser(parentOrder.userId, 'order:status_updated', {
          orderId: parentOrder._id,
          orderNumber: parentOrder.orderNumber,
          orderStatus: status,
        });
        emitToAdmins('admin:order_status_updated', { orderId: parentOrder._id, orderStatus: status });

        return { order: parentOrder };
      } else {
        const oldStatus = vendorOrder.status;
        vendorOrder.status = status;
        await vendorOrder.save();

        await SuborderStatusHistory.create({
          suborderId: vendorOrder._id,
          previousStatus: oldStatus,
          newStatus: status,
          changedBy: user._id,
          reason: 'Admin suborder update'
        });

        if (status === 'DELIVERED') {
          await platformCommissionService.onOrderDelivered(vendorOrder._id);
        } else if (status === 'CANCELLED') {
          const parent = await Order.findById(vendorOrder.parentOrderId).select('paymentStatus paymentMethod').lean();
          if (parent?.paymentStatus === 'PAID' || parent?.paymentMethod === 'COD') {
            await restoreItemsStockAtomic(vendorOrder.items, {
              orderId: vendorOrder.parentOrderId,
              suborderId: vendorOrder._id,
            });
          }
          await platformCommissionService.onOrderCancelled(vendorOrder._id);
        }

        await AuditLog.create({
          userId: user._id,
          action: `ADMIN_UPDATE_VENDOR_ORDER_STATUS_${status}`,
          entity: 'VendorOrder',
          newValue: status,
          ipAddress: ip,
        });

        return { vendorOrder };
      }
    }

    if (user.role === 'VENDOR') {
      const vendorProfile = await Vendor.findOne({ userId: user._id });
      if (!vendorProfile) {
        throw new ApiError(403, 'Access denied: Vendor profile not found', ERROR_CODES.FORBIDDEN);
      }

      if (parentOrder) {
        vendorOrder = await VendorOrder.findOne({ parentOrderId: parentOrder._id, vendorId: vendorProfile._id });
        if (!vendorOrder) {
          throw new ApiError(403, 'Access denied: You do not have items in this order', ERROR_CODES.FORBIDDEN);
        }
      } else {
        if (vendorOrder.vendorId.toString() !== vendorProfile._id.toString()) {
          throw new ApiError(403, 'Access denied: You can only update your own vendor orders', ERROR_CODES.FORBIDDEN);
        }
      }

      const oldStatus = vendorOrder.status;
      vendorOrder.status = status;
      await vendorOrder.save();

      await SuborderStatusHistory.create({
        suborderId: vendorOrder._id,
        previousStatus: oldStatus,
        newStatus: status,
        changedBy: user._id,
        reason: 'Vendor status update'
      });

      if (status === 'DELIVERED') {
        await platformCommissionService.onOrderDelivered(vendorOrder._id);
      } else if (status === 'CANCELLED') {
        const parent = await Order.findById(vendorOrder.parentOrderId).select('paymentStatus paymentMethod').lean();
        if (parent?.paymentStatus === 'PAID' || parent?.paymentMethod === 'COD') {
          await restoreItemsStockAtomic(vendorOrder.items, {
            orderId: vendorOrder.parentOrderId,
            suborderId: vendorOrder._id,
          });
        }
        await platformCommissionService.onOrderCancelled(vendorOrder._id);
      }

      const siblingSubOrders = await VendorOrder.find({ parentOrderId: vendorOrder.parentOrderId });
      const allHaveStatus = siblingSubOrders.every(so => so.status === status);
      if (allHaveStatus) {
        await Order.findByIdAndUpdate(vendorOrder.parentOrderId, { orderStatus: status });
      } else {
        const anyProcessing = siblingSubOrders.some(so => ['PROCESSING', 'PACKED', 'SHIPPED'].includes(so.status));
        if (anyProcessing) {
          await Order.findByIdAndUpdate(vendorOrder.parentOrderId, { orderStatus: 'PROCESSING' });
        }
      }

      emitToUser(vendorOrder.userId, 'order:status_updated', {
        orderId: vendorOrder.parentOrderId,
        suborderId: vendorOrder._id,
        orderStatus: status,
      });
      emitToVendor(vendorOrder.vendorId, 'vendor:suborder_updated', {
        suborderId: vendorOrder._id,
        status,
      });
      emitToAdmins('admin:order_status_updated', {
        orderId: vendorOrder.parentOrderId,
        suborderId: vendorOrder._id,
        orderStatus: status,
      });

      return { vendorOrder };
    }

    throw new ApiError(403, 'Access denied: Unauthorized to update order status', ERROR_CODES.FORBIDDEN);
  },

  calculateMaxRedeemableCoins({ netPayableRupees = 0, availableCoins = 0, requestedCoins = 0 }) {
    const coinsPerRupee = 10;
    const maxDiscountAllowed = Math.floor(Math.max(0, netPayableRupees) * 0.50);
    const maxCoinsAllowed = maxDiscountAllowed * coinsPerRupee;
    const coinsToRedeem = Math.min(Math.max(0, requestedCoins), Math.max(0, availableCoins), maxCoinsAllowed);
    const discountRupees = Math.floor(coinsToRedeem / coinsPerRupee);
    return {
      coinsToRedeem,
      discountRupees,
      maxCoinsAllowed,
      maxDiscountAllowed
    };
  },
};
