/**
 * Helper to generate official WhatsApp Click-to-Chat URL
 * Requirement:
 * - Remove spaces, hyphens, brackets, plus signs
 * - Include country calling code (e.g., 91 for India)
 * - Message body must contain ONLY the clickable invitation link (no greetings, no credentials, no extra text)
 */
export function formatPhoneNumber(phone) {
  if (!phone) return '';
  let clean = String(phone).replace(/[^0-9]/g, '');
  if (clean.length === 11 && clean.startsWith('0')) {
    clean = clean.slice(1);
  }
  if (clean.length === 10) {
    clean = `91${clean}`;
  }
  return clean;
}

export function generateWhatsAppInvitation({ whatsappNumber, token, fullUrl = null }) {
  const formattedNumber = formatPhoneNumber(whatsappNumber);
  const baseUrl = fullUrl || (typeof window !== 'undefined' ? window.location.origin : '');
  const invitationLink = `${baseUrl}/vendor-invitation/${token}`;
  
  // The message body MUST contain ONLY the clickable invitation link
  const encodedText = encodeURIComponent(invitationLink);
  const clickToChatUrl = `https://wa.me/${formattedNumber}?text=${encodedText}`;

  return {
    clickToChatUrl,
    invitationLink,
    formattedNumber,
  };
}

export function openWhatsApp(clickToChatUrl) {
  if (typeof window !== 'undefined' && clickToChatUrl) {
    window.open(clickToChatUrl, '_blank', 'noopener,noreferrer');
  }
}

export function getProductShareUrl({ slug, id } = {}) {
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://baapoomart.com';
  const identifier = slug || id;
  return identifier ? `${origin}/products/${encodeURIComponent(identifier)}` : origin;
}

export function shareProductOnWhatsApp({ name, slug, id, price, mrp } = {}) {
  if (typeof window === 'undefined') return '';
  const productUrl = getProductShareUrl({ slug, id });
  const numericPrice = Number(price);
  const numericMrp = Number(mrp);
  const priceText =
    Number.isFinite(numericPrice) && numericPrice > 0
      ? ` for ₹${numericPrice.toLocaleString('en-IN')}${
          Number.isFinite(numericMrp) && numericMrp > numericPrice
            ? ` (MRP ₹${numericMrp.toLocaleString('en-IN')})`
            : ''
        }`
      : '';
  const message = `Check out "${name || 'this product'}"${priceText} on BAAPOO MART:\n${productUrl}`;
  const shareUrl = `https://wa.me/?text=${encodeURIComponent(message)}`;
  openWhatsApp(shareUrl);
  return shareUrl;
}
