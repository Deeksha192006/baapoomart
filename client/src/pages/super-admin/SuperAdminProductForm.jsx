import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  Package,
  Save,
  ArrowLeft,
  Crown,
  Store,
  Coins,
  DollarSign,
  Tag,
  Boxes,
  Image as ImageIcon,
  CheckCircle,
  AlertCircle,
  RefreshCw,
  Upload,
  Trash2,
} from 'lucide-react';
import { superAdminService } from '../../services/superAdminService';
import api from '../../services/api';

const containerVariants = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { staggerChildren: 0.05 } },
};

const itemVariants = {
  hidden: { opacity: 0, y: 10 },
  show: { opacity: 1, y: 0, transition: { duration: 0.25 } },
};

export const SuperAdminProductForm = () => {
  const { id } = useParams();
  const isEdit = Boolean(id);
  const navigate = useNavigate();

  const [categories, setCategories] = useState([]);
  const [vendors, setVendors] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Global conversion rate
  const [coinsPerRupee, setCoinsPerRupee] = useState(10);

  const [formData, setFormData] = useState({
    sourceType: 'SUPER_ADMIN', // 'SUPER_ADMIN' | 'VENDOR'
    vendorId: '',
    name: '',
    description: '',
    shortDescription: '',
    categoryId: '',
    subCategory: '',
    brandName: 'BAAPOO MART Direct',
    images: ['https://images.unsplash.com/photo-1523275335684-37898b6baf30?w=600&auto=format&fit=crop'],
    mrp: 999,
    price: 799,
    fairCoinPrice: 7990,
    discountValue: 20,
    taxRate: 5,
    hsnCode: '',
    stock: 50,
    minStockLevel: 5,
    sku: '',
    weight: 0.5,
    weightUnit: 'KG',
    length: 10,
    width: 10,
    height: 10,
    dimensionUnit: 'CM',
    availableSizes: 'M, L, XL',
    availableColors: 'Black, Blue, White',
    isFeatured: false,
    status: 'APPROVED',
  });

  useEffect(() => {
    fetchInitialData();
  }, [id]);

  const fetchInitialData = async () => {
    try {
      setLoading(true);
      setError('');

      // Fetch categories, settings, & vendors
      const [catRes, setRes, prodMetaRes] = await Promise.all([
        api.get('/categories'),
        superAdminService.getSettings(),
        superAdminService.getProducts({ limit: 1 }).catch(() => ({ vendors: [] })),
      ]);

      const catList = catRes.data?.data?.categories || catRes.data?.data || [];
      setCategories(catList);
      setVendors(prodMetaRes?.vendors || []);

      const rate = setRes?.settings?.FAIR_COINS_PER_RUPEE ? Number(setRes.settings.FAIR_COINS_PER_RUPEE) : 10;
      setCoinsPerRupee(rate);

      if (!isEdit && catList.length > 0) {
        setFormData((prev) => ({ ...prev, categoryId: catList[0]._id }));
      }

      // If Edit mode, load product details directly by ID
      if (isEdit) {
        let prod = null;
        try {
          const singleRes = await superAdminService.getProductById(id);
          prod = singleRes?.product || singleRes;
        } catch (_) {
          const prodRes = await superAdminService.getProducts({ search: id });
          prod = prodRes?.products?.find((p) => p._id === id || p.sku === id);
        }
        if (prod) {
          setFormData({
            sourceType: prod.sourceType || 'SUPER_ADMIN',
            vendorId: prod.vendorId?._id || prod.vendorId || '',
            name: prod.name || '',
            description: prod.description || '',
            shortDescription: prod.shortDescription || '',
            categoryId: prod.categoryId?._id || prod.categoryId || '',
            subCategory: prod.subCategory || '',
            brandName: prod.brandName || 'BAAPOO MART Direct',
            images: prod.images?.length > 0 ? prod.images : ['https://images.unsplash.com/photo-1523275335684-37898b6baf30?w=600&auto=format&fit=crop'],
            mrp: prod.mrp || 0,
            price: prod.price || 0,
            fairCoinPrice: prod.fairCoinPrice || (prod.price * rate),
            discountValue: prod.discountValue || 0,
            taxRate: prod.taxRate ?? 5,
            hsnCode: prod.hsnCode || '',
            stock: prod.stock || 0,
            minStockLevel: prod.minStockLevel || prod.lowStockThreshold || 5,
            sku: prod.sku || '',
            weight: prod.weight || 0.5,
            weightUnit: prod.weightUnit || 'KG',
            length: prod.length || 10,
            width: prod.width || 10,
            height: prod.height || 10,
            dimensionUnit: prod.dimensionUnit || 'CM',
            availableSizes: Array.isArray(prod.availableSizes) ? prod.availableSizes.join(', ') : '',
            availableColors: Array.isArray(prod.availableColors) ? prod.availableColors.join(', ') : '',
            isFeatured: Boolean(prod.isFeatured),
            status: prod.status || 'APPROVED',
          });
        }
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load form data');
    } finally {
      setLoading(false);
    }
  };

  // Recalculate Fair Coin price & discount when price changes
  const handlePriceChange = (newPrice) => {
    const p = Number(newPrice) || 0;
    const calcFairCoins = Math.round(p * coinsPerRupee);
    const discount = formData.mrp > p ? Math.round(((formData.mrp - p) / formData.mrp) * 100) : 0;
    setFormData((prev) => ({
      ...prev,
      price: p,
      fairCoinPrice: calcFairCoins,
      discountValue: discount,
    }));
  };

  // Recalculate selling price & Fair Coins dynamically when MRP changes
  const handleMrpChange = (newMrp) => {
    if (newMrp === '') {
      setFormData((prev) => ({ ...prev, mrp: '' }));
      return;
    }
    const m = Math.max(0, Number(newMrp) || 0);
    setFormData((prev) => {
      const disc = Number(prev.discountValue);
      if (prev.discountValue !== '' && !isNaN(disc) && disc > 0) {
        const clampedDisc = Math.min(100, Math.max(0, disc));
        const nextPrice = Number((m * (1 - clampedDisc / 100)).toFixed(2));
        return {
          ...prev,
          mrp: m,
          price: nextPrice,
          fairCoinPrice: Math.round(nextPrice * coinsPerRupee),
        };
      }
      const nextDiscount = m > Number(prev.price || 0)
        ? Math.round(((m - Number(prev.price || 0)) / m) * 100)
        : 0;
      return {
        ...prev,
        mrp: m,
        discountValue: nextDiscount,
      };
    });
  };

  // Recalculate selling price & Fair Coins dynamically from MRP when Discount % changes
  const handleDiscountChange = (newDiscount) => {
    if (newDiscount === '') {
      setFormData((prev) => {
        const m = Number(prev.mrp) || 0;
        return {
          ...prev,
          discountValue: '',
          price: m,
          fairCoinPrice: Math.round(m * coinsPerRupee),
        };
      });
      return;
    }
    const raw = Number(newDiscount);
    const clampedDisc = isNaN(raw) ? 0 : Math.min(100, Math.max(0, raw));
    setFormData((prev) => {
      const m = Number(prev.mrp) || 0;
      const nextPrice = m > 0 ? Number((m * (1 - clampedDisc / 100)).toFixed(2)) : prev.price;
      return {
        ...prev,
        discountValue: clampedDisc,
        price: nextPrice,
        fairCoinPrice: Math.round(Number(nextPrice || 0) * coinsPerRupee),
      };
    });
  };

  const compressImage = (file, maxWidth = 1000, maxHeight = 1000, quality = 0.8) => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Failed to read image file'));
      reader.onload = (e) => {
        const img = new Image();
        img.onerror = () => reject(new Error('Invalid or corrupted image file'));
        img.onload = () => {
          let width = img.width;
          let height = img.height;

          if (width > maxWidth || height > maxHeight) {
            if (width > height) {
              height = Math.round((height * maxWidth) / width);
              width = maxWidth;
            } else {
              width = Math.round((width * maxHeight) / height);
              height = maxHeight;
            }
          }

          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, width, height);

          const outputType = file.type === 'image/png' ? 'image/png' : file.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
          const compressedDataUrl = canvas.toDataURL(outputType, quality);
          resolve(compressedDataUrl);
        };
        img.src = e.target.result;
      };
      reader.readAsDataURL(file);
    });
  };

  const handleImageFileUpload = async (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    const remainingSlots = Math.max(0, 5 - formData.images.length);
    if (remainingSlots === 0) {
      setError('Maximum 5 images allowed per product');
      e.target.value = '';
      return;
    }

    for (const file of files.slice(0, remainingSlots)) {
      if (!file.type.startsWith('image/')) continue;
      if (file.size > 5 * 1024 * 1024) {
        setError(`"${file.name}" exceeds the 5MB limit`);
        continue;
      }
      try {
        const compressedBase64 = await compressImage(file);
        setFormData((prev) => ({
          ...prev,
          images: [...prev.images, compressedBase64].slice(0, 5),
        }));
      } catch (err) {
        console.error('Failed to process image:', err);
        setError(err.message || 'Failed to process selected image');
      }
    }

    e.target.value = '';
  };

  const handleRemoveImage = (idx) => {
    setFormData((prev) => ({
      ...prev,
      images: prev.images.filter((_, i) => i !== idx),
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!formData.name.trim()) return setError('Product name is required');
    if (!formData.categoryId) return setError('Please select a category');
    if (formData.sourceType === 'VENDOR' && !formData.vendorId) {
      return setError('Please select a Vendor for Vendor Merchant products');
    }
    const priceNum = Number(formData.price);
    const mrpNum = Number(formData.mrp);
    const stockNum = Number(formData.stock);
    if (isNaN(priceNum) || priceNum <= 0) return setError('Selling price must be greater than zero');
    if (isNaN(mrpNum) || mrpNum < priceNum) return setError('MRP must be greater than or equal to selling price');
    if (isNaN(stockNum) || stockNum < 0) return setError('Stock cannot be negative');

    try {
      setSaving(true);
      setError('');

      const { imageUrlInput: _ignoredImageInput, ...cleanFormData } = formData;
      const payload = {
        ...cleanFormData,
        vendorId: cleanFormData.sourceType === 'VENDOR' ? cleanFormData.vendorId : null,
        availableSizes: String(formData.availableSizes || '').split(',').map((s) => s.trim()).filter(Boolean),
        availableColors: String(formData.availableColors || '').split(',').map((c) => c.trim()).filter(Boolean),
      };

      if (isEdit) {
        await superAdminService.updateProduct(id, payload);
        setSuccessMsg('Product updated successfully and published to Customer Catalog!');
      } else {
        await superAdminService.createProduct(payload);
        setSuccessMsg('Product created successfully and published to Customer Catalog!');
      }

      setTimeout(() => {
        navigate('/super-admin/products');
      }, 1500);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to save product');
    } finally {
      setSaving(false);
    }
  };

  return (
    <motion.div
      variants={containerVariants}
      initial="hidden"
      animate="show"
      className="space-y-8 max-w-5xl mx-auto pb-12"
    >
      {/* Header Banner */}
      <motion.div
        variants={itemVariants}
        className="flex items-center justify-between bg-white p-6 rounded-3xl border border-slate-200/80 shadow-sm"
      >
        <div className="flex items-center gap-3">
          <button
            onClick={() => navigate('/super-admin/products')}
            className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 transition"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div>
            <h1 className="text-2xl font-black text-slate-900 tracking-tight">
              {isEdit ? 'Edit Product' : 'Add New Product'}
            </h1>
            <p className="text-xs text-slate-500">
              Configure product details, stock, source type, and Fair Coin conversion rules.
            </p>
          </div>
        </div>

        <button
          onClick={handleSubmit}
          disabled={saving}
          className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold shadow-md transition"
        >
          <Save className="w-4 h-4" />
          <span>{saving ? 'Saving...' : 'Save & Publish Product'}</span>
        </button>
      </motion.div>

      {successMsg && (
        <motion.div variants={itemVariants} className="p-4 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-2xl text-xs font-bold flex items-center gap-2">
          <CheckCircle className="w-4 h-4 text-emerald-600" /> {successMsg}
        </motion.div>
      )}

      {error && (
        <motion.div variants={itemVariants} className="p-4 bg-rose-50 border border-rose-200 text-rose-800 rounded-2xl text-xs font-bold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600" /> {error}
        </motion.div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* 1. Product Source Selection */}
        <motion.div variants={itemVariants} className="bg-white border border-slate-200/80 rounded-3xl p-6 space-y-4 shadow-sm">
          <h3 className="text-xs font-black text-slate-900 uppercase tracking-wider flex items-center gap-2">
            <Crown className="w-4 h-4 text-amber-500" /> 1. Product Source Ownership
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label
              className={`p-4 rounded-2xl border-2 flex items-center gap-3 cursor-pointer transition-all ${
                formData.sourceType === 'SUPER_ADMIN'
                  ? 'border-blue-600 bg-blue-50/60 shadow-sm'
                  : 'border-slate-200 hover:border-slate-300 bg-slate-50'
              }`}
            >
              <input
                type="radio"
                name="sourceType"
                value="SUPER_ADMIN"
                checked={formData.sourceType === 'SUPER_ADMIN'}
                onChange={(e) => setFormData({ ...formData, sourceType: e.target.value, brandName: 'BAAPOO MART Direct' })}
                className="w-4 h-4 accent-blue-600"
              />
              <div>
                <span className="font-extrabold text-xs text-slate-900 flex items-center gap-1.5">
                  <Crown className="w-4 h-4 text-amber-500" /> Super Admin Direct Sale
                </span>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Product belongs directly to BAAPOO MART platform. Revenue recorded as Super Admin Product Sale.
                </p>
              </div>
            </label>

            <label
              className={`p-4 rounded-2xl border-2 flex items-center gap-3 cursor-pointer transition-all ${
                formData.sourceType === 'VENDOR'
                  ? 'border-blue-600 bg-blue-50/60 shadow-sm'
                  : 'border-slate-200 hover:border-slate-300 bg-slate-50'
              }`}
            >
              <input
                type="radio"
                name="sourceType"
                value="VENDOR"
                checked={formData.sourceType === 'VENDOR'}
                onChange={(e) => setFormData({ ...formData, sourceType: e.target.value })}
                className="w-4 h-4 accent-blue-600"
              />
              <div>
                <span className="font-extrabold text-xs text-slate-900 flex items-center gap-1.5">
                  <Store className="w-4 h-4 text-emerald-600" /> Vendor Merchant Sale
                </span>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Product supplied by registered marketplace vendor store.
                </p>
              </div>
            </label>
          </div>
          {formData.sourceType === 'VENDOR' && (
            <div className="pt-2">
              <label className="block text-xs font-bold text-slate-700 mb-1">Assign Vendor Store *</label>
              <select
                value={formData.vendorId || ''}
                onChange={(e) => setFormData({ ...formData, vendorId: e.target.value })}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-900"
              >
                <option value="">-- Select Approved Vendor --</option>
                {vendors.map((v) => (
                  <option key={v._id} value={v._id}>
                    {v.storeName || v.businessName || 'Vendor'}
                  </option>
                ))}
              </select>
            </div>
          )}
        </motion.div>

        {/* 2. Basic Information */}
        <motion.div variants={itemVariants} className="bg-white border border-slate-200/80 rounded-3xl p-6 space-y-4 shadow-sm">
          <h3 className="text-xs font-black text-slate-900 uppercase tracking-wider flex items-center gap-2">
            <Tag className="w-4 h-4 text-blue-600" /> 2. Basic Product Details
          </h3>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="md:col-span-2">
              <label className="block text-slate-700 font-bold mb-1">Product Title / Name *</label>
              <input
                type="text"
                required
                placeholder="e.g. Premium Cotton Casual Shirt"
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-semibold focus:outline-none focus:border-blue-500 focus:bg-white"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-bold mb-1">Category *</label>
              <select
                required
                value={formData.categoryId}
                onChange={(e) => setFormData({ ...formData, categoryId: e.target.value })}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-bold focus:outline-none focus:border-blue-500"
              >
                {categories.map((cat) => (
                  <option key={cat._id} value={cat._id}>{cat.name}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-slate-700 font-bold mb-1">Subcategory / Tag</label>
              <input
                type="text"
                placeholder="e.g. Men's Fashion, Electronics"
                value={formData.subCategory}
                onChange={(e) => setFormData({ ...formData, subCategory: e.target.value })}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-bold mb-1">Brand Name</label>
              <input
                type="text"
                value={formData.brandName}
                onChange={(e) => setFormData({ ...formData, brandName: e.target.value })}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-bold mb-1">SKU Code</label>
              <input
                type="text"
                placeholder="Auto-generated if left blank"
                value={formData.sku}
                onChange={(e) => setFormData({ ...formData, sku: e.target.value })}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 font-mono text-slate-900 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-slate-700 font-bold mb-1">Product Description</label>
              <textarea
                rows={3}
                placeholder="Detailed description of product features, material, and specifications..."
                value={formData.description}
                onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>
        </motion.div>

        {/* 3. Pricing & Fair Coin Integration */}
        <motion.div variants={itemVariants} className="bg-white border border-slate-200/80 rounded-3xl p-6 space-y-4 shadow-sm">
          <h3 className="text-xs font-black text-slate-900 uppercase tracking-wider flex items-center gap-2">
            <DollarSign className="w-4 h-4 text-emerald-600" /> 3. Pricing & Fair Coin Conversion
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4 text-xs">
            <div>
              <label className="block text-slate-700 font-bold mb-1">MRP Price (₹) *</label>
              <input
                type="number"
                min="0"
                step="0.01"
                required
                value={formData.mrp}
                onChange={(e) => handleMrpChange(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-mono font-bold"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-bold mb-1">Selling Price (₹) *</label>
              <input
                type="number"
                min="0"
                step="0.01"
                required
                value={formData.price}
                onChange={(e) => handlePriceChange(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-mono font-black text-blue-700"
              />
            </div>

            <div>
              <label className="block text-amber-900 font-bold mb-1 flex items-center gap-1">
                <Coins className="w-3.5 h-3.5 text-amber-500" /> Fair Coin Price
              </label>
              <input
                type="number"
                min="0"
                value={formData.fairCoinPrice}
                onChange={(e) => setFormData({ ...formData, fairCoinPrice: Number(e.target.value) })}
                className="w-full bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2.5 text-amber-900 font-mono font-black"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-bold mb-1">Discount %</label>
              <input
                type="number"
                min="0"
                max="100"
                step="0.01"
                value={formData.discountValue}
                onChange={(e) => handleDiscountChange(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-mono font-bold"
              />
            </div>
          </div>

          <div className="p-3 bg-amber-50/70 border border-amber-200/80 rounded-2xl text-[11px] text-amber-800 font-medium flex items-center justify-between">
            <span>Active Fair Coins Conversion Rate:</span>
            <span className="font-mono font-black">
              {coinsPerRupee} Fair Coins = ₹1 (Auto-calculated: ₹{formData.price} = {formData.fairCoinPrice} Coins)
            </span>
          </div>
        </motion.div>

        {/* 4. Inventory & Stock Controls */}
        <motion.div variants={itemVariants} className="bg-white border border-slate-200/80 rounded-3xl p-6 space-y-4 shadow-sm">
          <h3 className="text-xs font-black text-slate-900 uppercase tracking-wider flex items-center gap-2">
            <Boxes className="w-4 h-4 text-purple-600" /> 4. Stock & Inventory Governance
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 text-xs">
            <div>
              <label className="block text-slate-700 font-bold mb-1">Initial Stock Quantity *</label>
              <input
                type="number"
                min="0"
                required
                value={formData.stock}
                onChange={(e) => setFormData({ ...formData, stock: Number(e.target.value) })}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-mono font-black"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-bold mb-1">Minimum Stock Alert Level</label>
              <input
                type="number"
                min="0"
                value={formData.minStockLevel}
                onChange={(e) => setFormData({ ...formData, minStockLevel: Number(e.target.value) })}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-mono font-bold"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-bold mb-1">Publishing Status</label>
              <select
                value={formData.status}
                onChange={(e) => setFormData({ ...formData, status: e.target.value })}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-bold"
              >
                <option value="APPROVED">Approved &amp; Published</option>
                <option value="ACTIVE">Active &amp; Published</option>
                <option value="PENDING_APPROVAL">Pending Approval</option>
                <option value="DRAFT">Draft</option>
                <option value="REJECTED">Rejected</option>
                <option value="INACTIVE">Inactive (Hidden)</option>
              </select>
            </div>

            <div>
              <label className="block text-slate-700 font-bold mb-1">GST / Tax Rate (%)</label>
              <input
                type="number"
                min="0"
                max="28"
                value={formData.taxRate}
                onChange={(e) => setFormData({ ...formData, taxRate: Number(e.target.value) })}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-mono font-bold"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-bold mb-1">HSN Code</label>
              <input
                type="text"
                placeholder="e.g. 6109"
                value={formData.hsnCode}
                onChange={(e) => setFormData({ ...formData, hsnCode: e.target.value })}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-mono"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-bold mb-1">Shipping Weight & Unit *</label>
              <div className="flex gap-2">
                <input
                  type="number"
                  step="0.01"
                  min="0.05"
                  value={formData.weight}
                  onChange={(e) => setFormData({ ...formData, weight: Number(e.target.value) })}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-mono font-bold"
                />
                <select
                  value={formData.weightUnit}
                  onChange={(e) => setFormData({ ...formData, weightUnit: e.target.value })}
                  className="bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-2.5 text-slate-900 font-bold"
                >
                  <option value="KG">KG</option>
                  <option value="GRAM">GRAM</option>
                </select>
              </div>
            </div>

            <div className="sm:col-span-2 md:col-span-3 grid grid-cols-3 gap-3 pt-1">
              <div>
                <label className="block text-slate-700 font-bold mb-1">Length ({formData.dimensionUnit})</label>
                <input
                  type="number"
                  min="1"
                  value={formData.length}
                  onChange={(e) => setFormData({ ...formData, length: Number(e.target.value) })}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-700 font-bold mb-1">Width ({formData.dimensionUnit})</label>
                <input
                  type="number"
                  min="1"
                  value={formData.width}
                  onChange={(e) => setFormData({ ...formData, width: Number(e.target.value) })}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-700 font-bold mb-1">Height ({formData.dimensionUnit})</label>
                <input
                  type="number"
                  min="1"
                  value={formData.height}
                  onChange={(e) => setFormData({ ...formData, height: Number(e.target.value) })}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-mono"
                />
              </div>
            </div>

            <div className="sm:col-span-2 md:col-span-3 flex items-center gap-2 pt-1">
              <input
                type="checkbox"
                id="sa-featured-checkbox"
                checked={formData.isFeatured}
                onChange={(e) => setFormData({ ...formData, isFeatured: e.target.checked })}
                className="w-4 h-4 text-blue-600 rounded"
              />
              <label htmlFor="sa-featured-checkbox" className="text-slate-800 font-bold cursor-pointer">
                Highlight as Featured Product on Customer Storefront
              </label>
            </div>
          </div>
        </motion.div>

        {/* 5. Images & Specifications */}
        <motion.div variants={itemVariants} className="bg-white border border-slate-200/80 rounded-3xl p-6 space-y-4 shadow-sm">
          <h3 className="text-xs font-black text-slate-900 uppercase tracking-wider flex items-center gap-2">
            <ImageIcon className="w-4 h-4 text-blue-600" /> 5. Images & Variants
          </h3>

          <div className="space-y-3 text-xs">
            <label className="block text-slate-700 font-bold">Product Images (Browse & Upload)</label>
            
            {/* File Upload Box */}
            <div className="relative border-2 border-dashed border-slate-300 hover:border-blue-500 rounded-2xl p-6 text-center bg-slate-50/50 transition-colors cursor-pointer group">
              <input
                type="file"
                accept="image/*"
                multiple
                onChange={handleImageFileUpload}
                id="product-image-file-input"
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
              />
              <div className="flex flex-col items-center justify-center gap-2">
                <div className="p-3 bg-blue-50 text-blue-600 rounded-2xl group-hover:scale-110 transition-transform">
                  <Upload className="w-6 h-6" />
                </div>
                <div>
                  <span className="font-black text-slate-900 text-sm">Click to Browse Images</span>
                  <span className="text-slate-500 block text-xs mt-0.5">Select image files from your computer (PNG, JPG, WEBP)</span>
                </div>
              </div>
            </div>

            {/* Image Preview Grid */}
            {formData.images.length > 0 && (
              <div className="pt-2">
                <label className="block text-slate-500 font-bold mb-2 text-[11px] uppercase tracking-wider">
                  Uploaded Images ({formData.images.length})
                </label>
                <div className="flex flex-wrap gap-3">
                  {formData.images.map((img, i) => (
                    <div key={i} className="relative group w-24 h-24 rounded-2xl overflow-hidden border border-slate-200 bg-slate-100 shadow-sm">
                      <img src={img} alt={`Product preview ${i + 1}`} className="w-full h-full object-cover" />
                      {i === 0 && (
                        <span className="absolute top-1 left-1 px-1.5 py-0.5 bg-blue-600 text-white font-black text-[9px] rounded-md shadow-sm">
                          Main
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => handleRemoveImage(i)}
                        className="absolute top-1 right-1 p-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg shadow-md opacity-0 group-hover:opacity-100 transition-opacity"
                        title="Remove image"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
              <div>
                <label className="block text-slate-700 font-bold mb-1">Available Sizes (Comma Separated)</label>
                <input
                  type="text"
                  placeholder="S, M, L, XL, XXL"
                  value={formData.availableSizes}
                  onChange={(e) => setFormData({ ...formData, availableSizes: e.target.value })}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2 text-slate-900"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">Available Colors (Comma Separated)</label>
                <input
                  type="text"
                  placeholder="Black, Blue, White, Red"
                  value={formData.availableColors}
                  onChange={(e) => setFormData({ ...formData, availableColors: e.target.value })}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2 text-slate-900"
                />
              </div>
            </div>
          </div>
        </motion.div>

        {/* Submit Actions */}
        <div className="flex justify-end gap-3 pt-4">
          <button
            type="button"
            onClick={() => navigate('/super-admin/products')}
            className="px-5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="flex items-center gap-2 px-6 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-black shadow-md transition"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? 'Saving...' : 'Save & Publish Product'}</span>
          </button>
        </div>
      </form>
    </motion.div>
  );
};

export default SuperAdminProductForm;
