import express from 'express';
import rateLimit from 'express-rate-limit';
import { submitFranchiseInquiry } from '../controllers/franchiseInquiryController.js';
import { ERROR_CODES } from '../constants/responseCodes.js';

const router = express.Router();

const franchiseInquiryLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many callback requests submitted. Please wait a few minutes and try again.',
    errorCode: ERROR_CODES.BAD_REQUEST,
  },
});

router.post('/', franchiseInquiryLimiter, submitFranchiseInquiry);

export default router;
