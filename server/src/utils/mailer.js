import { emailService } from '../services/emailService.js';

export const sendEmail = async ({ to, subject, text, html, from, replyTo, attachments = [] }) => {
  return emailService.dispatchImmediate({ to, subject, text, html, from, replyTo, attachments });
};
