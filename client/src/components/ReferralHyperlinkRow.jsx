import React, { useState } from 'react';
import { Copy, Check, ExternalLink, MessageCircle } from 'lucide-react';
import { buildReferralWhatsAppUrl } from '../utils/referralLinks';

export const ReferralHyperlinkRow = ({ referralLink, type = 'customer', compact = false }) => {
  const [copied, setCopied] = useState(false);

  if (!referralLink) return null;

  const handleCopy = () => {
    navigator.clipboard.writeText(referralLink);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  const whatsAppUrl = buildReferralWhatsAppUrl(referralLink, type);

  if (compact) {
    return (
      <div className="space-y-2">
        <a
          href={referralLink}
          target="_blank"
          rel="noopener noreferrer"
          title="Click to open referral registration link"
          className="flex items-center justify-between gap-2 bg-indigo-50/70 hover:bg-indigo-100/80 border border-indigo-200 px-3 py-2 rounded-xl text-indigo-700 hover:text-indigo-900 transition group"
        >
          <span className="font-mono text-[11px] font-bold underline decoration-indigo-400 underline-offset-2 truncate">
            {referralLink}
          </span>
          <ExternalLink className="w-3.5 h-3.5 shrink-0 text-indigo-600 group-hover:translate-x-0.5 transition-transform" />
        </a>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCopy}
            className={`flex-1 py-1.5 px-2.5 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 transition ${
              copied
                ? 'bg-emerald-600 text-white'
                : 'bg-slate-900 hover:bg-slate-800 text-white'
            }`}
          >
            {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
            <span>{copied ? 'Copied Link!' : 'Copy Link'}</span>
          </button>
          <a
            href={whatsAppUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex-1 py-1.5 px-2.5 rounded-lg bg-[#25D366] hover:bg-[#1fb858] text-white text-[11px] font-bold flex items-center justify-center gap-1 transition"
          >
            <MessageCircle className="w-3 h-3" />
            <span>WhatsApp</span>
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
      <a
        href={referralLink}
        target="_blank"
        rel="noopener noreferrer"
        title="Click to open referral registration link"
        className="flex-1 bg-indigo-50/60 hover:bg-indigo-50 border border-indigo-200 py-3.5 px-4 rounded-xl text-xs sm:text-sm font-mono font-bold text-indigo-700 hover:text-indigo-900 underline decoration-indigo-400 underline-offset-2 flex items-center justify-between gap-2 break-all transition group"
      >
        <span className="break-all">{referralLink}</span>
        <ExternalLink className="w-4 h-4 shrink-0 text-indigo-600 group-hover:translate-x-0.5 transition-transform" />
      </a>

      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={handleCopy}
          className={`flex-1 sm:flex-initial px-5 py-3.5 rounded-xl font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-all duration-200 shadow-sm whitespace-nowrap ${
            copied
              ? 'bg-emerald-600 text-white'
              : 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-indigo-500/20'
          }`}
        >
          {copied ? (
            <>
              <Check className="w-4 h-4" /> Copied Link!
            </>
          ) : (
            <>
              <Copy className="w-4 h-4" /> Copy Link
            </>
          )}
        </button>

        <a
          href={whatsAppUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="px-4 py-3.5 rounded-xl bg-[#25D366] hover:bg-[#1fb858] text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-1.5 shadow-sm whitespace-nowrap transition"
        >
          <MessageCircle className="w-4 h-4" />
          <span>Share</span>
        </a>
      </div>
    </div>
  );
};

export default ReferralHyperlinkRow;
