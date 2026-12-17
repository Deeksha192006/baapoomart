import React, { Suspense } from 'react';
import { Routes, Route, Navigate, useParams } from 'react-router-dom';

// Layouts & Guards (kept eager so route shell & auth gates resolve immediately)
import { MainLayout } from '../layouts/MainLayout';
import { CustomerLayout } from '../layouts/CustomerLayout';
import { VendorLayout } from '../layouts/VendorLayout';
import { SuperAdminLayout } from '../layouts/SuperAdminLayout';
import { AuthLayoutWrapper } from '../layouts/AuthLayoutWrapper';
import {
  CustomerRoute,
  VendorRoute,
  SuperAdminRoute,
  ProtectedRoute,
} from './ProtectedRoute';

// Helper supporting both named exports, default exports, and resilient chunk retry
const lazyLoad = (importer, exportName) =>
  React.lazy(() =>
    importer()
      .catch(
        () =>
          new Promise((resolve, reject) => {
            setTimeout(() => importer().then(resolve).catch(reject), 400);
          })
      )
      .then((mod) => ({
        default: exportName && mod[exportName] ? mod[exportName] : mod.default,
      }))
  );

const Home = lazyLoad(() => import('../pages/Home'), 'Home');
const NotFound = lazyLoad(() => import('../pages/NotFound'), 'NotFound');

const RouteLoadingFallback = () => (
  <div className="min-h-[60vh] flex flex-col items-center justify-center gap-3 p-6">
    <div className="w-9 h-9 border-4 border-[#30358F] border-t-transparent rounded-full animate-spin" />
    <span className="text-xs font-bold text-slate-500">Loading page...</span>
  </div>
);

const LegacyOrderRedirect = () => {
  const { id } = useParams();
  return <Navigate to={id ? `/customer/orders/${id}` : '/customer/orders'} replace />;
};

// Public & Shared Pages
const Products = lazyLoad(() => import('../pages/Products'), 'Products');
const ProductDetail = lazyLoad(() => import('../pages/ProductDetail'), 'ProductDetail');
const Cart = lazyLoad(() => import('../pages/Cart'), 'Cart');
const Checkout = lazyLoad(() => import('../pages/Checkout'), 'Checkout');
const ShopQRJoin = lazyLoad(() => import('../pages/ShopQRJoin'), 'ShopQRJoin');
const ScanProcessor = lazyLoad(() => import('../pages/ScanProcessor'));

// Auth Pages
const PortalGateway = lazyLoad(() => import('../pages/PortalGateway'), 'PortalGateway');
const Register = lazyLoad(() => import('../pages/Register'), 'Register');
const CustomerLogin = lazyLoad(() => import('../pages/auth/CustomerLogin'), 'CustomerLogin');
const VendorLogin = lazyLoad(() => import('../pages/auth/VendorLogin'), 'VendorLogin');
const SuperAdminLogin = lazyLoad(() => import('../pages/auth/SuperAdminLogin'), 'SuperAdminLogin');
const Unauthorized = lazyLoad(() => import('../pages/auth/Unauthorized'), 'Unauthorized');

// Customer Pages
const CustomerDashboard = lazyLoad(() => import('../pages/customer/CustomerDashboard'), 'CustomerDashboard');
const Orders = lazyLoad(() => import('../pages/Orders'), 'Orders');
const OrderDetail = lazyLoad(() => import('../pages/OrderDetail'), 'OrderDetail');
const Referrals = lazyLoad(() => import('../pages/Referrals'), 'Referrals');
const Wallet = lazyLoad(() => import('../pages/Wallet'), 'Wallet');
const SpinWheel = lazyLoad(() => import('../pages/SpinWheel'), 'SpinWheel');
const Profile = lazyLoad(() => import('../pages/Profile'), 'Profile');
const Addresses = lazyLoad(() => import('../pages/Addresses'), 'Addresses');
const Notifications = lazyLoad(() => import('../pages/Notifications'), 'Notifications');
const Settings = lazyLoad(() => import('../pages/Settings'), 'Settings');
const CustomerSubscription = lazyLoad(() => import('../pages/CustomerSubscription'), 'CustomerSubscription');
const OfflineBills = lazyLoad(() => import('../pages/OfflineBills'), 'OfflineBills');
const Wishlist = lazyLoad(() => import('../pages/Wishlist'), 'Wishlist');
const CustomerHelp = lazyLoad(() => import('../pages/customer/CustomerHelp'));
const CustomerDailyPurchaseReport = lazyLoad(
  () => import('../pages/customer/CustomerDailyPurchaseReport'),
  'CustomerDailyPurchaseReport'
);
const CustomerReturnsCancellations = lazyLoad(() => import('../pages/customer/CustomerReturnsCancellations'));

// Vendor Pages
const VendorDashboard = lazyLoad(() => import('../pages/VendorDashboard'), 'VendorDashboard');
const VendorOnboarding = lazyLoad(() => import('../pages/VendorOnboarding'), 'VendorOnboarding');
const VendorProfile = lazyLoad(() => import('../pages/VendorProfile'), 'VendorProfile');
const VendorSubscription = lazyLoad(() => import('../pages/VendorSubscription'), 'VendorSubscription');
const VendorSubscriptionCheckout = lazyLoad(() => import('../pages/VendorSubscriptionCheckout'), 'VendorSubscriptionCheckout');
const VendorSubscriptionHistory = lazyLoad(() => import('../pages/VendorSubscriptionHistory'), 'VendorSubscriptionHistory');
const VendorNetworkDashboard = lazyLoad(() => import('../pages/VendorNetworkDashboard'), 'VendorNetworkDashboard');
const VendorProducts = lazyLoad(() => import('../pages/VendorProducts'));
const VendorProductForm = lazyLoad(() => import('../pages/VendorProductForm'));
const VendorQRDashboard = lazyLoad(() => import('../pages/VendorQRDashboard'));
const VendorCustomers = lazyLoad(() => import('../pages/VendorCustomers'));
const VendorOrders = lazyLoad(() => import('../pages/VendorOrders'));
const VendorOrderDetail = lazyLoad(() => import('../pages/VendorOrderDetail'));
const VendorFinance = lazyLoad(() => import('../pages/VendorFinance'));
const VendorEarnings = lazyLoad(() => import('../pages/VendorEarnings'));
const VendorDailySalesReport = lazyLoad(() => import('../pages/VendorDailySalesReport'), 'VendorDailySalesReport');
const VendorShipping = lazyLoad(() => import('../pages/VendorShipping'), 'VendorShipping');
const VendorPickupAddresses = lazyLoad(() => import('../pages/VendorPickupAddresses'), 'VendorPickupAddresses');
const VendorInvoices = lazyLoad(() => import('../pages/VendorInvoices'), 'VendorInvoices');
const VendorReturnsCancellations = lazyLoad(() => import('../pages/vendor/VendorReturnsCancellations'));
const VendorInvitationPage = lazyLoad(() => import('../pages/VendorInvitationPage'), 'VendorInvitationPage');

// Consolidated Operations & Super Admin Pages
const AdminFulfillmentDashboard = lazyLoad(() => import('../pages/AdminFulfillmentDashboard'), 'AdminFulfillmentDashboard');
const SystemHealth = lazyLoad(() => import('../pages/SystemHealth'), 'SystemHealth');
const AdminEntityList = lazyLoad(() => import('../components/AdminEntityList'), 'AdminEntityList');
const AdminVendorReview = lazyLoad(() => import('../pages/AdminVendorReview'), 'AdminVendorReview');
const AdminVendorList = lazyLoad(() => import('../pages/AdminVendorList'), 'AdminVendorList');
const AdminSubscriptionPlans = lazyLoad(() => import('../pages/AdminSubscriptionPlans'), 'AdminSubscriptionPlans');
const AdminVendorSubscriptions = lazyLoad(() => import('../pages/AdminVendorSubscriptions'), 'AdminVendorSubscriptions');
const AdminFranchiseGeography = lazyLoad(() => import('../pages/AdminFranchiseGeography'), 'AdminFranchiseGeography');
const AdminProductReview = lazyLoad(() => import('../pages/AdminProductReview'));
const AdminShopAttributions = lazyLoad(() => import('../pages/AdminShopAttributions'), 'AdminShopAttributions');
const AdminManagement = lazyLoad(() => import('../pages/AdminManagement'), 'AdminManagement');

const SuperAdminDashboard = lazyLoad(() => import('../pages/super-admin/SuperAdminDashboard'), 'SuperAdminDashboard');
const SuperAdminUsers = lazyLoad(() => import('../pages/super-admin/SuperAdminUsers'), 'SuperAdminUsers');
const SuperAdminRoles = lazyLoad(() => import('../pages/super-admin/SuperAdminRoles'), 'SuperAdminRoles');
const SuperAdminAnalytics = lazyLoad(() => import('../pages/super-admin/SuperAdminAnalytics'), 'SuperAdminAnalytics');
const SuperAdminSettings = lazyLoad(() => import('../pages/super-admin/SuperAdminSettings'), 'SuperAdminSettings');
const SuperAdminSalesReport = lazyLoad(() => import('../pages/super-admin/SuperAdminSalesReport'), 'SuperAdminSalesReport');
const SuperAdminProfile = lazyLoad(() => import('../pages/super-admin/SuperAdminProfile'), 'SuperAdminProfile');
const SuperAdminMLM = lazyLoad(() => import('../pages/super-admin/SuperAdminMLM'), 'SuperAdminMLM');
const SuperAdminCommissions = lazyLoad(() => import('../pages/super-admin/SuperAdminCommissions'), 'SuperAdminCommissions');
const SuperAdminSubscriptions = lazyLoad(() => import('../pages/super-admin/SuperAdminSubscriptions'), 'SuperAdminSubscriptions');
const SuperAdminVendorSubscriptionInvoices = lazyLoad(
  () => import('../pages/super-admin/SuperAdminVendorSubscriptionInvoices'),
  'SuperAdminVendorSubscriptionInvoices'
);
const SuperAdminPayouts = lazyLoad(() => import('../pages/super-admin/SuperAdminPayouts'), 'SuperAdminPayouts');
const SuperAdminLedger = lazyLoad(() => import('../pages/super-admin/SuperAdminLedger'), 'SuperAdminLedger');
const SuperAdminSpinWheel = lazyLoad(() => import('../pages/super-admin/SuperAdminSpinWheel'), 'SuperAdminSpinWheel');
const SuperAdminProducts = lazyLoad(() => import('../pages/super-admin/SuperAdminProducts'));
const SuperAdminProductForm = lazyLoad(() => import('../pages/super-admin/SuperAdminProductForm'));
const SuperAdminCategories = lazyLoad(() => import('../pages/super-admin/SuperAdminCategories'));
const SuperAdminInventory = lazyLoad(() => import('../pages/super-admin/SuperAdminInventory'));
const SuperAdminOrders = lazyLoad(() => import('../pages/super-admin/SuperAdminOrders'));
const SuperAdminOrderDetail = lazyLoad(() => import('../pages/super-admin/SuperAdminOrderDetail'));
const SuperAdminPickupAddresses = lazyLoad(() => import('../pages/super-admin/SuperAdminPickupAddresses'));
const SuperAdminOfflineBills = lazyLoad(() => import('../pages/super-admin/SuperAdminOfflineBills'), 'SuperAdminOfflineBills');
const SuperAdminFairCoins = lazyLoad(() => import('../pages/super-admin/SuperAdminFairCoins'), 'SuperAdminFairCoins');
const SuperAdminFranchiseVendors = lazyLoad(() => import('../pages/super-admin/SuperAdminFranchiseVendors'), 'SuperAdminFranchiseVendors');
const SuperAdminFranchiseVendorDetail = lazyLoad(() => import('../pages/super-admin/SuperAdminFranchiseVendorDetail'), 'SuperAdminFranchiseVendorDetail');
const SuperAdminFranchiseApplications = lazyLoad(() => import('../pages/super-admin/SuperAdminFranchiseApplications'), 'SuperAdminFranchiseApplications');
const SuperAdminFranchiseApplicationDetail = lazyLoad(
  () => import('../pages/super-admin/SuperAdminFranchiseApplicationDetail'),
  'SuperAdminFranchiseApplicationDetail'
);
const SuperAdminFranchiseInquiries = lazyLoad(
  () => import('../pages/super-admin/SuperAdminFranchiseInquiries'),
  'SuperAdminFranchiseInquiries'
);
const SuperAdminLegalDocuments = lazyLoad(() => import('../pages/super-admin/SuperAdminLegalDocuments'), 'SuperAdminLegalDocuments');
const SuperAdminDataDeletions = lazyLoad(() => import('../pages/super-admin/SuperAdminDataDeletions'), 'SuperAdminDataDeletions');
const SuperAdminShipping = lazyLoad(() => import('../pages/super-admin/SuperAdminShipping'), 'SuperAdminShipping');
const SuperAdminInvoices = lazyLoad(() => import('../pages/super-admin/SuperAdminInvoices'), 'SuperAdminInvoices');
const SuperAdminReturnsManagement = lazyLoad(() => import('../pages/super-admin/SuperAdminReturnsManagement'));

// Hub & Delivery Portals
const HubDashboard = lazyLoad(() => import('../pages/HubDashboard'), 'HubDashboard');
const DeliveryDashboard = lazyLoad(() => import('../pages/DeliveryDashboard'), 'DeliveryDashboard');
const FranchiseDashboard = lazyLoad(() => import('../pages/FranchiseDashboard'), 'FranchiseDashboard');
const FranchiseLanding = lazyLoad(() => import('../pages/FranchiseLanding'), 'FranchiseLanding');
const ShopkeeperDashboard = lazyLoad(() => import('../pages/ShopkeeperDashboard'), 'ShopkeeperDashboard');
const ShopQRCodeManager = lazyLoad(() => import('../pages/ShopQRCodeManager'), 'ShopQRCodeManager');

// Legal Pages
const LegalDocumentView = lazyLoad(() => import('../pages/legal/LegalDocumentView'), 'LegalDocumentView');

export const AppRoutes = () => {
  return (
    <Suspense fallback={<RouteLoadingFallback />}>
      <Routes>
        {/* ------------------------------------------------------------- */}
        {/* 1. PUBLIC PORTAL ENTRY POINTS & COMMON AUTH (AuthLayout)       */}
        {/* ------------------------------------------------------------- */}
        <Route path="/franchise" element={<FranchiseLanding />} />
        <Route path="/franchise-landing" element={<FranchiseLanding />} />
        <Route path="/vendor-invitation/:token" element={<VendorInvitationPage />} />
        <Route element={<AuthLayoutWrapper />}>
          <Route path="/login" element={<CustomerLogin />} />
          <Route path="/register" element={<Register />} />
          <Route path="/customer/login" element={<CustomerLogin />} />
          <Route path="/customer/register" element={<Register />} />
          <Route path="/vendor/login" element={<VendorLogin />} />
          <Route path="/vendor/register" element={<VendorOnboarding />} />
          <Route path="/vendor/apply" element={<VendorOnboarding />} />
          <Route path="/vendor/onboarding" element={<VendorOnboarding />} />
          <Route path="/admin/login" element={<Navigate to="/super-admin/login" replace />} />
          <Route path="/admin/super-admin/login" element={<SuperAdminLogin />} />
          <Route path="/super-admin/login" element={<SuperAdminLogin />} />
          <Route path="/portals" element={<PortalGateway />} />
          <Route path="/unauthorized" element={<Unauthorized />} />
        </Route>

        {/* ------------------------------------------------------------- */}
        {/* 2. CUSTOMER PORTAL (Strictly Customer Protected)             */}
        {/* ------------------------------------------------------------- */}
        <Route
          path="/customer"
          element={
            <CustomerRoute>
              <CustomerLayout />
            </CustomerRoute>
          }
        >
          <Route index element={<Navigate to="dashboard" replace />} />
          <Route path="dashboard" element={<CustomerDashboard />} />
          <Route path="products" element={<Products />} />
          <Route path="cart" element={<Cart />} />
          <Route path="checkout" element={<Checkout />} />
          <Route path="orders" element={<Orders />} />
          <Route path="orders/:id" element={<OrderDetail />} />
          <Route path="wallet" element={<Wallet />} />
          <Route path="coins" element={<Wallet />} />
          <Route path="rewards" element={<SpinWheel />} />
          <Route path="spin" element={<SpinWheel />} />
          <Route path="bills" element={<OfflineBills />} />
          <Route path="offline-bills" element={<OfflineBills />} />
          <Route path="subscription" element={<CustomerSubscription />} />
          <Route path="referral" element={<Referrals />} />
          <Route path="referrals" element={<Referrals />} />
          <Route path="wishlist" element={<Wishlist />} />
          <Route path="notifications" element={<Notifications />} />
          <Route path="profile" element={<Profile />} />
          <Route path="addresses" element={<Addresses />} />
          <Route path="returns" element={<CustomerReturnsCancellations />} />
          <Route path="returns-cancellations" element={<CustomerReturnsCancellations />} />
          <Route path="settings" element={<Settings />} />
          <Route path="daily-purchases" element={<CustomerDailyPurchaseReport />} />
          <Route path="daily-sales" element={<CustomerDailyPurchaseReport />} />
          <Route path="help" element={<CustomerHelp />} />
          <Route path="support" element={<CustomerHelp />} />
          <Route path="terms" element={<LegalDocumentView initialType="CUSTOMER_TERMS" />} />
          <Route path="privacy" element={<LegalDocumentView initialType="PRIVACY_POLICY" />} />
          <Route path="cookies" element={<LegalDocumentView initialType="COOKIE_POLICY" />} />
        </Route>

        {/* ------------------------------------------------------------- */}
        {/* 3. VENDOR PORTAL (Strictly Vendor Protected & Status Gated)   */}
        {/* ------------------------------------------------------------- */}
        <Route
          path="/vendor"
          element={
            <VendorRoute>
              <VendorLayout />
            </VendorRoute>
          }
        >
          <Route index element={<Navigate to="dashboard" replace />} />
          <Route path="dashboard" element={<VendorDashboard />} />
          <Route path="products" element={<VendorProducts />} />
          <Route path="products/new" element={<VendorProductForm />} />
          <Route path="products/add" element={<VendorProductForm />} />
          <Route path="products/:id/edit" element={<VendorProductForm />} />
          <Route path="orders" element={<VendorOrders />} />
          <Route path="orders/:id" element={<VendorOrderDetail />} />
          <Route path="shipping" element={<VendorShipping />} />
          <Route path="pickup-addresses" element={<VendorPickupAddresses />} />
          <Route path="invoices" element={<VendorInvoices />} />
          <Route path="returns" element={<VendorReturnsCancellations />} />
          <Route path="returns-cancellations" element={<VendorReturnsCancellations />} />
          <Route path="customers" element={<VendorCustomers />} />
          <Route path="daily-sales" element={<VendorDailySalesReport />} />
          <Route path="sales" element={<VendorEarnings />} />
          <Route path="earnings" element={<VendorEarnings />} />
          <Route path="commissions" element={<VendorEarnings />} />
          <Route path="finance" element={<VendorFinance />} />
          <Route path="analytics" element={<VendorDashboard />} />
          <Route path="wallet" element={<VendorFinance />} />
          <Route path="payouts" element={<Navigate to="/vendor/finance" replace />} />
          <Route path="transactions" element={<VendorFinance />} />
          <Route path="qr" element={<VendorQRDashboard />} />
          <Route path="notifications" element={<Notifications />} />
          <Route path="subscription" element={<VendorSubscription />} />
          <Route path="subscription/plans" element={<VendorSubscription />} />
          <Route path="subscription/checkout" element={<VendorSubscriptionCheckout />} />
          <Route path="subscription/checkout/:planId" element={<VendorSubscriptionCheckout />} />
          <Route path="subscription/history" element={<VendorSubscriptionHistory />} />
          <Route path="subscription-invoices" element={<VendorSubscriptionHistory />} />
          <Route path="subscription/invoices" element={<VendorSubscriptionHistory />} />
          <Route path="network" element={<VendorNetworkDashboard />} />
          <Route path="referrals" element={<VendorNetworkDashboard />} />
          <Route path="refer" element={<VendorNetworkDashboard />} />
          <Route path="profile" element={<VendorProfile />} />
          <Route path="terms" element={<LegalDocumentView initialType="VENDOR_TERMS" />} />
          <Route path="privacy" element={<LegalDocumentView initialType="PRIVACY_POLICY" />} />
          <Route path="cookies" element={<LegalDocumentView initialType="COOKIE_POLICY" />} />
        </Route>

        {/* ------------------------------------------------------------- */}
        {/* 4. ADMIN PORTAL (Redirected to Unified Super Admin Portal)    */}
        {/* ------------------------------------------------------------- */}
        <Route path="/admin/*" element={<Navigate to="/super-admin/dashboard" replace />} />

        {/* ------------------------------------------------------------- */}
        {/* 5. SUPER ADMIN PORTAL (Unified Control Center & Operations)    */}
        {/* ------------------------------------------------------------- */}
        <Route
          path="/super-admin"
          element={
            <SuperAdminRoute>
              <SuperAdminLayout />
            </SuperAdminRoute>
          }
        >
          <Route index element={<Navigate to="dashboard" replace />} />
          <Route path="dashboard" element={<SuperAdminDashboard />} />
          <Route path="sales-report" element={<SuperAdminSalesReport />} />
          <Route path="daily-sales" element={<SuperAdminSalesReport />} />
          <Route path="users" element={<SuperAdminUsers />} />
          <Route path="customers" element={<SuperAdminUsers />} />
          <Route path="vendors" element={<AdminVendorList />} />
          <Route path="vendors/:id/review" element={<AdminVendorReview />} />
          <Route path="franchise-vendors" element={<SuperAdminFranchiseVendors />} />
          <Route path="franchise-vendors/:id" element={<SuperAdminFranchiseVendorDetail />} />
          <Route path="franchise-applications" element={<SuperAdminFranchiseApplications />} />
          <Route path="franchise-applications/:id" element={<SuperAdminFranchiseApplicationDetail />} />
          <Route path="franchise-inquiries" element={<SuperAdminFranchiseInquiries />} />
          <Route path="admins" element={<Navigate to="/super-admin/dashboard" replace />} />
          <Route path="roles" element={<SuperAdminRoles />} />
          <Route path="mlm" element={<SuperAdminMLM />} />
          <Route path="network" element={<SuperAdminMLM />} />
          <Route path="referral-network" element={<SuperAdminMLM />} />
          <Route path="commissions" element={<SuperAdminCommissions />} />
          <Route path="subscriptions" element={<SuperAdminSubscriptions />} />
          <Route path="subscription-overview" element={<SuperAdminSubscriptions />} />
          <Route path="vendor-subscriptions" element={<AdminVendorSubscriptions />} />
          <Route path="subscription-invoices" element={<SuperAdminVendorSubscriptionInvoices />} />
          <Route path="vendor-subscription-invoices" element={<SuperAdminVendorSubscriptionInvoices />} />
          <Route path="subscription-plans" element={<AdminSubscriptionPlans />} />
          <Route path="payouts" element={<SuperAdminPayouts />} />
          <Route path="wallets" element={<SuperAdminLedger />} />
          <Route path="ledger" element={<SuperAdminLedger />} />
          <Route path="fair-coins" element={<SuperAdminFairCoins />} />
          <Route path="payments" element={<SuperAdminSalesReport />} />
          <Route path="orders" element={<AdminEntityList />} />
          <Route path="products" element={<SuperAdminProducts />} />
          <Route path="products/new" element={<SuperAdminProductForm />} />
          <Route path="products/:id/edit" element={<SuperAdminProductForm />} />
          <Route path="products/review" element={<AdminProductReview />} />
          <Route path="inventory" element={<SuperAdminInventory />} />
          <Route path="admin-orders" element={<SuperAdminOrders />} />
          <Route path="admin-orders/:id" element={<SuperAdminOrderDetail />} />
          <Route path="pickup-addresses" element={<SuperAdminPickupAddresses />} />
          <Route path="categories" element={<SuperAdminCategories />} />
          <Route path="fulfillment" element={<AdminFulfillmentDashboard />} />
          <Route path="shipping" element={<SuperAdminShipping />} />
          <Route path="logistics" element={<SuperAdminShipping />} />
          <Route path="invoices" element={<SuperAdminInvoices />} />
          <Route path="returns" element={<SuperAdminReturnsManagement />} />
          <Route path="returns-refunds" element={<SuperAdminReturnsManagement />} />
          <Route path="return-policies" element={<SuperAdminReturnsManagement />} />
          <Route path="franchises" element={<AdminManagement />} />
          <Route path="shopkeepers" element={<AdminManagement />} />
          <Route path="shops" element={<AdminManagement />} />
          <Route path="kyc" element={<AdminManagement />} />
          <Route path="shop-attributions" element={<AdminShopAttributions />} />
          <Route path="delivery" element={<AdminEntityList />} />
          <Route path="coupons" element={<AdminEntityList />} />
          <Route path="campaigns" element={<AdminEntityList />} />
          <Route path="network-viewer" element={<Navigate to="/super-admin/referral-network" replace />} />
          <Route path="network-settings" element={<Navigate to="/super-admin/referral-network" replace />} />
          <Route path="geography" element={<AdminFranchiseGeography />} />
          <Route path="system-health" element={<SystemHealth />} />
          <Route path="analytics" element={<SuperAdminAnalytics />} />
          <Route path="reports" element={<SuperAdminAnalytics />} />
          <Route path="audit-logs" element={<Navigate to="/super-admin/dashboard" replace />} />
          <Route path="settings" element={<SuperAdminSettings />} />
          <Route path="spin-wheel" element={<SuperAdminSpinWheel />} />
          <Route path="offline-bills" element={<SuperAdminOfflineBills />} />
          <Route path="legal-documents" element={<SuperAdminLegalDocuments />} />
          <Route path="legal" element={<SuperAdminLegalDocuments />} />
          <Route path="data-deletions" element={<SuperAdminDataDeletions />} />
          <Route path="profile" element={<SuperAdminProfile />} />
          <Route path="notifications" element={<Notifications />} />
        </Route>

        {/* ------------------------------------------------------------- */}
        {/* 6. PUBLIC STOREFRONT & SHARED ACCOUNT (MainLayout)           */}
        {/* ------------------------------------------------------------- */}
        <Route path="/" element={<MainLayout />}>
          <Route index element={<Home />} />
          <Route path="products" element={<Products />} />
          <Route path="products/:slug" element={<ProductDetail />} />
          <Route path="cart" element={<Cart />} />
          <Route path="checkout" element={<Checkout />} />
          <Route path="join/shop/:publicToken" element={<ShopQRJoin />} />
          <Route path="v/:token" element={<ScanProcessor />} />

          {/* Legal & Compliance Routes */}
          <Route path="terms" element={<LegalDocumentView initialType="CUSTOMER_TERMS" />} />
          <Route path="terms/customer" element={<LegalDocumentView initialType="CUSTOMER_TERMS" />} />
          <Route path="terms/vendor" element={<LegalDocumentView initialType="VENDOR_TERMS" />} />
          <Route path="vendor/terms" element={<LegalDocumentView initialType="VENDOR_TERMS" />} />
          <Route path="privacy-policy" element={<LegalDocumentView initialType="PRIVACY_POLICY" />} />
          <Route path="privacy" element={<LegalDocumentView initialType="PRIVACY_POLICY" />} />
          <Route path="cookie-policy" element={<LegalDocumentView initialType="COOKIE_POLICY" />} />
          <Route path="cookies" element={<LegalDocumentView initialType="COOKIE_POLICY" />} />
          <Route path="refund-policy" element={<LegalDocumentView initialType="REFUND_POLICY" />} />
          <Route path="returns" element={<LegalDocumentView initialType="REFUND_POLICY" />} />
          <Route path="shipping-policy" element={<LegalDocumentView initialType="SHIPPING_POLICY" />} />
          <Route path="shipping" element={<LegalDocumentView initialType="SHIPPING_POLICY" />} />
          <Route path="grievance-policy" element={<LegalDocumentView initialType="GRIEVANCE_POLICY" />} />
          <Route path="contact" element={<LegalDocumentView initialType="GRIEVANCE_POLICY" />} />
          <Route path="grievance" element={<LegalDocumentView initialType="GRIEVANCE_POLICY" />} />

          {/* Legacy / Shared Account Shortcuts */}
          <Route path="dashboard" element={<Navigate to="/customer/dashboard" replace />} />
          <Route path="account/dashboard" element={<Navigate to="/customer/dashboard" replace />} />
          <Route path="account/orders" element={<Navigate to="/customer/orders" replace />} />
          <Route path="account/orders/:id" element={<LegacyOrderRedirect />} />
          <Route path="account/returns" element={<Navigate to="/customer/returns" replace />} />
          <Route path="account/returns-cancellations" element={<Navigate to="/customer/returns" replace />} />
          <Route path="account/shop" element={<Navigate to="/customer/dashboard" replace />} />
          <Route path="account/attribution" element={<Navigate to="/customer/dashboard" replace />} />
          <Route path="account/referrals" element={<Navigate to="/customer/referrals" replace />} />
          <Route path="account/wallet" element={<Navigate to="/customer/wallet" replace />} />
          <Route path="account/fair-coins" element={<Navigate to="/customer/wallet" replace />} />
          <Route path="account/spin" element={<Navigate to="/customer/rewards" replace />} />
          <Route path="account/profile" element={<Navigate to="/customer/profile" replace />} />
          <Route path="account/addresses" element={<Navigate to="/customer/addresses" replace />} />
          <Route path="account/notifications" element={<Navigate to="/customer/notifications" replace />} />
          <Route path="account/settings" element={<Navigate to="/customer/settings" replace />} />
          <Route path="account/subscription" element={<Navigate to="/customer/subscription" replace />} />
          <Route path="subscriptions" element={<CustomerSubscription />} />
          <Route path="subscription-plans" element={<CustomerSubscription />} />
          <Route path="account/offline-bills" element={<Navigate to="/customer/bills" replace />} />
          <Route path="account/wishlist" element={<Navigate to="/customer/wishlist" replace />} />
          <Route path="account/commissions" element={<Navigate to="/customer/wallet" replace />} />

          {/* Support Portals */}
          <Route path="delivery/dashboard" element={<ProtectedRoute allowedRoles={['DELIVERY_PARTNER', 'SUPER_ADMIN']}><DeliveryDashboard /></ProtectedRoute>} />
          <Route path="hub/dashboard" element={<ProtectedRoute allowedRoles={['HUB_STAFF', 'SUPER_ADMIN']}><HubDashboard /></ProtectedRoute>} />
          <Route path="franchise/dashboard" element={<ProtectedRoute allowedRoles={['STATE_FRANCHISE', 'DISTRICT_FRANCHISE', 'TALUK_FRANCHISE', 'SUPER_ADMIN']}><FranchiseDashboard /></ProtectedRoute>} />
          <Route path="shopkeeper/dashboard" element={<ProtectedRoute allowedRoles={['SHOPKEEPER', 'SUPER_ADMIN']}><ShopkeeperDashboard /></ProtectedRoute>} />
          <Route path="shopkeeper/qr" element={<ProtectedRoute allowedRoles={['SHOPKEEPER', 'SUPER_ADMIN']}><ShopQRCodeManager /></ProtectedRoute>} />
        </Route>

        {/* 7. Catch-all 404 Route */}
        <Route path="*" element={<NotFound />} />
      </Routes>
    </Suspense>
  );
};

export default AppRoutes;
