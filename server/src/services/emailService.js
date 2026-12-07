import fs from 'fs';
import nodemailer from 'nodemailer';
import { EmailLog } from '../models/EmailLog.js';
import { User } from '../models/User.js';
import { templates } from '../templates/email/templates.js';
import { env } from '../config/env.js';

const SALES_FROM_ADDRESS = 'baapoomart.sales@gmail.com';
let cachedTransporter = null;

function getTransporter() {
  const smtpUser = String(env.SMTP_USER || '').trim();
  const rawPass = String(env.SMTP_PASS || '').trim();
  const smtpHost = String(env.SMTP_HOST || 'smtp.gmail.com').trim();
  const smtpPass = smtpHost.includes('gmail.com') ? rawPass.replace(/\s+/g, '') : rawPass;
  if (!smtpUser || !smtpPass) {
    return null;
  }
  if (!cachedTransporter) {
    cachedTransporter = nodemailer.createTransport({
      host: smtpHost,
      port: Number(env.SMTP_PORT) || 587,
      secure: Boolean(env.SMTP_SECURE),
      auth: {
        user: smtpUser,
        pass: smtpPass,
      },
    });
  }
  return cachedTransporter;
}

export const emailService = {
  async dispatchImmediate({ to, subject, html = '', text = '', from, replyTo, attachments = [] }) {
    const senderEmail = env.EMAIL_FROM_ADDRESS || SALES_FROM_ADDRESS;
    const resolvedFrom = from || `${env.EMAIL_FROM_NAME || 'BAAPOO MART'} <${senderEmail}>`;
    const transporter = getTransporter();

    if (!transporter) {
      console.warn(`[Email Service] SMTP_PASS not configured for ${senderEmail}. Logging email preview instead of live SMTP delivery.`);
      console.log(`==================================================`);
      console.log(`✉️  EMAIL PREVIEW (Set SMTP_PASS in .env to send via Gmail)`);
      console.log(`📤 From       : ${resolvedFrom}`);
      console.log(`📬 To         : ${to}`);
      console.log(`🏷️  Subject    : ${subject}`);
      if (attachments?.length) {
        console.log(`📎 Attachments: ${attachments.map((a) => a.filename).join(', ')}`);
      }
      console.log(`==================================================`);
      return { delivered: false, previewLogged: true };
    }

    const info = await transporter.sendMail({
      from: resolvedFrom,
      to,
      replyTo: replyTo || senderEmail,
      subject,
      text,
      html,
      attachments,
    });

    console.log(`==================================================`);
    console.log(`✉️  EMAIL SENT VIA SMTP SUCCESSFULLY`);
    console.log(`📤 From      : ${resolvedFrom}`);
    console.log(`📬 To        : ${to}`);
    console.log(`🏷️  Subject   : ${subject}`);
    console.log(`🆔 MessageId : ${info.messageId}`);
    console.log(`==================================================`);
    return { delivered: true, messageId: info.messageId };
  },

  /**
   * Generic, transaction-safe, asynchronous email sender with idempotency.
   */
  async sendEmail({ to, subject, html, text = '', from, replyTo, attachments = [] }, dedupeKey = null) {
    // Process asynchronously (do not block the caller)
    setImmediate(async () => {
      try {
        if (dedupeKey) {
          // Check if already sent
          const existingLog = await EmailLog.findOne({ dedupeKey });
          if (existingLog) {
            console.log(`[Email Service] Duplicate skipped for key: ${dedupeKey}`);
            return;
          }

          // Create log immediately (pessimistic lock on key)
          await EmailLog.create({
            dedupeKey,
            recipientEmail: to,
            subject,
          });
        }

        const result = await this.dispatchImmediate({ to, subject, html, text, from, replyTo, attachments });
        if (!result?.delivered && dedupeKey) {
          await EmailLog.deleteOne({ dedupeKey }).catch(() => {});
        }
      } catch (err) {
        if (err.code === 11000) {
          console.log(`[Email Service] Concurrency race condition duplicate skipped for key: ${dedupeKey}`);
          return;
        }
        if (dedupeKey) {
          await EmailLog.deleteOne({ dedupeKey }).catch(() => {});
        }
        console.error('[Email Service] Async transmission failed:', err);
      }
    });
  },

  async sendCustomerWelcome(user) {
    try {
      if (!user || !user.email) return;
      const clientUrl = (env.CLIENT_URL || 'http://localhost:5173').split(',')[0].trim();
      const html = templates.customerWelcome(user, clientUrl);
      const dedupeKey = `${user._id.toString()}:EMAIL_CUSTOMER_WELCOME`;
      const safeName = user.name || 'Customer';

      await this.sendEmail({
        from: `BAAPOO MART <${SALES_FROM_ADDRESS}>`,
        replyTo: SALES_FROM_ADDRESS,
        to: user.email,
        subject: `Welcome to BAAPOO MART, ${safeName}! Thank You for Signing Up`,
        html,
        text: `Dear ${safeName}, warm greetings from BAAPOO MART! Thank you for signing up on our website.`,
      }, dedupeKey);
    } catch (err) {
      console.error('[Email Service] sendCustomerWelcome failed:', err);
    }
  },

  async sendCustomerSubscriptionInvoice({ user, subscription, invoice, pdfBuffer = null }) {
    try {
      const targetEmail = user?.email || invoice?.customerSnapshot?.email;
      if (!targetEmail || !invoice) return;

      const clientUrl = (env.CLIENT_URL || 'http://localhost:5173').split(',')[0].trim();
      const html = templates.customerSubscriptionInvoice({ user, subscription, invoice, clientUrl });
      const dedupeKey = `${invoice._id.toString()}:EMAIL_CUSTOMER_SUBSCRIPTION_INVOICE`;
      const safeNum = (invoice.invoiceNumber || 'Invoice').replace(/[^a-zA-Z0-9_-]/g, '_');

      const attachments = [];
      if (pdfBuffer) {
        attachments.push({
          filename: `BAAPOO_MART_Subscription_Invoice_${safeNum}.pdf`,
          content: pdfBuffer,
          contentType: 'application/pdf',
        });
      } else if (invoice.pdfStoragePath && fs.existsSync(invoice.pdfStoragePath)) {
        attachments.push({
          filename: `BAAPOO_MART_Subscription_Invoice_${safeNum}.pdf`,
          path: invoice.pdfStoragePath,
          contentType: 'application/pdf',
        });
      }

      await this.sendEmail({
        from: `BAAPOO MART <${SALES_FROM_ADDRESS}>`,
        replyTo: SALES_FROM_ADDRESS,
        to: targetEmail,
        subject: `Your BAAPOO MART Subscription Invoice #${invoice.invoiceNumber} — ${invoice.planSnapshot?.name || 'VIP Membership'}`,
        html,
        text: `Dear ${user?.name || 'Customer'}, thank you for claiming your ${invoice.planSnapshot?.name || 'VIP'} subscription on BAAPOO MART. Your invoice #${invoice.invoiceNumber} is attached.`,
        attachments,
      }, dedupeKey);
    } catch (err) {
      console.error('[Email Service] sendCustomerSubscriptionInvoice failed:', err);
    }
  },

  async sendVendorWelcome({ user, vendor }) {
    try {
      const targetEmail = vendor?.email || user?.email;
      if (!targetEmail) return;

      const clientUrl = (env.CLIENT_URL || 'http://localhost:5173').split(',')[0].trim();
      const ownerName = user?.name || vendor?.storeName || 'Partner';
      const html = templates.vendorWelcome({ user, vendor, clientUrl });
      const dedupeKey = `${(vendor?._id || user?._id).toString()}:EMAIL_VENDOR_WELCOME`;

      await this.sendEmail({
        from: `BAAPOO MART <${SALES_FROM_ADDRESS}>`,
        replyTo: SALES_FROM_ADDRESS,
        to: targetEmail,
        subject: `Welcome to BAAPOO MART, ${ownerName}! Thank You for Registering as a Vendor`,
        html,
        text: `Dear ${ownerName}, warm greetings from BAAPOO MART! Thank you for joining as a Vendor partner with ${vendor?.storeName || 'your store'}.`,
      }, dedupeKey);
    } catch (err) {
      console.error('[Email Service] sendVendorWelcome failed:', err);
    }
  },

  async sendVendorSubscriptionInvoice({ user, vendor, subscription, invoice, pdfBuffer = null }) {
    try {
      const targetEmail = vendor?.email || user?.email || invoice?.vendorSnapshot?.email;
      if (!targetEmail || !invoice) return;

      const clientUrl = (env.CLIENT_URL || 'http://localhost:5173').split(',')[0].trim();
      const html = templates.vendorSubscriptionInvoice({ user, vendor, subscription, invoice, clientUrl });
      const dedupeKey = `${invoice._id.toString()}:EMAIL_VENDOR_SUBSCRIPTION_INVOICE`;
      const safeNum = (invoice.invoiceNumber || 'Invoice').replace(/[^a-zA-Z0-9_-]/g, '_');

      const attachments = [];
      if (pdfBuffer) {
        attachments.push({
          filename: `BAAPOO_MART_Vendor_Subscription_Invoice_${safeNum}.pdf`,
          content: pdfBuffer,
          contentType: 'application/pdf',
        });
      } else if (invoice.pdfStoragePath && fs.existsSync(invoice.pdfStoragePath)) {
        attachments.push({
          filename: `BAAPOO_MART_Vendor_Subscription_Invoice_${safeNum}.pdf`,
          path: invoice.pdfStoragePath,
          contentType: 'application/pdf',
        });
      }

      await this.sendEmail({
        from: `BAAPOO MART <${SALES_FROM_ADDRESS}>`,
        replyTo: SALES_FROM_ADDRESS,
        to: targetEmail,
        subject: `Your BAAPOO MART Vendor Subscription Invoice #${invoice.invoiceNumber} — ${invoice.planSnapshot?.name || 'Subscription'}`,
        html,
        text: `Dear ${user?.name || vendor?.storeName || 'Partner'}, your vendor subscription is active. Your GST invoice #${invoice.invoiceNumber} is attached.`,
        attachments,
      }, dedupeKey);
    } catch (err) {
      console.error('[Email Service] sendVendorSubscriptionInvoice failed:', err);
    }
  },

  async sendVendorNewOrder({ vendor, suborder, order }) {
    try {
      if (!suborder || !suborder.vendorId || suborder.sourceType === 'SUPER_ADMIN') return;

      let resolvedVendor = vendor;
      if (!resolvedVendor) {
        const { Vendor } = await import('../models/Vendor.js');
        resolvedVendor = await Vendor.findById(suborder.vendorId).populate('userId', 'name email').lean();
      }

      let targetEmail = resolvedVendor?.email || resolvedVendor?.userId?.email;
      if (!targetEmail && resolvedVendor?.userId) {
        const owner = await User.findById(resolvedVendor.userId).select('email name').lean();
        targetEmail = owner?.email;
      }
      if (!targetEmail) return;

      const clientUrl = (env.CLIENT_URL || 'http://localhost:5173').split(',')[0].trim();
      const orderRef = suborder.subOrderNumber || suborder.publicSuborderId || order?.orderNumber || 'Order';
      const html = templates.vendorNewOrder({ vendor: resolvedVendor, suborder, order, clientUrl });
      const dedupeKey = `${suborder._id.toString()}:EMAIL_VENDOR_NEW_ORDER`;

      await this.sendEmail({
        from: `BAAPOO MART <${SALES_FROM_ADDRESS}>`,
        replyTo: SALES_FROM_ADDRESS,
        to: targetEmail,
        subject: `New Order Received! #${orderRef} — You Got an Order on BAAPOO MART`,
        html,
        text: `Dear ${resolvedVendor?.storeName || 'Vendor Partner'}, you have received a new order #${orderRef} on BAAPOO MART. Net Vendor Earning: ₹${Number(suborder.vendorEarning || 0).toFixed(2)}.`,
      }, dedupeKey);
    } catch (err) {
      console.error('[Email Service] sendVendorNewOrder failed:', err);
    }
  },

  async sendOrderConfirmation(order) {
    try {
      const user = await User.findById(order.userId);
      if (!user || !user.email) return;

      const html = templates.orderConfirmation(order);
      const dedupeKey = `${order._id.toString()}:EMAIL_CONFIRMED`;

      await this.sendEmail({
        to: user.email,
        subject: `Order #${order.orderNumber} Confirmed`,
        html,
      }, dedupeKey);
    } catch (err) {
      console.error('[Email Service] sendOrderConfirmation failed:', err);
    }
  },

  async sendPaymentReceipt(payment, order) {
    try {
      const user = await User.findById(payment.userId);
      if (!user || !user.email) return;

      const orderNumber = order ? order.orderNumber : null;
      const html = templates.paymentSuccess(payment, orderNumber);
      const dedupeKey = `${payment._id.toString()}:EMAIL_PAYMENT_SUCCESS`;

      await this.sendEmail({
        to: user.email,
        subject: `Payment Receipt — ₹${Number(payment.amount).toFixed(2)}`,
        html,
      }, dedupeKey);
    } catch (err) {
      console.error('[Email Service] sendPaymentReceipt failed:', err);
    }
  },

  async sendKycStatus(kyc, status, reason = '') {
    try {
      const user = await User.findById(kyc.ownerUserId);
      if (!user || !user.email) return;

      const isVerified = status === 'VERIFIED';
      const html = isVerified 
        ? templates.kycApproved(kyc)
        : templates.kycRejected(kyc, reason);

      const action = isVerified ? 'KYC_APPROVED' : 'KYC_REJECTED';
      const dedupeKey = `${kyc._id.toString()}:EMAIL_${action}`;

      await this.sendEmail({
        to: user.email,
        subject: isVerified ? 'KYC Verification Approved' : 'KYC Verification Rejected',
        html,
      }, dedupeKey);
    } catch (err) {
      console.error('[Email Service] sendKycStatus failed:', err);
    }
  },

  async sendSubscriptionStatus(subscription, status, details = {}) {
    try {
      const user = await User.findById(subscription.ownerUserId);
      if (!user || !user.email) return;

      let html = '';
      let subject = '';
      let actionKey = '';

      if (status === 'ACTIVATED') {
        html = templates.subscriptionActivated(subscription, details.isRenewal);
        subject = details.isRenewal ? 'Subscription Renewed Successfully' : 'Subscription Activated Successfully';
        actionKey = details.isRenewal ? 'RENEWAL' : 'ACTIVATION';
      } else if (status === 'EXPIRING') {
        html = templates.subscriptionExpiring(subscription, details.daysRemaining);
        subject = `Warning: Subscription Expiring in ${details.daysRemaining} days`;
        actionKey = `EXPIRING_${details.daysRemaining}`;
      } else if (status === 'EXPIRED') {
        html = templates.delivered(subscription); // Mock layout placeholder
        subject = 'Your Subscription Has Expired';
        actionKey = 'EXPIRED';
      }

      if (!html) return;

      const dedupeKey = `${subscription._id.toString()}:EMAIL_${actionKey}`;

      await this.sendEmail({
        to: user.email,
        subject,
        html,
      }, dedupeKey);
    } catch (err) {
      console.error('[Email Service] sendSubscriptionStatus failed:', err);
    }
  },

  async sendDeliveryUpdate(order, status) {
    try {
      const user = await User.findById(order.userId);
      if (!user || !user.email) return;

      let html = '';
      let subject = '';

      if (status === 'SHIPPED') {
        html = templates.orderShipped(order);
        subject = `Your Order #${order.orderNumber} Has Been Shipped`;
      } else if (status === 'OUT_FOR_DELIVERY') {
        html = templates.outForDelivery(order);
        subject = `Your Order #${order.orderNumber} is Out For Delivery Today`;
      } else if (status === 'DELIVERED') {
        html = templates.delivered(order);
        subject = `Your Order #${order.orderNumber} Has Been Delivered!`;
      }

      if (!html) return;

      const dedupeKey = `${order._id.toString()}:EMAIL_${status}`;

      await this.sendEmail({
        to: user.email,
        subject,
        html,
      }, dedupeKey);
    } catch (err) {
      console.error('[Email Service] sendDeliveryUpdate failed:', err);
    }
  }
};
