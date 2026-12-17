import { z } from 'zod';
import { FranchiseCallRequest } from '../models/FranchiseCallRequest.js';
import { User } from '../models/User.js';
import { ROLES, USER_STATUS } from '../constants/roles.js';
import { notificationService } from '../services/notificationService.js';
import { emailService } from '../services/emailService.js';
import { emitToAdmins, emitToUser } from '../realtime/socketServer.js';
import { asyncWrapper } from '../utils/asyncWrapper.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { ApiError } from '../utils/ApiError.js';
import { ERROR_CODES } from '../constants/responseCodes.js';

const submitInquirySchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(120, 'Name is too long'),
  email: z.string().trim().email('Please enter a valid email address').max(160),
  phone: z
    .string()
    .trim()
    .refine(
      (val) => {
        const digits = val.replace(/\D/g, '');
        return digits.length >= 10 && digits.length <= 15;
      },
      { message: 'Please enter a valid 10 to 15 digit phone number' }
    ),
  reason: z
    .string()
    .trim()
    .min(5, 'Please provide a brief reason for the call (at least 5 characters)')
    .max(1000, 'Reason is too long (max 1000 characters)'),
});

const updateStatusSchema = z.object({
  status: z.enum(['NEW', 'CONTACTED', 'CLOSED']),
  adminNotes: z.string().trim().max(1000).optional(),
});

function escapeHtml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export const submitFranchiseInquiry = asyncWrapper(async (req, res) => {
  const parsed = submitInquirySchema.safeParse(req.body || {});
  if (!parsed.success) {
    const firstIssue = parsed.error.issues?.[0]?.message || 'Invalid inquiry details';
    throw new ApiError(400, firstIssue, ERROR_CODES.VALIDATION_ERROR);
  }

  const { name, email, phone, reason } = parsed.data;

  const inquiry = await FranchiseCallRequest.create({
    name,
    email: email.toLowerCase(),
    phone,
    reason,
    status: 'NEW',
    sourceIp: req.ip || '',
  });

  // Notify all active Super Admins in-app, via Socket.IO, and via email
  const superAdmins = await User.find({
    role: ROLES.SUPER_ADMIN,
    status: USER_STATUS.ACTIVE,
  })
    .select('_id email name')
    .lean();

  if (superAdmins.length > 0) {
    const notifTitle = 'New Franchise Call Request';
    const notifMessage = `${name} (${phone}) requested a franchise callback: ${reason.slice(0, 120)}${reason.length > 120 ? '...' : ''}`;
    const payloadData = {
      inquiryId: inquiry._id,
      name,
      email: inquiry.email,
      phone,
      reason,
      createdAt: inquiry.createdAt,
    };

    try {
      await notificationService.createBulkNotifications(
        superAdmins.map((sa) => ({
          userId: sa._id,
          title: notifTitle,
          message: notifMessage,
          type: 'FRANCHISE_CALL_REQUEST',
          priority: 'HIGH',
          link: '/super-admin/franchise-inquiries',
          data: payloadData,
          dedupeKey: `franchise-inquiry:${inquiry._id}:${sa._id}`,
        }))
      );
    } catch (notifErr) {
      console.error('[FranchiseInquiry] Notification save failed:', notifErr.message);
    }

    for (const sa of superAdmins) {
      emitToUser(sa._id, 'notification:new', {
        title: notifTitle,
        message: notifMessage,
        type: 'FRANCHISE_CALL_REQUEST',
        link: '/super-admin/franchise-inquiries',
        data: payloadData,
      });
    }
    emitToAdmins('franchise:inquiry', payloadData);

    // Best-effort email alert to Super Admin
    for (const sa of superAdmins) {
      if (!sa.email) continue;
      emailService
        .sendEmail(
          {
            to: sa.email,
            subject: `New Franchise Call Request — ${name} (${phone})`,
            text: `New BAAPOO MART Franchise Call Request:\nName: ${name}\nEmail: ${inquiry.email}\nPhone: ${phone}\nReason for the call: ${reason}\n`,
            html: `
              <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:20px;border:1px solid #e2e8f0;border-radius:12px;">
                <h2 style="color:#30358F;margin-top:0;">New Franchise Call Request</h2>
                <p>A visitor submitted the Franchise Callback form on <strong>BAAPOO MART</strong>:</p>
                <table style="width:100%;border-collapse:collapse;margin:16px 0;">
                  <tr><td style="padding:8px;border:1px solid #e2e8f0;font-weight:bold;">Name</td><td style="padding:8px;border:1px solid #e2e8f0;">${escapeHtml(name)}</td></tr>
                  <tr><td style="padding:8px;border:1px solid #e2e8f0;font-weight:bold;">Email</td><td style="padding:8px;border:1px solid #e2e8f0;">${escapeHtml(inquiry.email)}</td></tr>
                  <tr><td style="padding:8px;border:1px solid #e2e8f0;font-weight:bold;">Phone No</td><td style="padding:8px;border:1px solid #e2e8f0;">${escapeHtml(phone)}</td></tr>
                  <tr><td style="padding:8px;border:1px solid #e2e8f0;font-weight:bold;">Reason for the call</td><td style="padding:8px;border:1px solid #e2e8f0;">${escapeHtml(reason)}</td></tr>
                </table>
                <p style="font-size:12px;color:#64748b;">Manage all callback requests under <strong>Super Admin → Franchise Call Requests</strong>.</p>
              </div>
            `,
          },
          `franchise-inquiry-email:${inquiry._id}:${sa._id}`
        )
        .catch((err) => {
          console.error('[FranchiseInquiry] Email dispatch error:', err.message);
        });
    }
  }

  return res.status(201).json(
    new ApiResponse(
      201,
      {
        inquiry: {
          _id: inquiry._id,
          name: inquiry.name,
          email: inquiry.email,
          phone: inquiry.phone,
          reason: inquiry.reason,
          status: inquiry.status,
          createdAt: inquiry.createdAt,
        },
      },
      'Your franchise call request has been submitted. Our team will reach out shortly.'
    )
  );
});

export const getAdminFranchiseInquiries = asyncWrapper(async (req, res) => {
  const { status = 'ALL', search = '', page = 1, limit = 15 } = req.query;
  const parsedPage = Math.max(1, parseInt(page, 10) || 1);
  const parsedLimit = Math.min(50, Math.max(1, parseInt(limit, 10) || 15));
  const skip = (parsedPage - 1) * parsedLimit;

  const filter = {};
  if (status && status !== 'ALL' && ['NEW', 'CONTACTED', 'CLOSED'].includes(status)) {
    filter.status = status;
  }
  if (search && String(search).trim()) {
    const escaped = String(search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'i');
    filter.$or = [
      { name: regex },
      { email: regex },
      { phone: regex },
      { reason: regex },
    ];
  }

  const [inquiries, total, statusAgg] = await Promise.all([
    FranchiseCallRequest.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(parsedLimit)
      .populate('contactedBy', 'name email')
      .lean(),
    FranchiseCallRequest.countDocuments(filter),
    FranchiseCallRequest.aggregate([
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]),
  ]);

  const counts = { TOTAL: 0, NEW: 0, CONTACTED: 0, CLOSED: 0 };
  for (const row of statusAgg) {
    if (counts[row._id] !== undefined) {
      counts[row._id] = row.count;
    }
    counts.TOTAL += row.count;
  }

  return res.status(200).json(
    new ApiResponse(200, {
      inquiries,
      counts,
      pagination: {
        page: parsedPage,
        limit: parsedLimit,
        total,
        pages: Math.max(1, Math.ceil(total / parsedLimit)),
      },
    })
  );
});

export const updateFranchiseInquiryStatus = asyncWrapper(async (req, res) => {
  const { id } = req.params;
  const parsed = updateStatusSchema.safeParse(req.body || {});
  if (!parsed.success) {
    throw new ApiError(400, 'Invalid status payload', ERROR_CODES.VALIDATION_ERROR);
  }

  const updateFields = {
    status: parsed.data.status,
  };
  if (parsed.data.adminNotes !== undefined) {
    updateFields.adminNotes = parsed.data.adminNotes;
  }
  if (parsed.data.status === 'CONTACTED' || parsed.data.status === 'CLOSED') {
    updateFields.contactedAt = new Date();
    updateFields.contactedBy = req.user._id;
  }

  const updated = await FranchiseCallRequest.findByIdAndUpdate(
    id,
    { $set: updateFields },
    { new: true }
  )
    .populate('contactedBy', 'name email')
    .lean();

  if (!updated) {
    throw new ApiError(404, 'Franchise call request not found', ERROR_CODES.NOT_FOUND);
  }

  return res.status(200).json(
    new ApiResponse(200, { inquiry: updated }, 'Franchise call request updated successfully')
  );
});

export const deleteFranchiseInquiry = asyncWrapper(async (req, res) => {
  const { id } = req.params;
  const deleted = await FranchiseCallRequest.findByIdAndDelete(id).lean();
  if (!deleted) {
    throw new ApiError(404, 'Franchise call request not found', ERROR_CODES.NOT_FOUND);
  }
  return res.status(200).json(
    new ApiResponse(200, { deletedId: id }, 'Franchise call request deleted')
  );
});
