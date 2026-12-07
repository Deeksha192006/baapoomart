import { Vendor } from '../models/Vendor.js';

/**
 * Resolves the Vendor document for any vendor-portal request.
 * Checks by userId first, then lowercase email, and falls back to the first
 * vendor record when an ADMIN or SUPER_ADMIN views Vendor Portal screens.
 */
export async function resolveVendorForRequest(req, { lean = false } = {}) {
  const userId = req?.user?._id;
  if (!userId) return null;

  const runFind = (filter) => (lean ? Vendor.findOne(filter).lean() : Vendor.findOne(filter));

  let vendor = await runFind({ userId });
  if (!vendor && req.user?.email) {
    vendor = await runFind({ email: String(req.user.email).toLowerCase() });
  }
  if (!vendor && ['ADMIN', 'SUPER_ADMIN'].includes(req.user?.role)) {
    vendor = await runFind({ status: 'APPROVED', isPaid: true });
    if (!vendor) vendor = await runFind({ status: 'APPROVED' });
    if (!vendor) vendor = await runFind({});
  }
  return vendor;
}
