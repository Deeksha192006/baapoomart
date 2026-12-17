import mongoose from 'mongoose';

export const VENDOR_SPECIAL_CATEGORIES = {
  FARMER_PRODUCER_ORGANIZATION: 'Farmer Producer Organization Products',
  WOMEN_SELF_HELP_GROUP: 'Women Self Help Group Products',
  MAKE_IN_INDIA: 'Make in India Products',
  STARTUP_INDIA: 'Startup India Products',
  GI_TAGGED_PRODUCTS: 'GI Tagged Products',
  ARTS_AND_CRAFT_PRODUCTS: 'Arts and Craft Products',
};

const vendorBusinessSchema = new mongoose.Schema(
  {
    vendorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Vendor', required: true, index: true },
    businessType: { type: String, trim: true },
    specialProductCategory: {
      type: String,
      enum: ['', ...Object.keys(VENDOR_SPECIAL_CATEGORIES)],
      default: '',
    },
    specialProductCategoryLabel: { type: String, trim: true, default: '' },
    gstNumber: { type: String, trim: true, uppercase: true },
    gstStatus: { type: String, enum: ['NOT_REGISTERED', 'PENDING', 'VERIFIED', 'REJECTED'], default: 'NOT_REGISTERED' },
    panNumber: { type: String, trim: true, uppercase: true },
  },
  { timestamps: true }
);

export const VendorBusiness = mongoose.model('VendorBusiness', vendorBusinessSchema);
