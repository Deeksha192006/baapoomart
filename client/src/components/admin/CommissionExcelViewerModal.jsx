import React, { useMemo, useState } from 'react';
import {
  FileSpreadsheet,
  Download,
  X,
  Search,
  Calculator,
  CheckCircle2,
  Loader2,
} from 'lucide-react';

const formatInr = (val) =>
  `₹${Number(val || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const getColLetter = (index) => {
  let n = index;
  let s = '';
  while (n >= 0) {
    s = String.fromCharCode((n % 26) + 65) + s;
    n = Math.floor(n / 26) - 1;
  }
  return s;
};

const SHEET_TABS = [
  { id: 'orders', label: 'Order Two-Stage Commission' },
  { id: 'products', label: 'Product Commission Breakdown' },
  { id: 'transactions', label: 'Order Line Items' },
  { id: 'vendors', label: 'Vendor Summary' },
  { id: 'summary', label: 'Collection Summary' },
];

export const CommissionExcelViewerModal = ({
  open,
  onClose,
  workbook,
  loading,
  onDownloadExcel,
  onDownloadCsv,
  downloadingExcel,
  downloadingCsv,
}) => {
  const [activeSheet, setActiveSheet] = useState(workbook?.orderSummaries?.length ? 'orders' : 'products');
  const [sheetSearch, setSheetSearch] = useState('');
  const [selectedCell, setSelectedCell] = useState({ row: 1, col: 0, value: '', formula: '' });
  const [calcRatePct, setCalcRatePct] = useState(5);

  const sheetData = useMemo(() => {
    if (!workbook) {
      return { headers: [], rows: [], totalRow: null };
    }

    const q = sheetSearch.trim().toLowerCase();
    const filterRows = (rows) =>
      q
        ? rows.filter((r) =>
            r.some((cell) => String(cell.display ?? cell.raw ?? '').toLowerCase().includes(q))
          )
        : rows;

    const txTotals = workbook.transactionTotals || {};
    const vTotals = workbook.vendorTotals || {};
    const pTotals = workbook.productTotals || {};
    const oTotals = workbook.orderTotals || {};

    if (activeSheet === 'orders') {
      const headers = [
        'Order ID',
        'Customer Name',
        'Seller Name',
        'Order Date',
        'Products',
        'Total Sales (INR)',
        'Platform Fee %',
        'Platform Fee (INR)',
        'Remaining After Fee (INR)',
        'Product Comm. %',
        'Product Comm. (INR)',
        'Total Admin Comm. (INR)',
        'Seller Net (INR)',
        'Payment Status',
      ];
      const rows = filterRows(
        (workbook.orderSummaries || []).map((o, idx) => {
          const excelRow = idx + 2;
          return [
            { display: o.orderNumber || '', raw: o.orderNumber || '' },
            { display: o.customerName || 'Guest', raw: o.customerName || '' },
            { display: o.sellerName || 'Vendor', raw: o.sellerName || '' },
            { display: o.orderDate ? new Date(o.orderDate).toLocaleDateString('en-IN') : '', raw: o.orderDate || '' },
            { display: o.totalProductsCount || 0, raw: o.totalProductsCount || 0, align: 'right' },
            { display: formatInr(o.totalSalesAmount), raw: o.totalSalesAmount || 0, align: 'right', bold: true },
            { display: `${o.platformFeeRate ?? 0}%`, raw: o.platformFeeRate ?? 0, align: 'right' },
            { display: formatInr(o.platformFeeAmount), raw: o.platformFeeAmount || 0, align: 'right', formula: `=ROUND(F${excelRow}*(G${excelRow}/100),2)` },
            { display: formatInr(o.remainingAfterPlatformFee), raw: o.remainingAfterPlatformFee || 0, align: 'right', formula: `=ROUND(F${excelRow}-H${excelRow},2)` },
            { display: `${o.productCommissionRate || 0}%`, raw: o.productCommissionRate || 0, align: 'right', bold: true, formula: `=E${excelRow}*5` },
            { display: formatInr(o.productCommissionAmount), raw: o.productCommissionAmount || 0, align: 'right', formula: `=ROUND(I${excelRow}*(J${excelRow}/100),2)` },
            { display: formatInr(o.totalSuperAdminCommission), raw: o.totalSuperAdminCommission || 0, align: 'right', bold: true, highlight: 'rose', formula: `=ROUND(H${excelRow}+K${excelRow},2)` },
            { display: formatInr(o.sellerNetEarnings), raw: o.sellerNetEarnings || 0, align: 'right', bold: true, highlight: 'emerald', formula: `=ROUND(F${excelRow}-L${excelRow},2)` },
            { display: o.paymentStatus || '', raw: o.paymentStatus || '' },
          ];
        })
      );
      const lastRow = rows.length + 1;
      const totalRow = [
        { display: 'TOTALS', bold: true },
        { display: `${rows.length} orders`, bold: true },
        { display: '' },
        { display: '' },
        { display: oTotals.totalProductsCount || 0, align: 'right', bold: true, formula: `=SUM(E2:E${lastRow})` },
        { display: formatInr(oTotals.totalSalesAmount), align: 'right', bold: true, formula: `=SUM(F2:F${lastRow})` },
        { display: sumSale > 0 ? `${((sumComm / sumSale) * 100).toFixed(2)}%` : '0%', align: 'right', bold: true },
        { display: formatInr(oTotals.platformFeeAmount), align: 'right', bold: true, formula: `=SUM(H2:H${lastRow})` },
        { display: formatInr(oTotals.remainingAfterPlatformFee), align: 'right', bold: true, formula: `=SUM(I2:I${lastRow})` },
        { display: 'Dynamic', align: 'right', bold: true },
        { display: formatInr(oTotals.productCommissionAmount), align: 'right', bold: true, formula: `=SUM(K2:K${lastRow})` },
        { display: formatInr(oTotals.totalSuperAdminCommission), align: 'right', bold: true, highlight: 'rose', formula: `=SUM(L2:L${lastRow})` },
        { display: formatInr(oTotals.sellerNetEarnings), align: 'right', bold: true, highlight: 'emerald', formula: `=SUM(M2:M${lastRow})` },
        { display: '' },
      ];
      return { headers, rows, totalRow };
    }

    if (activeSheet === 'summary') {
      const headers = ['Commission & Product Sales Metric', 'Amount / Count', 'Formula / Details'];
      const rows = filterRows([
        [
          { display: 'Total Products Sold (Units)', raw: 'Total Units Sold' },
          { display: pTotals.totalUnitsSold || 0, raw: pTotals.totalUnitsSold || 0, align: 'right', formula: '=SUM(\'Product Commission (5%)\'!D:D)' },
          { display: 'Total units across all non-cancelled products', raw: '' },
        ],
        [
          { display: 'Total Product Fee / Sales Amount (INR)', raw: 'Total Product Fee / Sales', bold: true },
          { display: formatInr(pTotals.grossSales), raw: pTotals.grossSales || 0, align: 'right', bold: true, formula: '=SUM(\'Product Commission (5%)\'!F:F)' },
          { display: 'Total product sales value (Qty x Product Unit Price)', raw: '' },
        ],
        [
          { display: 'Total Product Commission (INR)', raw: 'Total Product Commission', bold: true },
          { display: formatInr(pTotals.platformCommission), raw: pTotals.platformCommission || 0, align: 'right', bold: true, highlight: 'rose', formula: '=SUM(\'Product Commission (5%)\'!H:H)' },
          { display: 'Dynamic product commission across all active sold products', raw: '' },
        ],
        [
          { display: 'Paid 5% Commission Collected (INR)', raw: 'Paid Commission Collected', bold: true },
          { display: formatInr(pTotals.paidCommission), raw: pTotals.paidCommission || 0, align: 'right', bold: true, highlight: 'emerald', formula: '=SUM(\'Product Commission (5%)\'!I:I)' },
          { display: '5% commission collected from confirmed PAID / delivered COD orders', raw: '' },
        ],
        [
          { display: 'Pending Payment 5% Commission (INR)', raw: 'Pending Commission' },
          { display: formatInr(pTotals.pendingCommission), raw: pTotals.pendingCommission || 0, align: 'right', formula: '=SUM(\'Product Commission (5%)\'!J:J)' },
          { display: '5% commission awaiting customer payment confirmation', raw: '' },
        ],
        [
          { display: 'Total Vendor Net Share (INR)', raw: 'Vendor Net Share', bold: true },
          { display: formatInr(pTotals.vendorProceeds), raw: pTotals.vendorProceeds || 0, align: 'right', bold: true, formula: '=B3-B4' },
          { display: 'Net product proceeds payable after commission deduction', raw: '' },
        ],
      ]);
      return { headers, rows, totalRow: null };
    }

    if (activeSheet === 'vendors') {
      const headers = [
        'Vendor Store Name',
        'Orders',
        'Units Sold',
        'Total Product Sales (INR)',
        '5% Commission Total (INR)',
        'Paid Collected (INR)',
        'Pending Comm. (INR)',
        'Vendor Net 95% (INR)',
      ];
      const rows = filterRows(
        (workbook.vendors || []).map((v, idx) => {
          const excelRow = idx + 2;
          return [
            { display: v.storeName || 'Vendor', raw: v.storeName || '' },
            { display: v.totalOrders || 0, raw: v.totalOrders || 0, align: 'right' },
            { display: v.totalUnits || 0, raw: v.totalUnits || 0, align: 'right' },
            { display: formatInr(v.grossSales), raw: v.grossSales || 0, align: 'right', bold: true },
            { display: formatInr(v.platformCommissionTotal), raw: v.platformCommissionTotal || 0, align: 'right', bold: true, highlight: 'rose', formula: `=ROUND(D${excelRow}*5%,2)` },
            { display: formatInr(v.paidCommission), raw: v.paidCommission || 0, align: 'right', bold: true, highlight: 'emerald' },
            { display: formatInr(v.pendingCommission), raw: v.pendingCommission || 0, align: 'right' },
            { display: formatInr(v.vendorEarningsTotal), raw: v.vendorEarningsTotal || 0, align: 'right', bold: true, formula: `=ROUND(D${excelRow}-E${excelRow},2)` },
          ];
        })
      );
      const lastRow = rows.length + 1;
      const totalRow = [
        { display: 'TOTALS', bold: true },
        { display: vTotals.totalOrders || 0, align: 'right', bold: true, formula: `=SUM(B2:B${lastRow})` },
        { display: vTotals.totalUnits || 0, align: 'right', bold: true, formula: `=SUM(C2:C${lastRow})` },
        { display: formatInr(vTotals.grossSales), align: 'right', bold: true, formula: `=SUM(D2:D${lastRow})` },
        { display: formatInr(vTotals.platformCommissionTotal), align: 'right', bold: true, highlight: 'rose', formula: `=SUM(E2:E${lastRow})` },
        { display: formatInr(vTotals.paidCommission), align: 'right', bold: true, highlight: 'emerald', formula: `=SUM(F2:F${lastRow})` },
        { display: formatInr(vTotals.pendingCommission), align: 'right', bold: true, formula: `=SUM(G2:G${lastRow})` },
        { display: formatInr(vTotals.vendorEarningsTotal), align: 'right', bold: true, formula: `=SUM(H2:H${lastRow})` },
      ];
      return { headers, rows, totalRow };
    }

    if (activeSheet === 'transactions') {
      const headers = [
        'Order #',
        'Date',
        'Vendor',
        'Product Name',
        'SKU',
        'Qty',
        'Product Fee / Unit Price (INR)',
        'Product Total Amount (INR)',
        'Rate (%)',
        '5% Commission (INR)',
        'Vendor 95% Net (INR)',
        'Payment Status',
        'Delivery Status',
      ];
      const filteredTxs = (workbook.transactions || []).filter((tx) => {
        if (!q) return true;
        return [
          tx.orderNumber,
          tx.vendorName,
          tx.productName,
          tx.sku,
          tx.paymentStatus,
          tx.deliveryStatus,
        ]
          .join(' ')
          .toLowerCase()
          .includes(q);
      });

      const rows = filteredTxs.map((tx, idx) => {
        const excelRow = idx + 2;
        return [
          { display: tx.orderNumber || '', raw: tx.orderNumber || '' },
          { display: tx.orderDate ? new Date(tx.orderDate).toLocaleDateString('en-IN') : '', raw: tx.orderDate || '' },
          { display: tx.vendorName || 'Vendor', raw: tx.vendorName || '' },
          { display: tx.productName || '', raw: tx.productName || '' },
          { display: tx.sku || 'N/A', raw: tx.sku || '' },
          { display: tx.quantity || 1, raw: tx.quantity || 1, align: 'right' },
          { display: formatInr(tx.unitPrice), raw: tx.unitPrice || 0, align: 'right' },
          { display: formatInr(tx.eligibleSaleAmount), raw: tx.eligibleSaleAmount || 0, align: 'right', bold: true, formula: `=F${excelRow}*G${excelRow}` },
          { display: `${tx.commissionRate ?? 5}%`, raw: tx.commissionRate ?? 5, align: 'right' },
          { display: formatInr(tx.platformCommission), raw: tx.platformCommission || 0, align: 'right', bold: true, highlight: 'rose', formula: `=ROUND(H${excelRow}*(I${excelRow}/100),2)` },
          { display: formatInr(tx.vendorShare), raw: tx.vendorShare || 0, align: 'right', bold: true, highlight: 'emerald', formula: `=ROUND(H${excelRow}-J${excelRow},2)` },
          { display: tx.paymentStatus || '', raw: tx.paymentStatus || '' },
          { display: tx.deliveryStatus || '', raw: tx.deliveryStatus || '' },
        ];
      });

      const sumQty = filteredTxs.reduce((acc, t) => acc + (t.quantity || 1), 0);
      const sumSale = filteredTxs.reduce((acc, t) => acc + (t.eligibleSaleAmount || 0), 0);
      const sumComm = filteredTxs.reduce((acc, t) => acc + (t.platformCommission || 0), 0);
      const sumVendor = filteredTxs.reduce((acc, t) => acc + (t.vendorShare || 0), 0);
      const lastRow = rows.length + 1;

      const totalRow = [
        { display: 'TOTALS', bold: true },
        { display: `${filteredTxs.length} items`, bold: true },
        { display: '' },
        { display: '' },
        { display: '' },
        { display: sumQty, align: 'right', bold: true, formula: `=SUM(F2:F${lastRow})` },
        { display: '' },
        { display: formatInr(sumSale), align: 'right', bold: true, formula: `=SUM(H2:H${lastRow})` },
        { display: sumSale > 0 ? `${((sumComm / sumSale) * 100).toFixed(2)}%` : '0%', align: 'right', bold: true },
        { display: formatInr(sumComm), align: 'right', bold: true, highlight: 'rose', formula: `=SUM(J2:J${lastRow})` },
        { display: formatInr(sumVendor), align: 'right', bold: true, highlight: 'emerald', formula: `=SUM(K2:K${lastRow})` },
        { display: '' },
        { display: '' },
      ];

      return { headers, rows, totalRow };
    }

    // Default Sheet: Product Commission (5%) — Each & every product
    const headers = [
      'Product Name',
      'SKU',
      'Vendor / Seller',
      'Units Sold',
      'Product Fee / Unit Price (INR)',
      'Total Product Amount (INR)',
      'Rate (%)',
      '5% Commission Total (INR)',
      'Paid Collected (INR)',
      'Pending Comm. (INR)',
      'Vendor Net 95% (INR)',
    ];
    const filteredProducts = (workbook.products || []).filter((p) => {
      if (!q) return true;
      return [p.productName, p.sku, p.vendorName, p.sellerName].join(' ').toLowerCase().includes(q);
    });

    const rows = filteredProducts.map((p, idx) => {
      const excelRow = idx + 2;
      const units = p.totalUnitsSold ?? p.quantitySold ?? 0;
      const commTotal = p.platformCommission ?? p.commissionAmount ?? 0;
      const net = p.vendorProceeds ?? p.vendorNetAmount ?? 0;
      return [
        { display: p.productName || 'Product', raw: p.productName || '' },
        { display: p.sku || 'N/A', raw: p.sku || '' },
        { display: p.vendorName || p.sellerName || 'Vendor', raw: p.vendorName || p.sellerName || '' },
        { display: units, raw: units, align: 'right' },
        { display: formatInr(p.unitPrice), raw: p.unitPrice || 0, align: 'right' },
        { display: formatInr(p.grossSales), raw: p.grossSales || 0, align: 'right', bold: true },
        { display: `${p.commissionRate ?? 5}%`, raw: p.commissionRate ?? 5, align: 'right' },
        { display: formatInr(commTotal), raw: commTotal, align: 'right', bold: true, highlight: 'rose', formula: `=ROUND(F${excelRow}*(G${excelRow}/100),2)` },
        { display: formatInr(p.paidCommission || 0), raw: p.paidCommission || 0, align: 'right', bold: true, highlight: 'emerald' },
        { display: formatInr(p.pendingCommission || 0), raw: p.pendingCommission || 0, align: 'right' },
        { display: formatInr(net), raw: net, align: 'right', bold: true, formula: `=ROUND(F${excelRow}-H${excelRow},2)` },
      ];
    });

    const sumUnits = filteredProducts.reduce((acc, p) => acc + (p.totalUnitsSold ?? p.quantitySold ?? 0), 0);
    const sumGross = filteredProducts.reduce((acc, p) => acc + (p.grossSales || 0), 0);
    const sumComm = filteredProducts.reduce((acc, p) => acc + (p.platformCommission ?? p.commissionAmount ?? 0), 0);
    const sumPaidComm = filteredProducts.reduce((acc, p) => acc + (p.paidCommission || 0), 0);
    const sumPendingComm = filteredProducts.reduce((acc, p) => acc + (p.pendingCommission || 0), 0);
    const sumNet = filteredProducts.reduce((acc, p) => acc + (p.vendorProceeds ?? p.vendorNetAmount ?? 0), 0);
    const lastRow = rows.length + 1;

    const totalRow = [
      { display: 'TOTALS', bold: true },
      { display: `${filteredProducts.length} products`, bold: true },
      { display: '' },
      { display: sumUnits, align: 'right', bold: true, formula: `=SUM(D2:D${lastRow})` },
      { display: '' },
      { display: formatInr(sumGross), align: 'right', bold: true, formula: `=SUM(F2:F${lastRow})` },
      { display: sumGross > 0 ? `${((sumComm / sumGross) * 100).toFixed(2)}%` : '0%', align: 'right', bold: true },
      { display: formatInr(sumComm), align: 'right', bold: true, highlight: 'rose', formula: `=SUM(H2:H${lastRow})` },
      { display: formatInr(sumPaidComm), align: 'right', bold: true, highlight: 'emerald', formula: `=SUM(I2:I${lastRow})` },
      { display: formatInr(sumPendingComm), align: 'right', bold: true, formula: `=SUM(J2:J${lastRow})` },
      { display: formatInr(sumNet), align: 'right', bold: true, formula: `=SUM(K2:K${lastRow})` },
    ];

    return { headers, rows, totalRow };
  }, [workbook, activeSheet, sheetSearch]);

  if (!open) return null;

  const grossSaleBase = Number(workbook?.productTotals?.grossSales ?? workbook?.transactionTotals?.totalSaleAmount ?? 0);
  const paidCommissionCollected = Number(workbook?.productTotals?.paidCommission || 0);
  const simulatedCommission = (grossSaleBase * (Number(calcRatePct) || 0)) / 100;
  const simulatedVendorShare = Math.max(0, grossSaleBase - simulatedCommission);

  const tabCount = (tabId) => {
    if (!workbook) return null;
    switch (tabId) {
      case 'orders': return workbook.orderSummaries?.length ?? 0;
      case 'products': return workbook.products?.length ?? 0;
      case 'transactions': return workbook.transactions?.length ?? 0;
      case 'vendors': return workbook.vendors?.length ?? 0;
      case 'summary': return 6;
      default: return null;
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4">
      <div className="bg-white rounded-2xl w-full max-w-[96vw] h-[90vh] flex flex-col shadow-2xl border border-slate-300 overflow-hidden">
        {/* Excel Ribbon Header */}
        <div className="bg-emerald-900 text-white px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-emerald-700/80 border border-emerald-500/40 flex items-center justify-center">
              <FileSpreadsheet className="w-5 h-5 text-emerald-100" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm sm:text-base font-bold tracking-tight">
                  Product Sales & 5% Commission Report — Excel Viewer
                </h2>
                {workbook?.range && (
                  <span className="px-2 py-0.5 rounded-md bg-emerald-800 text-emerald-100 text-[10px] font-semibold uppercase">
                    {workbook.range}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-emerald-200">
                View product fees, 5% commission per product, and total commission collected without downloading.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onDownloadCsv}
              disabled={downloadingCsv || loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-800 hover:bg-emerald-700 text-white text-xs font-semibold border border-emerald-600/50 transition-colors disabled:opacity-60"
            >
              {downloadingCsv ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              Export CSV
            </button>
            <button
              type="button"
              onClick={onDownloadExcel}
              disabled={downloadingExcel || loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white text-emerald-900 hover:bg-emerald-50 text-xs font-bold shadow-xs transition-colors disabled:opacity-60"
            >
              {downloadingExcel ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              Download Excel (.xls)
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg bg-emerald-800/70 hover:bg-emerald-700 text-emerald-100 transition-colors"
              aria-label="Close Excel viewer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Interactive Commission Calculator Strip & Sheet Filter */}
        <div className="bg-slate-50 border-b border-slate-200 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <div className="flex items-center gap-1.5 font-bold text-slate-700">
              <Calculator className="w-4 h-4 text-emerald-600" />
              <span>Calculator:</span>
            </div>
            <div className="px-2.5 py-1 rounded-lg bg-white border border-slate-200">
              <span className="text-slate-500">Product Fee / Sales: </span>
              <strong className="text-slate-900">{formatInr(grossSaleBase)}</strong>
            </div>
            <div className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200">
              <span className="text-emerald-700">Paid Collected (5%): </span>
              <strong className="text-emerald-800">{formatInr(paidCommissionCollected)}</strong>
            </div>
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-slate-200">
              <span className="text-slate-500">Rate %:</span>
              <input
                type="number"
                min="0"
                max="100"
                step="0.5"
                value={calcRatePct}
                onChange={(e) => setCalcRatePct(e.target.value)}
                className="w-14 px-1.5 py-0.5 text-xs font-bold text-center border border-slate-200 rounded bg-slate-50 text-slate-900 outline-none focus:border-emerald-500"
              />
            </div>
            <div className="px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200">
              <span className="text-rose-700">Total Comm. ({calcRatePct || 0}%): </span>
              <strong className="text-rose-800">{formatInr(simulatedCommission)}</strong>
            </div>
            <div className="px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200">
              <span className="text-slate-600">Vendor Net: </span>
              <strong className="text-slate-900">{formatInr(simulatedVendorShare)}</strong>
            </div>
          </div>

          <div className="relative min-w-[220px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={sheetSearch}
              onChange={(e) => setSheetSearch(e.target.value)}
              placeholder="Filter product or order..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-500"
            />
          </div>
        </div>

        {/* Excel Formula Bar (fx) */}
        <div className="bg-white border-b border-slate-200 px-3 py-1.5 flex items-center gap-2 text-xs font-mono">
          <span className="px-2 py-0.5 bg-slate-100 border border-slate-200 rounded text-slate-700 font-bold min-w-[56px] text-center">
            {getColLetter(selectedCell.col)}{selectedCell.row}
          </span>
          <span className="text-slate-400 italic font-serif font-bold px-1">fx</span>
          <div className="flex-1 bg-slate-50 border border-slate-200 rounded px-2.5 py-0.5 text-slate-700 truncate">
            {selectedCell.formula || selectedCell.value || 'Click any cell to inspect formula or exact value'}
          </div>
        </div>

        {/* Spreadsheet Grid Body */}
        <div className="flex-1 overflow-auto bg-slate-100 relative">
          {loading ? (
            <div className="h-full flex flex-col items-center justify-center gap-2 text-slate-500">
              <Loader2 className="w-7 h-7 animate-spin text-emerald-600" />
              <span className="text-xs font-medium">Loading Excel commission sheet...</span>
            </div>
          ) : (
            <table className="w-full border-collapse text-xs bg-white select-text">
              <thead className="sticky top-0 z-10">
                <tr className="bg-slate-200/90 text-slate-600 border-b border-slate-300">
                  <th className="w-10 min-w-[40px] border-r border-slate-300 bg-slate-200 text-center py-1 text-[10px] font-bold">
                    #
                  </th>
                  {sheetData.headers.map((_, cIdx) => (
                    <th
                      key={cIdx}
                      className="border-r border-slate-300 px-2 py-1 text-center text-[10px] font-bold"
                    >
                      {getColLetter(cIdx)}
                    </th>
                  ))}
                </tr>
                <tr className="bg-slate-800 text-white border-b border-slate-700">
                  <th className="border-r border-slate-700 text-center py-2 text-[11px] font-bold bg-slate-800">
                    1
                  </th>
                  {sheetData.headers.map((hdr, cIdx) => (
                    <th
                      key={cIdx}
                      className="border-r border-slate-700 px-3 py-2 text-left font-bold whitespace-nowrap text-[11px]"
                    >
                      {hdr}
                    </th>
                  ))}
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-200">
                {sheetData.rows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={sheetData.headers.length + 1}
                      className="py-16 text-center text-slate-500 text-xs"
                    >
                      No product commission rows found for the current date range / filter.
                    </td>
                  </tr>
                ) : (
                  sheetData.rows.map((row, rIdx) => {
                    const rowNum = rIdx + 2;
                    return (
                      <tr key={rIdx} className="hover:bg-emerald-50/40">
                        <td className="border-r border-slate-200 bg-slate-100 text-slate-500 text-center font-mono text-[11px] py-1.5">
                          {rowNum}
                        </td>
                        {row.map((cell, cIdx) => {
                          const isSelected = selectedCell.row === rowNum && selectedCell.col === cIdx;
                          return (
                            <td
                              key={cIdx}
                              onClick={() =>
                                setSelectedCell({
                                  row: rowNum,
                                  col: cIdx,
                                  value: String(cell.display ?? ''),
                                  formula: cell.formula || String(cell.raw ?? cell.display ?? ''),
                                })
                              }
                              className={`border-r border-slate-200 px-3 py-1.5 whitespace-nowrap cursor-cell ${
                                cell.align === 'right' ? 'text-right font-mono' : 'text-left'
                              } ${cell.bold ? 'font-bold' : ''} ${
                                cell.highlight === 'rose'
                                  ? 'text-rose-700 bg-rose-50/30'
                                  : cell.highlight === 'emerald'
                                  ? 'text-emerald-700 bg-emerald-50/30'
                                  : 'text-slate-700'
                              } ${isSelected ? 'ring-2 ring-inset ring-emerald-600 bg-emerald-50/70' : ''}`}
                            >
                              {cell.display}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })
                )}

                {sheetData.totalRow && (
                  <tr className="bg-emerald-50 border-t-2 border-slate-700 font-bold">
                    <td className="border-r border-slate-300 bg-slate-200 text-slate-700 text-center font-mono text-[11px] py-2">
                      {sheetData.rows.length + 2}
                    </td>
                    {sheetData.totalRow.map((cell, cIdx) => {
                      const rowNum = sheetData.rows.length + 2;
                      return (
                        <td
                          key={cIdx}
                          onClick={() =>
                            setSelectedCell({
                              row: rowNum,
                              col: cIdx,
                              value: String(cell.display ?? ''),
                              formula: cell.formula || String(cell.display ?? ''),
                            })
                          }
                          className={`border-r border-slate-300 px-3 py-2 whitespace-nowrap cursor-cell ${
                            cell.align === 'right' ? 'text-right font-mono' : 'text-left'
                          } ${
                            cell.highlight === 'rose'
                              ? 'text-rose-800'
                              : cell.highlight === 'emerald'
                              ? 'text-emerald-800'
                              : 'text-slate-900'
                          }`}
                        >
                          {cell.display}
                        </td>
                      );
                    })}
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>

        {/* Excel Bottom Sheet Tabs */}
        <div className="bg-slate-200 border-t border-slate-300 px-3 py-2 flex items-center justify-between gap-2 overflow-x-auto">
          <div className="flex items-center gap-1">
            {SHEET_TABS.map((tab) => {
              const active = activeSheet === tab.id;
              const count = tabCount(tab.id);
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setActiveSheet(tab.id);
                    setSheetSearch('');
                  }}
                  className={`px-3 py-1.5 rounded-t-lg text-xs font-semibold transition-all flex items-center gap-1.5 border ${
                    active
                      ? 'bg-white text-emerald-800 border-slate-300 shadow-xs'
                      : 'bg-slate-100 text-slate-600 border-transparent hover:bg-white/70'
                  }`}
                >
                  <span>{tab.label}</span>
                  {count !== null && (
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[10px] ${
                        active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'
                      }`}
                    >
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="hidden md:flex items-center gap-1.5 text-[11px] text-slate-600 shrink-0">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
            <span>5% Commission Per Product Report</span>
          </div>
        </div>
      </div>
    </div>
  );
};
