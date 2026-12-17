export function getClientOrigin() {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin;
  }
  return 'https://baapoomart.com';
}

export function buildCustomerReferralLink(referralCode) {
  const code = String(referralCode || 'BAAPOOMART').trim();
  return `${getClientOrigin()}/register?ref=${encodeURIComponent(code)}`;
}

export function buildVendorReferralLink(referralCode) {
  const code = String(referralCode || 'BAAPOOMART').trim();
  return `${getClientOrigin()}/vendor/register?ref=${encodeURIComponent(code)}`;
}

export function buildReferralWhatsAppUrl(referralLink, type = 'customer') {
  const intro =
    type === 'vendor'
      ? `Join BAAPOO MART as a verified Vendor Partner using my referral link and start selling across India:`
      : `Join BAAPOO MART (Buy Indian • Build India) using my referral link to earn bonus Fair Coins:`;
  return `https://wa.me/?text=${encodeURIComponent(`${intro} ${referralLink}`)}`;
}
