import mongoose from 'mongoose';

const franchiseCallRequestSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 160,
    },
    phone: {
      type: String,
      required: true,
      trim: true,
      maxlength: 30,
    },
    reason: {
      type: String,
      required: true,
      trim: true,
      maxlength: 1000,
    },
    status: {
      type: String,
      enum: ['NEW', 'CONTACTED', 'CLOSED'],
      default: 'NEW',
      index: true,
    },
    adminNotes: {
      type: String,
      default: '',
      trim: true,
      maxlength: 1000,
    },
    contactedAt: {
      type: Date,
      default: null,
    },
    contactedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    sourceIp: {
      type: String,
      default: '',
    },
  },
  { timestamps: true }
);

franchiseCallRequestSchema.index({ createdAt: -1 });
franchiseCallRequestSchema.index({ status: 1, createdAt: -1 });

export const FranchiseCallRequest = mongoose.model('FranchiseCallRequest', franchiseCallRequestSchema);
