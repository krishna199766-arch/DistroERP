/**
 * Seeds a demo company so the app is usable right after `npm run db:seed`.
 * Safe to run again: everything is upserted.
 * The admin password comes from SEED_ADMIN_PASSWORD in apps/api/.env.
 */
import 'dotenv/config';
import { PrismaClient, Prisma } from '@prisma/client';
import * as bcrypt from 'bcryptjs';

const prisma = new PrismaClient();
const D = (n: number | string) => new Prisma.Decimal(n);

const MENUS: { key: string; parentKey?: string; label: string; route?: string; shortcut?: string }[] = [
  { key: 'master', label: 'Master' },
  { key: 'master.company', parentKey: 'master', label: 'Company profile', route: '/company' },
  { key: 'master.product', parentKey: 'master', label: 'Product', route: '/masters/products', shortcut: 'Ctrl+D' },
  { key: 'master.customer', parentKey: 'master', label: 'Customer', route: '/masters/customers', shortcut: 'Ctrl+K' },
  { key: 'master.supplier', parentKey: 'master', label: 'Supplier', route: '/masters/suppliers' },
  { key: 'master.manufacturer', parentKey: 'master', label: 'Manufacturer / brand', route: '/masters/manufacturers' },
  { key: 'master.productCategory', parentKey: 'master', label: 'Product category', route: '/masters/productCategories' },
  { key: 'master.tax', parentKey: 'master', label: 'Tax codes (GST)', route: '/masters/taxCodes' },
  { key: 'master.area', parentKey: 'master', label: 'Area / beat', route: '/masters/areas' },
  { key: 'master.rep', parentKey: 'master', label: 'Sales rep', route: '/masters/reps' },
  { key: 'master.accountGroup', parentKey: 'master', label: 'Account groups', route: '/masters/accountGroups' },
  { key: 'inventory', label: 'Inventory' },
  { key: 'inventory.quotation', parentKey: 'inventory', label: 'Quotation', route: '/quotations' },
  { key: 'inventory.salesOrder', parentKey: 'inventory', label: 'Sales order', route: '/sales-orders', shortcut: 'Alt+Q' },
  { key: 'inventory.purchaseOrder', parentKey: 'inventory', label: 'Purchase order', route: '/purchase-orders', shortcut: 'Alt+W' },
  { key: 'inventory.purchase', parentKey: 'inventory', label: 'Purchase', route: '/purchases', shortcut: 'Alt+P' },
  { key: 'inventory.sale', parentKey: 'inventory', label: 'Sales bill', route: '/sales', shortcut: 'Alt+S' },
  { key: 'inventory.salesReturn', parentKey: 'inventory', label: 'Sales return', route: '/sales-returns', shortcut: 'Alt+T' },
  { key: 'inventory.purchaseReturn', parentKey: 'inventory', label: 'Purchase return', route: '/purchase-returns' },
  { key: 'accounts', label: 'Accounts' },
  { key: 'accounts.creditNote', parentKey: 'accounts', label: 'Credit note (to customer)', route: '/credit-notes' },
  { key: 'accounts.debitNote', parentKey: 'accounts', label: 'Debit note (to supplier)', route: '/debit-notes' },
  { key: 'accounts.receipt', parentKey: 'accounts', label: 'Receipt (from customer)', route: '/receipts', shortcut: 'Alt+R' },
  { key: 'accounts.payment', parentKey: 'accounts', label: 'Payment (to supplier)', route: '/payments', shortcut: 'Alt+Y' },
  { key: 'accounts.outstanding', parentKey: 'accounts', label: 'Outstanding & ageing', route: '/outstanding', shortcut: 'Alt+O' },
  { key: 'accounts.advances', parentKey: 'accounts', label: 'Adjust advances', route: '/advances', shortcut: 'Alt+A' },
  { key: 'accounts.expense', parentKey: 'accounts', label: 'Expense voucher', route: '/expenses', shortcut: 'Alt+E' },
  { key: 'accounts.journal', parentKey: 'accounts', label: 'Journal voucher', route: '/journals', shortcut: 'Alt+J' },
  { key: 'accounts.ledger', parentKey: 'accounts', label: 'Ledger statement', route: '/books/ledger', shortcut: 'Alt+L' },
  { key: 'master.ledger', parentKey: 'master', label: 'Ledger accounts', route: '/masters/ledgers' },
  { key: 'accounts.daybook', parentKey: 'accounts', label: 'Day book', route: '/books/daybook', shortcut: 'Alt+D' },
  { key: 'accounts.cashbook', parentKey: 'accounts', label: 'Cash / bank book', route: '/books/cashbook', shortcut: 'Alt+K' },
  { key: 'accounts.trialBalance', parentKey: 'accounts', label: 'Trial balance', route: '/books/trial-balance', shortcut: 'Alt+B' },
  { key: 'accounts.profitLoss', parentKey: 'accounts', label: 'Profit & loss', route: '/books/profit-loss', shortcut: 'Alt+N' },
  { key: 'accounts.balanceSheet', parentKey: 'accounts', label: 'Balance sheet', route: '/books/balance-sheet', shortcut: 'Alt+H' },
  { key: 'master.bank', parentKey: 'master', label: 'Bank accounts', route: '/masters/banks' },
  { key: 'master.scheme', parentKey: 'master', label: 'Schemes & offers', route: '/masters/schemes' },
  { key: 'master.customerRate', parentKey: 'master', label: 'Customer special rates', route: '/masters/customerRates' },
  { key: 'master.priceLevel', parentKey: 'master', label: 'Price levels', route: '/masters/priceLevels' },
  { key: 'master.priceList', parentKey: 'master', label: 'Price lists', route: '/price-lists' },
  { key: 'inventory.openingStock', parentKey: 'inventory', label: 'Opening stock', route: '/opening-stock' },
  { key: 'accounts.openingBalances', parentKey: 'accounts', label: 'Opening balances', route: '/opening-balances' },
  { key: 'reports', label: 'Reports' },
  { key: 'reports.sales-register', parentKey: 'reports', label: 'Sales register', route: '/reports/sales-register', shortcut: 'Alt+1' },
  { key: 'reports.sales-items', parentKey: 'reports', label: 'Item-wise sales & profit', route: '/reports/sales-items', shortcut: 'Alt+2' },
  { key: 'reports.pending-orders', parentKey: 'reports', label: 'Pending sales orders', route: '/reports/pending-orders' },
  { key: 'reports.scheme-claims', parentKey: 'reports', label: 'Scheme claims', route: '/reports/scheme-claims' },
  { key: 'reports.pending-purchase-orders', parentKey: 'reports', label: 'Pending purchase orders', route: '/reports/pending-purchase-orders' },
  { key: 'reports.purchase-register', parentKey: 'reports', label: 'Purchase register', route: '/reports/purchase-register', shortcut: 'Alt+3' },
  { key: 'reports.purchase-items', parentKey: 'reports', label: 'Item-wise purchases', route: '/reports/purchase-items' },
  { key: 'reports.current-stock', parentKey: 'reports', label: 'Current stock', route: '/reports/current-stock', shortcut: 'Alt+4' },
  { key: 'reports.batch-stock', parentKey: 'reports', label: 'Batch & expiry stock', route: '/reports/batch-stock', shortcut: 'Alt+5' },
  { key: 'reports.stock-ledger', parentKey: 'reports', label: 'Stock ledger', route: '/reports/stock-ledger' },
  { key: 'reports.gst-outward', parentKey: 'reports', label: 'GST sales register (GSTR-1)', route: '/reports/gst-outward' },
  { key: 'reports.gst-inward', parentKey: 'reports', label: 'GST purchase register (ITC)', route: '/reports/gst-inward' },
  { key: 'reports.gst-returns', parentKey: 'reports', label: 'GST returns (GSTR-1 file, 2B match)', route: '/gst-returns' },
  { key: 'reports.gst-summary', parentKey: 'reports', label: 'GST summary (GSTR-3B)', route: '/reports/gst-summary', shortcut: 'Alt+6' },
  { key: 'security', label: 'Security' },
  { key: 'security.users', parentKey: 'security', label: 'Users', route: '/masters/users' },
  { key: 'security.roles', parentKey: 'security', label: 'Roles & rights', route: '/roles' },
  { key: 'tools', label: 'Tools' },
  { key: 'tools.settings', parentKey: 'tools', label: 'Settings', route: '/settings' },
  { key: 'tools.printSettings', parentKey: 'tools', label: 'Print settings', route: '/print-settings' },
  { key: 'tools.backup', parentKey: 'tools', label: 'Backup & restore', route: '/backups' },
  { key: 'tools.verify', parentKey: 'tools', label: 'Data check', route: '/data-check' },
  { key: 'security.audit', parentKey: 'security', label: 'Change log (audit)', route: '/audit' },
  { key: 'tools.batchPrint', parentKey: 'tools', label: 'Batch printing', route: '/print-batch' },
  { key: 'inventory.labels', parentKey: 'inventory', label: 'Barcode labels', route: '/labels' },
  { key: 'master.godown', parentKey: 'master', label: 'Godowns', route: '/masters/godowns' },
  { key: 'inventory.deliveryChallan', parentKey: 'inventory', label: 'Delivery challan', route: '/delivery-challans', shortcut: 'Alt+C' },
  { key: 'inventory.stockTransfer', parentKey: 'inventory', label: 'Godown transfer', route: '/stock-transfers', shortcut: 'Alt+G' },
  { key: 'inventory.stockCount', parentKey: 'inventory', label: 'Stock count & adjustment', route: '/stock-counts', shortcut: 'Alt+U' },
  { key: 'accounts.cheques', parentKey: 'accounts', label: 'Cheques (PDC & bounce)', route: '/cheques' },
  { key: 'accounts.brs', parentKey: 'accounts', label: 'Bank reconciliation', route: '/bank-reconciliation' },
  { key: 'tools.periodClose', parentKey: 'tools', label: 'Day end & period closing', route: '/period-closing' },
  { key: 'reports.pending-challans', parentKey: 'reports', label: 'Unbilled delivery challans', route: '/reports/pending-challans' },
  { key: 'reports.stock-adjustments', parentKey: 'reports', label: 'Stock adjustments (shortage / excess)', route: '/reports/stock-adjustments' },
  { key: 'reports.expiry-damage', parentKey: 'reports', label: 'Expiry & damage register', route: '/reports/expiry-damage' },
  { key: 'inventory.dispatch', parentKey: 'inventory', label: 'Dispatch & delivery', route: '/dispatch', shortcut: 'Alt+V' },
  { key: 'reports.deliveries', parentKey: 'reports', label: 'Deliveries (trips)', route: '/reports/deliveries' },
  { key: 'reports.einvoice', parentKey: 'reports', label: 'E-invoice & e-way bill', route: '/einvoice' },
  { key: 'tools.importExport', parentKey: 'tools', label: 'Import / export (Excel, Tally)', route: '/import-export' },
  { key: 'master.bom', parentKey: 'master', label: 'BOM (recipes)', route: '/production/boms' },
  { key: 'inventory.production', parentKey: 'inventory', label: 'Production', route: '/production', shortcut: 'Alt+F' },
  { key: 'reports.production', parentKey: 'reports', label: 'Production register', route: '/reports/production' },
  { key: 'reports.material-variance', parentKey: 'reports', label: 'Material consumption & variance', route: '/reports/material-variance' },
  { key: 'master.loyalty', parentKey: 'master', label: 'Loyalty programme', route: '/loyalty' },
  { key: 'accounts.loyalty', parentKey: 'accounts', label: 'Loyalty points & redemption', route: '/loyalty/members' },
  { key: 'inventory.multiBilling', parentKey: 'inventory', label: 'Multi-company bill', route: '/multi-bill', shortcut: 'Alt+M' },
  { key: 'reports.group-gst', parentKey: 'reports', label: 'GST summary (all companies)', route: '/group-gst' },
  { key: 'tools.approvals', parentKey: 'tools', label: 'Approvals', route: '/approvals' },
  { key: 'master.portal', parentKey: 'master', label: 'Customer web access', route: '/portal-access' },
  { key: 'master.repApp', parentKey: 'master', label: 'Rep app access & beat plan', route: '/rep-access' },
  { key: 'inventory.webOrders', parentKey: 'inventory', label: 'Web orders', route: '/web-orders', shortcut: 'Alt+I' },
  { key: 'tools.sync', parentKey: 'tools', label: 'Branch sync', route: '/sync' },
  { key: 'reports.branches', parentKey: 'reports', label: 'Consolidated (all branches)', route: '/branch-reports' },
  { key: 'reports.repActivity', parentKey: 'reports', label: 'Rep activity & collections', route: '/rep-activity' },
];

const TAXES: [string, string, number, number][] = [
  // code, name, igst, cess
  ['GST0', 'GST 0%', 0, 0],
  ['EXEMPT', 'GST Exempted', 0, 0],
  ['GST3', 'GST 3%', 3, 0],
  ['GST5', 'GST 5%', 5, 0],
  ['GST12', 'GST 12%', 12, 0],
  ['GST18', 'GST 18%', 18, 0],
  ['GST28', 'GST 28%', 28, 0],
  ['GST40', 'GST 40%', 40, 0],
  ['GST28C12', 'GST 28% + Cess 12%', 28, 12],
];

// [name, parent, nature]
const GROUPS: [string, string | null, string][] = [
  ['Capital Account', null, 'LIABILITY'],
  ['Reserves and Surplus', 'Capital Account', 'LIABILITY'],
  ['Loans (Liability)', null, 'LIABILITY'],
  ['Secured Loans', 'Loans (Liability)', 'LIABILITY'],
  ['Unsecured Loans', 'Loans (Liability)', 'LIABILITY'],
  ['Current Liabilities', null, 'LIABILITY'],
  ['Duties and Taxes', 'Current Liabilities', 'LIABILITY'],
  ['Provisions', 'Current Liabilities', 'LIABILITY'],
  ['Sundry Creditors', 'Current Liabilities', 'LIABILITY'],
  ['Bank OD Account', 'Current Liabilities', 'LIABILITY'],
  ['Fixed Assets', null, 'ASSET'],
  ['Investments', null, 'ASSET'],
  ['Current Assets', null, 'ASSET'],
  ['Cash-in-hand', 'Current Assets', 'ASSET'],
  ['Bank Accounts', 'Current Assets', 'ASSET'],
  ['Sundry Debtors', 'Current Assets', 'ASSET'],
  ['Stock-in-hand', 'Current Assets', 'ASSET'],
  ['Loans and Advances (Asset)', 'Current Assets', 'ASSET'],
  ['Deposits (Asset)', 'Current Assets', 'ASSET'],
  ['Sales Accounts', null, 'INCOME'],
  ['Direct Incomes', null, 'INCOME'],
  ['Indirect Incomes', null, 'INCOME'],
  ['Purchase Accounts', null, 'EXPENSE'],
  ['Direct Expenses', null, 'EXPENSE'],
  ['Indirect Expenses', null, 'EXPENSE'],
];

// key, section, page, label, type, default, help, options
const SETTINGS: [string, string, string, string, string, string, string, string?][] = [
  ['master.productAutoCode', 'Masters Setting', 'Master Settings', 'Product code auto number', 'BOOL', 'true', 'When ticked, a new product gets the next code (P00001…) if you leave the code blank.'],
  ['master.customerAutoCode', 'Masters Setting', 'Master Settings', 'Customer code auto number', 'BOOL', 'true', 'When ticked, a new customer gets the next code (C00001…) if you leave the code blank.'],
  ['master.dlExpiryMandatory', 'Masters Setting', 'Master Settings', 'Drug licence expiry date mandatory in customer master', 'BOOL', 'false', 'Forces a DL expiry date before a customer can be saved.'],
  ['master.hsnMinLength', 'Masters Setting', 'General settings', 'Minimum HSN code length', 'INT', '4', 'Shortest HSN code accepted in product master and purchase entry.'],
  ['master.amountWordsMajor', 'Masters Setting', 'Additional Settings', 'Currency word (major unit)', 'TEXT', 'Rupees', 'Used when amounts are printed in words.'],
  ['master.amountWordsMinor', 'Masters Setting', 'Additional Settings', 'Currency word (minor unit)', 'TEXT', 'Paise', 'Used when amounts are printed in words.'],
  ['sales.cashOrCredit', 'Sales', 'Billing', 'Cash or credit option for bill', 'BOOL', 'true', 'Lets the user choose cash or credit on every bill.'],
  ['sales.defaultBillType', 'Sales', 'Billing', 'Default bill type', 'LIST', 'CREDIT', 'Bill type selected when a new bill opens.', 'CASH,CREDIT'],
  ['sales.dateChangeable', 'Sales', 'Billing', 'Bill date changeable', 'BOOL', 'true', 'Allows changing the bill date from today.'],
  ['sales.allowModify', 'Sales', 'Billing', 'Allow modifying bills', 'BOOL', 'true', 'Saved bills can be opened and changed.'],
  ['sales.modifyPreviousDated', 'Sales', 'Billing', 'Modify previous-dated bills', 'BOOL', 'false', 'Allows changing bills dated before today.'],
  ['sales.modifyPrinted', 'Sales', 'Billing', 'Modify bills already printed', 'BOOL', 'false', 'Allows changing a bill after it has been printed.'],
  ['sales.reuseCancelledNo', 'Sales', 'Billing', 'Re-use cancelled bill numbers', 'BOOL', 'false', 'A cancelled bill number is given to the next bill.'],
  ['sales.showOutstanding', 'Sales', 'Billing', 'Show outstanding while billing', 'BOOL', 'true', 'Shows the customer balance and unpaid bills on the bill screen.'],
  ['sales.showProfit', 'Sales', 'Billing', 'Show profit while billing', 'BOOL', 'false', 'Shows margin per line and per bill (Alt+P).'],
  // Printing (Tools → Print settings shows a live preview)
  ['print.invoicePaper', 'Printing', 'Layout', 'Paper for sales invoices', 'LIST', 'A4', 'A4 or A5 sheet, or 80 mm roll for counter bills.', 'A4,A5,THERMAL80'],
  ['print.docPaper', 'Printing', 'Layout', 'Paper for other documents', 'LIST', 'A4', 'Purchases, returns, notes, vouchers, orders.', 'A4,A5,THERMAL80'],
  ['print.copyLabels', 'Printing', 'Layout', 'Invoice copies (one page each)', 'TEXT', 'Original for recipient', 'Comma separated, e.g. "Original for recipient, Duplicate for transporter, Triplicate for supplier".'],
  ['print.autoPrint', 'Printing', 'Layout', 'Open the print dialog straight away', 'BOOL', 'true', 'When off, the print page opens as a preview first.'],
  ['print.showHsn', 'Printing', 'Columns', 'Show HSN code', 'BOOL', 'true', ''],
  ['print.showBatch', 'Printing', 'Columns', 'Show batch and expiry', 'BOOL', 'true', ''],
  ['print.showMrp', 'Printing', 'Columns', 'Show MRP', 'BOOL', 'true', ''],
  ['print.showFree', 'Printing', 'Columns', 'Show free quantity', 'BOOL', 'true', ''],
  ['print.showDiscount', 'Printing', 'Columns', 'Show discount %', 'BOOL', 'true', ''],
  ['print.showTaxSummary', 'Printing', 'Columns', 'Show GST rate-wise summary', 'BOOL', 'true', ''],
  ['print.showAmountInWords', 'Printing', 'Columns', 'Show amount in words', 'BOOL', 'true', ''],
  ['print.terms', 'Printing', 'Text', 'Terms printed on invoices', 'TEXT', 'Goods once sold are subject to the terms of supply. E. & O.E.', ''],
  ['print.bankDetails', 'Printing', 'Text', 'Bank details for payment', 'TEXT', '', 'e.g. "HDFC Bank · A/c 50200012345678 · IFSC HDFC0001234 · UPI demo@hdfc".'],
  ['print.footer', 'Printing', 'Text', 'Footer line', 'TEXT', '', 'e.g. "Thank you for your business".'],
  // E-invoice / e-way bill
  ['gst.einvoiceEnabled', 'GST', 'E-invoice & e-way bill', 'E-invoicing applies to this business', 'BOOL', 'false', 'Turn on when your aggregate turnover is above the e-invoice limit: B2B bills then need an IRN, and an invoice with an IRN can no longer be changed.'],
  ['gst.ewbThreshold', 'GST', 'E-invoice & e-way bill', 'E-way bill needed from (invoice value, Rs)', 'DECIMAL', '50000', 'Invoices of this value or more are listed for an e-way bill.'],
  // Owner approvals
  ['approvals.discount', 'Approvals', 'Owner approval', 'Discount above the allowed % goes to the owner', 'BOOL', 'false', 'When on, a bill with more discount than the product allows is sent for approval instead of being refused.'],
  ['approvals.paymentAbove', 'Approvals', 'Owner approval', 'Payments above (Rs) need approval', 'DECIMAL', '0', '0 = no approval needed.'],
  ['approvals.poAbove', 'Approvals', 'Owner approval', 'Purchase orders above (Rs) need approval', 'DECIMAL', '0', '0 = no approval needed.'],
  // Customer web ordering (module 34)
  ['rep.noOrderReasons', 'Rep app', 'Sales rep app', 'Reasons a rep can give for no order', 'TEXT', 'Shop closed,Stock still enough,Owner not available,Payment pending,Price / scheme issue,Will order next visit,Buying elsewhere', 'Separated by commas; the rep picks one when a call ends without an order.'],
  ['rep.creditCheck', 'Rep app', 'Sales rep app', 'When the customer is over the credit limit or has overdue bills', 'LIST', 'WARN', 'WARN shows the rep a message and takes the order; BLOCK stops orders until the dues are collected.', 'IGNORE,WARN,BLOCK'],
  ['rep.gpsRequired', 'Rep app', 'Sales rep app', 'Location needed for every call', 'BOOL', 'false', 'When on, a call (order, no order, collection) is refused without the phone GPS position.'],
  ['rep.pinShops', 'Rep app', 'Sales rep app', 'Pin the shop location at the first call there', 'BOOL', 'true', 'Later calls show how far the rep was from the shop.'],
  ['portal.enabled', 'Portal', 'Customer web ordering', 'Customers can order on the web', 'BOOL', 'false', 'When on, customers given web access (Master → Customer web access) sign in at /shop to order, see their bills and what they owe.'],
  ['portal.showStockQty', 'Portal', 'Customer web ordering', 'Show stock quantity to customers', 'BOOL', 'false', 'When off, customers see only "In stock", "Few left" or "Out of stock".'],
  ['portal.lowStockBelow', 'Portal', 'Customer web ordering', '"Few left" below (units)', 'INT', '10', ''],
  ['portal.allowOutOfStock', 'Portal', 'Customer web ordering', 'Customers may order items that are out of stock', 'BOOL', 'true', 'When off, an order cannot ask for more than the stock on hand.'],
  ['portal.creditCheck', 'Portal', 'Customer web ordering', 'When the customer is over the credit limit or has overdue bills', 'LIST', 'WARN', 'WARN shows a message and takes the order; BLOCK stops web orders until they pay.', 'IGNORE,WARN,BLOCK'],
  ['portal.minOrderValue', 'Portal', 'Customer web ordering', 'Smallest web order (Rs, before GST)', 'DECIMAL', '0', '0 = any value.'],
  ['portal.welcome', 'Portal', 'Customer web ordering', 'Message on the customer home page', 'TEXT', '', 'e.g. "Orders placed by 4 pm are delivered the next morning."'],
  // Messages (WhatsApp / e-mail / SMS)
  ['messages.invoice', 'Messages', 'Templates', 'Invoice message', 'TEXT', 'Dear {party}, invoice {docNo} dated {date} for Rs {amount}. Total due: Rs {balance}. - {company}', 'Placeholders: {party} {docNo} {date} {amount} {dueDate} {balance} {company}'],
  ['messages.receipt', 'Messages', 'Templates', 'Receipt message', 'TEXT', 'Dear {party}, we received Rs {amount} on {date} (receipt {docNo}). Thank you. Balance due: Rs {balance}. - {company}', 'Placeholders: {party} {docNo} {date} {amount} {balance} {company}'],
  ['messages.reminder', 'Messages', 'Templates', 'Payment reminder', 'TEXT', 'Dear {party}, Rs {overdue} is overdue on {bills} bill(s): {list}. Total due Rs {balance}. Kindly arrange payment. - {company}', 'Placeholders: {party} {overdue} {bills} {list} {balance} {company}'],
  ['print.signatureLabel', 'Printing', 'Text', 'Signature caption', 'TEXT', 'Authorised signatory', ''],
  ['print.labelColumns', 'Printing', 'Barcode labels', 'Labels per row', 'INT', '3', 'A4 label sheet columns (2–5).'],
  ['print.labelShowMrp', 'Printing', 'Barcode labels', 'Show MRP on labels', 'BOOL', 'true', ''],
  ['print.labelShowExpiry', 'Printing', 'Barcode labels', 'Show batch and expiry on labels', 'BOOL', 'true', ''],
  ['sales.allowNegativeStock', 'Sales', 'Billing', 'Allow billing without stock', 'BOOL', 'false', 'When off, a bill cannot take stock below zero.'],
  ['sales.blockNearExpiryDays', 'Sales', 'Common Settings', "Don't allow sale if expiry is within (days)", 'INT', '0', '0 = no block. Batches expiring within this many days cannot be billed.'],
  ['sales.warnNearExpiryDays', 'Sales', 'Common Settings', 'Warn if expiry is within (days)', 'INT', '90', 'Shows a warning for batches expiring within this many days.'],
  ['sales.roundOff', 'Sales', 'Common Settings', 'Round bill amount to', 'LIST', '1.00', 'Bill total is rounded to this amount.', '0.01,0.05,0.10,0.50,1.00'],
  ['sales.creditLimitAction', 'Sales', 'Common Settings', 'When credit limit is exceeded', 'LIST', 'WARN', 'WARN shows a message; BLOCK stops the bill; APPROVAL asks the owner.', 'IGNORE,WARN,BLOCK,APPROVAL'],
  ['sales.einvoiceAutoUpload', 'Sales', 'Billing', 'Generate e-invoice automatically on save', 'BOOL', 'false', 'Needs GST e-invoice credentials (later phase).'],
  ['sales.returnWindowDays', 'Sales', 'Sale Return', 'Accept returns within (days)', 'INT', '0', '0 = no limit. Counted from the invoice date.'],
  ['sales.invoiceWiseReturnOnly', 'Sales', 'Sale Return', 'Allow only invoice-wise sales returns', 'BOOL', 'false', 'When ticked, every sales return must pick the original invoice (rates and quantities then come from it).'],
  ['purchase.mustExpiry', 'Purchase', 'Purchase Settings', 'Expiry date mandatory', 'BOOL', 'true', 'Every purchase line must have an expiry date.'],
  ['purchase.mustMrp', 'Purchase', 'Purchase Settings', 'MRP mandatory', 'BOOL', 'true', 'Every purchase line must have an MRP.'],
  ['purchase.matchInvoiceAmount', 'Purchase', 'Purchase Settings', 'Block save if total differs from supplier invoice', 'BOOL', 'true', 'The computed total must equal the invoice amount typed from the supplier bill.'],
  ['purchase.updateSaleRate', 'Purchase', 'Purchase Settings', 'Update product sale rate from purchase', 'BOOL', 'false', 'New batch sale rate also becomes the product default.'],
  ['accounts.modifyPreviousVoucher', 'Accounts', 'Accounts Config', 'Modify previous-dated vouchers', 'BOOL', 'false', 'Allows changing vouchers dated before today.'],
  ['accounts.deletePreviousVoucher', 'Accounts', 'Accounts Config', 'Delete previous-dated vouchers', 'BOOL', 'false', 'Allows deleting vouchers dated before today.'],
  ['common.auditCritical', 'Common Setting', 'Audit Config', 'Audit critical operations', 'BOOL', 'true', 'Records before/after values for edits and deletes.'],
  ['common.sessionHours', 'Common Setting', 'General', 'Sign-in session length (hours)', 'INT', '12', 'How long a sign-in lasts before asking again.'],
  ['approval.discountRate', 'Approval config', 'Approval config', 'Discount / rate change needs approval', 'BOOL', 'false', 'Rate or discount changes beyond limits wait for owner approval.'],
  ['approval.purchaseOrder', 'Approval config', 'Approval config', 'Purchase orders need approval', 'BOOL', 'false', 'Purchase orders wait for owner approval before they can be received.'],
];

async function main() {
  const adminPassword = process.env.SEED_ADMIN_PASSWORD;
  if (!adminPassword || adminPassword.length < 8) {
    throw new Error('Set SEED_ADMIN_PASSWORD (8+ characters) in apps/api/.env before seeding.');
  }

  // Company and year
  const company = await prisma.company.upsert({
    where: { code: 'DEMO' },
    update: {},
    create: {
      code: 'DEMO',
      name: 'Demo Distributors',
      address1: '12, Market Road',
      city: 'Chennai',
      pincode: '600001',
      stateCode: '33',
      gstin: '33AAAAA0000A1Z5',
      phone: '044 0000 0000',
    },
  });
  await prisma.financialYear.upsert({
    where: { companyId_name: { companyId: company.id, name: '2026-2027' } },
    update: {},
    create: { companyId: company.id, name: '2026-2027', startDate: new Date('2026-04-01'), endDate: new Date('2027-03-31') },
  });

  // Menus
  for (const [i, m] of MENUS.entries()) {
    await prisma.menu.upsert({
      where: { key: m.key },
      update: { label: m.label, parentKey: m.parentKey ?? null, route: m.route ?? null, shortcut: m.shortcut ?? null, sequence: i },
      create: { key: m.key, label: m.label, parentKey: m.parentKey ?? null, route: m.route ?? null, shortcut: m.shortcut ?? null, sequence: i },
    });
  }

  // Roles
  const admin = await prisma.role.upsert({
    where: { name: 'System Admin' },
    update: { isSystem: true },
    create: { name: 'System Admin', description: 'Every menu and right', isSystem: true },
  });
  const counter = await prisma.role.upsert({
    where: { name: 'Counter Staff' },
    update: {},
    create: { name: 'Counter Staff', description: 'Billing counter: view masters, add customers' },
  });
  const allMenus = await prisma.menu.findMany({ where: { route: { not: null } } });
  for (const m of allMenus.filter((x) => x.key.startsWith('master.') && x.key !== 'master.company')) {
    const isCustomer = m.key === 'master.customer';
    await prisma.roleMenu.upsert({
      where: { roleId_menuId: { roleId: counter.id, menuId: m.id } },
      update: {},
      create: { roleId: counter.id, menuId: m.id, canView: true, canAdd: isCustomer, canEdit: isCustomer, canPrint: true },
    });
  }

  // Counter staff: make bills and take receipts, see outstanding
  for (const key of ['inventory.sale', 'inventory.salesReturn', 'accounts.receipt', 'accounts.outstanding']) {
    const menu = allMenus.find((m) => m.key === key);
    if (!menu) continue;
    await prisma.roleMenu.upsert({
      where: { roleId_menuId: { roleId: counter.id, menuId: menu.id } },
      update: {},
      create: { roleId: counter.id, menuId: menu.id, canView: true, canAdd: key !== 'accounts.outstanding', canPrint: true },
    });
  }

  // Admin user
  await prisma.user.upsert({
    where: { username: 'admin' },
    update: {},
    create: { username: 'admin', fullName: 'Administrator', roleId: admin.id, passwordHash: await bcrypt.hash(adminPassword, 10) },
  });

  // Tax codes
  for (const [code, name, igst, cess] of TAXES) {
    await prisma.taxCode.upsert({
      where: { companyId_code: { companyId: company.id, code } },
      update: {},
      create: {
        companyId: company.id,
        code,
        name,
        igst: D(igst),
        cgst: D(igst / 2),
        sgst: D(igst / 2),
        cess: D(cess),
        isExempt: code === 'EXEMPT',
      },
    });
  }

  // Chart of accounts (groups)
  for (const [i, [name, parent, nature]] of GROUPS.entries()) {
    const parentRow = parent ? await prisma.accountGroup.findUnique({ where: { companyId_name: { companyId: company.id, name: parent } } }) : null;
    await prisma.accountGroup.upsert({
      where: { companyId_name: { companyId: company.id, name } },
      update: {},
      create: { companyId: company.id, name, parentId: parentRow?.id ?? null, nature, sequence: i, isSystem: true },
    });
  }

  // Settings
  for (const [i, [key, section, page, label, type, def, help, options]] of SETTINGS.entries()) {
    await prisma.setting.upsert({
      where: { key },
      update: { section, page, label, type, defaultValue: def, help, options: options ?? null, sequence: i },
      create: { key, section, page, label, type, defaultValue: def, help, options: options ?? null, sequence: i },
    });
  }

  // Sample masters
  const debtors = await prisma.accountGroup.findUniqueOrThrow({ where: { companyId_name: { companyId: company.id, name: 'Sundry Debtors' } } });
  const creditors = await prisma.accountGroup.findUniqueOrThrow({ where: { companyId_name: { companyId: company.id, name: 'Sundry Creditors' } } });
  const gst5 = await prisma.taxCode.findUniqueOrThrow({ where: { companyId_code: { companyId: company.id, code: 'GST5' } } });
  const gst18 = await prisma.taxCode.findUniqueOrThrow({ where: { companyId_code: { companyId: company.id, code: 'GST18' } } });

  const mfr = await prisma.manufacturer.upsert({
    where: { companyId_code: { companyId: company.id, code: 'M00001' } },
    update: {},
    create: { companyId: company.id, code: 'M00001', name: 'Sunrise Foods Pvt Ltd', retailMarginPct: D(20), wholesaleMarginPct: D(10), creditDays: 30 },
  });
  const cat = await prisma.productCategory.upsert({
    where: { companyId_name: { companyId: company.id, name: 'Frozen desserts' } },
    update: {},
    create: { companyId: company.id, name: 'Frozen desserts' },
  });
  const products: [string, string, string, number, number, string][] = [
    ['P00001', 'Vanilla Cup 100 ml', '21050000', 30, 24, 'GST18'],
    ['P00002', 'Chocolate Cone 120 ml', '21050000', 45, 36, 'GST18'],
    ['P00003', 'Mango Kulfi 60 ml', '21050000', 20, 16, 'GST18'],
    ['P00004', 'Paneer 200 g', '04061000', 90, 78, 'GST5'],
  ];
  for (const [code, name, hsn, mrp, rate, tax] of products) {
    await prisma.product.upsert({
      where: { companyId_code: { companyId: company.id, code } },
      update: {},
      create: {
        companyId: company.id,
        code,
        name,
        hsnCode: hsn,
        manufacturerId: mfr.id,
        categoryId: cat.id,
        taxCodeId: (tax === 'GST5' ? gst5 : gst18).id,
        uom: 'NOS',
        mrp: D(mrp),
        saleRate: D(rate),
        costRate: D(rate * 0.85),
        shelfLifeDays: 180,
      },
    });
  }

  // Godowns: the main one (default, saleable) and one for expired / damaged goods (never billed or valued)
  await prisma.godown.upsert({ where: { companyId_code: { companyId: company.id, code: 'MAIN' } }, update: {}, create: { companyId: company.id, code: 'MAIN', name: 'Main godown', isDefault: true } });
  await prisma.godown.upsert({ where: { companyId_code: { companyId: company.id, code: 'DAMAGE' } }, update: {}, create: { companyId: company.id, code: 'DAMAGE', name: 'Expiry & damage', kind: 'DAMAGE', isSaleable: false } });

  // Price levels: customers on a level pay its list rates, or the standard rate less its %.
  for (const [code, name, discPct] of [['RETAIL', 'Retail', 0], ['WHOLESALE', 'Wholesale', 5], ['STOCKIST', 'Stockist', 8]] as const) {
    await prisma.priceLevel.upsert({ where: { companyId_code: { companyId: company.id, code } }, update: {}, create: { companyId: company.id, code, name, discPct } });
  }

  const area = await prisma.area.upsert({
    where: { companyId_type_name: { companyId: company.id, type: 'AREA', name: 'T. Nagar' } },
    update: {},
    create: { companyId: company.id, name: 'T. Nagar', type: 'AREA', city: 'Chennai' },
  });
  const rep = await prisma.rep.upsert({
    where: { companyId_code: { companyId: company.id, code: 'R00001' } },
    update: {},
    create: { companyId: company.id, code: 'R00001', name: 'Direct', commissionPct: D(0) },
  });

  await prisma.party.upsert({
    where: { companyId_code: { companyId: company.id, code: 'CASH' } },
    update: {},
    create: { companyId: company.id, type: 'CUSTOMER', code: 'CASH', name: 'Cash Bill', billType: 'CASH', groupId: debtors.id, stateCode: '33', gstRegType: 'CONSUMER' },
  });
  await prisma.party.upsert({
    where: { companyId_code: { companyId: company.id, code: 'C00001' } },
    update: {},
    create: {
      companyId: company.id,
      type: 'CUSTOMER',
      code: 'C00001',
      name: 'Sri Ganesh Parlour',
      city: 'Chennai',
      stateCode: '33',
      groupId: debtors.id,
      creditLimit: D(50000),
      creditDays: 15,
      repId: rep.id,
      areaId: area.id,
    },
  });
  await prisma.party.upsert({
    where: { companyId_code: { companyId: company.id, code: 'S00001' } },
    update: {},
    create: { companyId: company.id, type: 'SUPPLIER', code: 'S00001', name: 'Sunrise Foods Pvt Ltd', city: 'Chennai', stateCode: '33', groupId: creditors.id, creditDays: 30 },
  });

  // Cash and bank accounts for receipts and payments
  const cashGroup = await prisma.accountGroup.findUniqueOrThrow({ where: { companyId_name: { companyId: company.id, name: 'Cash-in-hand' } } });
  const bankGroup = await prisma.accountGroup.findUniqueOrThrow({ where: { companyId_name: { companyId: company.id, name: 'Bank Accounts' } } });
  await prisma.party.upsert({
    where: { companyId_code: { companyId: company.id, code: 'CASHAC' } },
    update: {},
    create: { companyId: company.id, type: 'CASH', code: 'CASHAC', name: 'Cash in hand', groupId: cashGroup.id, billType: 'CASH' },
  });
  await prisma.party.upsert({
    where: { companyId_code: { companyId: company.id, code: 'BANK01' } },
    update: {},
    create: { companyId: company.id, type: 'BANK', code: 'BANK01', name: 'Current account (demo bank)', groupId: bankGroup.id, address1: 'Main branch' },
  });

  // Common ledger accounts for expense and journal vouchers (edit or add more in Master → Ledger accounts)
  const COMMON: [string, string, string][] = [
    ['L-CAPITAL', 'Capital Account', 'Capital Account'],
    ['L-DRAWINGS', 'Drawings', 'Capital Account'],
    ['L-RENT', 'Rent', 'Indirect Expenses'],
    ['L-SALARY', 'Salaries & Wages', 'Indirect Expenses'],
    ['L-POWER', 'Electricity', 'Indirect Expenses'],
    ['L-PHONE', 'Telephone & Internet', 'Indirect Expenses'],
    ['L-OFFICE', 'Office Expenses', 'Indirect Expenses'],
    ['L-PRINT', 'Printing & Stationery', 'Indirect Expenses'],
    ['L-CONVEY', 'Travel & Conveyance', 'Indirect Expenses'],
    ['L-REPAIR', 'Repairs & Maintenance', 'Indirect Expenses'],
    ['L-BANKCHG', 'Bank Charges', 'Indirect Expenses'],
    ['L-CARTAGE', 'Cartage & Loading', 'Direct Expenses'],
    ['L-DEPR', 'Depreciation', 'Indirect Expenses'],
    ['L-INTREC', 'Interest Received', 'Indirect Incomes'],
    ['L-FURN', 'Furniture & Fixtures', 'Fixed Assets'],
  ];
  for (const [code, name, groupName] of COMMON) {
    const grp = await prisma.accountGroup.findUnique({ where: { companyId_name: { companyId: company.id, name: groupName } } });
    await prisma.party.upsert({
      where: { companyId_code: { companyId: company.id, code } },
      update: {},
      create: { companyId: company.id, type: 'GENERAL', code, name, groupId: grp?.id ?? null, billType: 'CASH' },
    });
  }

  // Any customer/supplier without an account group goes under the default one.
  await prisma.party.updateMany({ where: { companyId: company.id, type: 'CUSTOMER', groupId: null }, data: { groupId: debtors.id } });
  await prisma.party.updateMany({ where: { companyId: company.id, type: 'SUPPLIER', groupId: null }, data: { groupId: creditors.id } });

  console.log('Seed complete: company DEMO, year 2026-2027, user "admin".');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
