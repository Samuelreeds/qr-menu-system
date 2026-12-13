"use client";
// Admin "Tables" tab: the live Table List and Gate Orders (any staff member).
// Creating tables and the QR codes are in the "QR Codes" tab (TableManager).
// Tapping a table shows its orders; "Take payment" opens the same Settle Payment screen as
// Order History, and "Print bill" uses the shop's print server or, without one, the browser.
import React from "react";
import TableBoardView, { type BoardPay, type BoardPrint } from "./tables/TableBoardView";
import { billOrder } from "./tables/bill";
import OrderHistoryCard from "@/features/pos/OrderHistoryCard";
import { generateReceiptText } from "@/components/shared/PosReceipt";
import { getTableBoard, tableBoardAction } from "@/lib/table-actions";

const loadBoard = async () => {
  const r = await getTableBoard();
  return r.success ? { board: r.board } : { error: r.message };
};
const actOnBoard = async (a: Parameters<typeof tableBoardAction>[0]) => {
  const r = await tableBoardAction(a);
  return r.success ? { board: r.board } : { error: r.message };
};

export default function TablesLivePanel({ canManage, onManage, shopName, printerUrl, qrImage, printMode, onBrowserPrint }: {
  canManage: boolean; onManage: () => void;
  shopName: string; printerUrl?: string | null; qrImage?: string | null; printMode?: string;
  /** Prints a receipt with the browser (the dashboard's 80 mm print area). */
  onBrowserPrint: (order: unknown) => void;
}) {
  const renderPayment: BoardPay = (order, done) => (
    <OrderHistoryCard
      key={order.id} order={order} payOnly onPayDone={done}
      shopName={shopName} printerUrl={printerUrl || undefined} qrImage={qrImage} printMode={printMode}
    />
  );
  const printBill: BoardPrint = async (orders) => {
    const bill = billOrder(orders);
    if (!printerUrl) { onBrowserPrint(bill); return null; }
    try {
      const res = await fetch(`${printerUrl}/print`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: generateReceiptText(bill, shopName, false) }),
      });
      return res.ok ? null : "The printer did not accept the bill.";
    } catch {
      return "Could not reach the printer.";
    }
  };
  return (
    <div className="w-full max-w-6xl mx-auto">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-gray-900 mb-1 tracking-tight">Tables</h2>
          <p className="text-sm text-gray-500 font-medium">Which tables are free, and the orders coming in from the gate. Tap one for its orders.</p>
        </div>
        {canManage && (
          <button type="button" onClick={onManage} className="text-xs font-bold text-gray-600 hover:text-gray-900 underline underline-offset-4">
            Add tables / QR codes
          </button>
        )}
      </div>
      <TableBoardView
        load={loadBoard}
        act={actOnBoard}
        renderPayment={renderPayment}
        printBill={printBill}
        emptyHint={canManage ? "No tables yet. Add them in QR Codes (Management)." : "No tables yet."}
      />
    </div>
  );
}
