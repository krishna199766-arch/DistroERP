# Module Build Catalog: Distribution & Wholesale ERP

**Date:** 28 Nov 2026
**What this is:** every module your own application can have, worked out from studying the reference
product. Each module lists what it does, the screens to build, its key rules, what it depends on,
which phase it belongs to, and a rough size.
**Read with:** [Distribution-ERP-Functional-Spec.md](Distribution-ERP-Functional-Spec.md) (detailed fields and
screens) and Appendices A–C (menus, tables, settings).

**Size key** (one experienced full-stack developer): **S** ≈ 1 week · **M** ≈ 2–3 weeks · **L** ≈ 4–6 weeks · **XL** ≈ 2–3 months.
**Phase key:** **P1** core MVP · **P2** distribution features · **P3** accounts & compliance · **P4** extensions.

---

## 1. Module map

```
                         ┌──────────────────────────────────────────────┐
  FOUNDATION             │ 1 Platform & Company · 2 Users/Roles · 3 Settings · 4 Menu & Navigation │
                         └──────────────────────────────────────────────┘
                                              │
  MASTERS          5 Product & Batch · 6 Party (Customer/Supplier) · 7 Tax & GST · 8 Territory & Sales Team
                                              │
  ENGINES          9 Document Engine · 10 Stock Engine · 11 Posting Engine · 12 Pricing & Scheme Engine
                                              │
  TRANSACTIONS     13 Purchase · 14 Sales Billing · 15 Orders & Quotations · 16 Returns & Notes
                   17 Delivery Challan · 18 Stock Control · 19 Warehouse & Transfer · 20 Expiry & Damage
                                              │
  ACCOUNTS         21 Vouchers · 22 Receivables/Payables · 23 Banking & Cheques · 24 Books & Final Accounts
                                              │
  COMPLIANCE       25 GST Returns · 26 E-Invoice & E-Way Bill
                                              │
  INSIGHT          27 Report Engine · 28 Dashboards
                                              │
  EXTENSIONS       29 Production & QC · 30 Loyalty · 31 Multi-company Billing · 32 Branch/HQ Sync
                   33 Rep Mobile App · 34 Customer Web Ordering · 35 Owner Approvals App · 36 Dispatch & Logistics
                   37 Printing & Barcode · 38 Import/Export & Integrations · 39 Period Closing · 40 Audit & Backup
```

---

## 2. Summary table

| # | Module | Phase | Size | Depends on |
|---|---|---|---|---|
| 1 | Platform, company & financial year | P1 | M | – |
| 2 | Users, roles & permissions | P1 | M | 1 |
| 3 | Settings (business configuration) | P1 | M | 1, 2 |
| 4 | Menu, navigation & search | P1 | S | 2 |
| 5 | Product & batch master | P1 | L | 1, 7 |
| 6 | Party master (customer, supplier) | P1 | M | 1, 8 |
| 7 | Tax & GST master | P1 | S | 1 |
| 8 | Territory & sales team | P1 | S | 1 |
| 9 | Document engine | P1 | L | 1, 3 |
| 10 | Stock engine | P1 | M | 5, 9 |
| 11 | Posting engine (inventory → accounts) | P1 | M | 7, 9, 21 |
| 12 | Pricing & scheme engine | P1 → P2 | L | 5, 6 |
| 13 | Purchase | P1 | L | 9–12 |
| 14 | Sales billing | P1 | XL | 9–12 |
| 15 | Orders & quotations | P2 | M | 14 |
| 16 | Returns & credit/debit notes | P1 | M | 13, 14 |
| 17 | Delivery challan | P2 | M | 14 |
| 18 | Stock control & audit | P2 | M | 10 |
| 19 | Warehouse (godown) & branch transfer | P2 | M | 10 |
| 20 | Expiry & damage management | P2 | M | 16 |
| 21 | Vouchers (payment, receipt, journal, contra) | P1 | M | 1, 7 |
| 22 | Receivables & payables (bill-wise) | P1 | M | 21 |
| 23 | Banking & cheques | P3 | M | 21 |
| 24 | Books & final accounts | P3 | M | 21 |
| 25 | GST returns & reconciliation | P3 | L | 13, 14, 16 |
| 26 | E-invoice & e-way bill | P3 | M | 14 |
| 27 | Report engine | P1 → P3 | L | 9 |
| 28 | Dashboards | P2 | M | 27 |
| 29 | Production, BOM & QC | P4 | L | 10, 13 |
| 30 | Loyalty programme | P4 | M | 14 |
| 31 | Multi-company billing | P4 | M | 14 |
| 32 | Branch / head-office sync | P4 | XL | all |
| 33 | Sales rep mobile app | P4 | XL | 15, 22 |
| 34 | Customer web ordering | P4 | L | 15 |
| 35 | Owner approvals app | P4 | M | 3, 15, 21 |
| 36 | Dispatch, pick slips & logistics | P2 | M | 14, 17 |
| 37 | Printing, print designer & barcode | P1 → P2 | L | 9 |
| 38 | Import / export & integrations | P2 → P4 | M | 5, 13, 14 |
| 39 | Period closing (day, month, year) | P3 | M | 10, 21 |
| 40 | Audit trail & backup | P1 → P3 | M | 1 |

**Rough total:** P1 ≈ 6–7 months · P2 ≈ 3 months · P3 ≈ 3 months · P4 ≈ 6+ months for one developer.
A team of 3–4 can bring P1 to roughly 2–3 months.

---

## 3. Foundation modules

### 1. Platform, company & financial year · P1 · M
**Does:** holds companies (and divisions), financial years and locations; every record belongs to a company and year.
**Screens:** company create/modify/view, year list, location list, login with company + year selection.
**Rules:** one active year at a time per login; a closed year is read-only; numbering resets per year.
**Data:** company, division, financial_year, location.

### 2. Users, roles & permissions · P1 · M
**Does:** users, roles, menu rights and approval rights.
**Screens:** user master, role master, role ↔ menu grid (view/add/edit/delete/print), user exceptions, change password.
**Rules:** password hashing, optional extra password per menu, login-time window, lock after failed attempts,
"practice/demo user" with sample data.
**Data:** user, role, role_menu, user_menu_exception.

### 3. Settings (business configuration) · P1 · M
**Does:** hundreds of switches that change behaviour without code changes.
**Screens:** sectioned list (Masters, Sales, Purchase, Accounts, Common, Approvals) with search, and a
Help / Example / Side-effects panel for each setting.
**Rules:** value at company, role or user level (most specific wins); cached; changes are audited.
**Seed list:** [Appendix-C-Settings.md](Appendix-C-Settings.md). Start with ~60 that matter for P1.

### 4. Menu, navigation & search · P1 · S
**Does:** builds the menu from a menu table filtered by licence → role → user.
**Screens:** main menu, **menu search box**, recently viewed, favourites, keyboard shortcuts.

---

## 4. Master modules

### 5. Product & batch master · P1 · L
**Does:** items with their packs, tax, pricing defaults, rules and batches.
**Screens (tabbed):** General · GST · Packs & tax · Controls & offers · Details; batch list with stock;
product category; manufacturer/brand; UOM; packing.
**Rules:** auto/manual code, multi-pack units with conversion, allow sale/purchase/return flags, max discount,
min margin, sell-in-multiples, reorder min/max, shelf life, schedule-H/narcotic flags, rack, barcode/EAN.
**Data:** product, product_pack, batch, manufacturer, product_category, uom.

### 6. Party master (customer, supplier) · P1 · M
**Does:** customers and suppliers as ledgers with trade details.
**Screens:** party list + tabs: General · Sales history · Outstanding · Other · Web access · Delivery addresses · Orders.
**Rules:** GSTIN validation (+ lookup), GST registration type, place of supply, credit limit/days, max unpaid
bills, interest on overdue, drug-licence numbers + expiry, default rep/area/beat, category, price list, SMS consent.
**Data:** ledger (type = customer/supplier), party_address, party_licence.

### 7. Tax & GST master · P1 · S
**Does:** tax codes and HSN mapping.
**Screens:** tax code master, HSN ↔ GST mapping, tax slab master (rate by price band).
**Rules:** IGST vs CGST+SGST by place of supply, cess, exempt, MRP abatement, ledger mapping per tax for posting.

### 8. Territory & sales team · P1 · S
**Does:** area, market, sales beat, delivery beat, reps, designations, transporters.
**Screens:** area/beat master, rep master (targets, commission, reporting-to), transporter master.

---

## 5. Engine modules (build once, used everywhere)

### 9. Document engine · P1 · L
**Does:** one framework for every transaction: numbering series, header + lines, totals, tax calculation,
discounts, round-off, status (draft, saved, cancelled), conversion between document types, edit/delete rules.
**Why first:** purchase, sales, returns, orders, DCs, notes and transfers all reuse it.

### 10. Stock engine · P1 · M
**Does:** writes every stock movement (by location + batch), keeps current balance, prevents negative stock
(configurable), supports free quantity, and suggests batches **first-expiry-first-out**.
**Data:** stock_movement (ledger), stock_balance.

### 11. Posting engine · P1 · M
**Does:** turns each saved document into ledger entries (sales, tax, party, discount, freight, round-off) using
the tax-code ledger mapping. Re-posts on edit, reverses on cancel.

### 12. Pricing & scheme engine · P1 → P2 · L
**Does:** works out the rate and discount for a line: batch rate → customer-category rule → customer rate →
price list / pack rate / area rate → MRP − % → scheme (buy X get Y free, % or value off, slab, validity,
customer/category-specific, "discount instead of free when half reached").
**P1:** batch rate, customer rate, simple % discount. **P2:** full schemes and offer circulars.

---

## 6. Transaction modules

### 13. Purchase · P1 · L
**Screens:** purchase entry (supplier invoice no./date/amount, batch, expiry, MRP, rates, free, discounts,
freight/packing/insurance, CN/DN adjust), purchase list, purchase order + approval (P2), purchase return.
**Key features:** "difference" check against the supplier's invoice total; **this vs last purchase** price check;
pull lines from a PO; create a product on the fly; landed cost per unit (incl. free goods).

### 14. Sales billing · P1 · XL
**Screens:** keyboard-first bill screen, batch pop-up, bill list, cancel bill, reprint.
**Key features:** customer by code/name/phone, new customer on the fly, outstanding and **unpaid-bill warning**,
pending DCs/returns/orders panel, rate & purchase history pop-ups, cash/credit bill, bill-level discounts,
freight, adjust credit notes / sales returns, show profit, convert order to bill, contextual "possible causes"
help for errors such as nil stock.
**Shortcuts:** plan ~30 keys from the start (list in spec 12.4).

### 15. Orders & quotations · P2 · M
**Screens:** quotation, sales order, proforma, pending-order list, bulk order → bill conversion.
**Rules:** stock check, credit-limit approval, merge several orders into one bill, max items per bill.

### 16. Returns & credit/debit notes · P1 · M
**Screens:** sales return (saleable / expiry / damage), purchase return, credit note, debit note.
**Rules:** link to original invoice (optional), return window in days, return %, tax as on original bill.

### 17. Delivery challan · P2 · M
**Screens:** sales DC, purchase DC, purchase-return DC, bulk DC → bill.

### 18. Stock control & audit · P2 · M
**Screens:** opening stock, stock adjustment (wastage, theft, repack, short/excess, split), physical stock count
with approval, item enquiry, stock status.

### 19. Warehouse (godown) & branch transfer · P2 · M
**Screens:** godown master, godown transfer, branch transfer out/in, in-transit report.

### 20. Expiry & damage management · P2 · M
**Screens:** expiry/damage received from customer, sent to supplier, claim tracking, replacements, near-expiry list.

---

## 7. Accounts modules

### 21. Vouchers · P1 · M
**Screens:** payment, receipt, journal, contra, debit/credit note voucher; template and memo vouchers (P3).
**Layout:** account, date, voucher no., ref no./date, grid *ledger · live balance · debit · credit*,
bank/UTR/cheque details, narration, attachment.

### 22. Receivables & payables · P1 · M
**Screens:** bill-wise receipt/payment allocation, outstanding by customer/supplier/rep/area, ageing,
over-due statement, interest on overdue → debit note, route-note collections (P2).

### 23. Banking & cheques · P3 · M
**Screens:** cheque book, cheque issue/print, deposits, bounce & re-present, post-dated cheques, bank
reconciliation, e-statement import, payment advice.

### 24. Books & final accounts · P3 · M
**Screens:** chart of accounts (groups), ledger report, day book, cash/bank book, journal book, trial balance,
profit & loss, balance sheet, cash flow, funds flow, ratios, budget.

---

## 8. Compliance modules

### 25. GST returns & reconciliation · P3 · L
GSTR-1 (B2B, B2C, HSN summary, credit notes), GSTR-3B summary, GSTR-2A/2B import and match against
purchases (missing invoices, missed credit notes), reverse-charge posting, JSON export for the GST portal.

### 26. E-invoice & e-way bill · P3 · M
Generate IRN and QR on save (optional auto-upload), block printing until IRN received (setting), cancel IRN,
e-way bill generation with transporter/vehicle, validity tracking. Integrate through a GSP/API provider.

---

## 9. Insight modules

### 27. Report engine · P1 → P3 · L
One engine for all ~600 report variants: saved definition (source, columns, filters, group-by, totals),
drill-down to the document, export Excel/PDF, print, e-mail, favourites, scheduled reports.
**P1 set (~25):** sales/purchase registers, item-wise sales, customer-wise sales, stock ledger, current stock,
batch/expiry stock, outstanding, ledger, day book, GST registers, profit by bill/item.

### 28. Dashboards · P2 · M
Today's sales, collections, outstanding, low stock, near expiry, top items/customers, rep performance.

---

## 10. Extension modules

| # | Module | Phase · Size | What it covers |
|---|---|---|---|
| 29 | Production, BOM & QC | P4 · L | Conversion/BOM (kit) master, production plan, material issue, finished goods with new batch, QC at purchase/plan/finished stage, costing and variance |
| 30 | Loyalty | P4 · M | Programmes (points per amount slab), cards, gift master, redemption, loyalty reports |
| 31 | Multi-company billing | P4 · M | One counter billing for several companies, customer mapping, per-company GST reports |
| 32 | Branch / head-office sync | P4 · XL | Offline-capable outlets, HQ-controlled masters and prices, sync queue, conflict rules, consolidated reports |
| 33 | Sales rep mobile app | P4 · XL | Beat plan, customer list, order taking with stock & schemes, collections, no-order reasons, GPS visits, targets |
| 34 | Customer web ordering | P4 · L | Customer login, catalogue with stock/offers, order placement, order status, invoices & outstanding |
| 35 | Owner approvals app | P4 · M | Approve vouchers, rate/discount changes, POs and credit-limit overrides from the phone |
| 36 | Dispatch & logistics | P2 · M | Pick slips (by invoice/area/rep/rack), checking & packing, truck/lorry loading, delivery boy tracking, delivery acknowledgement |
| 37 | Printing, designer & barcode | P1 → P2 · L | Bill/voucher print templates, pre-printed stationery designer, bulk printing, 80-column reports, barcode label printing |
| 38 | Import/export & integrations | P2 → P4 · M | Import masters (Excel), supplier purchase-invoice import, sales order import, Tally export, SMS/e-mail/WhatsApp, payment gateway |
| 39 | Period closing | P3 · M | Day end (exception reports: rate/tax/discount changed, cancelled bills), month end, year end with carry-forward, audit freezing |
| 40 | Audit trail & backup | P1 → P3 · M | Who changed what and when (before/after values), deleted-record log, scheduled backup and restore, data verification |

---

## 11. Recommended build order

1. **Weeks 1–6:** modules 1, 2, 3, 4, 7, 8, then 5 and 6 (foundation + masters)
2. **Weeks 7–14:** engines 9, 10, 11, 12 (basic pricing) with **13 Purchase** as the first document type
3. **Weeks 15–24:** **14 Sales billing**, 16 returns, 21 vouchers, 22 outstanding, 37 basic printing, 27 P1 reports
   → **MVP: can buy, sell, collect and file basic GST registers**
4. **Phase 2:** 15, 17, 18, 19, 20, 36, full scheme engine (12), dashboards (28), imports (38)
5. **Phase 3:** 23, 24, 25, 26, 39, 40
6. **Phase 4:** 29–35 as the business needs them

## 12. Suggested technology
- **Web app:** React + TypeScript (keyboard-first grids for billing)
- **API:** Node.js (NestJS) or Java (Spring Boot)
- **Database:** PostgreSQL with `company_id` and `fy_id` on business tables
- **Mobile (rep and owner apps):** React Native or Flutter on the same API
- **Printing:** HTML/PDF templates; a small local print agent for dot-matrix and pre-printed stationery
- **Offline outlets (P4):** local database + sync service
