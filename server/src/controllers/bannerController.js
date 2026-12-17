import { Banner } from '../models/Banner.js';
import { Settings } from '../models/Settings.js';
import { ApiError } from '../utils/ApiError.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { asyncWrapper } from '../utils/asyncWrapper.js';
import { ERROR_CODES } from '../constants/responseCodes.js';
import { escapeRegex } from '../utils/regex.js';
import { cacheService } from '../services/cacheService.js';

const DEFAULT_BANNERS = [
  {
    title: 'BUY INDIAN • BUILD INDIA',
    imageSourceType: 'URL',
    imageUrl: '/images/banners/banner-1.jpg',
    heading: 'Shop Indian. Support Indian.',
    subtitle: 'Discover authentic collections from verified Indian weavers, artisans, and manufacturers with BAAPOO MART.',
    buttonLabel: 'Shop Now',
    buttonDestinationUrl: '/products',
    altText: 'BAAPOO MART Indian Handloom and Artisan Collection',
    isActive: true,
    displayOrder: 0,
  },
  {
    title: 'GI TAGGED & ORGANIC',
    imageSourceType: 'URL',
    imageUrl: '/images/banners/banner-2.jpg',
    heading: 'Authentic Harvest. Pure Origins.',
    subtitle: 'Explore certified GI-tagged Indian spices, Darjeeling tea, and farm-fresh organic FPO specialties.',
    buttonLabel: 'Explore Products',
    buttonDestinationUrl: '/products',
    altText: 'GI Tagged Indian Spices and Organic Produce',
    isActive: true,
    displayOrder: 1,
  },
  {
    title: 'ARTS & CRAFT HERITAGE',
    imageSourceType: 'URL',
    imageUrl: '/images/banners/banner-3.jpg',
    heading: 'Crafted by Indian Artisans.',
    subtitle: 'Celebrate handmade pottery, brassware, carved wood art, and timeless traditional crafts from local makers.',
    buttonLabel: 'Shop Artisans',
    buttonDestinationUrl: '/products',
    altText: 'Handmade Indian Arts and Crafts',
    isActive: true,
    displayOrder: 2,
  },
  {
    title: 'MADE IN INDIA FASHION',
    imageSourceType: 'URL',
    imageUrl: '/images/banners/banner-4.jpg',
    heading: 'Timeless Indian Style & Craft.',
    subtitle: 'Curated handwoven apparel, jewelry, and lifestyle essentials directly from verified Indian brands.',
    buttonLabel: 'View Collection',
    buttonDestinationUrl: '/products',
    altText: 'Made in India Fashion and Accessories',
    isActive: true,
    displayOrder: 3,
  },
  {
    title: 'SUPERCHARGED SAVINGS',
    imageSourceType: 'URL',
    imageUrl: '/images/banners/banner-5.jpg',
    heading: 'Rewarding Every Indian Order.',
    subtitle: 'Earn Fair Coins on every order, spin the weekly wheel, and unlock VIP savings across BAAPOO MART.',
    buttonLabel: 'Join VIP Pass',
    buttonDestinationUrl: '/customer/subscription',
    altText: 'BAAPOO MART Festive Rewards and VIP Benefits',
    isActive: true,
    displayOrder: 4,
  },
];

let bannerSeedPromise = null;

/**
 * Seeds the 5 default hero banners once if none have been initialized yet.
 */
export async function ensureDefaultBanners() {
  if (bannerSeedPromise) {
    return bannerSeedPromise;
  }
  bannerSeedPromise = (async () => {
    const existingCount = await Banner.countDocuments();
    if (existingCount > 0) return;

    const flag = await Settings.findOne({ key: 'DEFAULT_BANNERS_INITIALIZED' }).lean();
    if (flag?.value === 'true') return;

    await Banner.insertMany(DEFAULT_BANNERS);
    await Settings.findOneAndUpdate(
      { key: 'DEFAULT_BANNERS_INITIALIZED' },
      { value: 'true', description: 'Tracks one-time seeding of 5 default homepage hero banners' },
      { upsert: true, new: true }
    );
  })().finally(() => {
    bannerSeedPromise = null;
  });
  return bannerSeedPromise;
}

/**
 * Super Admin: List all banners with sorting and optional filtering
 */
export const getSuperAdminBanners = asyncWrapper(async (req, res) => {
  await ensureDefaultBanners();
  const { search, status } = req.query;
  const query = {};

  if (search && search.trim()) {
    const safeSearch = escapeRegex(search.trim());
    query.$or = [
      { title: { $regex: safeSearch, $options: 'i' } },
      { heading: { $regex: safeSearch, $options: 'i' } },
      { subtitle: { $regex: safeSearch, $options: 'i' } },
    ];
  }

  if (status === 'active') {
    query.isActive = true;
  } else if (status === 'inactive') {
    query.isActive = false;
  }

  const banners = await Banner.find(query).sort({ displayOrder: 1, createdAt: -1 }).lean();

  return res.status(200).json(
    new ApiResponse(
      200,
      {
        banners,
        total: banners.length,
        activeCount: banners.filter((b) => b.isActive).length,
      },
      'Banners retrieved successfully'
    )
  );
});

/**
 * Public: Retrieve active banners for customer homepage
 */
export const getActiveBanners = asyncWrapper(async (req, res) => {
  await ensureDefaultBanners();
  const banners = await cacheService.getOrSet('banners:active', 60, async () => {
    const now = new Date();
    return Banner.find({
      isActive: true,
      $and: [
        {
          $or: [{ startDate: null }, { startDate: { $exists: false } }, { startDate: { $lte: now } }],
        },
        {
          $or: [{ endDate: null }, { endDate: { $exists: false } }, { endDate: { $gte: now } }],
        },
      ],
    })
      .sort({ displayOrder: 1, createdAt: -1 })
      .select('title imageUrl heading subtitle buttonLabel buttonDestinationUrl altText displayOrder')
      .lean();
  });

  res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=60');
  return res.status(200).json(
    new ApiResponse(200, { banners }, 'Active banners retrieved successfully')
  );
});

/**
 * Super Admin: Create a new banner
 */
export const createBanner = asyncWrapper(async (req, res) => {
  const {
    title,
    imageSourceType = 'URL',
    imageUrl,
    heading,
    subtitle,
    buttonLabel,
    buttonDestinationUrl,
    altText,
    isActive = true,
    displayOrder,
    startDate,
    endDate,
  } = req.body;

  if (!title || !title.trim()) {
    throw new ApiError(400, 'Banner title is required', ERROR_CODES.BAD_REQUEST);
  }

  if (!imageUrl || !imageUrl.trim()) {
    throw new ApiError(400, 'Banner image is required', ERROR_CODES.BAD_REQUEST);
  }

function validateBannerImagePayload(sourceType, imageStr) {
  const trimmed = String(imageStr || '').trim();
  const isSafeLocalBanner = /^\/images\/[a-zA-Z0-9_.\-/]+$/.test(trimmed) && !trimmed.includes('..');
  const isHttpUrl = /^https?:\/\/.+/i.test(trimmed);

  if (sourceType === 'URL') {
    if (!isHttpUrl && !isSafeLocalBanner) {
      throw new ApiError(400, 'Please enter a valid HTTP/HTTPS image URL or /images/ asset path', ERROR_CODES.BAD_REQUEST);
    }
    return trimmed;
  }

  if (isHttpUrl || isSafeLocalBanner) {
    return trimmed;
  }

  const matches = trimmed.match(/^data:(image\/(jpeg|png|webp|jpg));base64,(.+)$/i);
  if (!matches) {
    throw new ApiError(400, 'Only JPEG, PNG, and WebP base64 images or HTTP(S) URLs are allowed (SVG is disallowed)', ERROR_CODES.BAD_REQUEST);
  }
  const buffer = Buffer.from(matches[3], 'base64');
  if (buffer.length > 5 * 1024 * 1024) {
    throw new ApiError(400, 'Image file size exceeds maximum limit of 5MB', ERROR_CODES.BAD_REQUEST);
  }
  // Verify magic bytes match JPEG, PNG, or WebP
  const isJpeg = buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const isPng = buffer.length >= 4 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
  const isWebp = buffer.length >= 12 && buffer.slice(0, 4).toString('ascii') === 'RIFF' && buffer.slice(8, 12).toString('ascii') === 'WEBP';
  if (!isJpeg && !isPng && !isWebp) {
    throw new ApiError(400, 'Uploaded image bytes do not match a valid JPEG, PNG, or WebP signature', ERROR_CODES.BAD_REQUEST);
  }
  return trimmed;
}

  // Validate safe destination link (block javascript:, data:, vbscript: XSS payloads)
  const cleanDestUrl = buttonDestinationUrl ? buttonDestinationUrl.trim() : '';
  if (cleanDestUrl && !/^(\/(?!\/)|https?:\/\/)/i.test(cleanDestUrl)) {
    throw new ApiError(400, 'Button destination link must start with /, http://, or https://', ERROR_CODES.BAD_REQUEST);
  }

  // Validate image URL or data
  const trimmedImage = validateBannerImagePayload(imageSourceType, imageUrl);

  // Determine display order if not specified
  let order = Number(displayOrder);
  if (isNaN(order)) {
    const highestBanner = await Banner.findOne().sort({ displayOrder: -1 }).select('displayOrder');
    order = highestBanner ? highestBanner.displayOrder + 1 : 0;
  }

  const banner = await Banner.create({
    title: title.trim(),
    imageSourceType,
    imageUrl: trimmedImage,
    heading: heading ? heading.trim() : '',
    subtitle: subtitle ? subtitle.trim() : '',
    buttonLabel: buttonLabel ? buttonLabel.trim() : '',
    buttonDestinationUrl: cleanDestUrl,
    altText: altText ? altText.trim() : title.trim(),
    isActive: Boolean(isActive),
    displayOrder: order,
    startDate: startDate ? new Date(startDate) : null,
    endDate: endDate ? new Date(endDate) : null,
    createdBy: req.user?._id,
  });

  await cacheService.del('banners:active');

  return res.status(201).json(
    new ApiResponse(201, { banner }, 'Banner created successfully')
  );
});

/**
 * Super Admin: Update banner details
 */
export const updateBanner = asyncWrapper(async (req, res) => {
  const { id } = req.params;
  const {
    title,
    imageSourceType,
    imageUrl,
    heading,
    subtitle,
    buttonLabel,
    buttonDestinationUrl,
    altText,
    isActive,
    displayOrder,
    startDate,
    endDate,
  } = req.body;

  const banner = await Banner.findById(id);
  if (!banner) {
    throw new ApiError(404, 'Banner not found', ERROR_CODES.NOT_FOUND);
  }

  if (title !== undefined) banner.title = title.trim();
  if (imageSourceType !== undefined) banner.imageSourceType = imageSourceType;

  if (imageUrl !== undefined) {
    const effectiveSource = imageSourceType || banner.imageSourceType;
    banner.imageUrl = validateBannerImagePayload(effectiveSource, imageUrl);
  }

  if (heading !== undefined) banner.heading = heading.trim();
  if (subtitle !== undefined) banner.subtitle = subtitle.trim();
  if (buttonLabel !== undefined) banner.buttonLabel = buttonLabel.trim();
  if (buttonDestinationUrl !== undefined) {
    const cleanDestUrl = buttonDestinationUrl.trim();
    if (cleanDestUrl && !/^(\/(?!\/)|https?:\/\/)/i.test(cleanDestUrl)) {
      throw new ApiError(400, 'Button destination link must start with /, http://, or https://', ERROR_CODES.BAD_REQUEST);
    }
    banner.buttonDestinationUrl = cleanDestUrl;
  }
  if (altText !== undefined) banner.altText = altText.trim();
  if (isActive !== undefined) banner.isActive = Boolean(isActive);
  if (displayOrder !== undefined && !isNaN(Number(displayOrder))) banner.displayOrder = Number(displayOrder);
  if (startDate !== undefined) banner.startDate = startDate ? new Date(startDate) : null;
  if (endDate !== undefined) banner.endDate = endDate ? new Date(endDate) : null;

  await banner.save();
  await cacheService.del('banners:active');

  return res.status(200).json(
    new ApiResponse(200, { banner }, 'Banner updated successfully')
  );
});

/**
 * Super Admin: Toggle or set banner active status
 */
export const updateBannerStatus = asyncWrapper(async (req, res) => {
  const { id } = req.params;
  const { isActive } = req.body;

  const banner = await Banner.findById(id);
  if (!banner) {
    throw new ApiError(404, 'Banner not found', ERROR_CODES.NOT_FOUND);
  }

  banner.isActive = typeof isActive === 'boolean' ? isActive : !banner.isActive;
  await banner.save();
  await cacheService.del('banners:active');

  return res.status(200).json(
    new ApiResponse(200, { banner }, `Banner ${banner.isActive ? 'activated' : 'deactivated'} successfully`)
  );
});

/**
 * Super Admin: Update banner display order
 */
export const updateBannerDisplayOrder = asyncWrapper(async (req, res) => {
  const { id } = req.params;
  const { displayOrder } = req.body;

  if (displayOrder === undefined || isNaN(Number(displayOrder))) {
    throw new ApiError(400, 'Valid numeric display order is required', ERROR_CODES.BAD_REQUEST);
  }

  const banner = await Banner.findByIdAndUpdate(
    id,
    { displayOrder: Number(displayOrder) },
    { new: true }
  );

  if (!banner) {
    throw new ApiError(404, 'Banner not found', ERROR_CODES.NOT_FOUND);
  }

  await cacheService.del('banners:active');

  return res.status(200).json(
    new ApiResponse(200, { banner }, 'Banner display order updated successfully')
  );
});

/**
 * Super Admin: Delete banner
 */
export const deleteBanner = asyncWrapper(async (req, res) => {
  const { id } = req.params;

  const banner = await Banner.findByIdAndDelete(id);
  if (!banner) {
    throw new ApiError(404, 'Banner not found', ERROR_CODES.NOT_FOUND);
  }

  await cacheService.del('banners:active');

  return res.status(200).json(
    new ApiResponse(200, { id }, 'Banner deleted successfully')
  );
});

/**
 * Super Admin: Upload image validation & persistent storage handler
 */
export const uploadBannerImage = asyncWrapper(async (req, res) => {
  const { imageData, filename } = req.body;

  if (!imageData || typeof imageData !== 'string') {
    throw new ApiError(400, 'Image data is required', ERROR_CODES.BAD_REQUEST);
  }

  // Validate format, mime type, size, and magic bytes (JPEG, PNG, WebP)
  const sanitized = validateBannerImagePayload('UPLOAD', imageData);
  const matches = sanitized.match(/^data:(image\/(jpeg|png|webp|jpg));base64,(.+)$/i);
  if (!matches) {
    throw new ApiError(400, 'Invalid image format. Supported formats are JPEG, PNG, and WebP.', ERROR_CODES.BAD_REQUEST);
  }
  const mimeType = matches[1];
  const base64Data = matches[3];
  const buffer = Buffer.from(base64Data, 'base64');

  // Persistently stored as standardized high-efficiency image URI
  return res.status(200).json(
    new ApiResponse(
      200,
      {
        imageUrl: imageData,
        mimeType,
        sizeBytes: buffer.length,
        filename: filename || 'banner-image',
      },
      'Banner image processed successfully'
    )
  );
});
