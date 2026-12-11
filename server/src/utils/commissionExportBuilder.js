/**
 * Builds an Excel-compatible SpreadsheetML (.xls) workbook focused strictly on
 * Product Fee / Sales, 5% Platform Commission per product, and Total Commission Collected.
 */

const escapeXml = (val) => {
  if (val === null || val === undefined) return '';
  return String(val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
};

const cellText = (value, style = 'Text', formula = null) => {
  const fAttr = formula ? ` ss:Formula="${escapeXml(formula)}"` : '';
  return `<Cell ss:StyleID="${style}"${fAttr}><Data ss:Type="String">${escapeXml(value)}</Data></Cell>`;
};

const cellNum = (value, style = 'Number', formula = null) => {
  const num = Number(value);
  const safe = Number.isFinite(num) ? Number(num.toFixed(2)) : 0;
  const fAttr = formula ? ` ss:Formula="${escapeXml(formula)}"` : '';
  return `<Cell ss:StyleID="${style}"${fAttr}><Data ss:Type="Number">${safe}</Data></Cell>`;
};

const cellInt = (value, style = 'Integer', formula = null) => {
  const num = Math.round(Number(value) || 0);
  const fAttr = formula ? ` ss:Formula="${escapeXml(formula)}"` : '';
  return `<Cell ss:StyleID="${style}"${fAttr}><Data ss:Type="Number">${num}</Data></Cell>`;
};

const makeRow = (cellsXml, height = null) => {
  const hAttr = height ? ` ss:Height="${height}"` : '';
  return `<Row${hAttr}>${cellsXml.join('')}</Row>`;
};

const buildWorksheet = (name, colWidths, rowsXml) => {
  const safeName = escapeXml(String(name).slice(0, 31).replace(/[\\/?*[\]:]/g, ' '));
  const cols = colWidths.map((w) => `<Column ss:AutoFitWidth="0" ss:Width="${w}"/>`).join('');
  return `
  <Worksheet ss:Name="${safeName}">
    <Table>
      ${cols}
      ${rowsXml.join('\n      ')}
    </Table>
  </Worksheet>`;
};

export const buildCommissionSpreadsheetML = (workbook) => {
  const {
    range = 'THIS_MONTH',
    startDate,
    endDate,
    generatedAt,
    orderSummaries = [],
    orderTotals = {},
    transactions = [],
    transactionTotals = {},
    vendors = [],
    vendorTotals = {},
    products = [],
    productTotals = {},
  } = workbook;

  const periodLabel = `${range} (${startDate ? new Date(startDate).toISOString().slice(0, 10) : ''} to ${endDate ? new Date(endDate).toISOString().slice(0, 10) : ''})`;
  const generatedLabel = generatedAt ? new Date(generatedAt).toISOString() : new Date().toISOString();

  // Sheet 1 (Default Opening Sheet): Product Commission Report — ONLY Product Fee, 5% Commission & Collected Money
  const pCount = products.length;
  const firstProdRow = 12;
  const lastProdRow = firstProdRow + Math.max(0, pCount - 1);

  const summaryBlock = [
    makeRow([cellText('BAAPOO MART — Product Sales & 5% Commission Report', 'Title')], 26),
    makeRow([cellText(`Period: ${periodLabel} | Generated: ${generatedLabel}`, 'Meta')], 18),
    makeRow([]),
    makeRow([
      cellText('Commission Collection Summary', 'Header'),
      cellText('Amount / Count', 'Header'),
      cellText('Details', 'Header'),
    ], 22),
    makeRow([
      cellText('Total Units Sold across Products'),
      cellInt(productTotals.totalUnitsSold || 0, 'Integer', pCount > 0 ? `=SUM(R${firstProdRow}C4:R${lastProdRow}C4)` : null),
      cellText('Total product units sold in active orders'),
    ]),
    makeRow([
      cellText('Total Product Fee / Sales Amount (INR)'),
      cellNum(productTotals.grossSales || 0, 'CurrencyBold', pCount > 0 ? `=SUM(R${firstProdRow}C6:R${lastProdRow}C6)` : null),
      cellText('Total product value (Qty x Product Unit Price)'),
    ]),
    makeRow([
      cellText('Total 5% Commission (INR)'),
      cellNum(productTotals.platformCommission || 0, 'CurrencyBold', pCount > 0 ? `=SUM(R${firstProdRow}C8:R${lastProdRow}C8)` : null),
      cellText('5% platform commission across all sold products'),
    ]),
    makeRow([
      cellText('Paid 5% Commission Collected (INR)'),
      cellNum(productTotals.paidCommission || 0, 'CurrencyBold', pCount > 0 ? `=SUM(R${firstProdRow}C9:R${lastProdRow}C9)` : null),
      cellText('5% commission from confirmed PAID / delivered COD orders'),
    ]),
    makeRow([
      cellText('Pending Payment 5% Commission (INR)'),
      cellNum(productTotals.pendingCommission || 0, 'Currency', pCount > 0 ? `=SUM(R${firstProdRow}C10:R${lastProdRow}C10)` : null),
      cellText('5% commission awaiting customer payment confirmation'),
    ]),
    makeRow([]),
  ];

  const prodHeader = makeRow([
    cellText('Product Name', 'Header'),
    cellText('SKU', 'Header'),
    cellText('Vendor / Seller', 'Header'),
    cellText('Units Sold', 'Header'),
    cellText('Product Fee / Unit Price (INR)', 'Header'),
    cellText('Total Product Amount (INR)', 'Header'),
    cellText('Commission Rate (%)', 'Header'),
    cellText('5% Commission Total (INR)', 'Header'),
    cellText('Paid Commission Collected (INR)', 'Header'),
    cellText('Pending Commission (INR)', 'Header'),
    cellText('Vendor Net 95% (INR)', 'Header'),
  ], 26);

  const prodDataRows = products.map((p) =>
    makeRow([
      cellText(p.productName || 'Product'),
      cellText(p.sku || 'N/A'),
      cellText(p.vendorName || p.sellerName || 'Vendor'),
      cellInt(p.totalUnitsSold ?? p.quantitySold ?? 0),
      cellNum(p.unitPrice || 0, 'Currency'),
      cellNum(p.grossSales || 0, 'CurrencyBold'),
      cellNum(p.commissionRate ?? 5, 'Number'),
      cellNum(p.platformCommission ?? p.commissionAmount ?? 0, 'CurrencyBold', '=ROUND(RC[-2]*(RC[-1]/100),2)'),
      cellNum(p.paidCommission || 0, 'CurrencyBold'),
      cellNum(p.pendingCommission || 0, 'Currency'),
      cellNum(p.vendorProceeds ?? p.vendorNetAmount ?? 0, 'Currency', '=ROUND(RC[-5]-RC[-3],2)'),
    ])
  );

  const prodTotalRow = pCount > 0
    ? makeRow([
        cellText('TOTALS', 'TotalLabel'),
        cellText(`${pCount} products`, 'TotalLabel'),
        cellText('', 'TotalLabel'),
        cellInt(productTotals.totalUnitsSold || 0, 'TotalInt', `=SUM(R[-${pCount}]C:R[-1]C)`),
        cellText('', 'TotalLabel'),
        cellNum(productTotals.grossSales || 0, 'TotalCurrency', `=SUM(R[-${pCount}]C:R[-1]C)`),
        cellText(
          (productTotals.grossSales || 0) > 0
            ? `${(((productTotals.platformCommission || 0) / productTotals.grossSales) * 100).toFixed(2)}%`
            : '0.00%',
          'TotalLabel'
        ),
        cellNum(productTotals.platformCommission || 0, 'TotalCurrency', `=SUM(R[-${pCount}]C:R[-1]C)`),
        cellNum(productTotals.paidCommission || 0, 'TotalCurrency', `=SUM(R[-${pCount}]C:R[-1]C)`),
        cellNum(productTotals.pendingCommission || 0, 'TotalCurrency', `=SUM(R[-${pCount}]C:R[-1]C)`),
        cellNum(productTotals.vendorProceeds || 0, 'TotalCurrency', `=SUM(R[-${pCount}]C:R[-1]C)`),
      ], 24)
    : makeRow([cellText('No product sales recorded for this period.')]);

  const productSheetRows = [
    ...summaryBlock,
    prodHeader,
    ...prodDataRows,
    prodTotalRow,
  ];

  // Sheet 2: Order-Wise Product Sales & Commission
  const txHeader = makeRow([
    cellText('Order #', 'Header'),
    cellText('Order Date', 'Header'),
    cellText('Vendor Name', 'Header'),
    cellText('Product Name', 'Header'),
    cellText('SKU', 'Header'),
    cellText('Qty', 'Header'),
    cellText('Product Fee / Unit Price (INR)', 'Header'),
    cellText('Total Product Amount (INR)', 'Header'),
    cellText('Commission Rate (%)', 'Header'),
    cellText('5% Commission (INR)', 'Header'),
    cellText('Vendor Net 95% (INR)', 'Header'),
    cellText('Payment Status', 'Header'),
    cellText('Delivery Status', 'Header'),
  ], 24);

  const txDataRows = transactions.map((tx) =>
    makeRow([
      cellText(tx.orderNumber || ''),
      cellText(tx.orderDate ? new Date(tx.orderDate).toISOString().slice(0, 10) : ''),
      cellText(tx.vendorName || tx.sellerName || 'Vendor'),
      cellText(tx.productName || ''),
      cellText(tx.sku || 'N/A'),
      cellInt(tx.quantity || 1),
      cellNum(tx.unitPrice || 0, 'Currency'),
      cellNum(tx.eligibleSaleAmount || 0, 'Currency', '=ROUND(RC[-2]*RC[-1],2)'),
      cellNum(tx.commissionRate ?? 5, 'Number'),
      cellNum(tx.platformCommission || 0, 'CurrencyBold', '=ROUND(RC[-2]*(RC[-1]/100),2)'),
      cellNum(tx.vendorShare || 0, 'Currency', '=ROUND(RC[-3]-RC[-1],2)'),
      cellText(tx.paymentStatus || ''),
      cellText(tx.deliveryStatus || ''),
    ])
  );

  const txCount = txDataRows.length;
  const txTotalRow = txCount > 0
    ? makeRow([
        cellText('TOTALS', 'TotalLabel'),
        cellText(`${txCount} line items`, 'TotalLabel'),
        cellText('', 'TotalLabel'),
        cellText('', 'TotalLabel'),
        cellText('', 'TotalLabel'),
        cellInt(transactionTotals.totalUnits || 0, 'TotalInt', `=SUM(R[-${txCount}]C:R[-1]C)`),
        cellText('', 'TotalLabel'),
        cellNum(transactionTotals.totalSaleAmount || 0, 'TotalCurrency', `=SUM(R[-${txCount}]C:R[-1]C)`),
        cellText(
          (transactionTotals.totalSaleAmount || 0) > 0
            ? `${(((transactionTotals.totalPlatformCommission || 0) / transactionTotals.totalSaleAmount) * 100).toFixed(2)}%`
            : '0.00%',
          'TotalLabel'
        ),
        cellNum(transactionTotals.totalPlatformCommission || 0, 'TotalCurrency', `=SUM(R[-${txCount}]C:R[-1]C)`),
        cellNum(transactionTotals.totalVendorShare || 0, 'TotalCurrency', `=SUM(R[-${txCount}]C:R[-1]C)`),
        cellText('', 'TotalLabel'),
        cellText('', 'TotalLabel'),
      ], 22)
    : makeRow([cellText('No order line items recorded in this period/filter.')]);

  const txRows = [
    makeRow([cellText(`Order-Wise Product Sales & 5% Commission — ${periodLabel}`, 'Title')], 24),
    makeRow([cellText('5% Commission and Vendor Net columns automatically recalculate in Excel if prices or quantities change.', 'Meta')], 18),
    txHeader,
    ...txDataRows,
    txTotalRow,
  ];

  // Sheet 3: Vendor Summary
  const vendorHeader = makeRow([
    cellText('Vendor Store Name', 'Header'),
    cellText('Total Orders', 'Header'),
    cellText('Units Sold', 'Header'),
    cellText('Total Product Sales (INR)', 'Header'),
    cellText('5% Commission Total (INR)', 'Header'),
    cellText('Paid Commission Collected (INR)', 'Header'),
    cellText('Pending Commission (INR)', 'Header'),
    cellText('Vendor Net 95% (INR)', 'Header'),
  ], 24);

  const vendorDataRows = vendors.map((v) =>
    makeRow([
      cellText(v.storeName || 'Vendor'),
      cellInt(v.totalOrders || 0),
      cellInt(v.totalUnits || 0),
      cellNum(v.grossSales || 0, 'Currency'),
      cellNum(v.platformCommissionTotal || 0, 'CurrencyBold', '=ROUND(RC[-1]*0.05,2)'),
      cellNum(v.paidCommission || 0, 'CurrencyBold'),
      cellNum(v.pendingCommission || 0, 'Currency'),
      cellNum(v.vendorEarningsTotal || 0, 'Currency', '=ROUND(RC[-4]-RC[-3],2)'),
    ])
  );

  const vCount = vendorDataRows.length;
  const vendorTotalRow = vCount > 0
    ? makeRow([
        cellText('TOTALS', 'TotalLabel'),
        cellInt(vendorTotals.totalOrders || 0, 'TotalInt', `=SUM(R[-${vCount}]C:R[-1]C)`),
        cellInt(vendorTotals.totalUnits || 0, 'TotalInt', `=SUM(R[-${vCount}]C:R[-1]C)`),
        cellNum(vendorTotals.grossSales || 0, 'TotalCurrency', `=SUM(R[-${vCount}]C:R[-1]C)`),
        cellNum(vendorTotals.platformCommissionTotal || 0, 'TotalCurrency', `=SUM(R[-${vCount}]C:R[-1]C)`),
        cellNum(vendorTotals.paidCommission || 0, 'TotalCurrency', `=SUM(R[-${vCount}]C:R[-1]C)`),
        cellNum(vendorTotals.pendingCommission || 0, 'TotalCurrency', `=SUM(R[-${vCount}]C:R[-1]C)`),
        cellNum(vendorTotals.vendorEarningsTotal || 0, 'TotalCurrency', `=SUM(R[-${vCount}]C:R[-1]C)`),
      ], 22)
    : makeRow([cellText('No vendor sales recorded for this period.')]);

  const vendorRows = [
    makeRow([cellText(`Vendor-Wise 5% Commission Summary — ${periodLabel}`, 'Title')], 24),
    vendorHeader,
    ...vendorDataRows,
    vendorTotalRow,
  ];

  // Sheet 4 (Optional Order Two-Stage Commission Breakdown if orderSummaries provided)
  const ordHeader = makeRow([
    cellText('Order ID', 'Header'),
    cellText('Customer Name', 'Header'),
    cellText('Seller Name', 'Header'),
    cellText('Order Date', 'Header'),
    cellText('Total Products', 'Header'),
    cellText('Total Sales (INR)', 'Header'),
    cellText('Platform Fee (%)', 'Header'),
    cellText('Platform Fee (INR)', 'Header'),
    cellText('Remaining After Fee (INR)', 'Header'),
    cellText('Product Comm. (%)', 'Header'),
    cellText('Product Comm. (INR)', 'Header'),
    cellText('Total Super Admin Comm. (INR)', 'Header'),
    cellText('Seller Net Earnings (INR)', 'Header'),
    cellText('Payment Status', 'Header'),
  ], 26);

  const ordDataRows = orderSummaries.map((o) =>
    makeRow([
      cellText(o.orderNumber || ''),
      cellText(o.customerName || 'Customer'),
      cellText(o.sellerName || 'Vendor'),
      cellText(o.orderDate ? new Date(o.orderDate).toISOString().slice(0, 10) : ''),
      cellInt(o.totalProductsCount || 0),
      cellNum(o.totalSalesAmount || 0, 'CurrencyBold'),
      cellNum(o.platformFeeRate ?? 0, 'Number'),
      cellNum(o.platformFeeAmount || 0, 'Currency', '=ROUND(RC[-2]*(RC[-1]/100),2)'),
      cellNum(o.remainingAfterPlatformFee || 0, 'Currency', '=ROUND(RC[-3]-RC[-1],2)'),
      cellNum(o.productCommissionRate || 0, 'Number', '=RC[-5]*5'),
      cellNum(o.productCommissionAmount || 0, 'Currency', '=ROUND(RC[-2]*(RC[-1]/100),2)'),
      cellNum(o.totalSuperAdminCommission || 0, 'CurrencyBold', '=ROUND(RC[-4]+RC[-1],2)'),
      cellNum(o.sellerNetEarnings || 0, 'CurrencyBold', '=ROUND(RC[-7]-RC[-1],2)'),
      cellText(o.paymentStatus || ''),
    ])
  );

  const oCount = ordDataRows.length;
  const ordTotalRow = oCount > 0
    ? makeRow([
        cellText('TOTALS', 'TotalLabel'),
        cellText(`${oCount} orders`, 'TotalLabel'),
        cellText('', 'TotalLabel'),
        cellText('', 'TotalLabel'),
        cellInt(orderTotals.totalProductsCount || 0, 'TotalInt', `=SUM(R[-${oCount}]C:R[-1]C)`),
        cellNum(orderTotals.totalSalesAmount || 0, 'TotalCurrency', `=SUM(R[-${oCount}]C:R[-1]C)`),
        cellText('0.00%', 'TotalLabel'),
        cellNum(orderTotals.platformFeeAmount || 0, 'TotalCurrency', `=SUM(R[-${oCount}]C:R[-1]C)`),
        cellNum(orderTotals.remainingAfterPlatformFee || 0, 'TotalCurrency', `=SUM(R[-${oCount}]C:R[-1]C)`),
        cellText('Dynamic', 'TotalLabel'),
        cellNum(orderTotals.productCommissionAmount || 0, 'TotalCurrency', `=SUM(R[-${oCount}]C:R[-1]C)`),
        cellNum(orderTotals.totalSuperAdminCommission || 0, 'TotalCurrency', `=SUM(R[-${oCount}]C:R[-1]C)`),
        cellNum(orderTotals.sellerNetEarnings || 0, 'TotalCurrency', `=SUM(R[-${oCount}]C:R[-1]C)`),
        cellText('', 'TotalLabel'),
      ], 24)
    : makeRow([cellText('No order commission records in this period.')]);

  const ordRows = [
    makeRow([cellText(`Order-Level Product Commission Report — ${periodLabel}`, 'Title')], 24),
    makeRow([cellText('Product-Based Commission: (Total Products x 5%) applied directly on Total Sales | Platform Fee = 0% (Removed).', 'Meta')], 18),
    ordHeader,
    ...ordDataRows,
    ordTotalRow,
  ];

  const worksheets = [
    buildWorksheet('Order Commission Breakdown', [150, 140, 150, 95, 85, 130, 85, 125, 145, 95, 130, 155, 145, 100], ordRows),
    buildWorksheet('Product Commission Report', [230, 115, 160, 80, 145, 145, 100, 145, 155, 140, 140], productSheetRows),
    buildWorksheet('Order Line Items', [160, 95, 150, 220, 110, 55, 140, 145, 95, 135, 135, 105, 105], txRows),
    buildWorksheet('Vendor Summary', [190, 90, 90, 145, 150, 160, 140, 145], vendorRows),
  ].join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
  xmlns:o="urn:schemas-microsoft-com:office:office"
  xmlns:x="urn:schemas-microsoft-com:office:excel"
  xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
  <Styles>
    <Style ss:ID="Default" ss:Name="Normal">
      <Alignment ss:Vertical="Center"/>
      <Font ss:FontName="Calibri" ss:Size="10" ss:Color="#1E293B"/>
    </Style>
    <Style ss:ID="Title">
      <Font ss:FontName="Calibri" ss:Size="13" ss:Bold="1" ss:Color="#0F172A"/>
    </Style>
    <Style ss:ID="Meta">
      <Font ss:FontName="Calibri" ss:Size="9" ss:Italic="1" ss:Color="#64748B"/>
    </Style>
    <Style ss:ID="Header">
      <Alignment ss:Vertical="Center" ss:WrapText="1"/>
      <Font ss:FontName="Calibri" ss:Size="10" ss:Bold="1" ss:Color="#FFFFFF"/>
      <Interior ss:Color="#1E293B" ss:Pattern="Solid"/>
      <Borders>
        <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
      </Borders>
    </Style>
    <Style ss:ID="Text">
      <Alignment ss:Vertical="Center"/>
    </Style>
    <Style ss:ID="Number">
      <Alignment ss:Horizontal="Right" ss:Vertical="Center"/>
      <NumberFormat ss:Format="#,##0.00"/>
    </Style>
    <Style ss:ID="Integer">
      <Alignment ss:Horizontal="Right" ss:Vertical="Center"/>
      <NumberFormat ss:Format="#,##0"/>
    </Style>
    <Style ss:ID="Currency">
      <Alignment ss:Horizontal="Right" ss:Vertical="Center"/>
      <NumberFormat ss:Format="&quot;₹&quot;#,##0.00"/>
    </Style>
    <Style ss:ID="CurrencyBold">
      <Alignment ss:Horizontal="Right" ss:Vertical="Center"/>
      <Font ss:FontName="Calibri" ss:Size="10" ss:Bold="1" ss:Color="#0F172A"/>
      <NumberFormat ss:Format="&quot;₹&quot;#,##0.00"/>
    </Style>
    <Style ss:ID="TotalLabel">
      <Alignment ss:Vertical="Center"/>
      <Font ss:FontName="Calibri" ss:Size="10" ss:Bold="1" ss:Color="#0F172A"/>
      <Interior ss:Color="#F1F5F9" ss:Pattern="Solid"/>
      <Borders>
        <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="2" ss:Color="#334155"/>
        <Border ss:Position="Bottom" ss:LineStyle="Double" ss:Weight="2" ss:Color="#334155"/>
      </Borders>
    </Style>
    <Style ss:ID="TotalInt">
      <Alignment ss:Horizontal="Right" ss:Vertical="Center"/>
      <Font ss:FontName="Calibri" ss:Size="10" ss:Bold="1" ss:Color="#0F172A"/>
      <Interior ss:Color="#F1F5F9" ss:Pattern="Solid"/>
      <NumberFormat ss:Format="#,##0"/>
      <Borders>
        <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="2" ss:Color="#334155"/>
        <Border ss:Position="Bottom" ss:LineStyle="Double" ss:Weight="2" ss:Color="#334155"/>
      </Borders>
    </Style>
    <Style ss:ID="TotalCurrency">
      <Alignment ss:Horizontal="Right" ss:Vertical="Center"/>
      <Font ss:FontName="Calibri" ss:Size="10" ss:Bold="1" ss:Color="#047857"/>
      <Interior ss:Color="#ECFDF5" ss:Pattern="Solid"/>
      <NumberFormat ss:Format="&quot;₹&quot;#,##0.00"/>
      <Borders>
        <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="2" ss:Color="#334155"/>
        <Border ss:Position="Bottom" ss:LineStyle="Double" ss:Weight="2" ss:Color="#334155"/>
      </Borders>
    </Style>
  </Styles>
  ${worksheets}
</Workbook>`;
};
