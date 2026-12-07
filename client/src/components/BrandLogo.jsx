import React from 'react';
import { Link } from 'react-router-dom';

/**
 * BrandLogo - Displays the official BAAPOO MART logo asset
 * Preserves the original logo file, proportions, and alt text.
 */
export const BrandLogo = ({
  size = 'md',
  clickable = true,
  className = '',
  imgClassName = '',
  showTagline = false,
}) => {
  // Responsive height presets preserving natural logo proportions across header, sidebar, auth cards, and footers
  const sizeMap = {
    xs: 'h-12 sm:h-14',
    sm: 'h-14 sm:h-16 lg:h-20',
    md: 'h-20 sm:h-24 lg:h-28',
    lg: 'h-24 sm:h-28 lg:h-32',
    xl: 'h-28 sm:h-36 lg:h-40',
    hero: 'h-32 sm:h-44 lg:h-52',
  };

  const selectedSize = sizeMap[size] || sizeMap.md;

  const content = (
    <div className={`inline-flex items-center gap-2.5 transition-transform ${clickable ? 'group hover:opacity-95' : ''} ${className}`}>
      <img
        src="/images/baapoo-mart-logo.png"
        alt="BAAPOO MART: Buy Indian, Build India"
        className={`${selectedSize} w-auto object-contain max-w-full drop-shadow-xs select-none ${imgClassName}`}
        loading="eager"
      />
      {showTagline && (
        <span className="hidden sm:inline-block text-[11px] font-extrabold uppercase tracking-widest text-[#30358F] border-l-2 border-[#F7941D] pl-2.5 py-0.5">
          BUY INDIAN • BUILD INDIA
        </span>
      )}
    </div>
  );

  if (clickable) {
    return (
      <Link to="/" aria-label="BAAPOO MART Home" className="shrink-0 flex items-center">
        {content}
      </Link>
    );
  }

  return content;
};

export default BrandLogo;
