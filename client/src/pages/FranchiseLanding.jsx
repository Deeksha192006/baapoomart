import React, { useState } from 'react';
import {
  Building2,
  Phone,
  ShieldCheck,
  TrendingUp,
  Truck,
  Store,
  Laptop,
  Headphones,
  CheckCircle2,
  MapPin,
  Copy,
  Check,
  Sparkles,
} from 'lucide-react';
import BrandLogo from '../components/BrandLogo';
import { usePageSeo } from '../utils/usePageSeo';

const CONTACT_NUMBER = '+919382832238';

const FRANCHISE_BENEFITS = [
  {
    icon: MapPin,
    title: 'Exclusive Territory Rights',
    description:
      'Operate a dedicated State, District, or Taluk franchise zone with protected regional growth and merchant onboarding.',
    accent: 'bg-blue-50 text-[#30358F] border-blue-100',
  },
  {
    icon: Store,
    title: 'Multi-Vendor Marketplace Ecosystem',
    description:
      'Onboard local shops, farmers (FPOs), artisans, GI-tagged creators, Women SHGs, and MSMEs on one unified platform.',
    accent: 'bg-orange-50 text-[#F7941D] border-orange-100',
  },
  {
    icon: Laptop,
    title: 'Zero Technology Hassle',
    description:
      'Complete e-commerce platform, vendor dashboard, automated GST invoicing, and secure online payments managed centrally.',
    accent: 'bg-indigo-50 text-indigo-700 border-indigo-100',
  },
  {
    icon: Truck,
    title: 'Pan-India Logistics Integration',
    description:
      'Integrated courier dispatch, live shipment tracking, and automated return pickups across India.',
    accent: 'bg-emerald-50 text-emerald-700 border-emerald-100',
  },
  {
    icon: TrendingUp,
    title: 'Strong Recurring Revenue',
    description:
      'Build sustainable income from regional order volume, vendor network expansion, and transparent settlements.',
    accent: 'bg-rose-50 text-[#ED1C2E] border-rose-100',
  },
  {
    icon: Headphones,
    title: 'Dedicated Operations Support',
    description:
      'Guided vendor KYC verification, product catalog support, and direct franchise assistance whenever you need it.',
    accent: 'bg-amber-50 text-amber-700 border-amber-100',
  },
];

const FRANCHISE_TIERS = [
  {
    badge: 'State Level',
    title: 'State Franchise Partner',
    highlights: [
      'State-wide franchise leadership & territory oversight',
      'Coordinate District and Taluk franchise expansion',
      'High-volume regional marketplace growth share',
    ],
  },
  {
    badge: 'District Level',
    title: 'District Franchise Partner',
    highlights: [
      'Manage all vendor onboarding across your district',
      'Oversee regional sellers, artisans & local hubs',
      'Dedicated territory tracking and performance growth',
    ],
  },
  {
    badge: 'Taluk / Area Level',
    title: 'Taluk Franchise Partner',
    highlights: [
      'Direct ground connection with local shops & manufacturers',
      'Fast regional onboarding & community seller activation',
      'Low entry barrier with full central platform backing',
    ],
  },
];

export const FranchiseLanding = () => {
  const [copied, setCopied] = useState(false);

  usePageSeo({
    title: 'BAAPOO MART Franchise Opportunity — Benefits & Contact',
    description:
      'Explore BAAPOO MART Franchise benefits for State, District, and Taluk partners. Contact our franchise desk directly.',
    canonicalPath: '/franchise',
  });

  const handleCopyNumber = async () => {
    try {
      await navigator.clipboard.writeText(CONTACT_NUMBER);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback ignored when clipboard permission is unavailable
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Standalone Top Bar */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200/80">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-3 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <BrandLogo size="xs" clickable={false} showTagline />
            <span className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-indigo-50 border border-indigo-200 text-[#30358F] text-[11px] font-extrabold uppercase tracking-wider">
              <Building2 className="w-3.5 h-3.5" />
              Franchise Partner Program
            </span>
          </div>

          <a
            href={`tel:${CONTACT_NUMBER}`}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-gradient-to-r from-[#30358F] to-[#20246a] hover:from-[#20246a] hover:to-[#151842] text-white text-xs sm:text-sm font-black shadow-md shadow-indigo-900/15 transition"
          >
            <Phone className="w-4 h-4 text-[#F7941D]" />
            <span>{CONTACT_NUMBER}</span>
          </a>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero Section */}
        <section className="relative overflow-hidden bg-gradient-to-br from-[#30358F] via-[#20246a] to-[#151842] text-white">
          <div className="absolute -top-24 -right-24 w-96 h-96 rounded-full bg-[#F7941D]/15 blur-3xl pointer-events-none" />
          <div className="absolute -bottom-24 -left-24 w-80 h-80 rounded-full bg-[#ED1C2E]/15 blur-3xl pointer-events-none" />

          <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-20 relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-7 space-y-5">
              <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/10 border border-white/20 text-xs font-black uppercase tracking-wider text-[#F7941D]">
                <Sparkles className="w-3.5 h-3.5" />
                <span>BUY INDIAN • BUILD INDIA — FRANCHISE</span>
              </div>

              <h1 className="text-3xl sm:text-5xl font-black tracking-tight leading-tight">
                Launch &amp; Lead Your Regional{' '}
                <span className="text-[#F7941D]">BAAPOO MART</span> Franchise
              </h1>

              <p className="text-sm sm:text-base text-blue-100/90 leading-relaxed max-w-2xl">
                Empower local Indian sellers, artisans, GI-tagged producers, and MSMEs across your
                territory with complete e-commerce technology, nationwide shipping, and structured
                franchise growth benefits.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <a
                  href={`tel:${CONTACT_NUMBER}`}
                  className="inline-flex items-center gap-2.5 px-6 py-3.5 rounded-2xl bg-gradient-to-r from-[#ED1C2E] to-[#F7941D] hover:from-[#d01727] hover:to-[#e08316] text-white font-black text-sm shadow-xl shadow-red-900/25 transition"
                >
                  <Phone className="w-4 h-4" />
                  <span>Call Franchise Desk: {CONTACT_NUMBER}</span>
                </a>
                <a
                  href="#franchise-benefits"
                  className="inline-flex items-center gap-2 px-5 py-3.5 rounded-2xl bg-white/10 hover:bg-white/20 border border-white/25 text-white font-bold text-sm transition"
                >
                  <span>Explore Benefits</span>
                </a>
              </div>
            </div>

            <div className="lg:col-span-5">
              <div className="bg-white/10 backdrop-blur-md border border-white/20 rounded-3xl p-6 sm:p-7 space-y-4 shadow-2xl">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-2xl bg-[#F7941D] text-white flex items-center justify-center shrink-0">
                    <ShieldCheck className="w-5 h-5" />
                  </div>
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-amber-200">
                      Why Choose BAAPOO MART
                    </p>
                    <h2 className="text-base font-black text-white">Ready-to-Scale Model</h2>
                  </div>
                </div>

                <ul className="space-y-3 text-xs sm:text-sm text-blue-50">
                  <li className="flex items-start gap-2.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    <span>Protected State, District &amp; Taluk territory structure</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    <span>Full tech platform, Razorpay payments &amp; GST billing included</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    <span>Nationwide courier fulfillment &amp; seller onboarding support</span>
                  </li>
                </ul>

                <div className="pt-3 border-t border-white/15 flex items-center justify-between gap-3">
                  <div>
                    <span className="text-[10px] uppercase font-bold tracking-wider text-blue-200 block">
                      Direct Contact Number
                    </span>
                    <a
                      href={`tel:${CONTACT_NUMBER}`}
                      className="text-lg font-black font-mono text-white hover:text-[#F7941D] transition"
                    >
                      {CONTACT_NUMBER}
                    </a>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyNumber}
                    className="px-3.5 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-bold inline-flex items-center gap-1.5 transition"
                  >
                    {copied ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copied ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Franchise Benefits Grid */}
        <section id="franchise-benefits" className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-16 space-y-8">
          <div className="text-center max-w-2xl mx-auto space-y-2">
            <span className="inline-block px-3 py-1 rounded-full bg-indigo-50 border border-indigo-200 text-[#30358F] text-[11px] font-black uppercase tracking-wider">
              Franchise Benefits
            </span>
            <h2 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
              Built for Sustainable Regional Business Growth
            </h2>
            <p className="text-xs sm:text-sm text-slate-500">
              Every franchise partner gets an end-to-end digital marketplace infrastructure backed by
              transparent operations.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {FRANCHISE_BENEFITS.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.title}
                  className="bg-white rounded-3xl border border-slate-200/80 p-6 shadow-xs hover:shadow-md hover:border-indigo-200 transition space-y-3"
                >
                  <div className={`w-11 h-11 rounded-2xl border flex items-center justify-center ${item.accent}`}>
                    <Icon className="w-5 h-5" />
                  </div>
                  <h3 className="text-base font-black text-slate-900">{item.title}</h3>
                  <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">{item.description}</p>
                </div>
              );
            })}
          </div>
        </section>

        {/* Franchise Partnership Levels */}
        <section className="bg-white border-y border-slate-200/80 py-14 sm:py-16">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
            <div className="text-center max-w-2xl mx-auto space-y-2">
              <span className="inline-block px-3 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-black uppercase tracking-wider">
                Franchise Opportunities
              </span>
              <h2 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
                Three-Tier Territory Architecture
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {FRANCHISE_TIERS.map((tier) => (
                <div
                  key={tier.title}
                  className="bg-slate-50 rounded-3xl border border-slate-200/90 p-6 space-y-4 flex flex-col justify-between"
                >
                  <div className="space-y-3">
                    <span className="inline-block px-2.5 py-0.5 rounded-full bg-[#30358F] text-white text-[10px] font-black uppercase tracking-wider">
                      {tier.badge}
                    </span>
                    <h3 className="text-lg font-black text-slate-900">{tier.title}</h3>
                    <ul className="space-y-2.5 text-xs sm:text-sm text-slate-600">
                      {tier.highlights.map((point) => (
                        <li key={point} className="flex items-start gap-2">
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                          <span>{point}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Contact Section — Contact Number Only */}
        <section className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-16">
          <div className="bg-gradient-to-r from-[#30358F] to-[#1e2260] rounded-3xl p-8 sm:p-10 text-white text-center shadow-xl space-y-5">
            <div className="w-14 h-14 rounded-2xl bg-white/15 border border-white/25 flex items-center justify-center mx-auto">
              <Phone className="w-7 h-7 text-[#F7941D]" />
            </div>

            <div className="space-y-1.5">
              <span className="text-[11px] font-black uppercase tracking-widest text-amber-300 block">
                Franchise Contact Number
              </span>
              <h2 className="text-2xl sm:text-3xl font-black">Interested in a BAAPOO MART Franchise?</h2>
              <p className="text-xs sm:text-sm text-blue-100">
                Call our official franchise contact number directly to discuss availability and onboarding.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-1">
              <a
                href={`tel:${CONTACT_NUMBER}`}
                className="inline-flex items-center gap-3 px-7 py-4 rounded-2xl bg-white text-[#30358F] hover:bg-amber-50 font-black text-lg sm:text-xl font-mono shadow-lg transition"
              >
                <Phone className="w-5 h-5 text-[#ED1C2E]" />
                <span>{CONTACT_NUMBER}</span>
              </a>

              <button
                type="button"
                onClick={handleCopyNumber}
                className="inline-flex items-center gap-2 px-5 py-4 rounded-2xl bg-white/15 hover:bg-white/25 border border-white/25 text-white text-sm font-bold transition"
              >
                {copied ? <Check className="w-4 h-4 text-emerald-300" /> : <Copy className="w-4 h-4" />}
                <span>{copied ? 'Number Copied' : 'Copy Contact Number'}</span>
              </button>
            </div>
          </div>
        </section>
      </main>

      <footer className="bg-white border-t border-slate-200 py-5 px-4 text-center text-xs text-slate-500">
        © {new Date().getFullYear()} BAAPOO MART • Franchise Partnership • Contact: {CONTACT_NUMBER}
      </footer>
    </div>
  );
};

export default FranchiseLanding;
