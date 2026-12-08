import { z } from 'zod';

export const createPaymentOrderSchema = z
  .object({
    orderId: z.string().min(1).optional(),
    subscriptionId: z.string().min(1).optional(),
    customerSubscriptionId: z.string().min(1).optional(),
  })
  .refine((data) => Boolean(data.orderId || data.subscriptionId || data.customerSubscriptionId), {
    message: 'One of orderId, subscriptionId, or customerSubscriptionId is required',
  });

export const verifyPaymentSignatureSchema = z.object({
  razorpayOrderId: z.string().min(1, 'Razorpay Order ID is required'),
  razorpayPaymentId: z.string().min(1, 'Razorpay Payment ID is required'),
  razorpaySignature: z.string().min(1, 'Razorpay Signature is required'),
});
