import axios from 'axios';
import { env } from '../config/env.js';

export function formatWhatsAppPhone(phone) {
  if (!phone) return '';
  let clean = String(phone).replace(/[^0-9]/g, '');
  if (clean.length === 10) {
    clean = `91${clean}`;
  }
  return clean;
}

export function buildWhatsAppClickToChatUrl(phone, message) {
  const formatted = formatWhatsAppPhone(phone);
  if (!formatted) return '';
  return `https://wa.me/${formatted}?text=${encodeURIComponent(message || '')}`;
}

export const whatsappService = {
  /**
   * Sends a WhatsApp message via Meta WhatsApp Business Cloud API when configured,
   * and always builds a ready click-to-chat greeting link as fallback.
   */
  async sendTextMessage({ phone, message }) {
    const formattedPhone = formatWhatsAppPhone(phone);
    if (!formattedPhone) {
      return { sent: false, reason: 'No phone/WhatsApp number provided', clickToChatUrl: '' };
    }

    const clickToChatUrl = buildWhatsAppClickToChatUrl(formattedPhone, message);
    const accessToken = env.WHATSAPP_ACCESS_TOKEN;
    const phoneNumberId = env.WHATSAPP_PHONE_NUMBER_ID;

    if (!accessToken || !phoneNumberId) {
      console.warn(
        '[WhatsApp Service] WHATSAPP_ACCESS_TOKEN or WHATSAPP_PHONE_NUMBER_ID not configured in .env. Previewing message & click-to-chat URL.'
      );
      console.log('==================================================');
      console.log('💬 WHATSAPP GREETING PREVIEW');
      console.log(`📱 To      : +${formattedPhone}`);
      console.log(`🔗 Link    : ${clickToChatUrl}`);
      console.log(`📝 Message : ${message}`);
      console.log('==================================================');
      return { sent: false, previewLogged: true, formattedPhone, clickToChatUrl };
    }

    try {
      const apiVersion = env.WHATSAPP_API_VERSION || 'v20.0';
      const url = `https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`;

      const res = await axios.post(
        url,
        {
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: formattedPhone,
          type: 'text',
          text: {
            preview_url: true,
            body: message,
          },
        },
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          timeout: 10000,
        }
      );

      console.log(`[WhatsApp Service] Message delivered to +${formattedPhone} (ID: ${res.data?.messages?.[0]?.id || 'ok'})`);
      return {
        sent: true,
        messageId: res.data?.messages?.[0]?.id || '',
        formattedPhone,
        clickToChatUrl,
      };
    } catch (err) {
      console.error('[WhatsApp Service] Cloud API dispatch failed:', err.response?.data || err.message);
      return {
        sent: false,
        error: err.response?.data?.error?.message || err.message,
        formattedPhone,
        clickToChatUrl,
      };
    }
  },

  async sendVendorWelcomeGreeting({ user, vendor }) {
    const ownerName = user?.name || vendor?.storeName || 'Partner';
    const storeName = vendor?.storeName || 'your store';
    const phone = vendor?.whatsappNumber || vendor?.phone || user?.phone;
    const clientUrl = (env.CLIENT_URL || 'http://localhost:5173').split(',')[0].trim();

    const message = [
      `Dear ${ownerName},`,
      `Warm greetings from BAAPOO MART!`,
      `Thank you for joining BAAPOO MART as a Vendor partner with "${storeName}".`,
      `Your vendor application is under review. Once approved, you can manage products and orders at ${clientUrl}/vendor/login.`,
      `Support: baapoomart.sales@gmail.com`,
    ].join('\n');

    return this.sendTextMessage({ phone, message });
  },
};

export default whatsappService;
