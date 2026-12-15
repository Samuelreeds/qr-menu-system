// src/components/pos/BillingPanel.tsx
'use client';

import { useState, useEffect } from 'react';
import { ShoppingCart, X, ChevronLeft, ChevronDown, Image as ImageIcon, Loader2, Pencil } from 'lucide-react';
import { useToast } from "@/context/ToastContext";
import { BillingItem, OrderType } from './AdminPosSection';

const TAX_RATE = 0.1;
const EXCHANGE_RATE = 4000;

export default function BillingPanel({ 
  items, onRemove, onQtyChange, orderType, setOrderType, tableNumber, 
  setTableNumber, onProceedToConfirm, isSavingOrder, userEmail, 
  userRole, onCloseMobile, isTableModalOpen, setIsTableModalOpen, qrImage, deals 
}: { 
  items: BillingItem[]; onRemove: (id: string) => void; onQtyChange: (id: string, delta: number) => void; 
  orderType: OrderType; setOrderType: (t: OrderType) => void; tableNumber: string; setTableNumber: (t: string) => void; 
  onProceedToConfirm: (paymentMethod: string, deliveryAgent: string, promoCode: string, discountType: string, discountValue: string, isTaxEnabled: boolean, currency: string, amountReceived: number, changeAmount: number, shouldPrint: boolean) => void; 
  isSavingOrder?: boolean; userEmail?: string; userRole?: string; onCloseMobile?: () => void; 
  isTableModalOpen: boolean; setIsTableModalOpen: (b: boolean) => void; qrImage?: string | null; 
  /** Automatic campaign deals for this cart (preview; the server recomputes them). */
  deals?: { discount: number; applied: { id: string; name: string; amount: number }[] };
}) {
  const [deliveryAgent, setDeliveryAgent] = useState("");
  const [promoCode, setPromoCode] = useState("");
  const [discountValue, setDiscountValue] = useState("");
  const [discountType, setDiscountType] = useState<"percent" | "fixed">("percent");
  const [isTaxEnabled, setIsTaxEnabled] = useState(false);

  // Unified Payment Modal State
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<"cash" | "khqr" | "owed">("cash");
  const [printReceipt, setPrintReceipt] = useState(true);

  // Cash Calculation State
  const [cashReceivedUSD, setCashReceivedUSD] = useState("");
  const [cashReceivedKHR, setCashReceivedKHR] = useState("");

  const { addSuccessToast, addErrorToast } = useToast();

  const defaultCashierName = userEmail ? userEmail.split('@')[0] : 'Unknown';
  const defaultFormattedName = defaultCashierName.charAt(0).toUpperCase() + defaultCashierName.slice(1);
  const [customName, setCustomName] = useState(defaultFormattedName);
  const [isEditingName, setIsEditingName] = useState(false);
  const [tempName, setTempName] = useState("");

  useEffect(() => {
    const storedName = localStorage.getItem('pos_cashier_name');
    if (storedName) setCustomName(storedName);
    if (orderType === 'table' as any) setOrderType('walk-in');
  }, [orderType, setOrderType]);

  const handleNameSave = () => {
    const newName = tempName.trim() || defaultFormattedName;
    setCustomName(newName);
    localStorage.setItem('pos_cashier_name', newName);
    setIsEditingName(false);
  };

  const handleNameKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') handleNameSave();
    else if (e.key === 'Escape') setIsEditingName(false);
  };

  const subtotal = items.reduce((sum, i) => sum + i.price * i.qty, 0);
  // campaign deals come off first; the cashier's discount applies to what is left
  const dealAmount = Math.min(deals?.discount || 0, subtotal);
  const afterDeals = subtotal - dealAmount;
  const discountNum = parseFloat(discountValue) || 0;
  const discountAmount = discountType === "percent" ? (afterDeals * discountNum) / 100 : Math.min(discountNum, afterDeals);
  const afterDiscount = afterDeals - discountAmount;
  const tax = isTaxEnabled ? (afterDiscount * TAX_RATE) : 0;
  const total = Number((afterDiscount + tax).toFixed(2));

  const parsedUSD = parseFloat(cashReceivedUSD) || 0;
  const parsedKHR = parseFloat(cashReceivedKHR) || 0;
  const totalReceivedInUSD = parsedUSD + (parsedKHR / EXCHANGE_RATE);
  const changeDueUSD = Math.max(0, totalReceivedInUSD - total);
  const changeDueKHR = changeDueUSD * EXCHANGE_RATE;
  
  const isPaymentSufficient = Math.round(totalReceivedInUSD * 100) >= Math.round(total * 100);

  const handleOpenPaymentModal = () => {
    if (items.length === 0) return;
    setCashReceivedUSD(""); 
    setCashReceivedKHR("");
    setIsPaymentModalOpen(true);
  };

  const handleConfirmCashPayment = () => {
    if (!isPaymentSufficient) return;
    setIsPaymentModalOpen(false);
    const currency = (parsedUSD === 0 && parsedKHR > 0) ? "KHR" : "USD";
    onProceedToConfirm("CASH", deliveryAgent, promoCode, discountType, discountValue, isTaxEnabled, currency, totalReceivedInUSD, changeDueUSD, printReceipt);
  };

  const handleConfirmKhqrPayment = (currency: "USD" | "KHR") => {
    setIsPaymentModalOpen(false);
    onProceedToConfirm("KHQR", deliveryAgent, promoCode, discountType, discountValue, isTaxEnabled, currency, total, 0, printReceipt);
  };

  const handleConfirmOwedPayment = () => {
    setIsPaymentModalOpen(false);
    onProceedToConfirm("CASH", deliveryAgent, promoCode, discountType, discountValue, isTaxEnabled, "USD", 0, 0, printReceipt);
  };

  return (
    <>
      <style>{`
        input[type="number"]::-webkit-inner-spin-button,
        input[type="number"]::-webkit-outer-spin-button {
          -webkit-appearance: none;
          margin: 0;
        }
      `}</style>

      <div className="p-3 sm:p-4 border-b border-gray-100 shrink-0 bg-white z-20 min-w-0">
        <div className="flex items-center justify-between min-w-0">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            {onCloseMobile && (
              <button onClick={onCloseMobile} className="md:hidden mr-1 p-2 bg-gray-100 hover:bg-gray-200 rounded-full transition-colors active:scale-95 shrink-0">
                <ChevronLeft size={20} className="text-gray-700" />
              </button>
            )}
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-full overflow-hidden bg-gray-100 flex items-center justify-center font-bold text-gray-500 text-xs sm:text-sm shrink-0 cursor-pointer hover:bg-gray-200 transition-colors" onClick={() => { setTempName(customName); setIsEditingName(true); }} title="Edit Name">
              {customName.substring(0, 2).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1 flex flex-col justify-center">
              <p className="text-[9px] sm:text-[10px] text-gray-500 font-black uppercase tracking-wider truncate">{userRole || 'Cashier'}</p>
              {isEditingName ? (
                <input autoFocus type="text" value={tempName} onChange={(e) => setTempName(e.target.value)} onBlur={handleNameSave} onKeyDown={handleNameKeyDown} className="text-xs sm:text-sm font-extrabold text-gray-900 truncate bg-gray-50 border border-gray-200 rounded px-1.5 py-0.5 -ml-1 outline-none focus:ring-1 focus:ring-gray-900 w-full" />
              ) : (
                <div className="text-xs sm:text-sm font-extrabold text-gray-900 truncate cursor-pointer hover:bg-gray-50 hover:text-gray-600 rounded px-1.5 py-0.5 -ml-1.5 transition-colors w-max group/name flex items-center gap-1" onClick={() => { setTempName(customName); setIsEditingName(true); }} title="Click to edit name">
                  <span className="truncate">{customName}</span>
                  <Pencil size={10} className="text-gray-400 opacity-0 group-hover/name:opacity-100 transition-opacity" />
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="px-3 sm:px-4 pt-3 sm:pt-4 pb-2 border-b border-gray-100 bg-white shrink-0 z-10 shadow-sm relative min-w-0">
        <div className="flex bg-gray-50 p-1 rounded-[14px] mb-3 sm:mb-4 border border-gray-100 min-w-0">
          <button onClick={() => setOrderType('walk-in')} className={`flex-1 py-1.5 text-[11px] sm:text-xs font-bold rounded-[10px] transition-all min-w-0 truncate px-1 ${orderType === 'walk-in' ? 'bg-white text-gray-900 shadow-sm border border-gray-200' : 'text-gray-500 hover:text-gray-700'}`}>Walk-in</button>
          <button onClick={() => setOrderType('delivery')} className={`flex-1 py-1.5 text-[11px] sm:text-xs font-bold rounded-[10px] transition-all min-w-0 truncate px-1 ${orderType === 'delivery' ? 'bg-white text-gray-900 shadow-sm border border-gray-200' : 'text-gray-500 hover:text-gray-700'}`}>Delivery</button>
        </div>
        
        {orderType === 'delivery' && (
           <select value={deliveryAgent} onChange={(e) => setDeliveryAgent(e.target.value)} className="w-full px-3 py-2.5 rounded-xl text-xs font-semibold outline-none border border-gray-200 bg-white focus:border-gray-900 transition-all text-gray-900 cursor-pointer mb-2 min-w-0">
             <option value="" className="text-gray-500">— Select Agent —</option>
             {["Grab", "Wownow", "Food Panda", "E-get"].map((agent) => <option key={agent} value={agent}>{agent}</option>)}
           </select>
        )}
      </div>

      <div className="flex-1 overflow-y-auto no-scrollbar [&::-webkit-scrollbar]:hidden p-3 sm:p-4 bg-gray-50/50 min-w-0" style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}>
        <div className="flex items-center justify-between mb-3 sm:mb-4 min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="font-extrabold text-gray-900 text-[10px] sm:text-xs uppercase tracking-widest truncate">Current Order</h3>
            {/* FEATURE 3: Table Information Display */}
            {orderType === 'table' && tableNumber && (
              <span className="bg-blue-100 text-blue-800 text-[10px] font-black px-2 py-0.5 rounded-sm uppercase tracking-wider">
                TABLE: {tableNumber}
              </span>
            )}
          </div>
          <span className="bg-gray-200 text-gray-700 text-xs font-black px-2 py-0.5 rounded-full shrink-0">{items.length}</span>
        </div>
        
        {items.length === 0 ? (
          <div className="text-center py-12 sm:py-20 flex flex-col items-center opacity-70">
            <ShoppingCart size={40} strokeWidth={1} className="text-gray-300 mb-3 sm:mb-4 sm:w-12 sm:h-12" />
            <p className="text-xs sm:text-sm font-bold text-gray-900">Cart is empty</p>
            <p className="text-[10px] sm:text-xs text-gray-500 mt-1 px-4">Tap items on the menu to add them to your order</p>
          </div>
        ) : (
          <div className="space-y-2.5 sm:space-y-3 min-w-0">
            {items.map((item) => (
              <div key={item.id} className="flex items-start gap-2.5 sm:gap-3 p-2.5 sm:p-3 bg-white rounded-[16px] border border-gray-100 shadow-sm relative group min-w-0">
                <button onClick={() => onRemove(item.id)} className="absolute -top-2 -right-2 w-5 h-5 sm:w-6 sm:h-6 bg-white hover:bg-gray-100 text-gray-400 hover:text-red-500 rounded-full flex items-center justify-center opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-all border border-gray-200 shadow-sm z-10">
                  <X size={10} className="sm:w-3 sm:h-3" strokeWidth={3} />
                </button>
                <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-xl overflow-hidden flex-shrink-0 bg-gray-50 border border-gray-100">
                  {item.img ? <img src={item.img} alt="" className="w-full h-full object-cover" /> : <div className="w-full h-full flex items-center justify-center"><ImageIcon size={16} className="text-gray-300" /></div>}
                </div>
                <div className="flex-1 min-w-0 flex flex-col justify-between h-full pt-0.5">
                  <div className="min-w-0">
                    <p className="text-xs sm:text-sm font-extrabold text-gray-900 leading-tight truncate pr-2 sm:pr-4">{item.name}</p>
                    <p className="text-[9px] sm:text-[10px] text-gray-400 font-bold truncate mt-0.5">
                      {[
                        item.customization.size && item.customization.size !== 'Default' ? `Size ${item.customization.size}` : null,
                        ...(item.customization.toppings || []).map(t => t.qty > 0 ? `+${t.qty}x ${t.name}` : null)
                      ].filter(Boolean).join(' • ')}
                    </p>
                  </div>
                  <div className="flex items-center justify-between mt-2 min-w-0">
                    <span className="font-black text-xs sm:text-sm text-gray-900 truncate pr-2">${(item.price * item.qty).toFixed(2)}</span>
                    
                    {/* FEATURE 4: Improved Quantity Controls */}
                    <div className="flex items-center bg-gray-50 border border-gray-200 rounded-lg h-8 sm:h-10 shrink-0">
                      <button 
                        className="w-8 sm:w-10 h-full flex items-center justify-center text-gray-600 hover:text-gray-900 hover:bg-gray-200 font-medium active:bg-gray-300 rounded-l-lg transition-colors text-lg" 
                        onClick={() => onQtyChange(item.id, -1)}
                      >−</button>
                      
                      <input 
                        type="number" 
                        className="w-8 sm:w-10 text-center text-xs sm:text-sm font-bold text-gray-900 bg-white border-x border-gray-200 h-full flex items-center justify-center outline-none focus:ring-2 focus:ring-gray-900 m-0 p-0"
                        style={{ MozAppearance: 'textfield' }}
                        value={item.qty}
                        onFocus={(e) => e.target.select()}
                        onChange={(e) => {
                          if (e.target.value === '') return;
                          const val = parseInt(e.target.value, 10);
                          if (!isNaN(val) && val >= 0) {
                            // Automatically calculate the delta relative to current quantity to feed into the existing cart state
                            onQtyChange(item.id, val - item.qty);
                          }
                        }}
                      />

                      <button 
                        className="w-8 sm:w-10 h-full flex items-center justify-center text-gray-600 hover:text-gray-900 hover:bg-gray-200 font-medium active:bg-gray-300 rounded-r-lg transition-colors text-lg" 
                        onClick={() => onQtyChange(item.id, 1)}
                      >+</button>
                    </div>

                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="border-t border-gray-100 bg-white shrink-0 z-20 min-w-0">
        <div className="px-3 sm:px-4 py-2 sm:py-3 bg-gray-50/80 border-b border-gray-100 flex items-center gap-2 min-w-0">
           <span className="text-[10px] sm:text-xs font-bold text-gray-500 uppercase tracking-wider shrink-0">Discount:</span>
           <div className="flex bg-white rounded-lg border border-gray-200 overflow-hidden shrink-0 shadow-sm">
              <button onClick={() => setDiscountType('percent')} className={`px-2.5 py-1.5 text-xs font-black transition-colors ${discountType === 'percent' ? 'bg-gray-900 text-white' : 'text-gray-500 hover:bg-gray-50'}`}>%</button>
              <button onClick={() => setDiscountType('fixed')} className={`px-2.5 py-1.5 text-xs font-black transition-colors ${discountType === 'fixed' ? 'bg-gray-900 text-white' : 'text-gray-500 hover:bg-gray-50'}`}>$</button>
           </div>
           <input type="number" min="0" step={discountType === 'percent' ? "1" : "0.01"} placeholder={discountType === 'percent' ? "e.g. 10" : "e.g. 2.50"} value={discountValue} onChange={(e) => setDiscountValue(e.target.value)} className="flex-1 px-3 py-1.5 text-xs sm:text-sm font-black border border-gray-200 rounded-lg outline-none focus:border-gray-900 shadow-sm min-w-0" />
        </div>

        <div className="p-3 sm:p-4 space-y-2 sm:space-y-3 border-b border-gray-100 min-w-0">
          <div className="flex justify-between text-[11px] sm:text-xs min-w-0"><span className="text-gray-500 font-bold truncate pr-2">Subtotal</span><span className="font-black text-gray-900 shrink-0">${subtotal.toFixed(2)}</span></div>
          {dealAmount > 0 && deals!.applied.map((d) => <div key={d.id} className="flex justify-between text-[11px] sm:text-xs min-w-0"><span className="text-emerald-600 font-bold truncate pr-2">Deal: {d.name}</span><span className="font-black text-emerald-600 shrink-0">-${d.amount.toFixed(2)}</span></div>)}
          {discountAmount > 0 && <div className="flex justify-between text-[11px] sm:text-xs min-w-0"><span className="text-red-500 font-bold truncate pr-2">Discount ({discountType === 'percent' ? `${discountValue}%` : `$${discountValue}`})</span><span className="font-black text-red-600 shrink-0">-${discountAmount.toFixed(2)}</span></div>}
          
          <div className="flex justify-between items-center text-[11px] sm:text-xs min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-gray-500 font-bold truncate">Tax (10%)</span>
              <label className="relative inline-flex items-center cursor-pointer shrink-0">
                <input type="checkbox" checked={isTaxEnabled} onChange={(e) => setIsTaxEnabled(e.target.checked)} className="sr-only peer" />
                <div className="w-6 h-3 sm:w-7 sm:h-4 bg-gray-300 rounded-full peer peer-checked:bg-[#111827] after:content-[''] after:absolute after:top-[1px] sm:after:top-[2px] after:left-[1px] sm:after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-2.5 after:w-2.5 sm:after:h-3 sm:after:w-3 after:transition-all peer-checked:after:translate-x-full peer-checked:after:border-white"></div>
              </label>
            </div>
            <span className={`font-black shrink-0 pl-2 ${isTaxEnabled ? 'text-gray-900' : 'text-gray-300 line-through'}`}>${(afterDiscount * TAX_RATE).toFixed(2)}</span>
          </div>

          <div className="flex justify-between pt-2 border-t border-gray-100 mt-2 items-end min-w-0">
            <span className="font-black text-gray-900 text-xs sm:text-sm truncate pr-2 mb-0.5">Total Amount</span>
            <div className="flex flex-col items-end">
              <span className="font-black text-gray-900 text-xl sm:text-2xl leading-none shrink-0">${total.toFixed(2)}</span>
              <span className="font-bold text-gray-500 text-[10px] sm:text-xs mt-1">{(total * EXCHANGE_RATE).toLocaleString()} ៛</span>
            </div>
          </div>
        </div>
        
        <div className="p-3 sm:p-4 pt-3 sm:pt-4 bg-gray-50/50 min-w-0">
          <button className={`w-full py-4 rounded-[14px] font-bold text-[15px] transition-all flex items-center justify-center gap-2 min-w-0 px-2 ${items.length > 0 && !isSavingOrder ? 'bg-[#111827] text-white shadow-lg hover:bg-black active:scale-[0.98]' : 'bg-gray-100 text-gray-400 cursor-not-allowed'}`} onClick={handleOpenPaymentModal} disabled={items.length === 0 || isSavingOrder}>
            {isSavingOrder && <Loader2 className="animate-spin shrink-0" size={18} />}
            <span className="truncate">{items.length > 0 && !isSavingOrder ? `Proceed to Payment — $${total.toFixed(2)}` : isSavingOrder ? "Processing..." : "Select items to begin"}</span>
          </button>
        </div>
      </div>

      {/* UNIFIED PAYMENT MODAL */}
      {isPaymentModalOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4 animate-in fade-in duration-200">
          <div className="bg-white w-full max-w-sm rounded-[32px] shadow-2xl overflow-hidden p-6 md:p-8 animate-in zoom-in-95 duration-200 flex flex-col">
            
            <div className="flex justify-between items-center mb-5">
              <h3 className="font-extrabold text-gray-900 text-xl">Payment</h3>
              <button onClick={() => setIsPaymentModalOpen(false)} className="text-gray-400 hover:bg-gray-100 p-2 rounded-full transition-colors active:scale-95"><X size={20} /></button>
            </div>

            {/* TAB NAVIGATION */}
            <div className="flex bg-gray-100 p-1 rounded-xl mb-6">
              <button onClick={() => setActiveTab("cash")} className={`flex-1 py-2 text-xs font-bold rounded-lg transition-all ${activeTab === 'cash' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>Cash</button>
              <button onClick={() => setActiveTab("khqr")} className={`flex-1 py-2 text-xs font-bold rounded-lg transition-all ${activeTab === 'khqr' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>KHQR</button>
              <button onClick={() => setActiveTab("owed")} className={`flex-1 py-2 text-xs font-bold rounded-lg transition-all ${activeTab === 'owed' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>Owed</button>
            </div>

            {/* COMMON HEADER (Total Due) */}
            <div className="mb-6 text-center py-4 bg-gray-50 rounded-2xl border border-gray-100">
              <p className="text-xs text-gray-500 font-bold uppercase tracking-wider mb-1">Total Due</p>
              <div className="flex flex-col items-center justify-center gap-0.5">
                <p className="text-4xl font-black text-gray-900">${total.toFixed(2)}</p>
                <p className="text-sm font-bold text-gray-500">{(total * EXCHANGE_RATE).toLocaleString()} ៛</p>
              </div>
            </div>

            {/* TAB CONTENT: CASH */}
            {activeTab === 'cash' && (
              <div className="space-y-4 mb-6">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-2 block pl-1">USD Received</label>
                    <div className="relative mb-2">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 font-bold text-base">$</span>
                      <input type="number" step="0.01" min="0" value={cashReceivedUSD} onChange={e => setCashReceivedUSD(e.target.value)} className="w-full pl-7 pr-2 py-3 bg-white border-2 border-gray-200 rounded-xl font-black text-base outline-none focus:border-gray-900 transition-colors shadow-sm" placeholder="0.00" />
                    </div>
                    <button onClick={() => { setCashReceivedUSD(total.toFixed(2)); setCashReceivedKHR(""); }} className="w-full text-[11px] font-bold bg-gray-100 text-gray-700 py-2 rounded-lg hover:bg-gray-200 transition-colors active:scale-95">Exact $</button>
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-2 block pl-1">KHR Received</label>
                    <div className="relative mb-2">
                      <span className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 font-bold text-base">៛</span>
                      <input type="number" step="100" min="0" value={cashReceivedKHR} onChange={e => setCashReceivedKHR(e.target.value)} className="w-full pl-3 pr-7 py-3 bg-white border-2 border-gray-200 rounded-xl font-black text-base outline-none focus:border-gray-900 transition-colors shadow-sm" placeholder="0" />
                    </div>
                    <button onClick={() => { setCashReceivedKHR((total * EXCHANGE_RATE).toString()); setCashReceivedUSD(""); }} className="w-full text-[11px] font-bold bg-gray-100 text-gray-700 py-2 rounded-lg hover:bg-gray-200 transition-colors active:scale-95">Exact ៛</button>
                  </div>
                </div>
                <div className="pt-2">
                  <label className="text-[11px] font-bold text-gray-500 uppercase tracking-wider mb-2 block pl-1">Change Due</label>
                  <div className="w-full px-4 py-3.5 bg-emerald-50 border-2 border-emerald-100 rounded-xl font-black text-emerald-600 text-lg flex items-center justify-between shadow-sm">
                    <span>${changeDueUSD.toFixed(2)}</span>
                    <span className="text-sm opacity-80">{changeDueKHR.toLocaleString()} ៛</span>
                  </div>
                </div>
                {!isPaymentSufficient && totalReceivedInUSD > 0 && <div className="bg-red-50 border border-red-200 text-red-600 px-3 py-2 rounded-xl text-xs font-bold text-center">Received amount is less than total</div>}
              </div>
            )}

            {/* TAB CONTENT: KHQR */}
            {activeTab === 'khqr' && (
              <div className="bg-white p-4 rounded-3xl border-2 border-gray-100 mb-6 w-full flex justify-center shadow-sm relative overflow-hidden">
                {qrImage ? <img src={qrImage} alt="Shop KHQR Code" className="w-48 h-48 sm:w-56 sm:h-56 object-contain relative z-10" /> : <img src={`https://api.qrserver.com/v1/create-qr-code/?size=500x500&data=${encodeURIComponent(`KHQR_PAYMENT_FOR_${total}`)}`} alt="Default KHQR Code" className="w-48 h-48 sm:w-56 sm:h-56 object-contain relative z-10 mix-blend-multiply opacity-50" />}
              </div>
            )}

            {/* TAB CONTENT: OWED */}
            {activeTab === 'owed' && (
              <div className="mb-6 bg-orange-50 border border-orange-100 p-4 rounded-xl text-center text-orange-800 text-sm font-medium">
                This order will be marked as unpaid ($0.00 received). You can collect payment later in the Order History tab.
              </div>
            )}

            {/* SHARED FOOTER ACTION AREA */}
            <div 
              className={`mb-5 border-2 rounded-2xl p-4 flex items-center justify-between cursor-pointer active:scale-[0.98] transition-all ${printReceipt ? 'bg-gray-900 border-gray-900' : 'bg-gray-50 border-gray-200'}`} 
              onClick={() => setPrintReceipt(!printReceipt)}
            >
              <div className="flex items-center gap-3">
                <span className="text-xl">🖨️</span>
                <span className={`text-[15px] font-extrabold ${printReceipt ? 'text-white' : 'text-gray-500'}`}>Auto-Print Receipt</span>
              </div>
              <div className={`w-12 h-6 rounded-full transition-colors relative ${printReceipt ? 'bg-green-500' : 'bg-gray-300'}`}>
                <div className={`w-5 h-5 bg-white rounded-full absolute top-0.5 transition-transform ${printReceipt ? 'translate-x-6 left-0.5' : 'translate-x-0 left-0.5'}`} />
              </div>
            </div>

            {activeTab === 'cash' && (
               <button onClick={handleConfirmCashPayment} disabled={isSavingOrder || !isPaymentSufficient} className="w-full py-4 bg-gray-900 text-white rounded-2xl font-bold text-[15px] hover:bg-gray-800 disabled:opacity-50 disabled:cursor-not-allowed shadow-md active:scale-[0.98] transition-all flex items-center justify-center gap-2">
                 {isSavingOrder && <Loader2 className="animate-spin" size={18} />}
                 Confirm Payment
               </button>
            )}

            {activeTab === 'khqr' && (
               <div className="w-full flex gap-3">
                 <button onClick={() => handleConfirmKhqrPayment("USD")} disabled={isSavingOrder} className="flex-1 py-4 bg-gray-900 text-white rounded-2xl font-bold text-[14px] hover:bg-gray-800 disabled:opacity-50 shadow-md active:scale-[0.98] transition-all flex flex-col items-center justify-center gap-1">
                   <span>Paid in USD</span><span className="text-[10px] text-gray-300 font-medium">Record as $</span>
                 </button>
                 <button onClick={() => handleConfirmKhqrPayment("KHR")} disabled={isSavingOrder} className="flex-1 py-4 bg-blue-600 text-white rounded-2xl font-bold text-[14px] hover:bg-blue-700 disabled:opacity-50 shadow-md active:scale-[0.98] transition-all flex flex-col items-center justify-center gap-1">
                   <span>Paid in ៛</span><span className="text-[10px] text-blue-200 font-medium">Record as KHR</span>
                 </button>
               </div>
            )}

            {activeTab === 'owed' && (
               <button onClick={handleConfirmOwedPayment} disabled={isSavingOrder} className="w-full py-4 bg-orange-500 text-white rounded-2xl font-bold text-[15px] hover:bg-orange-600 disabled:opacity-50 disabled:cursor-not-allowed shadow-md active:scale-[0.98] transition-all flex items-center justify-center gap-2">
                 {isSavingOrder && <Loader2 className="animate-spin" size={18} />}
                 Mark as Owed
               </button>
            )}

          </div>
        </div>
      )}
    </>
  );
}