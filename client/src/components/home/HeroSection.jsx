import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react';
import api from '../../services/api';

export const HeroSection = ({ banners: initialBanners, compact = false, skipInitialFetch = false }) => {
  const [banners, setBanners] = useState(initialBanners || []);
  const [currentSlide, setCurrentSlide] = useState(0);
  const [imageErrorMap, setImageErrorMap] = useState({});
  const [narrowImageMap, setNarrowImageMap] = useState({});

  // Sync prop changes or fetch active banners from backend
  useEffect(() => {
    if (Array.isArray(initialBanners) && initialBanners.length > 0) {
      setBanners(initialBanners);
      return;
    }

    if (skipInitialFetch) return;

    if (initialBanners === undefined || (Array.isArray(initialBanners) && initialBanners.length === 0)) {
      let cancelled = false;
      api
        .get('/banners/active')
        .then((res) => {
          if (!cancelled && res.data?.success && Array.isArray(res.data?.data?.banners)) {
            setBanners(res.data.data.banners);
          }
        })
        .catch(() => {
          // Gracefully fallback
        });
      return () => {
        cancelled = true;
      };
    }
  }, [initialBanners, skipInitialFetch]);

  // Keep slide index within bounds when banners list changes
  useEffect(() => {
    if (banners.length > 0 && currentSlide >= banners.length) {
      setCurrentSlide(0);
    }
  }, [banners.length, currentSlide]);

  // Auto-scroll automatically once every 2 seconds across all active banners
  useEffect(() => {
    if (banners.length <= 1) return;

    const timer = setTimeout(() => {
      setCurrentSlide((prev) => (prev + 1) % banners.length);
    }, 2000);

    return () => clearTimeout(timer);
  }, [banners.length, currentSlide]);

  const handlePrevSlide = (e) => {
    e?.stopPropagation();
    e?.preventDefault();
    if (banners.length <= 1) return;
    setCurrentSlide((prev) => (prev === 0 ? banners.length - 1 : prev - 1));
  };

  const handleNextSlide = (e) => {
    e?.stopPropagation();
    e?.preventDefault();
    if (banners.length <= 1) return;
    setCurrentSlide((prev) => (prev + 1) % banners.length);
  };

  const safeSlide = banners.length > 0 ? currentSlide % banners.length : 0;
  const activeBanner = banners[safeSlide];
  const activeHasOverlay = Boolean(
    activeBanner && (activeBanner.heading || activeBanner.subtitle || (activeBanner.buttonLabel && activeBanner.buttonDestinationUrl))
  );
  const heightClasses = activeHasOverlay
    ? compact
      ? 'h-[240px] sm:h-[300px] lg:h-[340px]'
      : 'h-[44vh] sm:h-[58vh] lg:h-[70vh] min-h-[320px] sm:min-h-[420px] lg:min-h-[540px]'
    : 'w-full aspect-[3/1] min-h-[150px]';

  const handleImageLoad = (bannerKey, e) => {
    const img = e?.currentTarget;
    if (!img || !img.naturalWidth || !img.naturalHeight) return;
    const ratio = img.naturalWidth / img.naturalHeight;
    if (ratio < 2.2) {
      setNarrowImageMap((prev) => (prev[bannerKey] ? prev : { ...prev, [bannerKey]: true }));
    }
  };

  return (
    <section className={`relative z-10 w-full overflow-hidden ${compact ? 'rounded-3xl shadow-md border border-slate-200/80' : ''}`}>
      <div className={`relative w-full overflow-hidden group ${activeHasOverlay ? 'bg-slate-900' : 'bg-slate-100'}`}>
        {banners.length > 0 ? (
          <div
            className="flex transition-transform duration-500 ease-out"
            style={{ transform: `translateX(-${safeSlide * 100}%)` }}
          >
            {banners.map((banner, idx) => {
              const bannerKey = banner._id || idx;
              const hasOverlayContent = Boolean(
                banner.heading || banner.subtitle || (banner.buttonLabel && banner.buttonDestinationUrl)
              );
              const imgSrc = imageErrorMap[bannerKey] ? '/images/baapoo-mart-logo.png' : banner.imageUrl;
              const isNarrowBanner = !hasOverlayContent && Boolean(narrowImageMap[bannerKey]);

              const bannerVisual = (
                <>
                  {isNarrowBanner && (
                    <img
                      src={imgSrc}
                      alt=""
                      aria-hidden="true"
                      className="absolute inset-0 w-full h-full object-cover object-center blur-2xl scale-110 brightness-95 select-none pointer-events-none"
                    />
                  )}
                  <img
                    src={imgSrc}
                    alt={banner.altText || banner.title || 'BAAPOO MART Promotional Banner'}
                    loading={idx === 0 ? 'eager' : 'lazy'}
                    onLoad={(e) => handleImageLoad(bannerKey, e)}
                    onError={() => setImageErrorMap((prev) => ({ ...prev, [bannerKey]: true }))}
                    className={
                      isNarrowBanner
                        ? 'relative z-10 h-full w-auto max-w-full mx-auto object-contain select-none'
                        : 'w-full h-full object-cover object-center select-none'
                    }
                  />
                </>
              );

              return (
                <div
                  key={bannerKey}
                  className={`relative w-full shrink-0 ${heightClasses} flex items-center justify-center overflow-hidden`}
                >
                  {banner.buttonDestinationUrl && !hasOverlayContent ? (
                    <Link
                      to={banner.buttonDestinationUrl}
                      className="relative w-full h-full flex items-center justify-center cursor-pointer z-0 overflow-hidden"
                    >
                      {bannerVisual}
                    </Link>
                  ) : hasOverlayContent ? (
                    <img
                      src={imgSrc}
                      alt={banner.altText || banner.title || 'BAAPOO MART Promotional Banner'}
                      loading={idx === 0 ? 'eager' : 'lazy'}
                      onError={() => setImageErrorMap((prev) => ({ ...prev, [bannerKey]: true }))}
                      className="absolute inset-0 w-full h-full object-cover object-center select-none"
                    />
                  ) : (
                    <div className="relative w-full h-full flex items-center justify-center overflow-hidden">
                      {bannerVisual}
                    </div>
                  )}

                  {/* Centered Taglines & CTA Overlay */}
                  {hasOverlayContent && (
                    <>
                      <div className="absolute inset-0 bg-gradient-to-b from-black/55 via-black/45 to-black/65 pointer-events-none z-10" />

                      <div className="relative z-10 w-full max-w-[1600px] mx-auto px-4 sm:px-8 lg:px-12 flex flex-col items-center justify-center text-center">
                        <div className="max-w-3xl mx-auto space-y-2.5 sm:space-y-4 text-white flex flex-col items-center text-center">
                          {banner.title && (
                            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/20 backdrop-blur-md text-white text-[10px] sm:text-xs font-black uppercase tracking-wider border border-white/25 shadow-xs">
                              <span className="w-2 h-2 rounded-full bg-[#ED1C2E] animate-pulse" />
                              <span>{banner.title}</span>
                            </div>
                          )}

                          {banner.heading && (
                            <h1
                              className={`${
                                compact ? 'text-2xl sm:text-3xl lg:text-4xl' : 'text-3xl sm:text-5xl lg:text-6xl'
                              } font-black tracking-tight leading-tight drop-shadow-md text-white text-center`}
                            >
                              {banner.heading}
                            </h1>
                          )}

                          {banner.subtitle && (
                            <p
                              className={`${
                                compact ? 'text-xs sm:text-sm max-w-xl' : 'text-sm sm:text-base lg:text-lg max-w-2xl'
                              } text-slate-100 line-clamp-3 mx-auto leading-relaxed drop-shadow-sm font-medium text-center`}
                            >
                              {banner.subtitle}
                            </p>
                          )}

                          {banner.buttonLabel && banner.buttonDestinationUrl && (
                            <div className="pt-1 sm:pt-3 flex justify-center">
                              <Link
                                to={banner.buttonDestinationUrl}
                                className={`inline-flex items-center gap-2 ${
                                  compact ? 'px-5 py-2.5' : 'px-7 py-3.5'
                                } rounded-2xl bg-[#ED1C2E] hover:bg-[#D91425] text-white text-xs sm:text-sm font-black uppercase tracking-wider shadow-lg shadow-red-600/30 transition-all hover:scale-105 active:scale-95`}
                              >
                                <span>{banner.buttonLabel}</span>
                                <ArrowRight className="w-4 h-4" />
                              </Link>
                            </div>
                          )}
                        </div>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          /* Fallback Centered Landscape Banner */
          <div className={`relative w-full ${heightClasses} flex items-center justify-center overflow-hidden bg-gradient-to-r from-[#30358F] via-[#252972] to-[#ED1C2E]`}>
            <div className="absolute top-0 right-0 w-[500px] h-[500px] bg-white/5 rounded-full blur-3xl pointer-events-none" />
            <div className="absolute -bottom-20 -left-20 w-[400px] h-[400px] bg-orange-500/10 rounded-full blur-3xl pointer-events-none" />

            <div className="relative z-10 w-full max-w-[1600px] mx-auto px-4 sm:px-8 lg:px-12 flex flex-col items-center justify-center text-center">
              <div className="max-w-3xl mx-auto space-y-4 text-white flex flex-col items-center text-center">
                <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/20 backdrop-blur-md text-white text-[10px] sm:text-xs font-black uppercase tracking-wider border border-white/20">
                  <span className="w-2 h-2 rounded-full bg-[#ED1C2E] animate-pulse" />
                  <span>BUY INDIAN • BUILD INDIA</span>
                </div>

                <div className="space-y-2 text-center">
                  <h1 className="text-3xl sm:text-5xl lg:text-6xl font-black tracking-tight leading-tight text-white drop-shadow-md">
                    Shop Indian. <span className="text-[#F7941D]">Support Indian.</span>
                  </h1>
                  <p className="text-sm sm:text-base lg:text-lg text-slate-200 max-w-2xl mx-auto leading-relaxed font-medium">
                    Discover authentic collections from verified Indian weavers, artisans, and manufacturers with{' '}
                    <span className="font-bold text-white">BAAPOO MART</span>.
                  </p>
                </div>

                <div className="pt-2 flex justify-center">
                  <Link
                    to="/products"
                    className="inline-flex items-center gap-2 px-8 py-4 rounded-2xl bg-[#ED1C2E] hover:bg-[#D91425] text-white text-xs sm:text-sm font-black uppercase tracking-wider shadow-lg shadow-red-500/30 transition-all hover:scale-105 active:scale-95"
                  >
                    <span>Shop Now</span>
                    <ArrowRight className="w-4 h-4" />
                  </Link>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Carousel Previous / Next Navigation Arrows (when multiple banners exist) */}
        {banners.length > 1 && (
          <>
            <button
              onClick={handlePrevSlide}
              aria-label="Previous Banner"
              className="absolute left-3 sm:left-6 top-1/2 -translate-y-1/2 z-20 w-10 h-10 sm:w-12 sm:h-12 rounded-full bg-black/40 hover:bg-black/70 text-white backdrop-blur-md flex items-center justify-center transition-all opacity-75 sm:opacity-0 sm:group-hover:opacity-100 shadow-xl border border-white/20 active:scale-95"
            >
              <ChevronLeft className="w-5 h-5 sm:w-6 sm:h-6" />
            </button>
            <button
              onClick={handleNextSlide}
              aria-label="Next Banner"
              className="absolute right-3 sm:right-6 top-1/2 -translate-y-1/2 z-20 w-10 h-10 sm:w-12 sm:h-12 rounded-full bg-black/40 hover:bg-black/70 text-white backdrop-blur-md flex items-center justify-center transition-all opacity-75 sm:opacity-0 sm:group-hover:opacity-100 shadow-xl border border-white/20 active:scale-95"
            >
              <ChevronRight className="w-5 h-5 sm:w-6 sm:h-6" />
            </button>

            {/* Dot Pagination Indicators */}
            <div className="absolute bottom-4 sm:bottom-6 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-black/40 backdrop-blur-md border border-white/15 shadow-lg">
              {banners.map((_, idx) => (
                <button
                  key={idx}
                  onClick={(e) => {
                    e.stopPropagation();
                    setCurrentSlide(idx);
                  }}
                  aria-label={`Go to slide ${idx + 1}`}
                  className={`h-2 rounded-full transition-all ${
                    idx === safeSlide ? 'w-7 bg-[#ED1C2E]' : 'w-2 bg-white/60 hover:bg-white'
                  }`}
                />
              ))}
            </div>
          </>
        )}
      </div>
    </section>
  );
};

export default HeroSection;
