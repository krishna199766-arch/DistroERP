# Distribution / Wholesale ERP: Functional Specification

**Reference studied:** GOFRUGAL ManageEasy 6.5.2.1 (Professional edition), installed on this laptop.
Sample company: "GoFrugal Icecreams and Bakes – Chennai", financial year 2026-27.
**Date:** 28 Nov 2026
**Purpose:** Describe every module and business process of the reference product so that a new,
original application with the same capabilities can be designed and built.

> How this was gathered: the login and main screens were observed directly; the menu
> structure (955 menu entries), add-on module list, roles, tax set-up, chart of accounts,
> voucher types and the column layout of ~40 core tables were read (read-only) from the
> app's local database. The key screens (Product and Customer masters, Sales Bill, Purchase,
> Accounts vouchers) were then opened by hand and captured: see section 12. Screens not yet
> seen are listed in section 14. Nothing was saved or changed in the app.
>
> Build note: the new app should take the *functionality* from this document, not the
> reference product's name, logo, artwork or exact screen designs.

Companion files:
- [Module-Build-Catalog.md](Module-Build-Catalog.md): the 40 modules you can build, with phase, size and build order
- [Appendix-A-Menu-Tree.md](Appendix-A-Menu-Tree.md): every menu item, with edition/add-on flags
- [Appendix-B-Reference-Table-Columns.md](Appendix-B-Reference-Table-Columns.md): raw column lists of the core reference tables
- [Appendix-C-Settings.md](Appendix-C-Settings.md): all 809 configuration settings by page, with the app's help text
- [exploration-notes.md](exploration-notes.md): raw screen notes

---

## 1. What the product is

A Windows desktop ERP for **distributors, stockists, wholesalers and C&F agents** (pharma, FMCG,
food/ice-cream). Its core loop is:

**buy from suppliers/manufacturers → hold batch-wise stock → bill retailers (often through field
sales reps, by area/beat) → collect money → keep accounts and GST compliance**.

Key characteristics to replicate:

| Characteristic | How the reference does it |
|---|---|
| Multi-company | Several companies per install; picked on the login screen |
| Multi-year | One database per financial year (e.g. `…_2026_2027`) plus a company DB and a master DB; Year-Begin / Year-End tools carry balances and stock forward |
| Batch & expiry tracking | Every stock line is keyed by product + batch (+ expiry, MRP, pack) |
| Indian GST | CGST/SGST/IGST + cess per line, HSN codes, GSTR-1/2/2A/2B, e-way bill, e-invoice, reverse charge, TCS/TDS |
| Integrated accounts | Every inventory transaction auto-posts to ledgers; separate voucher entry for payments/receipts/journals |
| Role-based menus | Each menu item can be granted per role; extra password per menu possible |
| Editions & add-ons | Menus are switched on/off by edition and by 38 licensable add-on modules |
| Highly configurable | ~940 option settings (global, per role, per user) |
| Field-sales & web orders | Companion mobile app for reps (orders, collections, GPS), web ordering for customers |
| HQ / branch | Branch stock transfers, HQ sync, multi-location |

---

## 2. Data architecture (as observed)

| Database | Holds |
|---|---|
| Master DB (`Raymedimaster`) | Product-wide defaults: menu master, role templates, report definitions |
| Company DB (`RayMedi`) | Company-level masters and settings |
| Year DB (`Raymedi1_2026_2027`) | All masters **and** transactions for that financial year (~960 tables) |
| Audit / accounts DBs | Audit trail, accounting engine |

The product is really **two Windows programs**: the inventory/billing app and a separate accounting app
(opened from the Accounts menu). Both run with administrator rights, share the database, and the inventory
app posts its documents into accounts in the background.

Common columns on almost every table, worth copying as a pattern:
- `TS`, `TSID`, `timestamp`: change tracking / sync versioning
- `Retail_Outlet_Id`: which outlet/branch owns the row (multi-location)
- `Tran_Year`: financial year
- `CREATEDT`, `IS_GLOBAL`/`ISGLOBAL`, `CID`: created date, HQ-global flag, company id

**Recommendation for the new app:** a single database with `company_id` + `financial_year_id`
columns (or a schema per company) is simpler than one database per year. Keep a proper
*year-close* process that writes opening balances/stock into the new year.

---

## 3. Login, session and start-up

### 3.1 Login screen
- **Select company** (list) and **Select financial year** (list)
- Username, Password, *Forgot password*, **Login**, **Clear**
- Edition selector, version label, live-chat and promo panels
- Function keys: **F2** Create company · **F3** Modify company · **F4** Delete company ·
  **F5** View company · **F6** Exit · **F7** Change password · **F8** Practice (demo) user ·
  **F12** Set default company

### 3.2 What happens after login
1. License check, with a warning dialog when the trial or subscription is close to expiry ("15 more days")
2. **Day-opening routine** ("Configuring … Day Openings"): prepares the business day
   (carries stock/cash balances forward, checks pending day-end)
3. Automatic **database backup** helper starts in the background
4. Optional promo or announcement pop-ups (Esc to skip)
5. Main screen opens

### 3.3 Main screen
- **Menu bar:** Master · Inventory · Reports · Reports Analysis · Accounts · (Smart Reports) ·
  EARNSmart · Security · Tools · Utility · GoSecure · Help · Exit
- **Toolbar:** pending web-order count · version · Remote Support · Online/Offline status ·
  Live Chat · Buy Now · **Menu Search** box (type to find any menu) · Dashboard (chart) ·
  App launcher grid · Updates · mobile-app shortcut
- **Right panel:** *Recently Viewed Menus*, *Favourite Menus*
- **Status bar:** message line · date · time · logged-in user and company code (e.g. `POPPYES – C1`) ·
  accounts-posting log · customer/licence id

Build: menu search, favourites and recent menus are cheap to build and make the app much easier to use.

---

## 4. Master module (set-up data)

| Menu | Purpose | Key fields (from reference tables) |
|---|---|---|
| **Customer** | Buyers (retailers, hospitals, stockists…) | code, name, address, place, PIN, phone/mobile, e-mail, drug-licence nos (DL1/DL2), **GSTIN, state code, GST reg. type**, PAN, Aadhaar, FSSAI, credit limit, credit days, due days, opening balance (Dr/Cr), rep, area, beat, delivery beat, customer category, customer type, discount type and %, cash discount, allow returns / return %, price-change allowed, max discount, payment mode, lat/long, birthday/anniversary, SMS consent, TDS/TCS applicability, web-access flag, active flag |
| **Supplier** | Vendors | same ledger structure as customer (shared accounts master), plus supplier category and service-vendor flag |
| **Product** | Item master | code, name, manufacturer, pack, UOM/base unit, case unit, **HSN, GST tax code**, tax-inclusive flag, MRP/PTR/PTS/cost/last purchase rate, category, schedule H/narcotic flags, rack no., reorder level/qty type, min/max qty, shelf life, min shelf life on receipt, batch config, allow sale/purchase/returns/replacement, max discount, barcode/EAN, alias list, weight & dimensions, production yield/waste, image, active flag, **4-tier quantity offers** (buy X get Y free / % / rate) with validity dates |
| **Packing** | Pack sizes / conversions | product ↔ pack codes |
| **Tax / GST Tax master / Tax Slab master / HSN vs GST mapping** | Tax codes | name, IGST, CGST, SGST, cess %, exempt flag, MRP abatement, and **ledger mapping per tax** (sales, output tax, purchase, input tax, sales-return, purchase-return ledgers) |
| **Tax Category** | Grouping of tax codes | |
| **Branch / Godown** | Locations & warehouses | |
| **Currency Master** | Multi-currency | name, symbol, decimals, formats, base unit |
| **Bank / Cheque book creation** | Bank ledgers, cheque series | |
| **MFR / Company master, Product Manufacturer** | Brands/principals | margins (retail/wholesale %), purchase/sales/rep discounts, credit days, godown, rack, allow free/replacement, bill series |
| **Doctor, Executive (Rep), Designation** | People | rep: target, reporting-to, commission %, credit limit, godown, mobile-app access, bill series |
| **Area / Beat master, Area Type** | Sales territory | area, city, state, report-to, type, allow billing |
| **Transporter** | Logistics | name, address, GSTIN, mode, enrolment id |
| **Accounts Head, Groups (Main / Sub)** | Chart of accounts (see 8.1) | |
| **Customer-wise Rate Setting, Price Master, Discount Settings** | Special prices | customer / category / product rate & discount |
| **Product Category, Customer Category, Customer Type** | Classifications | customer category drives billing rate (e.g. bill on MRP − x%), separate stock & sales, bill series |
| **Attribute master, Product attribute, Customer attribute** | User-defined attributes | |
| **Narration master, Tender type master** | Look-ups | |
| **Bulk Change, Bulk update – customer category** | Mass edit | |
| **Customer Item Master** | Customer ↔ item mapping (their item codes) | |
| **PO Approval – User Mapping** | Who approves purchase orders | |
| **IT Infrastructure** | Device/printer set-up | |

**Sample data seen:** customer categories *Retailer, Wholesaler, Stockist, Supermarket, Hospital,
Doctor, Opticals, Veterinary, Ayurvedic…*; supplier categories *C&A, C&F, Super Stockist, Stockist,
Wholesaler*; product categories *Medicine – Patent / Generic, Scheduled item, Schedule X*; GST codes
0 %, 0.1 %, 0.25 %, 1.5 %, 3 %, 5 %, 12 %, 18 %, 28 %, 40 %, and 28 % + cess (5 % … 160 %).

---

## 5. Inventory module (day-to-day transactions)

### 5.1 Transaction screens

| Menu | What it does | Stock effect | Accounts effect |
|---|---|---|---|
| **Sales Bill** (wholesale) | Invoice a customer, line-wise batch, qty, free qty, rate, discounts, GST | − stock | Dr Customer, Cr Sales, Cr Output GST |
| **Retail Sales Bill** | Counter/POS style bill | − stock | Dr Cash/Bank |
| **Customer-Category / MFR-wise Sales Bill** | Bill restricted to a category or manufacturer | − | as sales |
| **Purchase** (GRN + purchase invoice) | Record supplier invoice; creates batches with MRP/rates/expiry | + stock | Dr Purchase, Dr Input GST, Cr Supplier |
| **Sales Return** | Goods back from customer (saleable / expiry / damage) | + stock | credit note to customer |
| **Purchase Return** | Goods back to supplier | − stock | debit note to supplier |
| **Credit Note / Debit Note** | Value-only adjustments | none | |
| **Auto Credit & Debit Note** | System-generated notes (e.g. scheme claims) | | |
| **Delivery Challan (DC), Purchase DC, Purchase Return DC, Bulk DC conversion** | Move goods before invoicing; later convert DCs to bills | ± stock | posted when converted |
| **Quotation / Sales Order, Proforma, Multi-despatch SO, Bulk pending order conversion** | Order book; convert to bill | none (reserves) | none |
| **Indent / Purchase Order, Auto Indent** | Buying side order book (with approval) | none | none |
| **Stock Entries & Updates** | Opening stock, stock adjustment (wastage, theft, repacking, short/excess, split), bulk stock update, **physical stock audit** (with approval), offline stock | ± | Stock adjustment voucher |
| **Item Enquiry / Stock Status** | Look-up of stock by batch/location | | |
| **Godown transaction / transfer** | Move stock between warehouses | ± per godown | none |
| **Stock transfer (branch)** | Transfer-out / transfer-in, branch returns | ± per branch | Branch accounts |
| **Production** | Conversion master, kit configuration (BOM), production target/plan, issue of material, finished goods, QC, production audit | RM −, FG + | |
| **Quality Check** | Purchase QC, production-plan QC, FG QC, QC master | hold/release | |
| **Expiry Management** | From customer: expiry/damage entry, issue, claim status, settlement, replacements. To supplier: send, value credit notes, approvals, claim tracking | ± | credit/debit notes |
| **Damaged Sales Process** | Damaged stock entry and sale | | |
| **Returns Management** | Sales returns, purchase returns, pending credit notes | | |
| **Container Management** | Returnable containers (crates) given and returned per party | container ledger | |
| **Multi-Company Billing** | One counter billing for several companies; customer mapping, memo register, MC sales order, MC GST reports | | per company |
| **Offer Management / Offer Circular** | Schemes: buy-X-get-Y, % or value discount, slab, happy hours/days, first-N customers, nth bill, customer / category specific, claimable from manufacturer | | |
| **Loyalty Management** | Gift master, loyalty programmes (points by amount slab), cards, redemption | | |
| **Direct Sales** | Discount master, indent process | | |
| **Parcel / Truck management** | Receipts, despatch, hundi, lorry chart, delivery-boy tracking, checking & packing, courier/LR details | | |
| **Dispatch manager, Pick slips** | Warehouse picking and despatch per invoice / area / rep | | |
| **Incomplete entries, Invoice history, Show/acknowledge discrepancies** | Control screens | | |
| **Stock-take (mobile)** | Daily assignment, cycle status, discrepancy report, employee efficiency | | |

### 5.2 What a sales-bill line carries (from the reference `sales` table)
serial/series, invoice no., date, invoice type, customer, product, batch, pack, expiry, qty,
free qty, rate, MRP, PTR/PTS, purchase rate (for margin), amount, product discount % and amount,
cash discount, special discount, scheme discount, offer id, GST code with CGST/SGST/IGST/cess
amounts, reverse-charge fields, rep, area/beat, godown, order reference, DC reference, return-qty
link, item profit and profit %, currency and exchange rate, remarks, loyalty points, kit id.

Invoice types seen in data: **S** (sale), **R** (return), **Q** (quotation), **B** (another bill series).

### 5.3 What a purchase line carries (from `pur`)
purchase no., type, supplier, product, batch, pack, expiry, qty, free qty, purchase rate, sale rate,
MRP, discounts (product, cash, special, scheme), GST amounts, reverse-charge amounts, freight/expense
apportioned, landed **cost rate**, last purchase/sale rate, QC status, PO reference and line, DC
reference, godown, remarks.

Purchase types: Local, Inter-state, Import, C-form, F-form, No-form/No-tax, Others.

---

## 6. End-to-end business workflows

### 6.1 Procure-to-pay
```
Reorder / indent list ──► Indent / Purchase Order ──► (PO approval by mapped user)
   ──► Goods arrive: Purchase DC (optional) ──► Purchase QC (optional)
   ──► Purchase invoice entry (batch, MRP, expiry, rates, GST) → stock + supplier ledger
   ──► Payment voucher / cheque issue ──► Supplier outstanding cleared
   ──► (Exceptions) Purchase return / debit note · expiry & damage claim to supplier
```

### 6.2 Order-to-cash
```
Rep takes order on mobile app / web order / phone order / quotation
   ──► Sales order (pending-order list, stock check, approval for rate or discount changes)
   ──► Pick slip ──► Checking & packing ──► Sales bill (or DC → bulk DC-to-bill)
   ──► E-way bill / e-invoice ──► Dispatch (truck/lorry, delivery-boy tracking, delivery ack)
   ──► Receipt voucher (cash / cheque / mobile collection, approved receipts)
   ──► Customer outstanding & ageing ──► Over-due statement / interest debit note
   ──► (Exceptions) Sales return → credit note · replacement · expiry return
```

### 6.3 Stock control
Opening stock → daily movements (stock ledger) → adjustments (wastage, theft, repacking,
short/excess, split) → godown/branch transfers → physical stock audit (count, discrepancy, approve)
→ near-expiry and non-moving lists → expiry returns.

### 6.4 Production (food / ice-cream style)
Conversion & BOM (kit) master → production target/plan → issue raw material → QC →
finished-goods entry (new batch) → costing reports (detailed/summary, food costing, variance).

### 6.5 Schemes, pricing and loyalty
Price list / customer-wise rates / category-wise rate change → offer entry (scheme rules, validity,
target customers) → applied automatically on billing → claim report to manufacturer → loyalty points
on bills → redeem gifts.

### 6.6 Period processes
- **Day opening** (at login) and **Day end** (inventory and accounts): lock the day, exception
  reports (tax changed, rate changed, discount changed, rep changed, cancelled bills, sales vs DC)
- **Month end** (inventory and accounts)
- **Year begin / year end**: new year DB, carry forward balances and stock, post-year-end audit
- **Backup / restore, data verification, re-sync, re-install backup**

### 6.7 GST compliance
Tax master with ledger mapping → every bill and purchase stores CGST/SGST/IGST/cess per line →
GSTR-1 (HSN summary, B2B/B2C), GSTR-2/2A/2B reconciliation (missing invoices, missed credit
notes), reverse-charge posting, TRAN-1/TRAN-2 transition forms, e-way-bill report, GST filing
utility, GST config change history.

---

## 7. Reports

The reference has ~600 reports. Group them like this in the new app; most are the same query
with different *group-by* and filters, so build **one report engine** (see 11.3).

| Group | Representative reports |
|---|---|
| **Sales – analysis** | Sales register (date/invoice/tax-wise), day vs item, invoice vs item, product/batch-wise, customer/product-wise, customer month-wise, cumulative sales, category-wise, HSN sales summary, non-purchasing customers, demand forecast, e-way-bill HSN/tax report |
| **Sales – rep / area / company / doctor** | Rep-wise sales, collection, commission, incentive, target vs sales; area-wise turnover; company (manufacturer) / area / customer / product combinations |
| **Pick slips & dispatch** | Rep/invoice/godown/area-wise pick slips, dispatch vs invoice |
| **Returns** | Sales-return register, product/customer return analysis, replacement report |
| **Tax / statistics** | Tax payable registers, tax-code-wise sales, month-wise tax, IGST sales, scheduled-drug sales, billing efficiency |
| **Day-end exception reports** | Tax/rate/discount/rep changed invoices, cancelled bills, special rates |
| **Purchase** | Purchase register, supplier/invoice-wise, product/batch-wise, month-wise, different rate/tax purchases, cancelled, free & replacement received, GSTR-2 HSN summary, goods-receipt report |
| **Stock** | Stock ledger (detail/summary/horizontal), company/product/batch stock, supplier/manufacturer stock, **age-wise stock**, rack-wise stock, daily movement, weighted-average stock, stock & sales (with re-order customisation) |
| **Expiry** | Short-expiry list, non-moving, expiry stock by company/product/batch |
| **Re-order** | Pending orders, PO summary, SO vs supply, quotation vs supply, re-order list, indent list, availability |
| **Production** | Plan, BOM, costing, variance, production audit, QC status, kit preparation |
| **Price & offers** | Price list (with margin), customer-wise price list, offer list/details, claim report, special rate/discount |
| **Loyalty, container, parcel** | Card summary/details, container status, truck details |
| **Profit** | Profit by date / rep / customer / invoice / product / batch / company |
| **Common lists** | Customers, suppliers, products, taxes, manufacturers, areas, locked customers, outstanding summary/details, opening-stock entries |
| **Accounts** | Ledger, multi-party ledger, outstanding (customer, supplier, rep, area, ageing, credit-days), day book, cash book, bank book, journal book, trial balance, P&L, balance sheet, cheque reports, BRS, confirmation of accounts, interest calculation |
| **Analysis / dashboard** | Pivot-style analysis (sales, purchase, rep, area, product flow, company), dashboard charts, "My reports", advanced report builder |
| **Mobile-app reports** | Rep order summary, no-order customers, rep visited area (map), distance travelled, mobile collections, receipt approved/rejected |

Every report supports filters, export to Excel (optionally password-protected), print, e-mail, and
saving as a favourite.

---

## 8. Accounts module

### 8.1 Chart of accounts (default groups in the reference)
```
Trading ─ Direct Expenses, Purchases, Sales, Direct Incomes
Profit & Loss ─ Indirect Expenses (Admin, Employee, Printing & Stationery, Repairs, Telephone,
                Other, Discount Payable, Misc. Expenditure) · Indirect Incomes (Discount Receivable, Other Income)
Liabilities ─ Capital (Reserves & Surplus) · Loans (Secured / Unsecured) · Current Liabilities
              (Duties & Taxes, Provisions, Sundry Creditors → Suppliers / Other Suppliers / Transporters,
              Account Payable, Bank OCC) · Provision for Tax · Branch & Divisions (Inwards / Outwards) …
Assets ─ Fixed Assets (Land & Buildings, Vehicles, Furniture, Plant & Machinery) · Current Assets
         (Cash, Bank, Cheques-in-hand, Sundry Debtors → Customers / Other Customers / Third-party finance /
         Coupon vendor, Receivables, Loans & Advances → Deposits / Loans) · Investments · Stock in Hand · Depreciation
```
Customers and suppliers are ledgers inside this tree (one shared *accounts master*).

### 8.2 Voucher types
Payment, Receipt, Purchase, Purchase Return, Sales, Sales Return, Journal, **Contra**, Debit Note,
Credit Note, plus inventory-posting types: Expiry Return, DC In/Out, Wastage, Theft, Repacking,
Short/Excess, Opening Stock, Stock Adjust, Purchase/Sales Cancellation, Split In/Out, Transfer In/Out,
Return cancellations, **Cheque Return**. Each voucher type has its own numbering series.

### 8.3 Accounts screens
Voucher entry (single and multi-company), rep-wise and reference-no-wise collection entry,
manufacturer-wise voucher entry, route note and route-note collection, cancel voucher, bank
reconciliation (BRS) with alerts, cheque issue / status / return / post-dated cheques, interest
calculation → raise debit note, interest to depositors, expense sheet.

The ledger posting row (`LEDGER`) holds: ledger code, voucher no./date/type, narration,
cheque no./date, bank, Dr/Cr amounts, clearance date, counter-party, rep, currency and exchange
rate, payment instrument / tender, document no., entered by.

---

## 9. Security (users, roles, rights)

- **Users / employees:** user id, password, full name, job title, phone, e-mail, mobile, role,
  reporting-to, active flag, security question, joining date, desktop/web/mobile access flags,
  login-time window, OTP verification, force password change.
- **Roles** seen: System Admin, Security Admin, Counter Manager, Web-order Customer, Web-order Rep,
  Web-order Salesman, E-commerce, HQ access.
- **Menu rights:** role ↔ menu mapping, exceptional (per-user) menus, hidden menus per profile,
  optional **extra password per menu**, screen-level operations (add/edit/delete/print).
- **Approvals:** PO approval user mapping, rate/discount change approval on orders, physical stock
  audit approval, mobile receipt approval.
- **Audit:** audit viewer report, transaction audit, modified-remarks reports, config-change
  history, deleted-records log.

---

## 10. Tools, Utility, Help (supporting functions)

| Area | Functions |
|---|---|
| Printing | Pre-printed bill and cheque layout designer, print design tool, bulk printing (bills, DCs, memos, stock-out, SR, vouchers, claims), unprinted-bill list, barcode device set-up and **barcode printing** |
| Period / maintenance | Day end, month end, year begin, monthly sales partition, data-verification tool, item merge, customer merge, HQ merge manager, backup and backup path, re-install backup, complete re-sync, prepare for re-install, practice-data clean-up |
| Import / export | Import masters, purchase-invoice import (supplier files/XML), sales-invoice / sales-order / sales-return import, Tally adapter / exporter, Excel↔SQL |
| Settings | **Options** (old and new), Security Manager, Common Settings, transaction prefix (bill numbering), hide columns, mail configuration, SMS alert history, Unicode (regional-language) mapper |
| Compliance | VAT reporter, GST filing and upgrader, TRAN-1/TRAN-2, C-form transactions, GST reverse-charge posting |
| Misc | Attendance, invoice tracking, coupon claims, message, wallpaper, calculator, calendar, notepad, address book, search bills, search accounts, stock look-up, run-select (SQL query tool) |
| Help | About, online help, how-to guides, product tour, update to new release, web-order link, GSTIN portal |

---

## 11. Blueprint for the new application

### 11.1 Recommended stack (web-first, works for one shop or many)
- **Frontend:** React + TypeScript, keyboard-first grid for billing (Tab/Enter navigation, F-key shortcuts, barcode input)
- **Backend:** Node.js (NestJS) or Java (Spring Boot), with a REST/GraphQL API
- **Database:** PostgreSQL (you already have it installed) with `company_id` and `fy_id` on every business table
- **Offline counter (optional):** Electron or a PWA with local cache and sync
- **Mobile rep app:** React Native / Flutter on the same API
- **Reports:** SQL views plus a generic report engine (column picker, group-by, filters, Excel/PDF export)

### 11.2 Core data model (clean version of what the reference stores)

```
company(id, name, address, gstin, state_code, pan, fssai, fy_start, base_currency …)
financial_year(id, company_id, start_date, end_date, status)
location(id, company_id, type[branch|godown], name)
user(id, login, password_hash, name, role_id, active …)  role(id, name)  role_menu(role_id, menu_id, can_add, can_edit, can_delete, can_print)
menu(id, parent_id, name, screen_key, sequence, edition, addon_module)
setting(key, scope[global|role|user], scope_id, value)
account_group(id, parent_id, name, nature[asset|liability|income|expense])
ledger(id, group_id, name, type[customer|supplier|bank|cash|general], gstin, state_code, credit_limit, credit_days,
       opening_balance, dr_cr, rep_id, area_id, category_id, price_list_id …)
area(id, parent_id, name, type)  rep(id, name, reporting_to, target, commission_pct, user_id)
manufacturer(id, name, margins, credit_days …)  product_category(id, name)  customer_category(id, name, bill_rate_rule)
tax_code(id, name, igst, cgst, sgst, cess, exempt, sales_ledger_id, output_tax_ledger_id, purchase_ledger_id, input_tax_ledger_id …)
product(id, code, name, manufacturer_id, category_id, hsn, tax_code_id, uom, pack, case_qty, mrp, ptr, pts,
        reorder_level, min_qty, max_qty, shelf_life_days, schedule_flags, barcode, active …)
product_offer(id, product_id, tier, buy_qty, free_qty, disc_pct, rate, valid_from, valid_to)
batch(id, product_id, batch_no, expiry, mfg_date, mrp, purchase_rate, sale_rate, cost_rate)
stock(location_id, batch_id, qty, free_qty)                 -- current balance
stock_movement(id, date, location_id, batch_id, qty_in, qty_out, value, source_type, source_id)  -- stock ledger
doc_series(id, doc_type, prefix, next_no, fy_id)
doc_header(id, doc_type[SO|QUO|PROFORMA|SALE|SRET|DC|PO|GRN|PUR|PRET|CN|DN|ADJ|TRF|PROD|…], series_id, doc_no, date,
           party_ledger_id, rep_id, area_id, location_id, place_of_supply, gross, discounts, taxable, cgst, sgst, igst, cess,
           round_off, net, status, ref_doc_id, eway_bill_no, einvoice_irn, created_by …)
doc_line(id, header_id, product_id, batch_id, qty, free_qty, rate, mrp, disc_pct, disc_amt, scheme_id, taxable,
         tax_code_id, cgst, sgst, igst, cess, net, cost_rate, ref_line_id)
voucher(id, type[PAY|REC|JOU|CON|…], series_id, no, date, narration, source_doc_id)
voucher_line(id, voucher_id, ledger_id, dr, cr, cheque_no, cheque_date, bank, instrument, clearance_date)
bill_allocation(voucher_line_id, doc_header_id, amount)     -- bill-wise outstanding / ageing
scheme(id, name, type, rules_json, valid_from, valid_to, target)  loyalty_program(…)  loyalty_points(…)
bom(id, finished_product_id, yield)  bom_line(bom_id, product_id, qty)  production(…)
audit_log(id, user_id, table, row_id, action, before_json, after_json, at)
```

Using one `doc_header`/`doc_line` pair for all document types (with `doc_type`) avoids the reference
product's duplication (`sales`, `tsales`, `salespart`, `cancelsales`, `pur`, `Tpur`, `ntpur`, …) and makes
conversions (SO → bill, DC → bill, PO → GRN) a matter of linking `ref_doc_id`.

### 11.3 Engines to build once and reuse
1. **Document engine:** numbering series, header/line grid, tax calculation (intra-state CGST+SGST
   vs inter-state IGST by place of supply, inclusive/exclusive, cess, MRP abatement), discounts,
   scheme application, rounding, conversion between document types, cancellation, printing
2. **Posting engine:** maps each document type to stock movements and ledger postings (via the
   tax-code ledger mapping), so reports are always consistent
3. **Batch picker:** FEFO (first-expiry-first-out) suggestion, near-expiry warning, negative-stock rule
4. **Report engine:** saved definitions (columns, filters, group-by, totals), export, schedule, favourites
5. **Settings engine:** global, role and user options, read through one cached service
6. **Permission engine:** menu and screen-operation rights, approval workflows, per-menu password
7. **Period engine:** day end, month end, year close with carry-forward and locks

### 11.4 Suggested build phases
| Phase | Scope |
|---|---|
| **1 – MVP** | Company/FY set-up, users and roles, masters (product, batch, customer, supplier, tax, category, area, rep), purchase, sales bill, sales/purchase return, credit/debit notes, stock ledger, receipts/payments, outstanding, GST registers, basic reports, printing |
| **2 – Distribution** | Sales orders and quotations, DCs and conversion, PO and indent, re-order, pick slips and dispatch, schemes and offers, customer-wise rates, physical stock audit, godown transfer, expiry management |
| **3 – Accounts and compliance** | Full voucher entry, BRS, cheques, trial balance, P&L, balance sheet, GSTR-1/2B reconciliation, e-way bill and e-invoice, day/month/year end |
| **4 – Extensions** | Production and QC, loyalty, multi-company billing, branch transfer and HQ sync, rep mobile app and web orders, dashboards, imports (purchase invoice files, Tally export) |

---

## 12. Screen designs (observed on screen)

These are the actual layouts seen in the reference app. Use them as a functional checklist; design your own look.

### 12.1 Common pattern for every master screen
- **Left:** search box + full record list, *Sort by* options, record counter ("Rec. 1/23"), mode indicator (View / Edit)
- **Right:** tabbed form
- **Bottom toolbar:** **F3 New · F4 Modify · F5 Delete · F6 Save · F7 Cancel · F8 Print**. The screen opens in
  *View mode*; F3/F4 switch to edit mode, and only then are Save/Cancel enabled
- Required fields marked with a red asterisk
- Look-up fields show `NAME^code` and have a "…" picker; related masters can be created inline ("New Rep",
  "New Area", "New Cust. Cat." …) without leaving the screen

### 12.2 Product master (5 tabs)
| Tab | Fields |
|---|---|
| **General** | Allow: Billing, Sales Return, Inward, Purchase · Active · Inclusive Tax · Pcode* · Allow online order/bill · Name* · Alt name · Company/Division* · Default supplier · Alias code · Unit per case · MFR · PTR · Packing* (n × n) · Box packing · Recent cost rate · MFR material code · Rate increase % · Product manufacturer · Return days · Allow cancel. **Batch grid** (read-only): Batch no, Qty, Free, Sale rate, MRP, Net rate, Expiry, Offer, Last purchase. **Tiles:** Offer, Offline qty, Total stock, Stock value, Current-month sales, Last-month sales |
| **GST** | HSN code · GST code* · Purchase tax on (purchase rate / MRP) · Purchase abatement % · Sales tax on (sales rate / MRP) · Sales abatement % · GST UOM code · Tax slab · "Show old MRP on print" (GST-rate-change transition) |
| **Pack & Tax** | Legacy VAT sales/purchase tax · Category · Medicine type · Sales / Purchase / Report / Final packing · Rack no · Multiples in billing · Max discount · Flags: DPCO, HQ order, FSSAI, Non-MRP, CST-exempt, No commission, Allow replacement, **No discount at all**, Schedule H · Barcode type/profile · Max cash disc %. **Multi-pack grid:** Sales? · Purchase? · Pack name · Pack code · Qty per pack · Rate · Amount |
| **Others** | *Item controls:* max sale qty per customer and per rep (per period), max sale value, min billing qty, purchase disc, sales disc, min margin %, last sale date, create date, commodity, commission per qty. *Re-order:* min stock, max stock, re-order ratio. *Auto rate calc:* category, margins (retail %, wholesale %), duty %, MRP/duty-inclusive flags. Flags: high-alert drug, rate changeable in billing. **Scheme grid:** product-wise or batch-wise, optional customer category; rows Qty → Free qty / Disc % / Grade rate / Offer rate; max offer qty; valid from–to |
| **Details** | L × W × H, gross weight, shelf life, shelf life %, min shelf life, volume per base unit*, UOM, selling-price policy (batch master / …), conversion type, production yield % and waste %, packed config, batch config, preparation status, location, item selection mode, daily audit, FSSAI no., "change selling rate and MRP for all batches". **Purchase flat-offer grid** (supplier scheme when buying) |

### 12.3 Customer master (7 tabs)
Tabs: **General · Sales · Outstand · Others · Web Access · Delivery Address · Sales Order**.
Sort list by name, code, area, rep, cell, alias, market beat, sales beat, delivery beat. A built-in **CASH BILL**
customer (code 0000) exists for walk-in sales.

*General tab:* bill type (Cash/Credit), status, code*, title + name*, street, address, city, district, landmark,
PIN, contact, phone/fax, **cell no. [alert]** (for SMS), phone, e-mail, Aadhaar, alias code, CST tax %, tax area
(local / inter-state), **credit limit, credit days, max due bills, due days, interest % on overdue**, goods-TCS
exempt, GST exempt, TCS/TDS applicable, rep*, customer category*, bank*, transport. Right side: allow returns,
allow billing, partner tag, show in HQ, less excise for disc, allow product disc from offer, drug licence 1*/2*,
DL expiry, CST no, TIN, **GSTIN* with "Lookup (F9)"** from the GST portal, PAN, FSSAI, other licence numbers,
rep commission %, rate increase %, currency, DPCO disc %, cash disc %, credit disc %, doctor reg. no, save as
single ledger, sales area*, market*, sales beat*, delivery beat*, **GST registration type***, place of supply,
customer group, SMS consent (Yes/No).

*Sales tab:* month-wise bar chart and table of Sales, Sales Returns and Collections with totals.
*Other tabs* (not opened): bill-wise outstanding, web-order login, multiple ship-to addresses, pending sales orders.

### 12.4 Sales Bill (full-screen, keyboard-driven)
- **Header:** bill series (e.g. "SA") + number · Type: Credit/Cash bill · Bill date · **F3 = new customer on the fly** ·
  search by phone no. · customer code · name · address · street · place · rep (F7 to change) · No. of items · Total qty
- **Totals panel:** Cash disc %, Special disc %, Freight (±), **Credit note (−)** and **Debit note (+)** adjustment,
  customer's total balance, SR no. (adjust a sales return). Computed: Goods value, Special disc amt, Cash disc amt,
  Product disc amt, GST amt, SR amount, Freight tax %, and a large **Bill Amount**
- **Item grid:** No · Product name · Packing · Batch · Qty · Free · Rate · Tax % · P.Disc · Amount · Mfr · DC ·
  Disc. amount · tax amounts · Goods value · Product code · Special disc amt
- **Side panel:** Direct supply / Lorry supply flags and **Pending vouchers** for the chosen customer
  (DCs, unpaid bills, sales returns, incomplete bills, expiry returns)
- **Main keys:** F2 Save · F3 Alt menu · F4 Indent · F5 Change item · F7 Offer menu · F8 Delete item · Esc Exit
- **Full shortcut list (Alt+F1):**

| Key | Action | Key | Action |
|---|---|---|---|
| Shift+C | Bill checked by | Ctrl+Q | Change offer details |
| Shift+H | Hide columns | Ctrl+R | All-customer rate history |
| Shift+L | Change LR date | Ctrl+S | Sales-return item adjust |
| Shift+P | Purchase history | Ctrl+X | Currency calculator |
| Shift+R | Rate history (this customer) | Alt+C | Convert order type |
| Shift+S | Change supply mode | Alt+P | Show profit |
| Shift+E | Last 90 days' sale history | Shift+F3 | Show product kit |
| Ctrl+I | Stock audit | Alt+R | Batch-wise rate master |
| Ctrl+L | Change lorry supply | F6 | Substitute items |
| Ctrl+N | Change net rate | F7 | Change remarks |
| Ctrl+O | Change offer rate | Alt+Q | Search window |
| Ctrl+P | Convert pending order to bill | Ctrl+T | Purchase → bill / running bill → DC |
| Ctrl+H | Invoice history | Shift+D | Delivery address |
| Ctrl+Y | Old bill → new bill | Alt+E | Export bill details |
| Alt+D | Generate rebill | Alt+M | Change mfr (mfr-wise billing) |
| Ctrl+E | Generate e-invoice | Ctrl+U | Document upload |

- **After the customer is chosen:** the bill number is assigned, the header shows due days, credit days and GST
  status, the balance fills in, and unpaid bills are flagged in red ("UP: 1 Bills")
- **Batch pop-up:** after the product is picked (packing and product code fill in), a *Batch* window lists
  every batch with stock: Sno · batch · Qty · Free qty · rate · MRP · expiry, a filter row on top, record count and
  internal batch id. Enter picks the batch and moves to Qty
- **No-stock help:** a product with nil stock shows "No Products Currently Available (Nil Stock)" plus a
  **"Possibilities" panel** listing likely causes and where to fix them (manufacturer inactive, product inactive).
  Contextual fix-it hints like this are worth copying for every common error
- **Flow:** select customer → outstanding and pending documents appear → add items (product → batch →
  qty/free → rate from batch, customer rate or offer) → bill-level discounts, freight, CN/DN/SR adjustments →
  F2 Save → print

### 12.5 Purchase (full-screen)
- **Header:** purchase no. (auto) · date · purchase type (local / inter-state / import …) · manufacturer ·
  bill type (credit/cash) · **supplier's invoice no., date and invoice amount** · cash disc % / amount ·
  supplier code, name, address, PIN/GSTIN, total outstanding · parcel no. · items · total qty ·
  **Different Amt** (entered invoice amount vs computed total, must reach 0) · total bills
- **Item grid:** Sno · Product · Packing · Batch · Qty · Free · Purchase rate · Sale rate · MRP · P.Disc % ·
  Mfg date · Expiry · Tax % · Offer · Tax amt · Amount
- **Price-check strip** for the current line, *This purchase* vs *Last purchase*: Qty, Free, Goods value,
  Disc, Tax, Net, Profit, wholesale %, retail %, MRP value, Cash disc, Cost, Cost incl. free, Net, Net incl. free,
  PTR, PTS, Purchase rate, Sale rate
- **Footer:** *Add:* goods value, packing charge, tax paid, insurance, freight tax → invoice amount.
  *Less:* cash disc, product disc, special disc, freight tax %, debit-note no./amount.
  *Others:* −credit, +debit, freight, coin adjust (round-off), credit-note no./amount → **Net payable**.
  *GST summary* per slab (0 %, 5 %, 12 %, 18 % …): taxable value and GST; MRP value
- **Keys:** Esc Exit · F2 Save · F3 MRP search · F4 Offer menu · F5 Change item · F8 Delete item ·
  Ctrl+S Purchase return adjust · Ctrl+P pull from PO · buttons Parcel, PO, Add product
- The first time Purchase is opened, an online guided product tour opens in the browser

### 12.6 Accounts: a separate program
Choosing **Accounts → Voucher Entry** launches a **separate accounting application** (AccountsEasy 5.0) that
shares the database. It has its own menu bar (**Master · Transactions · Banking · Process · Settings · Reports ·
Tools · Help · Exit**), toolbar, menu search and recent/favourite menus, and works at **company + division** level.
Inventory documents are posted into it in the background (the "posting log" in the inventory app's status bar).

**Transactions menu:** Payment ▸ · Receipt ▸ · Purchase (Ctrl+F5) · Sales ▸ · Journal (Ctrl+F7) · Contra (Ctrl+F8) ·
Debit Note ▸ · Credit Note ▸ · Bill-wise Receipts (Ctrl+F11) · Bill-wise Payments (Ctrl+F12) · Pre-approval process ·
Incomplete entry (Ctrl+I) · Template voucher (Ctrl+T) · Memo voucher · Approval pending · Auto-scheduled
transactions · Bill inquiry & proposal · Pending pre-approved transactions · Route note · Route-note collection ·
collection settlement · collection report / detail / summary · Voucher reprint.

**Master menu:** Company · Group · Ledger master (Ctrl+L) · Cheque book · Bank list (customer) · RTGS/NEFT
beneficiary master · Ledger beneficiary import · Narration · Transaction templates · Opening balance entry ·
Voucher type settings · Transaction prefix settings · Category ▸ · Location · Statutory master ▸ · Budget ·
Division master · Payment/expenses schedule · Credit limit enhancement.

**Banking menu:** Cheque deposits · Cheque printing · Cheque issue · Cheques in transit · Cheque bounce ·
Cheque re-present · Bank reconciliation statement · Quick cheque print · Track cheque · Bank payment advice ·
Connected banking · Download e-bank statement · Online payment status.

**Process menu:** Account merge · Day-end · Month-end · Year-end · Voucher-number regeneration · Data merge ·
**Audit freezing** (lock a period once audited).

**Settings menu:** Company/financial period settings · Configuration · User-wise configuration · Other common
configuration · Discount slab settings · Voucher rule · Themes · User notes · Chat window · **Function-key
settings** (re-mappable shortcuts) · Item re-sync / stock adjustment · Tax-filing service authentication.

**Reports menu:** Home page · Daily reports ▸ · Account books ▸ · Outstanding ▸ · Registers ▸ · Banking/cheque
reports ▸ · Ledger reports ▸ · Receipt/payment reports ▸ · Trial balance · Profit & loss · Balance sheet ·
Miscellaneous ▸ · Cash flow · Funds flow · Projected cash flow · Accounting ratios · Statutory reports ▸ ·
Exceptional reports ▸.

**Tools menu:** Calculator (Ctrl+C) · Audit viewer ▸ · Doctor ▸ (diagnostics) · Print design · Security manager ·
User privileges · Freeze auditing log · Ledger-wise comments (Ctrl+D) · Tally integration ▸.

**Voucher screen layout** (Template Voucher): Account · Voucher date (with weekday) · Voucher no. · Ref. no. ·
Ref. date · grid **Ledger | Balance | Debit | Credit** (live balance shown per ledger) · document attachment
(Ctrl+Shift+F8) · bank name · bank ref./UTR no. · cheque no. · cheque date · branch · narration.
Keys: F3 New · F6 Save · F7 Clear · F8 Key settings · F12 Exit.

**Build note:** in the new app keep accounts as a **module inside the same application**, but keep the
"posting engine" boundary (section 11.3) so inventory never writes ledgers directly.

### 12.7 Menus as actually shown in the Professional edition
The full menu tree (Appendix A) is filtered by edition, add-ons and role. What the user really sees is much
shorter, for example:
- **Master:** Customer (Ctrl+C) · Supplier · Product (Ctrl+D) · Packing · Tax · GST tax master · Branch ·
  HSN vs GST mapping · Godown · Currency · Bank · MFR/Company | Executive · Designation | Area/Beat · Transporter |
  Customer-wise rate setting · Product category (Ctrl+Shift+R) · Customer category · Area type · Tax category ·
  Price master · Tax slab master · PO approval–user mapping
- **Tools:** Pre-print bill setting · Bulk printing ▸ · Unprinted bill · Bill acknowledgment report · Attendance ·
  Attendance report | Day-end process ▸ · Month-end process ▸ · VAT commodity · GST reverse-charge posting | Options ▸

Build: generate menus from a menu table filtered by **edition/licensed modules → role rights → user exceptions**.

### 12.8 Settings screen ("Business Configuration")
A separate configuration window opened from **Tools → Options**:
- **Left accordion:** Masters Setting · Sales · Purchase · Accounts · Common Setting · Approval config.
  *Sales* contains: Billing · Common settings · Bill print setting · Bill offer settings · Billing rate setting ·
  Item-wise option · Proforma setting · Sale return
- **Right:** page title, **search box for any setting**, grid *# · Particulars · Value* (tick box, dropdown or number)
- **Bottom tabs for the selected setting: Help · Example · SideEffects**, which explain what it does, show an
  example and warn what else it changes. Save / Exit
- *Sales → Billing* settings (first 13): cash-or-credit option on bill · default bill type (Credit) · take from
  customer master · bill date changeable · allow modifying bills · modify / delete previous-dated bills ·
  modify / delete already-printed bills · re-use cancelled bill numbers · show outstanding while billing ·
  remarks on all bills · show profit while billing …

- *Purchase:* a single page "Purchase Settings". *Approval config:* voucher approval, discount/rate approval,
  purchase-order approval and credit-limit approval on sales orders, all **approved from the owner's mobile app**
- *Masters Setting:* Additional Settings (currency words for amount-in-words, octroi base, HO sync interval, large
  search font, purge unsupplied indents), Master Settings (auto-numbering of product and customer codes, fields
  that only head office may change, auto customer↔manufacturer mapping, mandatory DL expiry), General settings

**The full list (809 settings on 25 pages) is in [Appendix-C-Settings.md](Appendix-C-Settings.md).** The biggest
pages: Purchase (108), Billing (86), General (83), mobile rep app (65), Sale Return (55), Sales common (43),
stock-and-sales report options (42), Accounts (42), Branch transfer (36), Item-wise options (30).
Themes worth building in from day one:
- **Edit/delete control:** modify or delete previous-dated, printed or cheque-deposited documents; re-use cancelled numbers
- **Validation:** mandatory expiry/MRP on purchase, HSN length, block sale near expiry (n days) and warn earlier,
  min-margin control, block billing after n days of incomplete entries or offline stock
- **Credit control:** credit-limit / credit-days approval (from HQ or the owner's phone) before order → bill
- **GST e-invoice:** generate, auto-upload on save, block printing until the IRN is received
- **Pricing source:** price master, pack-wise rate, price policy, area-wise rate, billing on MRP − %, offer rules
  (e.g. give a discount instead of free goods when only half the offer quantity is reached)
- **Order conversion:** merge several orders into one bill, max items per bill, same-month conversion only,
  batch with enough stock picked first
- **Documents and printing:** attach PDFs to transactions, bill print content, pick-slip rules, 80-column reports
- **Stock valuation:** weighted-average cost, with/without free goods and tax
- **Audit:** audit logging for critical operations

Build: store settings as rows (*key, section, page, type, default, help, example, side-effects*) with values per
company / role / user, and render this screen generically from that table.

---

## 13. Glossary
**PTR** price to retailer · **PTS** price to stockist · **MRP** maximum retail price · **DC** delivery
challan · **GRN** goods receipt note · **SO/PO** sales/purchase order · **Indent** internal purchase
request · **Beat** a rep's daily route · **C&F** carrying & forwarding agent · **FEFO** first expiry
first out · **BRS** bank reconciliation statement · **Free qty** scheme quantity given free.

---

## 14. Not yet seen on screen
Done: login, main screen, Product master (all tabs), Customer master (General, Sales), Sales Bill (all
shortcuts, batch pop-up, no-stock help), Purchase, the accounts app (all 7 menus, voucher layout), visible
Master and Tools menus, the settings screen (structure and first billing page).

Still open (both apps run as administrator, so each screen must be opened by hand):
1. Offer pop-up in a sales bill (needs a product with an active offer)
2. Customer tabs: Outstand, Others, Web Access, Delivery Address, Sales Order
3. Bill-wise receipt adjustment pop-up in accounts
4. Current *values* of every setting (Appendix C lists names and help; values were seen only on the pages opened)
5. Day-end screen (open only to look, don't run it) and the bill print layout
