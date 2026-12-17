import React, { useState, useEffect, useRef } from 'react';
import { useLocation, useNavigate, Link } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { motion } from 'framer-motion';
import api, { getAccessToken } from '../services/api';
import { updateCoinBalance } from '../store/authSlice';
import {
  ShieldCheck,
  CreditCard,
  Truck,
  CheckCircle2,
  Loader2,
  ArrowRight,
  MapPin,
  Plus,
  Minus,
  ShoppingBag,
  Coins,
  Tag,
  AlertCircle,
  Clock,
  Sparkles
} from 'lucide-react';

export const Checkout = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const { user, isAuthenticated } = useSelector((state) => state.auth);

  const initialCoins = Number(location.state?.coinsToUse) || 0;
  const [coinsToUse, setCoinsToUse] = useState(initialCoins);
  const [coinsInput, setCoinsInput] = useState(initialCoins ? String(initialCoins) : '');
  const [availableCoins, setAvailableCoins] = useState(Number(user?.fairCoinBalance) || 0);
  const [maxCoinsPerPurchase, setMaxCoinsPerPurchase] = useState(100);
  const [coinAlert, setCoinAlert] = useState('');
  const selectedItemKeys = location.state?.selectedItemKeys || null;
  const searchParams = new URLSearchParams(location.search);
  const isBuyNowUrl = searchParams.get('buyNow') === '1';

  const [buyNowItem, setBuyNowItem] = useState(() => {
    if (location.state?.buyNowItem) return location.state.buyNowItem;
    if (isBuyNowUrl) {
      try {
        const stored = sessionStorage.getItem('fk_buy_now_item');
        return stored ? JSON.parse(stored) : null;
      } catch (_) {
        return null;
      }
    }
    return null;
  });
  const isBuyNowMode = Boolean(buyNowItem?.productId);

  // Cart & Pricing State
  const [cart, setCart] = useState(null);
  const [cartLoading, setCartLoading] = useState(true);
  const [updatingQtyKey, setUpdatingQtyKey] = useState('');

  // Filter items selected by user from Cart (or single direct Buy Now item)
  const checkoutItems = React.useMemo(() => {
    if (isBuyNowMode && buyNowItem) {
      return [buyNowItem];
    }
    if (!cart || !cart.items) return [];
    if (!selectedItemKeys || !Array.isArray(selectedItemKeys) || selectedItemKeys.length === 0) {
      return cart.items;
    }
    return cart.items.filter((item) => {
      const pId = item.productId?._id ? item.productId._id.toString() : item.productId?.toString();
      const key = `${pId}-${item.variantSku || ''}`;
      return selectedItemKeys.includes(key) || selectedItemKeys.includes(pId);
    });
  }, [isBuyNowMode, buyNowItem, cart, selectedItemKeys]);

  // Address State
  const [savedAddresses, setSavedAddresses] = useState([]);
  const [selectedAddressId, setSelectedAddressId] = useState('');
  const [useNewAddress, setUseNewAddress] = useState(false);
  const [address, setAddress] = useState({
    name: '',
    phone: '',
    street: '',
    city: '',
    state: '',
    zip: '',
  });

  const [paymentMethod, setPaymentMethod] = useState('RAZORPAY');
  const [submitting, setSubmitting] = useState(false);
  const [checkoutStep, setCheckoutStep] = useState('idle');
  const [errorMessage, setErrorMessage] = useState('');
  const [showMockModal, setShowMockModal] = useState(false);
  const [mockPaymentData, setMockPaymentData] = useState(null);
  const submitLockRef = useRef(false);
  const verifyLockRef = useRef(false);
  const idempotencyKeyRef = useRef('');

  const [shippingFee, setShippingFee] = useState(45);
  const [shippingCarrierName, setShippingCarrierName] = useState('Delhivery Surface');
  const [isCalculatingShipping, setIsCalculatingShipping] = useState(false);

  const fetchShippingRate = async (pincode, customBuyNow = buyNowItem) => {
    if (!pincode || String(pincode).trim().length !== 6) return;
    setIsCalculatingShipping(true);
    try {
      const quotePayload = {
        deliveryPincode: String(pincode).trim(),
        selectedItemKeys: selectedItemKeys || [],
      };
      if (customBuyNow?.productId) {
        quotePayload.buyNowItem = {
          productId: customBuyNow.productId,
          variantSku: customBuyNow.variantSku || '',
          quantity: customBuyNow.quantity,
        };
      }
      const res = await api.post('/shipping/checkout-quote', quotePayload);
      const data = res.data?.data;
      if (data?.shippingFee !== undefined) {
        setShippingFee(Number(data.shippingFee) || 45);
        setShippingCarrierName(data.carrierName || 'Delhivery Surface');
      }
    } catch (e) {
      try {
        const res = await api.get('/shipping/serviceability', {
          params: {
            pickupPincode: '628502',
            deliveryPincode: String(pincode).trim(),
            weight: 0.5,
          },
        });
        const data = res.data?.data;
        if (data?.availableCouriers?.[0]) {
          const courier = data.availableCouriers[0];
          setShippingFee(Number(courier.rate) || 45);
          setShippingCarrierName(courier.name || 'Delhivery Surface');
        }
      } catch (_) {
        setShippingFee(45);
      }
    } finally {
      setIsCalculatingShipping(false);
    }
  };

  useEffect(() => {
    if (!isAuthenticated || !getAccessToken()) {
      setCartLoading(false);
      navigate(`/login?redirect=${encodeURIComponent(location.pathname + location.search)}`);
      return;
    }
    fetchCartAndAddresses();
  }, [isAuthenticated]);

  const fetchCartAndAddresses = async () => {
    setCartLoading(true);
    try {
      const [cartRes, addrRes, walletRes] = await Promise.all([
        api.get('/cart').catch(() => ({ data: { data: { cart: null } } })),
        api.get('/users/me/addresses').catch(() => ({ data: { data: [] } })),
        api.get('/fair-coins/wallet').catch(() => ({ data: { data: { wallet: null } } })),
      ]);

      const cartData = cartRes.data?.data?.cart;
      setCart(cartData);

      const walletData = walletRes.data?.data?.wallet;
      if (walletData) {
        setAvailableCoins(Number(walletData.balance) || 0);
        if (walletData.maxCoinsPerPurchase !== undefined) {
          setMaxCoinsPerPurchase(Number(walletData.maxCoinsPerPurchase));
        }
      } else if (cartData?.maxCoinsPerPurchase !== undefined) {
        setMaxCoinsPerPurchase(Number(cartData.maxCoinsPerPurchase));
      }

      const addrs = addrRes.data?.data || [];
      setSavedAddresses(addrs);

      if (addrs.length > 0) {
        const def = addrs.find((a) => a.isDefault) || addrs[0];
        setSelectedAddressId(def._id);
        setAddress({
          name: def.name,
          phone: def.phone,
          street: def.streetAddress,
          city: def.city,
          state: def.state,
          zip: def.postalCode,
        });
        fetchShippingRate(def.postalCode);
      } else {
        setUseNewAddress(true);
      }
    } catch (e) {
      console.error('Checkout fetch error:', e);
    } finally {
      setCartLoading(false);
    }
  };

  const handleApplyCoins = (e) => {
    if (e) e.preventDefault();
    setCoinAlert('');

    const raw = String(coinsInput).trim();
    if (!raw) {
      setCoinsToUse(0);
      return;
    }

    const entered = Number(raw);
    if (isNaN(entered) || !Number.isInteger(entered) || entered < 0) {
      setCoinAlert('Please enter a valid non-negative whole number of Fair Coins.');
      return;
    }

    if (entered === 0) {
      setCoinsToUse(0);
      return;
    }

    const currentBalance = Number(availableCoins || user?.fairCoinBalance || 0);
    if (entered > currentBalance) {
      setCoinAlert(
        `You cannot redeem more than your available balance of ${currentBalance.toLocaleString()} Fair Coins.`
      );
      return;
    }

    // Ensure redemption discount cannot exceed net order payable amount
    const netOrderValue = Math.max(0, calculateSubtotal() - (cart?.discountAmount || 0));
    const potentialDiscount = Math.floor(entered / 10);
    if (potentialDiscount > netOrderValue) {
      const maxAllowedCoins = netOrderValue * 10;
      setCoinsToUse(maxAllowedCoins);
      setCoinsInput(String(maxAllowedCoins));
      setCoinAlert(`Coins capped to ${maxAllowedCoins.toLocaleString()} (₹${netOrderValue}) to match maximum payable amount.`);
      return;
    }

    setCoinsToUse(entered);
  };

  const handleRemoveCoins = () => {
    setCoinsToUse(0);
    setCoinsInput('');
    setCoinAlert('');
  };

  const handleSelectSavedAddress = (addr) => {
    setSelectedAddressId(addr._id);
    setUseNewAddress(false);
    setAddress({
      name: addr.name,
      phone: addr.phone,
      street: addr.streetAddress,
      city: addr.city,
      state: addr.state,
      zip: addr.postalCode,
    });
    fetchShippingRate(addr.postalCode);
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    setAddress({ ...address, [name]: value });
    if (name === 'zip' && value.trim().length === 6) {
      fetchShippingRate(value.trim());
    }
  };

  const loadRazorpayScript = () => {
    return new Promise((resolve) => {
      if (window.Razorpay) {
        resolve(true);
        return;
      }
      const script = document.createElement('script');
      script.src = 'https://checkout.razorpay.com/v1/checkout.js';
      script.onload = () => resolve(true);
      script.onerror = () => resolve(false);
      document.body.appendChild(script);
    });
  };

  const handleVerifyPayment = async ({ razorpayOrderId, razorpayPaymentId, razorpaySignature }) => {
    if (verifyLockRef.current) return;
    verifyLockRef.current = true;
    setCheckoutStep('verifying_payment');
    try {
      await api.post('/payments/verify', {
        razorpayOrderId,
        razorpayPaymentId,
        razorpaySignature,
      });

      // Refresh coins if any used or rewarded
      api.get('/auth/me').then((res) => {
        if (res.data?.data?.user?.fairCoinBalance !== undefined) {
          dispatch(updateCoinBalance(res.data.data.user.fairCoinBalance));
        }
      });

      idempotencyKeyRef.current = '';
      if (isBuyNowMode) {
        sessionStorage.removeItem('fk_buy_now_item');
      }
      window.dispatchEvent(new CustomEvent('fk:cart-updated'));
      alert('Payment verified and order placed successfully.');
      navigate('/account/orders');
    } catch (err) {
      setErrorMessage(err.response?.data?.message || 'Payment verification failed');
      setSubmitting(false);
      submitLockRef.current = false;
      setCheckoutStep('idle');
    } finally {
      verifyLockRef.current = false;
    }
  };

  const handlePlaceOrder = async (e) => {
    e.preventDefault();
    if (submitLockRef.current || submitting) return;
    setErrorMessage('');

    const currentBalance = Number(availableCoins || user?.fairCoinBalance || 0);
    if (coinsToUse > currentBalance) {
      setErrorMessage(
        `You cannot redeem more than your available balance of ${currentBalance.toLocaleString()} Fair Coins.`
      );
      return;
    }

    submitLockRef.current = true;
    setSubmitting(true);
    setCheckoutStep('creating_order');

    if (!idempotencyKeyRef.current) {
      idempotencyKeyRef.current =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `ord_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    }

    try {
      const orderPayload = {
        paymentMethod: 'RAZORPAY',
        fairCoinsToRedeem: coinsToUse,
        idempotencyKey: idempotencyKeyRef.current,
      };
      if (isBuyNowMode && buyNowItem) {
        orderPayload.buyNowItem = {
          productId: buyNowItem.productId,
          variantSku: buyNowItem.variantSku || '',
          quantity: buyNowItem.quantity,
        };
      } else {
        orderPayload.selectedItemKeys =
          selectedItemKeys || checkoutItems.map((i) => `${i.productId?._id}-${i.variantSku || ''}`);
      }

      if (!useNewAddress && selectedAddressId) {
        orderPayload.shippingAddressId = selectedAddressId;
      } else {
        orderPayload.shippingAddress = {
          name: address.name,
          phone: address.phone,
          streetAddress: address.street,
          city: address.city,
          state: address.state,
          postalCode: address.zip,
          country: 'India',
        };
      }

      const res = await api.post('/orders', orderPayload, {
        headers: { 'X-Idempotency-Key': idempotencyKeyRef.current },
      });
      const order = res.data.data.order;

      setCheckoutStep('opening_payment');
      const paymentRes = await api.post('/payments/create-order', {
        orderId: order._id,
      });

      const paymentData = paymentRes.data.data;
      const isMock = paymentData.razorpayOrderId?.startsWith('order_mock_') || paymentData.keyId === 'rzp_test_demo';
      const scriptLoaded = await loadRazorpayScript();

      if (!scriptLoaded || isMock) {
        setMockPaymentData({
          order,
          paymentData,
        });
        setShowMockModal(true);
        setSubmitting(false);
        submitLockRef.current = false;
        setCheckoutStep('idle');
        return;
      }

      const options = {
        key: paymentData.keyId,
        amount: paymentData.amount,
        currency: paymentData.currency,
        name: 'BAAPOO MART',
        description: `Payment for Order #${order.orderNumber}`,
        order_id: paymentData.razorpayOrderId,
        handler: async function (response) {
          await handleVerifyPayment({
            razorpayOrderId: response.razorpay_order_id,
            razorpayPaymentId: response.razorpay_payment_id,
            razorpaySignature: response.razorpay_signature,
          });
        },
        prefill: {
          name: address.name || user?.name || '',
          contact: address.phone || user?.phone || '',
          email: user?.email || '',
        },
        theme: {
          color: '#2563eb',
        },
        modal: {
          ondismiss: function () {
            setErrorMessage('Payment process was cancelled. You can complete payment from My Orders.');
            setSubmitting(false);
            submitLockRef.current = false;
            setCheckoutStep('idle');
          },
        },
      };

      const rzp = new window.Razorpay(options);
      rzp.on('payment.failed', function (resp) {
        setErrorMessage(`Payment Failed: ${resp.error?.description || 'Gateway transaction failed'}`);
        setSubmitting(false);
        submitLockRef.current = false;
        setCheckoutStep('idle');
      });
      rzp.open();
    } catch (err) {
      setErrorMessage(err.response?.data?.message || 'Failed to initiate checkout process');
      setSubmitting(false);
      submitLockRef.current = false;
      setCheckoutStep('idle');
    }
  };

  const calculateSubtotal = () => {
    if (!checkoutItems || checkoutItems.length === 0) return 0;
    return checkoutItems.reduce((acc, item) => acc + item.price * item.quantity, 0);
  };

  const handleCheckoutQuantityChange = async (item, newQty) => {
    const maxStock = Number(item.productId?.stock ?? item.product?.stock ?? 99);
    const clampedQty = Math.max(1, Math.min(maxStock, newQty));
    if (clampedQty === item.quantity) return;

    if (isBuyNowMode && buyNowItem) {
      const updated = { ...buyNowItem, quantity: clampedQty };
      setBuyNowItem(updated);
      sessionStorage.setItem('fk_buy_now_item', JSON.stringify(updated));
      if (address.zip?.trim().length === 6) {
        fetchShippingRate(address.zip, updated);
      }
      return;
    }

    const pId = item.productId?._id ? item.productId._id.toString() : String(item.productId || '');
    const key = `${pId}-${item.variantSku || ''}`;
    setUpdatingQtyKey(key);
    try {
      const res = await api.put('/cart/update', {
        productId: pId,
        variantSku: item.variantSku || '',
        quantity: clampedQty,
      });
      if (res.data?.data?.cart) {
        setCart(res.data.data.cart);
        if (address.zip?.trim().length === 6) {
          fetchShippingRate(address.zip, null);
        }
      }
    } catch (err) {
      setErrorMessage(err.response?.data?.message || 'Unable to update item quantity');
    } finally {
      setUpdatingQtyKey('');
    }
  };

  const coinsPerRupee = location.state?.coinsPerRupee || cart?.coinsPerRupee || 10;
  const subtotal = calculateSubtotal();
  const couponDiscount = isBuyNowMode ? 0 : (cart?.discountAmount || 0);
  const coinDiscount = Math.floor(coinsToUse / (coinsPerRupee || 10));
  const grandTotal = Math.max(0, subtotal + shippingFee - couponDiscount - coinDiscount);

  if (cartLoading) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center gap-3">
        <Loader2 className="w-10 h-10 text-blue-600 animate-spin" />
        <p className="text-slate-600 text-sm font-medium">Preparing secure checkout...</p>
      </div>
    );
  }

  if (checkoutItems.length === 0) {
    return (
      <div className="max-w-xl mx-auto px-4 py-20 text-center space-y-5">
        <div className="w-16 h-16 rounded-3xl bg-blue-50 text-blue-600 flex items-center justify-center mx-auto border border-blue-100 shadow-sm">
          <ShoppingBag className="w-8 h-8" />
        </div>
        <h2 className="text-2xl font-black text-slate-900">Your Cart is Empty</h2>
        <p className="text-sm text-slate-600">Please add items to your cart before proceeding to checkout.</p>
        <Link
          to="/products"
          className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm shadow-md shadow-blue-500/20 transition-all"
        >
          <span>Explore Catalog</span>
          <ArrowRight className="w-4 h-4" />
        </Link>
      </div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 15 }}
      animate={{ opacity: 1, y: 0 }}
      className="max-w-[1600px] mx-auto px-3 sm:px-5 lg:px-6 py-5 sm:py-8 space-y-6 bg-[#FFFFFF] min-h-screen"
    >
      <div>
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#30358F]/10 border border-[#30358F]/20 text-[#30358F] text-xs font-black uppercase tracking-wider mb-2">
          <ShieldCheck className="w-3.5 h-3.5 text-[#ED1C2E]" />
          <span>BAAPOO MART • 256-Bit SSL Encrypted Checkout</span>
        </div>
        <h1 className="text-2xl sm:text-3xl font-black text-[#222222] tracking-tight">Checkout & Payment</h1>
        <p className="text-sm text-slate-600 mt-1">Review your delivery address, items, and select payment method</p>
      </div>

      {errorMessage && (
        <div className="flex items-start gap-3 bg-red-50 border border-red-200 text-[#ED1C2E] p-4 rounded-2xl text-sm font-bold shadow-xs">
          <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-[#ED1C2E]" />
          <span>{errorMessage}</span>
        </div>
      )}

      <form onSubmit={handlePlaceOrder} className="grid grid-cols-1 lg:grid-cols-3 gap-5 lg:gap-6 items-start">
        {/* Left 2 Cols: Address & Payment Gateway Selection */}
        <div className="lg:col-span-2 space-y-5">
          {/* Section 1: Delivery Address */}
          <div className="bg-white border border-slate-200/90 p-4 sm:p-6 rounded-2xl sm:rounded-3xl shadow-xs space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <h3 className="font-black text-base text-[#222222] flex items-center gap-2">
                <Truck className="w-5 h-5 text-[#30358F]" />
                <span>1. Delivery Address</span>
              </h3>
              {savedAddresses.length > 0 && (
                <button
                  type="button"
                  onClick={() => setUseNewAddress(!useNewAddress)}
                  className="text-xs sm:text-sm text-[#30358F] font-bold hover:underline"
                >
                  {useNewAddress ? 'Select Saved Address' : '+ Enter New Address'}
                </button>
              )}
            </div>

            {/* Saved Addresses List */}
            {!useNewAddress && savedAddresses.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {savedAddresses.map((addr) => {
                  const isSelected = selectedAddressId === addr._id;
                  return (
                    <div
                      key={addr._id}
                      onClick={() => handleSelectSavedAddress(addr)}
                      className={`p-4 rounded-2xl border cursor-pointer transition-all ${
                        isSelected
                          ? 'border-blue-600 bg-blue-50/50 shadow-sm ring-2 ring-blue-600/20 text-slate-900'
                          : 'border-slate-200 bg-slate-50/40 text-slate-700 hover:border-slate-300 hover:bg-white'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="font-bold text-sm text-slate-900">{addr.name}</span>
                        {addr.isDefault && (
                          <span className="text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200 px-2 py-0.5 rounded-full">
                            Default
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-600 leading-relaxed line-clamp-2">{addr.streetAddress}</p>
                      <p className="text-xs text-slate-700 font-medium mt-1">
                        {addr.city}, {addr.state} - {addr.postalCode}
                      </p>
                      <p className="text-xs text-slate-500 mt-1">Phone: {addr.phone}</p>
                    </div>
                  );
                })}
              </div>
            ) : (
              /* New Address Inputs */
              <div className="space-y-3.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <input
                    type="text"
                    name="name"
                    required
                    placeholder="Recipient Full Name"
                    value={address.name}
                    onChange={handleChange}
                    className="w-full bg-slate-50 border border-slate-200 text-sm text-slate-900 rounded-xl px-4 py-3 focus:outline-none focus:border-blue-600 focus:bg-white transition-all font-medium"
                  />
                  <input
                    type="tel"
                    name="phone"
                    required
                    placeholder="Phone Number (10 digits)"
                    value={address.phone}
                    onChange={handleChange}
                    className="w-full bg-slate-50 border border-slate-200 text-sm text-slate-900 rounded-xl px-4 py-3 focus:outline-none focus:border-blue-600 focus:bg-white transition-all font-medium"
                  />
                </div>
                <input
                  type="text"
                  name="street"
                  required
                  placeholder="Street Address / House No / Area"
                  value={address.street}
                  onChange={handleChange}
                  className="w-full bg-slate-50 border border-slate-200 text-sm text-slate-900 rounded-xl px-4 py-3 focus:outline-none focus:border-blue-600 focus:bg-white transition-all font-medium"
                />
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                  <input
                    type="text"
                    name="city"
                    required
                    placeholder="City"
                    value={address.city}
                    onChange={handleChange}
                    className="w-full bg-slate-50 border border-slate-200 text-sm text-slate-900 rounded-xl px-4 py-3 focus:outline-none focus:border-blue-600 focus:bg-white transition-all font-medium"
                  />
                  <input
                    type="text"
                    name="state"
                    required
                    placeholder="State"
                    value={address.state}
                    onChange={handleChange}
                    className="w-full bg-slate-50 border border-slate-200 text-sm text-slate-900 rounded-xl px-4 py-3 focus:outline-none focus:border-blue-600 focus:bg-white transition-all font-medium"
                  />
                  <input
                    type="text"
                    name="zip"
                    required
                    placeholder="PIN Code"
                    value={address.zip}
                    onChange={handleChange}
                    className="w-full bg-slate-50 border border-slate-200 text-sm text-slate-900 rounded-xl px-4 py-3 focus:outline-none focus:border-blue-600 focus:bg-white transition-all font-medium"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Section 2: Payment Method */}
          <div className="bg-white border border-slate-200/80 p-6 sm:p-7 rounded-3xl shadow-xs space-y-4">
            <h3 className="font-bold text-base text-slate-900 flex items-center gap-2 border-b border-slate-100 pb-4">
              <CreditCard className="w-5 h-5 text-amber-500" />
              <span>2. Select Payment Method</span>
            </h3>

            <div className="space-y-3">
              <label
                onClick={() => setPaymentMethod('RAZORPAY')}
                className="flex items-center justify-between p-4 rounded-2xl border cursor-pointer transition-all bg-red-50/60 border-[#ED1C2E] ring-2 ring-[#ED1C2E]/20"
              >
                <div className="flex items-center gap-3.5">
                  <div className="w-5 h-5 rounded-full border-2 flex items-center justify-center border-[#ED1C2E]">
                    <div className="w-2.5 h-2.5 rounded-full bg-[#ED1C2E]" />
                  </div>
                  <div>
                    <span className="text-sm font-black block text-[#222222]">Online Payment (UPI / NetBanking / Cards)</span>
                    <span className="text-xs text-slate-500">UPI (GPay, PhonePe, Paytm), NetBanking, Credit/Debit Cards via Razorpay</span>
                  </div>
                </div>
                <span className="text-xs font-black bg-red-100 text-[#ED1C2E] border border-red-200 px-2.5 py-1 rounded-full uppercase tracking-wider">
                  Instant
                </span>
              </label>
            </div>
          </div>
        </div>

        {/* Right 1 Col: Order Review & Total Summary */}
        <div className="bg-white border border-slate-200/90 p-6 sm:p-7 rounded-3xl shadow-xs space-y-6 sticky top-24">
          <div className="flex items-center justify-between border-b border-slate-100 pb-4">
            <h3 className="font-black text-base text-[#222222]">Order Summary</h3>
            {isBuyNowMode && (
              <span className="px-2.5 py-0.5 rounded-full bg-indigo-50 text-[#30358F] border border-indigo-200 text-[10px] font-black uppercase tracking-wider">
                Direct Buy Now
              </span>
            )}
          </div>

          {/* Item Thumbnails & Quantities */}
          <div className="space-y-3.5 max-h-64 overflow-y-auto pr-1">
            {checkoutItems.map((item, idx) => {
              const prod = item.product || item.productId;
              const pId = prod?._id ? prod._id.toString() : String(item.productId || '');
              const rowKey = `${pId}-${item.variantSku || ''}`;
              const maxStock = Number(prod?.stock ?? 99);
              return (
                <div key={idx} className="flex items-center gap-3 text-sm">
                  <img
                    src={prod?.images?.[0] || 'https://images.unsplash.com/photo-1523275335684-37898b6baf30?w=100'}
                    alt={prod?.name}
                    className="w-12 h-12 rounded-xl object-cover bg-slate-100 border border-slate-200 shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="font-bold text-[#222222] truncate">{prod?.name}</p>
                    <div className="text-slate-500 text-xs space-y-1">
                      {prod?.mrp && Number(prod.mrp) > Number(item.price) && (
                        <span className="text-slate-400 line-through block text-[11px] leading-none">
                          MRP: ₹{Number(prod.mrp).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                      )}
                      <div className="flex items-center gap-2">
                        <div className="inline-flex items-center border border-slate-200 rounded-lg bg-slate-50 overflow-hidden">
                          <button
                            type="button"
                            onClick={() => handleCheckoutQuantityChange(item, item.quantity - 1)}
                            disabled={item.quantity <= 1 || updatingQtyKey === rowKey}
                            className="px-1.5 py-0.5 hover:bg-slate-200 text-slate-700 disabled:opacity-40"
                            aria-label="Decrease quantity"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="px-2 font-black text-[#222222] text-xs">{item.quantity}</span>
                          <button
                            type="button"
                            onClick={() => handleCheckoutQuantityChange(item, item.quantity + 1)}
                            disabled={item.quantity >= maxStock || updatingQtyKey === rowKey}
                            className="px-1.5 py-0.5 hover:bg-slate-200 text-slate-700 disabled:opacity-40"
                            aria-label="Increase quantity"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                        <span>× ₹{Number(item.price).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                      </div>
                    </div>
                  </div>
                  <span className="font-black text-[#222222]">₹{Number(item.price * item.quantity).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                </div>
              );
            })}
          </div>

          {/* Fair Coins Redemption Section */}
          {(() => {
            const avail = Number(availableCoins || user?.fairCoinBalance || 0);
            const availRupees = (avail / 10).toFixed(2);
            const remaining = Math.max(0, avail - coinsToUse);

            return (
              <div className="bg-amber-50/80 border border-amber-200/90 p-4 sm:p-5 rounded-2xl space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-amber-950 flex items-center gap-1.5">
                    <Coins className="w-4 h-4 text-amber-600" />
                    <span>Fair Coins Redemption</span>
                  </span>
                  <span className="text-[11px] text-amber-900 font-black bg-amber-100/80 px-2 py-0.5 rounded-md border border-amber-200">
                    10 Coins = ₹1
                  </span>
                </div>

                {/* Available Balance & Rupee Value */}
                <div className="flex items-center justify-between text-xs text-slate-700 bg-white/70 p-2.5 rounded-xl border border-amber-100">
                  <span className="font-medium text-slate-600">Available Balance:</span>
                  <div className="text-right">
                    <span className="font-black text-amber-900">{avail.toLocaleString()} Coins</span>
                    <span className="text-slate-500 font-semibold ml-1.5">(₹{availRupees})</span>
                  </div>
                </div>

                {coinAlert && (
                  <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-[#ED1C2E] text-xs font-bold flex items-start gap-1.5 shadow-xs">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#ED1C2E]" />
                    <span>{coinAlert}</span>
                  </div>
                )}

                {/* Input Field & Actions */}
                <div className="flex items-center gap-2 pt-0.5">
                  <input
                    type="number"
                    min="0"
                    max={avail}
                    step="1"
                    placeholder="Coins to redeem (e.g. 300)"
                    value={coinsInput}
                    onChange={(e) => {
                      setCoinsInput(e.target.value);
                      setCoinAlert('');
                    }}
                    className="w-full bg-white text-xs text-slate-900 rounded-xl px-3 py-2.5 border border-amber-300 focus:outline-none focus:border-amber-500 font-bold"
                  />
                  <button
                    type="button"
                    onClick={handleApplyCoins}
                    className="px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs shrink-0 transition-colors shadow-xs"
                  >
                    Apply
                  </button>
                  {avail > 0 && coinsToUse === 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const netOrder = Math.max(0, calculateSubtotal() - (cart?.discountAmount || 0));
                        const maxCoins = Math.min(avail, netOrder * 10);
                        setCoinsInput(String(maxCoins));
                        setCoinsToUse(maxCoins);
                      }}
                      className="px-2.5 py-2.5 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-900 font-bold text-xs shrink-0 transition-colors"
                    >
                      Max
                    </button>
                  )}
                  {coinsToUse > 0 && (
                    <button
                      type="button"
                      onClick={handleRemoveCoins}
                      className="px-2.5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold text-xs shrink-0 transition-colors"
                    >
                      Remove
                    </button>
                  )}
                </div>

                {/* Applied Summary & Remaining Balance */}
                {coinsToUse > 0 && (
                  <div className="bg-emerald-50/70 border border-emerald-200 p-2.5 rounded-xl space-y-1 text-xs">
                    <div className="flex items-center justify-between text-emerald-900 font-bold">
                      <span>Redeemed:</span>
                      <span>{coinsToUse.toLocaleString()} Coins</span>
                    </div>
                    <div className="flex items-center justify-between text-emerald-800 font-bold">
                      <span>Discount in Rupees:</span>
                      <span className="text-emerald-700 font-black">₹{coinDiscount}</span>
                    </div>
                    <div className="flex items-center justify-between text-slate-600 pt-1 border-t border-emerald-100 text-[11px] font-medium">
                      <span>Remaining Balance:</span>
                      <span className="font-bold text-slate-800">{remaining.toLocaleString()} Coins</span>
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          {/* Pricing Breakdown */}
          <div className="space-y-3 text-sm text-slate-600 border-t border-slate-100 pt-4">
            <div className="flex justify-between">
              <span>Subtotal</span>
              <span className="font-bold text-[#222222]">₹{subtotal.toFixed(2)}</span>
            </div>

            {couponDiscount > 0 && (
              <div className="flex justify-between text-[#F7941D] font-bold">
                <span>Coupon ({cart.couponCode})</span>
                <span>-₹{couponDiscount.toFixed(2)}</span>
              </div>
            )}

            {coinDiscount > 0 && (
              <div className="flex justify-between text-amber-700 font-bold">
                <span>Fair Coins ({coinsToUse} coins)</span>
                <span>-₹{coinDiscount.toFixed(2)}</span>
              </div>
            )}

            <div className="flex justify-between items-center text-xs">
              <div className="flex flex-col">
                <span className="font-bold text-slate-800">Delhivery Shipping</span>
                <span className="text-[10px] text-slate-400">
                  {shippingCarrierName} {isCalculatingShipping ? '(calculating...)' : ''}
                </span>
              </div>
              <span className="font-bold text-slate-900">₹{shippingFee.toFixed(2)}</span>
            </div>

            <div className="flex justify-between items-baseline pt-3 border-t border-slate-200">
              <span className="font-black text-base text-[#222222]">Grand Total</span>
              <span className="text-2xl font-black text-[#ED1C2E]">₹{grandTotal.toFixed(2)}</span>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-4 rounded-2xl bg-[#ED1C2E] hover:bg-[#D91425] text-white font-black text-sm sm:text-base uppercase tracking-wider shadow-lg shadow-red-500/25 flex items-center justify-center gap-2 transition-all disabled:opacity-50 active:scale-[0.99]"
          >
            {submitting ? (
              <div className="flex items-center gap-2">
                <Loader2 className="w-5 h-5 animate-spin" />
                <span>
                  {checkoutStep === 'creating_order' && 'Creating Order...'}
                  {checkoutStep === 'opening_payment' && 'Opening Gateway...'}
                  {checkoutStep === 'verifying_payment' && 'Verifying Payment...'}
                  {checkoutStep === 'idle' && 'Processing...'}
                </span>
              </div>
            ) : (
              <>
                <span>Pay ₹{grandTotal.toFixed(2)} & Place Order</span>
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </div>
      </form>

      {/* Mock Development Razorpay Modal */}
      {showMockModal && mockPaymentData && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="bg-white border border-slate-200 p-6 sm:p-7 rounded-3xl w-full max-w-md space-y-5 shadow-2xl"
          >
            <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
              <div className="w-10 h-10 rounded-2xl bg-blue-100 text-blue-600 flex items-center justify-center font-black text-lg">
                ₹
              </div>
              <div>
                <h3 className="font-black text-lg text-slate-900">Razorpay Test Gateway (Sandbox)</h3>
                <p className="text-xs text-slate-500">Simulate test payment for Order #{mockPaymentData.order?.orderNumber}</p>
              </div>
            </div>

            <div className="bg-slate-50 p-4 rounded-2xl space-y-2.5 text-sm border border-slate-200">
              <div className="flex justify-between text-slate-600">
                <span>Amount:</span>
                <span className="font-extrabold text-slate-900">₹{(mockPaymentData.paymentData?.amount / 100).toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Test Order ID:</span>
                <span className="font-mono text-slate-800 text-xs">{mockPaymentData.paymentData?.razorpayOrderId}</span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  setShowMockModal(false);
                  setErrorMessage('Payment cancelled by user.');
                }}
                className="py-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-all"
              >
                Cancel / Fail
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={async () => {
                  if (verifyLockRef.current) return;
                  setShowMockModal(false);
                  setSubmitting(true);
                  await handleVerifyPayment({
                    razorpayOrderId: mockPaymentData.paymentData?.razorpayOrderId,
                    razorpayPaymentId: `pay_mock_${Date.now()}`,
                    razorpaySignature: `mock_signature_test_${Date.now()}`,
                  });
                }}
                className="py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-md shadow-emerald-500/20 transition-all disabled:opacity-50"
              >
                Simulate Payment Success
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </motion.div>
  );
};
