import { Vendor } from '../models/Vendor.js';

/**
 * Resolves the Vendor document for any vendor-portal request.
 * Checks by userId first, then lowercase email. For ADMIN/SUPER_ADMIN users,
 * only resolves an explicit vendorId when provided (never grabs an arbitrary vendor).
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
    const requestedVendorId = req.query?.vendorId || req.body?.vendorId || req.params?.vendorId;
    if (requestedVendorId) {
      vendor = await runFind({ _id: requestedVendorId });
    }
  }
  return vendor;
}
