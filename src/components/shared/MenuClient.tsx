// src/components/shared/MenuClient.tsx
'use client';

import { useState, useEffect, useRef, useMemo } from 'react';
import SearchBar from '@/components/ui/SearchBar';
import LangSwitcher from '@/components/ui/LangSwitcher';
import FoodCard from '@/components/shared/FoodCard';
import ShopInfoModal from '@/components/shared/ShopInfoModal';
import CartFloat from '@/components/ui/CartFloat'; 
import { useLanguage } from '@/context/LanguageContext'; 
import { Menu, X, Star, Bell, Loader2, CheckCircle, QrCode, Minus, Plus, Check } from 'lucide-react';
import { requestStaffAssistance } from "@/lib/staff-actions";
import GateOrderPanel from '@/components/shared/gate/GateOrderPanel';
import { useGateCart } from '@/components/shared/gate/useGateCart';
import { applyPromotions } from '@/lib/promotions';
import { suggestFor, type Pairings } from '@/lib/menu-suggestions';

const PLACEHOLDER_IMAGE = 'data:image/svg+xml;charset=utf-8,%3Csvg xmlns%3D"http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg" width%3D"400" height%3D"400" viewBox%3D"0 0 400 400"%3E%3Crect width%3D"400" height%3D"400" fill%3D"%23f3f4f6"%2F%3E%3Ctext x%3D"50%25" y%3D"50%25" dominant-baseline%3D"middle" text-anchor%3D"middle" font-family%3D"sans-serif" font-size%3D"48" font-weight%3D"bold" fill%3D"%239ca3af"%3EN%2FA%3C%2Ftext%3E%3C%2Fsvg%3E';
const getValidImage = (img?: string | null) => (!img || img === 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c') ? PLACEHOLDER_IMAGE : img;

interface ShopSettings {
  name: string;
  name_kh?: string | null;
  nameDisplay?: string;
  address?: string;
  phone?: string;
  openingHours?: string | null;
  is24Hours?: boolean;
  themeColor: string;
  headerDesign?: string;
  logo?: string;
  logoType?: string | null;
  facebook?: string; showFacebook: boolean;
  instagram?: string; showInstagram: boolean;
  telegram?: string; showTelegram: boolean;
  socials: string; 
  qrImage?: string | null;
  sortByPriceDesc?: boolean;
}

interface ProductVariant {
  id?: string;
  name: string;
  price: number;
}

interface Product {
  id: string;
  name: string;
  name_kh?: string | null; 
  name_zh?: string | null; 
  price: number;
  variants?: ProductVariant[];
  rating: number;
  time: string;
  image: string;
  categoryId: string;
  category: { name: string, discount?: number } | string;
  discount?: number;
  isPopular?: boolean;
  isSoldOut?: boolean;
}

interface Banner {
  id: string;
  image: string;
  sortOrder?: number;
}

interface Category { 
  id: string; 
  name: string; 
  name_kh?: string | null; 
  name_zh?: string | null; 
  isDrink?: boolean;
}

interface MenuClientProps {
  initialProducts: Product[];
  categories: Category[];
  shopSettings: ShopSettings;
  banners?: Banner[];
  multiLanguageEnabled?: boolean;
  featCampaign?: boolean;
  isStaffCallActive?: boolean;
  tableContext?: { isValid: boolean; tableId: string | null; tableLabel: string | null; };
  shopId?: string;
  shopSlug?: string;
  /** Set on the gate page (/{slug}/gate): customers can build an order and send it. */
  /** Customer ordering: from the gate (slug only) or from a table QR (with tableId / tableLabel). */
  gateOrdering?: { slug: string; tableId?: string | null; tableLabel?: string | null } | null;
  /** Campaign deals (src/lib/promotions.ts); applied automatically to the customer's order. */
  promotions?: any[];
  /** "Goes well with": items this shop's customers often order together (src/lib/menu-suggestions.ts) */
  pairings?: Pairings;
}

const BannerImage = ({ b, i, currentBanner }: { b: Banner; i: number; currentBanner: number }) => {
  const [loaded, setLoaded] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);
  
  useEffect(() => {
    if (imgRef.current?.complete) setLoaded(true);
  }, [b.image]);
  
  return (
    <div className={`absolute inset-0 w-full h-full transition-opacity duration-500 ${i === currentBanner ? 'opacity-100 z-10' : 'opacity-0 z-0'}`}>
      {!loaded && <div className="absolute inset-0 bg-gray-200 animate-pulse" />}
      <img 
        ref={imgRef}
        src={b.image} 
        loading={i === 0 ? "eager" : "lazy"}
        decoding="async"
        className={`w-full h-full object-contain transition-opacity duration-500 ${loaded ? 'opacity-100' : 'opacity-0'}`} 
        alt={`Banner ${i + 1}`} 
        onLoad={() => setLoaded(true)}
        onError={() => setLoaded(true)}
      />
    </div>
  );
};

export default function MenuClient({ 
  initialProducts: rawProducts, categories, shopSettings, banners = [], multiLanguageEnabled = false,
  featCampaign = false, isStaffCallActive = false, tableContext, shopId, shopSlug, gateOrdering = null, promotions = [], pairings
}: MenuClientProps) {
  
  const initialProducts = useMemo(() => {
    const prods = [...rawProducts];
    if (shopSettings?.sortByPriceDesc) {
      prods.sort((a, b) => {
        const priceA = (a.variants && a.variants.length > 0) ? Math.min(...a.variants.map(v => v.price)) : (a.price || 0);
        const priceB = (b.variants && b.variants.length > 0) ? Math.min(...b.variants.map(v => v.price)) : (b.price || 0);
        return priceB - priceA; // Descending
      });
    }
    return prods;
  }, [rawProducts, shopSettings?.sortByPriceDesc]);

  const hasPopularProducts = initialProducts.some(p => p.isPopular);
  
  const [activeCategory, setActiveCategory] = useState(
    hasPopularProducts ? 'Hot Sale' : (categories.length > 0 ? categories[0].name : '')
  );
  
  const [searchQuery, setSearchQuery] = useState('');
  const [isInfoOpen, setIsInfoOpen] = useState(false);
  const [isQrPaymentOpen, setIsQrPaymentOpen] = useState(false);
  const [selectedItem, setSelectedItem] = useState<Product | null>(null);
  const [selectedVariantIndex, setSelectedVariantIndex] = useState<number>(0);
  const [addQty, setAddQty] = useState(1);
  // a table's cart is kept apart from the gate's and from other tables'
  const gateCart = useGateCart(gateOrdering ? (gateOrdering.tableId ? `${gateOrdering.slug}:table:${gateOrdering.tableId}` : gateOrdering.slug) : '');
  // deal preview for the customer's order, priced the way the server prices it (gate-orders.ts)
  const gateDeals = useMemo(() => {
    if (!featCampaign || !promotions.length || !gateCart.items.length) return null;
    const byId = new Map(rawProducts.map((p) => [p.id, p]));
    return applyPromotions(gateCart.items.map((i) => {
      const p = byId.get(i.productId);
      const v = p?.variants?.find((x) => x.name === i.variant);
      return { key: i.key, productId: i.productId, categoryId: p?.categoryId ?? null, unitPrice: i.unitPrice, fullPrice: Math.max(i.unitPrice, v ? v.price : (p?.price ?? i.unitPrice)), qty: i.qty };
    }), promotions);
  }, [featCampaign, promotions, gateCart.items, rawProducts]);
  // "Goes well with": shown once per item right after it is added to the order (customer ordering only)
  const [suggested, setSuggested] = useState<{ forName: string; ids: string[]; added: string[] } | null>(null);
  const suggestedFor = useRef(new Set<string>());
  const openedFromSuggestion = useRef(false);
  const drinkCategoryIds = useMemo(() => new Set(categories.filter((c) => c.isDrink).map((c) => c.id)), [categories]);
  const productById = useMemo(() => new Map(initialProducts.map((p) => [p.id, p])), [initialProducts]);
  const [currentBanner, setCurrentBanner] = useState(0);
  
  const [callState, setCallState] = useState<'IDLE' | 'CONFIRM' | 'LOADING' | 'SUCCESS' | 'ERROR'>('IDLE');
  const [callError, setCallError] = useState('');

  const [touchStart, setTouchStart] = useState(0);
  const [touchEnd, setTouchEnd] = useState(0);
  
  const [logoLoaded, setLogoLoaded] = useState(false);
  const [selectedImgLoaded, setSelectedImgLoaded] = useState(false);

  const sectionRefs = useRef<{ [key: string]: HTMLElement | null }>({});
  const categoryNavRef = useRef<HTMLDivElement>(null);
  const isManualScrolling = useRef(false);
  
  const logoRef = useRef<HTMLImageElement>(null);
  const selectedImgRef = useRef<HTMLImageElement>(null);

  const { lang, setMultiLangEnabled } = useLanguage(); 

  useEffect(() => {
    if (setMultiLangEnabled) {
      setMultiLangEnabled(multiLanguageEnabled);
    }
  }, [multiLanguageEnabled, setMultiLangEnabled]);

  useEffect(() => {
    if (logoRef.current?.complete) setLogoLoaded(true);
  }, [shopSettings?.logo, shopSettings?.headerDesign]);

  useEffect(() => {
    if (selectedItem && selectedImgRef.current?.complete) {
      setSelectedImgLoaded(true);
    }
  }, [selectedItem]);

  useEffect(() => {
    const handleScroll = () => {
      if (isManualScrolling.current || searchQuery) return;

      const offset = 140; 
      const scrollPosition = window.scrollY + offset;

      const categoriesToCheck = hasPopularProducts 
        ? [{ id: 'hot-sale', name: 'Hot Sale' }, ...categories] 
        : categories;

      for (const cat of categoriesToCheck) {
        const section = sectionRefs.current[cat.name];
        if (section) {
          const { top, bottom } = section.getBoundingClientRect();
          const absoluteTop = top + window.scrollY;
          const absoluteBottom = bottom + window.scrollY;

          if (scrollPosition >= absoluteTop && scrollPosition < absoluteBottom) {
            setActiveCategory(cat.name);
            const tab = document.getElementById(`tab-${cat.id}`);
            if (tab && categoryNavRef.current) {
              categoryNavRef.current.scrollTo({
                left: tab.offsetLeft - (categoryNavRef.current.offsetWidth / 2) + (tab.offsetWidth / 2),
                behavior: 'smooth'
              });
            }
            break;
          }
        }
      }
    };

    window.addEventListener('scroll', handleScroll);
    return () => window.removeEventListener('scroll', handleScroll);
  }, [categories, searchQuery, hasPopularProducts]);

  const scrollToCategory = (categoryName: string) => {
    const section = sectionRefs.current[categoryName];
    if (section) {
      isManualScrolling.current = true;
      setActiveCategory(categoryName);
      const offset = 120; 
      const bodyRect = document.body.getBoundingClientRect().top;
      const elementRect = section.getBoundingClientRect().top;
      const elementPosition = elementRect - bodyRect;
      const offsetPosition = elementPosition - offset;

      window.scrollTo({
        top: offsetPosition,
        behavior: 'smooth'
      });

      setTimeout(() => {
        isManualScrolling.current = false;
      }, 1000);
    }
  };

  const handleFloatingCallStaff = async () => {
    if (!tableContext?.tableId || !shopId || !shopSlug) return;
    
    setCallState('LOADING');
    setCallError('');

    const res = await requestStaffAssistance(
      shopId,
      shopSlug,
      shopSettings.name,
      tableContext.tableId
    );

    if (res.success) {
      setCallState('SUCCESS');
      setTimeout(() => setCallState('IDLE'), 4000);
    } else {
      setCallError(res.message || "Failed to notify staff.");
      setCallState('ERROR');
    }
  };

  const handleOpenItem = (item: Product, fromSuggestion = false) => {
    openedFromSuggestion.current = fromSuggestion;
    setSelectedItem(item);
    
    let defaultVariantIndex = 0;
    if (shopSettings?.sortByPriceDesc && item.variants && item.variants.length > 0) {
      let maxPrice = -Infinity;
      item.variants.forEach((v, idx) => {
        if (v.price > maxPrice) {
          maxPrice = v.price;
          defaultVariantIndex = idx;
        }
      });
    }
    
    setSelectedVariantIndex(defaultVariantIndex);
    setSelectedImgLoaded(false);
    setAddQty(1);
  };

  const addSelectedToOrder = () => {
    if (!selectedItem || selectedItem.isSoldOut) return;
    gateCart.add({
      productId: selectedItem.id,
      variant: hasVariants ? selectedItem.variants![selectedVariantIndex]?.name ?? null : null,
      name: selectedItem.name,
      unitPrice: Math.round(activeDiscPrice * 100) / 100,
      qty: addQty,
    });
    const added = selectedItem;
    setSelectedItem(null);
    if (openedFromSuggestion.current) {
      // picked from "Goes well with": tick it there instead of suggesting again
      openedFromSuggestion.current = false;
      setSuggested((s) => (s ? { ...s, added: [...s.added, added.id] } : s));
      return;
    }
    if (suggestedFor.current.has(added.id)) return;
    const ids = suggestFor(added.id, { products: initialProducts, drinkCategoryIds, pairings, exclude: gateCart.items.map((i) => i.productId) });
    if (!ids.length) return;
    suggestedFor.current.add(added.id);
    setSuggested({ forName: localName(added), ids, added: [] });
  };

  // --- "Goes well with" helpers ---
  const localName = (p: Product) => (lang === 'kh' ? (p.name_kh || p.name) : (lang === 'zh' && multiLanguageEnabled) ? (p.name_zh || p.name) : p.name);
  const hasSizes = (p: Product) => !!p.variants && p.variants.length > 0 && !(p.variants.length === 1 && p.variants[0].name === 'Default');
  /** what the customer pays for one (the smallest size for items with sizes), same rules as the item window */
  const unitPriceOf = (p: Product) => {
    const base = hasSizes(p) ? Math.min(...p.variants!.map((v) => v.price)) : (p.variants?.[0]?.price ?? p.price);
    const catDiscount = typeof p.category === 'object' ? (p.category.discount || 0) : 0;
    const eff = featCampaign === false ? 0 : ((p.discount || 0) > 0 ? (p.discount || 0) : catDiscount);
    return eff > 0 ? base * (1 - eff / 100) : base;
  };
  const quickAdd = (p: Product) => {
    if (hasSizes(p)) { handleOpenItem(p, true); return; } // choose the size first
    gateCart.add({ productId: p.id, variant: null, name: p.name, unitPrice: Math.round(unitPriceOf(p) * 100) / 100, qty: 1 });
    setSuggested((s) => (s ? { ...s, added: [...s.added, p.id] } : s));
  };

  const themeColor = shopSettings?.themeColor || '#5CB85C'; 
  const headerDesign = shopSettings?.headerDesign || 'design1';
  const logoUrl = shopSettings?.logo || '';
  const displayShopName = shopSettings?.name || 'Shop';
  const isNoBg = shopSettings?.logoType === 'withoutBackground';

  const getCategoryName = (cat: Category) => {
    if (lang === 'kh') return cat.name_kh || cat.name;
    if (lang === 'zh' && multiLanguageEnabled) return cat.name_zh || cat.name;
    return cat.name;
  };

  const getProductCategoryString = (product: Product) => {
    if (typeof product.category === 'string') return product.category;
    return product.category?.name || 'Unknown';
  };

  const getProductsBySearch = (products: Product[]) => {
    if (!searchQuery) return products;
    const lowerQuery = searchQuery.toLowerCase();
    return products.filter(p => 
      p.name.toLowerCase().includes(lowerQuery) || 
      (p.name_kh && p.name_kh.includes(searchQuery)) ||
      (multiLanguageEnabled && p.name_zh && p.name_zh.includes(searchQuery))
    );
  };

  const hasVariants = selectedItem?.variants && selectedItem.variants.length > 0 && !(selectedItem.variants.length === 1 && selectedItem.variants[0].name === 'Default');
  const activeBasePrice = selectedItem?.variants?.[selectedVariantIndex]?.price ?? selectedItem?.price ?? 0;
  
  const selectedCatDiscount = selectedItem && typeof selectedItem.category === 'object' ? (selectedItem.category.discount || 0) : 0;
  const selectedRawDiscount = selectedItem?.discount || 0;
  const selectedEffDiscount = featCampaign === false ? 0 : (selectedRawDiscount > 0 ? selectedRawDiscount : selectedCatDiscount);
  const activeDiscPrice = selectedEffDiscount > 0 ? activeBasePrice * (1 - selectedEffDiscount / 100) : activeBasePrice;

  const displaySettings = {
    ...shopSettings,
    openingHours: shopSettings?.is24Hours ? 'Open 24 Hours' : shopSettings?.openingHours
  };

  return (
    <main 
      className="font-sans min-h-screen bg-white w-full relative pb-24"
      style={{ '--brand-color': themeColor } as React.CSSProperties}
    >
      <ShopInfoModal isOpen={isInfoOpen} onClose={() => setIsInfoOpen(false)} settings={displaySettings} />

      {isQrPaymentOpen && shopSettings.qrImage && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-200" onClick={() => setIsQrPaymentOpen(false)}>
          <div className="bg-white rounded-[32px] overflow-hidden w-full max-w-sm shadow-2xl relative flex flex-col p-6 items-center text-center animate-in zoom-in-95 duration-200" onClick={e => e.stopPropagation()}>
            <button onClick={() => setIsQrPaymentOpen(false)} className="absolute top-4 right-4 bg-gray-100 text-gray-500 p-2 rounded-full z-10 hover:bg-gray-200 transition-transform duration-200 active:scale-95"><X size={20} /></button>
            
            <div className="w-12 h-12 bg-gray-50 rounded-2xl flex items-center justify-center mb-4 text-gray-900 border border-gray-100 shadow-sm" style={{ color: themeColor }}>
               <QrCode size={24} />
            </div>
            
            <h2 className="text-2xl font-bold text-gray-900 mb-1 leading-tight">Scan to Pay</h2>
            <p className="text-sm text-gray-500 mb-6">Use your banking app to scan and complete your payment.</p>
            
            <div className="w-full aspect-square bg-gray-50 rounded-3xl border-2 border-dashed border-gray-200 flex items-center justify-center p-3 mb-2 relative overflow-hidden">
               <img src={shopSettings.qrImage} alt="Payment QR" className="w-full h-full object-contain rounded-2xl shadow-sm bg-white" />
            </div>
          </div>
        </div>
      )}

      <header className="relative overflow-hidden min-h-[160px]" style={{ background: themeColor }}>
        <div className="absolute inset-0 bg-black/10 z-0" />
        
        <div className="absolute inset-0 pointer-events-none z-0 opacity-30" style={{ backgroundImage: `url("data:image/svg+xml,%3Csvg viewBox='0 0 256 256' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='noise'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23noise)' opacity='0.04'/%3E%3C/svg%3E")` }} />
        <div className="absolute pointer-events-none z-0" style={{ top: -20, left: '50%', transform: 'translateX(-50%)', width: 300, height: 200, background: 'radial-gradient(ellipse, rgba(255,255,255,0.2) 0%, transparent 70%)' }} />

        <div className="relative z-10 flex flex-col items-center justify-center pt-12 pb-8 px-4 h-full">
          
          <div className="absolute top-4 left-0 right-0 px-4 flex justify-between items-center w-full max-w-7xl mx-auto z-20 pointer-events-none">
              <div className="flex items-center gap-2 pointer-events-auto">
                <button 
                  onClick={() => setIsInfoOpen(true)} 
                  className="p-2.5 rounded-xl bg-white/20 backdrop-blur-md border border-white/30 text-white active:scale-95 transition-transform duration-200 flex-shrink-0 shadow-sm"
                >
                  <Menu size={20} />
                </button>
                
                {shopSettings.qrImage && (
                  <button 
                    onClick={() => setIsQrPaymentOpen(true)} 
                    className="px-3 py-2.5 rounded-xl bg-white/20 backdrop-blur-md border border-white/30 text-white active:scale-95 transition-transform duration-200 flex-shrink-0 shadow-sm flex items-center gap-2"
                  >
                    <QrCode size={18} />
                    <span className="text-xs font-bold hidden sm:block tracking-wide">Pay</span>
                  </button>
                )}
              </div>

              <div className="flex-shrink-0 pointer-events-auto">
                <LangSwitcher />
              </div>
          </div>
          
          <div className="flex-1 flex flex-col items-center justify-center w-full mt-2">
            {headerDesign === 'design2' ? (
              <h1 className="text-white tracking-wide text-center text-3xl sm:text-4xl font-bold drop-shadow-sm w-full">{displayShopName}</h1>
            ) : headerDesign === 'design3' ? (
              <div className="flex flex-col items-center gap-3">
                <div className={`flex-shrink-0 flex items-center justify-center relative ${isNoBg ? 'w-20 h-20 overflow-hidden rounded-[14px]' : 'rounded-2xl overflow-hidden bg-white w-20 h-20 shadow-xl p-0.5'}`}>
                   {!logoLoaded && <div className="absolute inset-0 bg-gray-200 animate-pulse" />}
                   <img ref={logoRef} src={logoUrl || PLACEHOLDER_IMAGE} alt={displayShopName} decoding="async" className={`w-full h-full transition-opacity duration-500 ${logoLoaded ? 'opacity-100' : 'opacity-0'} ${isNoBg ? 'object-contain' : 'object-cover rounded-[14px]'}`} onLoad={() => setLogoLoaded(true)} onError={() => setLogoLoaded(true)} />
                </div>
                <h1 className="text-white tracking-wide text-center text-2xl font-bold drop-shadow-sm">{displayShopName}</h1>
              </div>
            ) : headerDesign === 'design4' ? (
              <div className="flex items-center gap-4 w-full max-w-sm mx-auto justify-center">
                <div className={`flex-shrink-0 flex items-center justify-center relative ${isNoBg ? 'w-16 h-16 overflow-hidden rounded-full' : 'rounded-full overflow-hidden bg-white w-16 h-16 shadow-lg p-0.5'}`}>
                   {!logoLoaded && <div className="absolute inset-0 bg-gray-200 animate-pulse" />}
                   <img ref={logoRef} src={logoUrl || PLACEHOLDER_IMAGE} alt={displayShopName} decoding="async" className={`w-full h-full transition-opacity duration-500 ${logoLoaded ? 'opacity-100' : 'opacity-0'} ${isNoBg ? 'object-contain' : 'object-cover rounded-full'}`} onLoad={() => setLogoLoaded(true)} onError={() => setLogoLoaded(true)} />
                </div>
                <h1 className="text-white tracking-wide text-left text-2xl font-bold drop-shadow-sm">{displayShopName}</h1>
              </div>
            ) : headerDesign === 'design5' ? (
              <div className="flex flex-col items-center w-full">
                {logoUrl ? (
                  <div className={`flex-shrink-0 flex items-center justify-center relative ${isNoBg ? 'w-24 h-24 overflow-hidden rounded-[14px]' : 'rounded-2xl overflow-hidden bg-white w-24 h-24 shadow-xl p-0.5'}`}>
                     {!logoLoaded && <div className="absolute inset-0 bg-gray-200 animate-pulse" />}
                     <img ref={logoRef} src={logoUrl} alt={displayShopName} decoding="async" className={`w-full h-full transition-opacity duration-500 ${logoLoaded ? 'opacity-100' : 'opacity-0'} ${isNoBg ? 'object-contain' : 'object-cover rounded-[14px]'}`} onLoad={() => setLogoLoaded(true)} onError={() => setLogoLoaded(true)} />
                  </div>
                ) : (
                  <h1 className="text-white tracking-wide text-center text-3xl sm:text-4xl font-bold drop-shadow-sm">{displayShopName}</h1>
                )}
              </div>
            ) : headerDesign === 'design7' ? (
              <div className="flex flex-col items-center w-full">
                {logoUrl ? (
                  <div className={`flex-shrink-0 flex items-center justify-center relative ${isNoBg ? 'w-24 h-24 overflow-hidden rounded-full' : 'rounded-full overflow-hidden bg-white w-24 h-24 shadow-xl p-0.5'}`}>
                     {!logoLoaded && <div className="absolute inset-0 bg-gray-200 animate-pulse" />}
                     <img ref={logoRef} src={logoUrl} alt={displayShopName} decoding="async" className={`w-full h-full transition-opacity duration-500 ${logoLoaded ? 'opacity-100' : 'opacity-0'} ${isNoBg ? 'object-contain' : 'object-cover rounded-full'}`} onLoad={() => setLogoLoaded(true)} onError={() => setLogoLoaded(true)} />
                  </div>
                ) : (
                  <h1 className="text-white tracking-wide text-center text-3xl sm:text-4xl font-bold drop-shadow-sm">{displayShopName}</h1>
                )}
              </div>
            ) : headerDesign === 'design6' ? (
              <div className="flex items-center justify-between w-full max-w-sm mx-auto gap-3 pt-2">
                <div className={`flex-shrink-0 flex items-center justify-center relative ${isNoBg && logoUrl ? 'w-12 h-12 overflow-hidden rounded-full' : 'rounded-full overflow-hidden bg-white w-12 h-12 shadow-sm p-0.5'}`}>
                  {logoUrl ? (
                    <>
                      {!logoLoaded && <div className="absolute inset-0 bg-gray-200 animate-pulse" />}
                      <img ref={logoRef} src={logoUrl} alt={displayShopName} decoding="async" className={`w-full h-full transition-opacity duration-500 ${logoLoaded ? 'opacity-100' : 'opacity-0'} ${isNoBg ? 'object-contain' : 'object-cover rounded-full'}`} onLoad={() => setLogoLoaded(true)} onError={() => setLogoLoaded(true)} />
                    </>
                  ) : (
                    <div className="w-full h-full bg-gray-200 rounded-full flex items-center justify-center text-gray-500 font-bold text-xl">{displayShopName.charAt(0).toUpperCase()}</div>
                  )}
                </div>
                <h1 className="text-white tracking-wide text-center text-xl sm:text-2xl font-bold drop-shadow-sm flex-1 truncate px-2">{displayShopName}</h1>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-2">
                <div className={`flex-shrink-0 flex items-center justify-center relative ${isNoBg ? 'w-20 h-20 mb-3 overflow-hidden rounded-full' : 'rounded-full overflow-hidden bg-white w-20 h-20 shadow-xl p-0.5 mb-3'}`}>
                   {!logoLoaded && <div className="absolute inset-0 bg-gray-200 animate-pulse" />}
                   <img ref={logoRef} src={logoUrl || PLACEHOLDER_IMAGE} alt={displayShopName} decoding="async" className={`w-full h-full transition-opacity duration-500 ${logoLoaded ? 'opacity-100' : 'opacity-0'} ${isNoBg ? 'object-contain' : 'object-cover rounded-full'}`} onLoad={() => setLogoLoaded(true)} onError={() => setLogoLoaded(true)} />
                </div>
                <h1 className="text-white text-2xl font-bold drop-shadow-sm">{displayShopName}</h1>
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="sticky top-0 z-40 bg-white shadow-sm">
        <div className="max-w-7xl mx-auto px-4 py-3 flex items-center gap-3">
          <div className="shrink-0">
            <SearchBar value={searchQuery} onChange={setSearchQuery} />
          </div>

          <div 
            ref={categoryNavRef}
            className="flex-1 flex gap-2 overflow-x-auto no-scrollbar items-center py-1 scroll-smooth" 
            style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
          >
            {hasPopularProducts && (
              <button 
                  id="tab-hot-sale"
                  onClick={() => {
                    setActiveCategory('Hot Sale');
                    scrollToCategory('Hot Sale');
                  }}
                  className={`px-5 py-2.5 rounded-full text-sm font-bold whitespace-nowrap transition-all duration-200 ease-out active:scale-95 border shrink-0 ${
                    activeCategory === 'Hot Sale' 
                      ? 'text-white shadow-md border-transparent' 
                      : 'bg-orange-50 border-orange-100 text-orange-600 hover:bg-orange-100 hover:border-orange-200'
                  }`}
                  style={activeCategory === 'Hot Sale' ? { backgroundColor: themeColor } : {}}
                >
                  🔥 {lang === 'kh' ? 'ពេញនិយម' : lang === 'zh' && multiLanguageEnabled ? '热卖' : 'Hot Sale'}
              </button>
            )}

            {categories.map((cat) => (
              <button 
                key={cat.id}
                id={`tab-${cat.id}`}
                onClick={() => {
                  setActiveCategory(cat.name);
                  scrollToCategory(cat.name);
                }}
                className={`px-5 py-2.5 rounded-full text-sm font-bold whitespace-nowrap transition-all duration-200 ease-out active:scale-95 shrink-0 border ${
                  activeCategory === cat.name 
                    ? 'text-white shadow-md border-transparent' 
                    : 'bg-gray-50 border-gray-100 text-gray-500 hover:bg-gray-100 hover:border-gray-200'
                }`}
                style={activeCategory === cat.name ? { backgroundColor: themeColor } : {}}
              >
                {getCategoryName(cat)}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto w-full mt-6">
        {!searchQuery && banners && banners.length > 0 && (
          <div className="w-full relative aspect-[21/9] sm:aspect-[4/1] mb-10 rounded-2xl overflow-hidden shadow-sm bg-gray-50 border border-gray-100"
            onTouchStart={(e) => setTouchStart(e.targetTouches[0].clientX)}
            onTouchMove={(e) => setTouchEnd(e.targetTouches[0].clientX)}
            onTouchEnd={() => {
              if (!touchStart || !touchEnd) return;
              if (touchStart - touchEnd > 50) setCurrentBanner((prev) => (prev + 1) % banners.length);
              if (touchStart - touchEnd < -50) setCurrentBanner((prev) => (prev === 0 ? banners.length - 1 : prev - 1));
              setTouchStart(0);
              setTouchEnd(0);
            }}
          >
            {banners.map((b, i) => (
              <BannerImage key={b.id} b={b} i={i} currentBanner={currentBanner} />
            ))}
            {banners.length > 1 && (
              <div className="absolute bottom-2 left-0 right-0 flex justify-center gap-1.5 z-30 pb-1">
                {banners.map((_, i) => (
                  <button key={i} onClick={() => setCurrentBanner(i)} className={`h-1.5 rounded-full transition-all duration-200 ${i === currentBanner ? 'bg-[var(--brand-color)] w-5' : 'bg-gray-300/80 w-1.5'}`} />
                ))}
              </div>
            )}
          </div>
        )}

        <div className="space-y-12">
          {searchQuery ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
              {getProductsBySearch(initialProducts).map((item) => (
                <FoodCard 
                  key={item.id} 
                  item={item as any} 
                  themeColor={themeColor} 
                  featCampaign={featCampaign} 
                  sortByPriceDesc={shopSettings?.sortByPriceDesc}
                  onClick={item.isSoldOut ? undefined : () => handleOpenItem(item)} 
                />
              ))}
            </div>
          ) : (
            <>
              {hasPopularProducts && (
                <section key="hot-sale" ref={el => { sectionRefs.current['Hot Sale'] = el }} className="scroll-mt-32">
                  <h2 className="font-extrabold text-xl text-gray-900 mb-6 flex items-center gap-2">
                    🔥 {lang === 'kh' ? 'ពេញនិយម' : lang === 'zh' && multiLanguageEnabled ? '热卖' : 'Hot Sale'}
                    <div className="h-1 flex-1 bg-gray-50 rounded-full ml-2" />
                  </h2>
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
                    {initialProducts.filter(p => p.isPopular).map((item) => (
                      <FoodCard 
                        key={item.id} 
                        item={item as any} 
                        themeColor={themeColor} 
                        featCampaign={featCampaign} 
                        sortByPriceDesc={shopSettings?.sortByPriceDesc}
                        onClick={item.isSoldOut ? undefined : () => handleOpenItem(item)} 
                      />
                    ))}
                  </div>
                </section>
              )}
              {categories.map((cat) => {
                const catProducts = initialProducts.filter(p => getProductCategoryString(p) === cat.name);
                if (catProducts.length === 0) return null;

                return (
                  <section 
                    key={cat.id} 
                    ref={el => { sectionRefs.current[cat.name] = el }}
                    className="scroll-mt-32"
                  >
                    <h2 className="font-extrabold text-xl text-gray-900 mb-6 flex items-center gap-2">
                      {getCategoryName(cat)}
                      <div className="h-1 flex-1 bg-gray-50 rounded-full ml-2" />
                    </h2>
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
                      {catProducts.map((item) => (
                        <FoodCard 
                          key={item.id} 
                          item={item as any} 
                          themeColor={themeColor} 
                          featCampaign={featCampaign} 
                          sortByPriceDesc={shopSettings?.sortByPriceDesc}
                          onClick={item.isSoldOut ? undefined : () => handleOpenItem(item)} 
                        />
                      ))}
                    </div>
                  </section>
                );
              })}
            </>
          )}
        </div>
      </div>

      {gateOrdering && suggested && !selectedItem && (
        <div className="fixed inset-0 z-[95] flex items-end justify-center bg-black/40 animate-in fade-in duration-200" onClick={() => setSuggested(null)}>
          <div role="dialog" aria-modal="true" aria-label="Goes well with" className="bg-white w-full max-w-md rounded-t-[28px] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl animate-in slide-in-from-bottom duration-300" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 text-sm font-bold text-emerald-600 truncate"><CheckCircle size={16} className="shrink-0" /> Added {suggested.forName}</p>
                <h3 className="text-lg font-extrabold text-gray-900 mt-0.5">Goes well with</h3>
              </div>
              <button type="button" onClick={() => setSuggested(null)} className="p-2 -mr-2 rounded-full text-gray-400 hover:bg-gray-100" aria-label="Close"><X size={20} /></button>
            </div>
            <div className="mt-4 -mx-5 px-5 flex gap-3 overflow-x-auto no-scrollbar pb-1" style={{ scrollbarWidth: 'none' }}>
              {suggested.ids.map((id) => {
                const p = productById.get(id);
                if (!p) return null;
                const done = suggested.added.includes(id);
                return (
                  <div key={id} className="w-32 shrink-0">
                    <button type="button" onClick={() => handleOpenItem(p, true)} className="block w-32 h-32 rounded-2xl overflow-hidden bg-gray-100" aria-label={localName(p)}>
                      <img src={getValidImage(p.image)} alt="" loading="lazy" decoding="async" className="w-full h-full object-cover" />
                    </button>
                    <p className="mt-1.5 text-sm font-bold text-gray-900 leading-tight line-clamp-2 min-h-[2.5em]">{localName(p)}</p>
                    <div className="mt-1 flex items-center justify-between gap-1">
                      <span className="text-sm font-extrabold truncate" style={{ color: themeColor }}>{hasSizes(p) ? 'from ' : ''}${unitPriceOf(p).toFixed(2)}</span>
                      <button
                        type="button" onClick={() => quickAdd(p)} disabled={done} aria-label={done ? `${p.name} added` : `Add ${p.name}`}
                        className={`w-9 h-9 shrink-0 rounded-full text-white flex items-center justify-center shadow-sm active:scale-95 transition-transform ${done ? 'bg-emerald-500' : ''}`}
                        style={done ? undefined : { backgroundColor: themeColor }}
                      >
                        {done ? <Check size={18} /> : <Plus size={18} />}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
            <button type="button" onClick={() => setSuggested(null)} className="mt-4 w-full py-3.5 rounded-2xl bg-gray-100 text-gray-800 font-bold active:scale-[0.98] transition-transform">
              {suggested.added.length ? 'Done' : 'No, thanks'}
            </button>
          </div>
        </div>
      )}

      {selectedItem && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-200" onClick={() => setSelectedItem(null)}>
          <div className="bg-white rounded-[32px] overflow-hidden w-full max-w-sm shadow-2xl relative flex flex-col max-h-[90vh]" onClick={e => e.stopPropagation()}>
            <button onClick={() => setSelectedItem(null)} className="absolute top-4 right-4 bg-black/40 text-white p-2 rounded-full z-10 hover:bg-black/60 transition-transform duration-200 active:scale-95"><X size={20} /></button>
            <div className="w-full aspect-[4/3] bg-gray-100 relative shrink-0 overflow-hidden">
              {!selectedImgLoaded && <div className="absolute inset-0 bg-gray-200 animate-pulse" />}
              <img 
                ref={selectedImgRef}
                src={getValidImage(selectedItem.image)} 
                alt={selectedItem.name} 
                loading="lazy"
                decoding="async"
                className={`w-full h-full object-cover transition-opacity duration-500 ${selectedImgLoaded ? 'opacity-100' : 'opacity-0'}`} 
                onLoad={() => setSelectedImgLoaded(true)}
                onError={() => setSelectedImgLoaded(true)}
              />
            </div>
            
            <div className="p-6 overflow-y-auto no-scrollbar flex flex-col">
              <h2 className="text-2xl font-bold text-gray-900 mb-2 leading-tight">
                {lang === 'kh' ? (selectedItem.name_kh || selectedItem.name) : (lang === 'zh' && multiLanguageEnabled) ? (selectedItem.name_zh || selectedItem.name) : selectedItem.name}
              </h2>
              <div className="flex items-center gap-3 text-gray-500 text-sm mb-6">
                <span>{selectedItem.time}</span>
                <div className="flex items-center gap-1"><Star size={14} className="text-yellow-400 fill-yellow-400" /><span>{selectedItem.rating}</span></div>
              </div>

              {hasVariants && (
                <div className="mb-6">
                  <label className="block text-xs font-bold text-gray-400 uppercase tracking-widest mb-3">Select Size</label>
                  <div className="flex flex-wrap gap-2.5">
                    {selectedItem.variants!.map((v, idx) => (
                      <button
                        key={idx}
                        onClick={() => setSelectedVariantIndex(idx)}
                        className={`px-5 py-2.5 rounded-xl text-sm font-bold transition-all duration-200 ease-out active:scale-95 border-2 ${
                          selectedVariantIndex === idx 
                            ? 'border-gray-900 text-white shadow-md' 
                            : 'border-gray-100 bg-white text-gray-600 hover:border-gray-300 hover:bg-gray-50'
                        }`}
                        style={selectedVariantIndex === idx ? { borderColor: themeColor, backgroundColor: themeColor } : {}}
                      >
                        {v.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="mt-auto pt-6 border-t border-gray-100">
                <div className="flex items-end justify-between">
                  <div>
                    <span className="block text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1">Total Price</span>
                    {selectedEffDiscount > 0 ? (
                      <div className="flex items-baseline gap-2 flex-wrap">
                        <span className="font-extrabold text-3xl transition-all duration-200" style={{ color: themeColor }}>${activeDiscPrice.toFixed(2)}</span>
                        <span className="font-semibold text-sm text-gray-400 line-through">${activeBasePrice.toFixed(2)}</span>
                      </div>
                    ) : (
                      <span className="font-extrabold text-3xl transition-all duration-200" style={{ color: themeColor }}>${activeBasePrice.toFixed(2)}</span>
                    )}
                  </div>
                </div>

                {gateOrdering && (
                  selectedItem.isSoldOut ? (
                    <p className="mt-5 text-center text-sm font-bold text-red-600 bg-red-50 rounded-2xl py-3">Sold out</p>
                  ) : (
                    <div className="mt-5 flex items-center gap-3">
                      <div className="flex items-center gap-2 bg-gray-100 rounded-full p-1">
                        <button type="button" onClick={() => setAddQty((q) => Math.max(1, q - 1))} className="w-10 h-10 rounded-full bg-white flex items-center justify-center shadow-sm active:scale-95" aria-label="Less"><Minus size={16} /></button>
                        <span className="w-6 text-center font-bold text-lg">{addQty}</span>
                        <button type="button" onClick={() => setAddQty((q) => Math.min(20, q + 1))} className="w-10 h-10 rounded-full bg-white flex items-center justify-center shadow-sm active:scale-95" aria-label="More"><Plus size={16} /></button>
                      </div>
                      <button type="button" onClick={addSelectedToOrder} className="flex-1 py-3.5 rounded-2xl text-white font-extrabold shadow-lg active:scale-[0.98] transition-transform" style={{ backgroundColor: themeColor }}>
                        Add · ${(activeDiscPrice * addQty).toFixed(2)}
                      </button>
                    </div>
                  )
                )}
              </div>

            </div>
          </div>
        </div>
      )}

      {isStaffCallActive && tableContext?.isValid && (
        <div className={`fixed ${gateOrdering ? 'bottom-28' : 'bottom-6'} left-4 sm:left-6 z-50 flex flex-col items-start gap-2`}>
          {callState === 'CONFIRM' && (
             <div className="bg-white p-4 rounded-2xl shadow-2xl border border-gray-200 w-64 animate-in slide-in-from-bottom-2 origin-bottom-left">
               <p className="font-extrabold text-gray-900 mb-1">Call Staff?</p>
               <p className="text-xs text-gray-500 mb-4">Request assistance at <strong className="text-gray-700">Table {tableContext.tableLabel}</strong></p>
               <div className="flex gap-2">
                 <button onClick={handleFloatingCallStaff} className="flex-1 bg-black text-white text-xs font-bold py-2.5 rounded-xl hover:bg-gray-800 active:scale-95 transition-transform duration-200">Yes</button>
                 <button onClick={() => setCallState('IDLE')} className="flex-1 bg-gray-100 text-gray-700 text-xs font-bold py-2.5 rounded-xl hover:bg-gray-200 active:scale-95 transition-transform duration-200">Cancel</button>
               </div>
             </div>
          )}

          {callState === 'ERROR' && (
             <div className="bg-red-50 p-3.5 rounded-2xl shadow-xl border border-red-100 w-64 animate-in slide-in-from-bottom-2 origin-bottom-left flex items-start gap-3">
               <X size={18} className="text-red-500 shrink-0 mt-0.5" />
               <div className="flex-1">
                 <p className="font-bold text-red-800 text-xs">Could not call staff</p>
                 <p className="text-[10px] text-red-600 mt-0.5 leading-snug">{callError}</p>
               </div>
               <button onClick={() => setCallState('IDLE')} className="text-red-400 hover:text-red-600 p-1 shrink-0 active:scale-95 transition-transform"><X size={14}/></button>
             </div>
          )}

          {callState === 'SUCCESS' && (
             <div className="bg-green-50 p-3.5 rounded-2xl shadow-xl border border-green-100 animate-in slide-in-from-bottom-2 origin-bottom-left flex items-center gap-2.5 pr-6">
               <CheckCircle size={18} className="text-green-600" />
               <div>
                 <p className="font-bold text-green-800 text-sm">Staff Notified!</p>
               </div>
             </div>
          )}

          {callState === 'IDLE' && (
            <button 
              onClick={() => setCallState('CONFIRM')}
              className="w-14 h-14 bg-white text-gray-800 rounded-full shadow-2xl flex items-center justify-center border border-gray-100 hover:bg-gray-50 transition-all duration-200 active:scale-90 group relative"
            >
              <Bell size={24} className="text-gray-700 group-hover:text-black transition-colors" />
              <div className="absolute top-3.5 right-4 w-2 h-2 rounded-full border border-white" style={{ backgroundColor: themeColor }}></div>
            </button>
          )}

          {callState === 'LOADING' && (
            <div className="w-14 h-14 bg-white rounded-full shadow-2xl flex items-center justify-center border border-gray-100">
              <Loader2 size={24} className="animate-spin text-gray-400" />
            </div>
          )}
        </div>
      )}

      {gateOrdering ? <GateOrderPanel slug={gateOrdering.slug} tableId={gateOrdering.tableId || null} tableLabel={gateOrdering.tableLabel || null} cart={gateCart} themeColor={themeColor} deals={gateDeals} /> : <CartFloat themeColor={themeColor} />}
    </main>
  );
}