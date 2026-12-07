# DistroERP

Distribution & wholesale ERP: masters, inventory, billing, accounts and GST.
Design documents are in [docs/](docs/) (start with `Module-Build-Catalog.md`).

## What works today (Phase 1, part 1)
- Sign-in with company + financial year; roles with view/add/edit/delete/print rights per menu
- Masters: product (5 tabs), customer, supplier, manufacturer, product category, GST tax codes,
  area/beat, sales rep, account groups; users and roles
- Settings screen (business configuration) with search and help
- Company profile and financial years
- Audit log of every create/update/delete
- **Purchase entry** (Inventory → Purchase, Alt+P): keyboard-first grid, batches with expiry/MRP, item and cash
  discount, CGST+SGST or IGST by supplier state, cess, freight, round-off, landed cost incl. free goods,
  this-vs-last purchase price check, total must match the supplier invoice, duplicate invoice blocked;
  edit and cancel with stock checks; purchase register with search and date filter
- **Stock ledger**: every purchase and sale writes stock movements; batch-wise stock at `/api/stock/batches?productId=`
- **Sales billing** (Inventory → Sales bill, Alt+S): customer by name/code/mobile with balance, credit limit and
  overdue bills; product search with stock; batch pop-up (earliest expiry first, near-expiry in red, auto-picked
  when only one); rate from batch with this customer's rate history; stock, MRP, discount, minimum-margin and
  expiry checks; credit-limit warn/block per Settings; cash/credit bills, due date, round-off per Settings,
  profit (if enabled); edit rules (previous-dated / printed bills) and cancel with stock return;
  printable GST tax invoice (A4, amount in words); sales register with cash/credit and profit totals
- **Receipts & payments** (Accounts menu, Alt+R / Alt+Y): cash, cheque (no./date/bank), bank transfer (UTR) or UPI
  into a cash or bank account; open bills of the customer/supplier listed oldest-due first with overdue days;
  adjust per bill or auto-adjust oldest first (Enter in Amount or F6); the rest stays on account (advance);
  edit and cancel re-open bills; registers with cash/cheque/bank totals
- **Outstanding & ageing** (Alt+O): customers (receivable) and suppliers (payable) with not due / 1–30 / 31–60 /
  61–90 / 90+ days, on-account advances, credit limit; expand a party to see and open its bills.
  Billing's credit check and balance box use the same bill-wise outstanding (receipts reduce it).
  Bills with receipts/payments against them can't be cancelled or cut below the amount paid.
- **Bank accounts** master (Master → Bank accounts) with branch, account no., IFSC
- **Sales returns** (Inventory → Sales return, Alt+T) and **purchase returns**: pick the original bill to see billed /
  returned before / can return per line (rate, discount and GST follow the bill), or return without a bill if
  Settings allow; condition per item (saleable back to stock; expired/damaged recorded, not resold); purchase
  returns check stock. Each return creates a **credit note** (CN/…) or **debit note** (DN/…) that settles the
  original bill first, extra stays on account. Cancel a return to undo it (no edit).
- **Credit / debit notes** (Accounts menu): value-only notes with a reason (rate difference, scheme claim, …),
  adjusted against bills like receipts. Notes created by returns can only be undone by cancelling the return.
- Bills with returns, receipts or notes against them cannot be cancelled or edited until those are undone.
- **Posting engine**: every sale, purchase, receipt, payment, credit/debit note and return writes balanced
  double-entry lines (LedgerEntry) in the same transaction; edits re-post, cancels remove them; a save is refused
  if its entries would not balance. System ledgers (Sales, Purchases, Sales/Purchase Returns, Output/Input
  CGST/SGST/IGST/Cess, Freight, Round Off, Discount Allowed/Received) are created automatically.
- **Account books** (Accounts menu): ledger statement for any ledger (Alt+L) with opening, the account on the
  other side, running balance and links to documents; day book (Alt+D); cash / bank book (Alt+K) with money in/out;
  trial balance (Alt+B) grouped by the chart of accounts, tally check and "Rebuild books" repair tool.
- **Journal vouchers** (Accounts → Journal, Alt+J): debit/credit lines between general, cash and bank ledgers
  (capital, drawings, depreciation, contra). Picking an account fills in the amount that balances; debits must equal
  credits and a narration is required. Customers and suppliers are kept out (their balances are bill-wise).
- **Expense vouchers** (Accounts → Expense, Alt+E): one or more expenses paid from cash or bank (cash, cheque,
  bank transfer, UPI) with GST per line; posts Dr expense + Input CGST/SGST (or IGST for an other-state supplier),
  Cr cash/bank. Both have registers, edit (re-posts) and cancel (removes the entries).
- **Profit & loss** (Accounts menu, Alt+N): trading account (opening stock, purchases, direct expenses vs sales,
  direct incomes, closing stock → gross profit) and P&L (indirect expenses vs indirect incomes → net profit) for
  any period, in two-sided format with groups that open to ledgers and closing stock by product.
- **Balance sheet** (Accounts menu, Alt+H) as on any date: liabilities with the year's profit/loss, assets with
  closing stock; tally check. Stock is valued at cost (quantity left in each batch × its cost rate).
- **Opening stock** (Inventory menu): stock in hand when the books start, one line per batch (batch, expiry, MRP,
  cost rate, qty), held on the day before the first financial year. It is billable at once and shows as opening
  stock in the trial balance, trading account and balance sheet. Saving replaces the previous entry; a batch cannot
  be reduced below what has already been sold from it.
- **Opening balances** (Accounts menu): every balance-sheet ledger's opening Dr/Cr on one page with the running
  difference (opening stock included), so the capital account can be set to balance it. A customer's or supplier's
  opening cannot go below what receipts/payments have already settled against it.
- **Quotations** (Inventory → Quotation): a priced offer with a "valid until" date, priced like an order. **Convert to
  order** makes a sales order with the same items and prices and locks the quotation; expired or converted quotations
  cannot be converted, and a quotation can never be billed directly.
- **Purchase orders** (Inventory → Purchase order, Alt+W): order on a supplier (due date, reference); "Suggest from low
  stock" adds products at or below their reorder/minimum level, up to maximum stock less what is already on order, at
  the last rate from that supplier. **Receive goods** opens a purchase with what is still to come (batch/expiry typed on
  arrival); each purchase line remembers its PO line. Part receipts, over-receipt and wrong-supplier refusals, edit,
  close/reopen and cancel rules mirror sales orders. **Pending purchase orders** report (Reports).
- **Price levels & price lists** (Master → Price levels / Price lists): Retail, Wholesale (−5 %), Stockist (−8 %) are
  seeded; set a customer's level in the customer master. A level's price list gives a rate per product (shown with
  cost, MRP and margin; "Fill blanks from −x %"); products without one get the standard rate less the level's %. Normal
  rate order on bills and orders: customer special rate → price level → standard. Bill lines record the source
  (SPECIAL / PRICE_LEVEL / STANDARD); agreed rates skip the product's margin check.
- **Slab schemes**: a scheme can have slabs, e.g. 10+1 and 25+3 (free per multiple of the highest slab reached: 50 units
  → 6 free) or 3 % from 5 and 6 % from 20, edited as rows in the scheme master.
- **Printing** (every document has Print): one print model on the API for 13 document types (invoice, purchase, returns,
  receipt, payment, credit/debit notes, journal, expense, order, quotation, PO), laid out by **Print settings** (Tools):
  A4 / A5 / 80 mm roll, columns shown (HSN, batch/expiry, MRP, free, discount), GST summary, amount in words, invoice
  copies (one page per copy label), terms, bank details, footer, signature caption, auto-open print dialog — with a live
  preview of your latest document. **Batch printing** (Tools) prints every document of a type in a period. **Barcode
  labels** (Inventory) prints Code 128 labels per product or batch (MRP, batch, expiry; labels per row set in settings).
- **GST returns** (Reports → GST returns): **GSTR-1** builds the month's portal JSON (B2B by GSTIN, B2CL inter-state above
  ₹ 1 lakh, B2CS by state and rate less unregistered returns, CDNR credit notes, HSN summary, documents issued) with a
  summary that equals the GST sales register and warnings (bad GSTINs, missing HSN). **GSTR-2B match**: upload the 2B
  JSON from the portal; invoices are matched by supplier GSTIN + invoice number (spaces/case ignored) and sorted into
  matched (±₹ 1), amounts differ, not in our books, and not filed by the supplier (ITC at risk).
- **Change log** (Security): every create/change/cancel/delete with who, when and the field values before and after,
  filtered by date, user, record kind and action. **Data check** (Tools): trial balance, every document balanced,
  saved documents posted and cancelled ones not, no negative batch, cancelled documents left no stock, no voucher or bill
  over-applied. **Backup & restore** (Tools): `pg_dump` backups on demand and automatically once a day (newest 14
  automatic kept; `BACKUP_DIR`, `BACKUP_KEEP`, `BACKUP_AUTO`, `PG_BIN` in `.env`), download, delete, and restore
  (system administrator, type RESTORE; a safety backup of the current data is taken first). Backups are in
  `apps/api/backups/` (kept out of git) — copy them to another disk regularly.
- **Sales orders** (Inventory → Sales order, Alt+Q): take a customer's order (deliver-by date, customer's PO no.),
  priced with their special rates and schemes like a bill, with stock shown per product. "Make bill" opens a sales bill
  with everything still pending filled in, batch by batch earliest expiry first, at the ordered rates; each bill line
  remembers its order line. An order can be billed in parts; billed and pending quantities are always worked out from
  saved bills, so editing or cancelling a bill corrects the order by itself. The API refuses billing more than is
  pending, another customer's order, or a closed one; an order cannot drop below what is billed, a billed line cannot
  be removed, and a billed order cannot be cancelled — close it (with a reason) to drop the rest, or reopen it.
  Register shows "to bill" or all orders, with late deliveries flagged; **Pending sales orders** report (Reports)
  by customer, product or manufacturer with stock on hand.
- **Adjust advances** (Accounts → Adjust advances, Alt+A): money received or paid on account (and credit/debit notes
  not matched to bills) waits as an advance per customer/supplier. Apply it oldest money to oldest-due bills with one
  click, to one chosen bill, or release an applied amount back to an advance. A saved credit invoice offers "Apply ₹ x
  advance" when its customer has one. Only the bill-wise matching changes (the books already hold the money), so the
  ledger and trial balance do not move; outstanding, ageing and the "can't cancel a paid bill" rule follow at once.
- **Schemes & offers** (Master → Schemes & offers): "buy X get Y free" or "N% off from Q units", on one product,
  category or manufacturer (or everything), for all customers, one area or one customer, between two dates.
  **Customer special rates** (Master → Customer special rates): a fixed rate and/or standing discount per customer and
  product, optionally dated. The sales bill applies them as you type: picking a batch takes the special rate, the
  quantity fills the free quantity and discount from the best scheme (worth most to the customer), and a note under
  the product says what applied ("Buy 10 get 1 free · Winter cups 10+1", "Special rate 15.00", or an offer not yet
  reached). Typing your own free/rate/discount overrides it. The API re-checks every line: agreed discounts may go
  past the product's own discount and margin limits, but not past the scheme/special discount; the line records the
  scheme, the free units and discount given under it, and whether the special rate was used. The scheme logic is one
  pure module shared by API and screen (`apps/api/src/sales/pricing-calc.ts`). **Scheme claims** report (Reports):
  free goods at cost and at rate plus scheme discount, per scheme/manufacturer/customer, to claim from the
  manufacturer. A scheme used on a bill cannot be deleted (switch it off instead).
- **Dashboard** (home page): four boxes for today's sales, collections, purchases and cash/bank balance (sales and
  collections vs yesterday). Each box shows only if the user may open the screen behind it and links to it.
  Refreshes every 5 minutes.
- **Reports** (Reports menu, Alt+1…6): one report engine (`apps/api/src/reports/report-defs.ts`), one generic
  screen. Each report is a definition: filters, columns (totals, ratios such as margin %, links to documents),
  group-by options and a query. The screen keeps filters in the URL, groups with subtotals (summary or details,
  click a group to open its rows), sorts by any column, totals, exports to Excel (CSV) and prints.
  - Sales register (profit by bill; group by customer/day/month/area/rep) · Item-wise sales & profit (less returns;
    by product/customer/category/manufacturer)
  - Purchase register · Item-wise purchases (less returns)
  - Current stock (cost and MRP value, reorder status) · Batch & expiry stock (expiring within N days) · Stock ledger
  - GST sales register / GSTR-1 (by rate, HSN summary, B2B/B2C) · GST purchase register / ITC (goods + expense
    vouchers) · GST summary / GSTR-3B (output, input, net payable by month)
  Adding a report = adding a definition and a menu row in the seed.
- **Ledger accounts** master (Master → Ledger accounts): rent, salary, capital, fixed assets etc. under an account
  group; seeded with common ones.
- **Godowns** (Master → Godowns): every company starts with a default "Main godown" and an "Expiry & damage" godown
  (not saleable). Stock is per batch per godown; existing stock with no godown belongs to the main godown. Purchases
  are received into, and bills, challans and sales returns made from, a chosen godown (the picker shows only when
  there is more than one). Bills can only come from saleable godowns. Stock value in the books and the stock reports
  count saleable godowns only; the stock reports take a godown filter. **Godown transfer** (Inventory, Alt+G) moves
  batches between godowns at cost; cancelling one is refused if its goods have since been sold. Nothing anywhere may
  take a batch below zero in any godown (checked inside each save, and by Data check).
- **Expiry & damage**: sales returns marked expired or damaged go into the damage godown (out of saleable stock and
  stock value, so P&L is unchanged); "Move expired stock" (Godown transfer) fills in every expired or near-expiry
  saleable batch for the damage godown; a purchase return can send goods back from the damage godown; a **write-off**
  destroys what cannot be returned. **Expiry & damage register** (Reports) lists what is held there by the supplier it
  was bought from (to claim) and manufacturer, at cost and MRP.
- **Stock count & adjustment** (Inventory, Alt+U): load a count sheet for a godown (optionally one category or
  manufacturer), type what is found, save as a draft (nothing moves; a draft prints as a blank count sheet), then post:
  book stock is taken again at posting and the difference goes in or out at cost. Adjustments (+/− with a reason) and
  write-offs work the same way. A posted count can be cancelled (its stock change is undone).
  **Stock adjustments (shortage / excess)** report by godown, product, kind or document.
- **Delivery challans** (Inventory, Alt+C): goods leave the godown on a challan (vehicle no., against a sales order or
  not) and are invoiced later. "Make bill" on a challan — or tick several challans of one customer in the register —
  opens a sales bill filled with everything still unbilled; that bill moves no stock (it already left) and each line
  remembers its challan line, so billed/unbilled is always worked out from saved bills. A sales order shows "Make
  challan"; challan quantities count as delivered on the order (a bill from that challan is not counted twice). A
  billed challan cannot be changed or cancelled — cancel the bill first. **Unbilled delivery challans** report; challan
  print ("Not a tax invoice", receiver's signature).
- **Cheques** (Accounts → Cheques): cheques received and issued as post-dated (days left), due but not cleared,
  cleared (has a bank date) and bounced, with totals. **Bounce** a cheque (date, reason): the receipt/payment stays on
  record, its entries are reversed on the bounce date, and the bills it paid are due again; a bounced voucher cannot be
  edited; "Undo bounce" is for mistakes (refused if the bills were settled another way since). Cleared cheques cannot
  bounce until their bank date is removed.
- **Bank reconciliation** (Accounts): the bank book with a bank date per entry; balance as per books − deposits not yet
  credited + payments not yet presented = balance as per bank, as on any date. Paste the bank statement (date,
  description, withdrawal, deposit) to have entries matched by amount, cheque / UTR number and date, then set all the
  matched bank dates at once.
- **Day end & period closing** (Tools): **day end** shows the day's bills (cash/credit, profit), returns, purchases,
  receipts and payments by mode, expenses, challans/transfers and cash in hand, with exceptions to look at (bills not
  printed, sales below cost, cheques due not cleared, old unbilled challans, draft counts, expired stock on the shelves,
  negative stock, future-dated bills); then lock the books up to that day. **Month end** runs its checks (trial
  balance, documents balance, counts posted, cheques reconciled, challans billed, bills printed) with the month's
  profit, and locks the month. Nothing dated on or before the lock can be entered, changed or cancelled (sales,
  purchases, returns, vouchers, journals, challans, transfers, counts); the lock can be moved back. **Year end** (once
  the year is over, trial balance and balance sheet tally, no draft counts) opens the next financial year, closes the
  year's income and expense ledgers into "Profit & Loss A/c" under Reserves and Surplus (entry dated the first day of
  the next year) and locks the year; parties, bank, cash and stock simply carry on. A closed year can be reopened. The
  next year's P&L starts from zero and its balance sheet shows reserves and the stock built up in earlier years.
- **Dispatch & delivery** (Inventory, Alt+V): saved bills and challans not yet sent out, grouped by area or rep (bills
  made from challans are left out — their goods went with the challan). Tick documents for a **pick slip** (by rack,
  product or bill: batch, expiry and quantity to take, with the bills each line goes to) or **make a trip**: vehicle,
  driver, delivery person, route. The trip then goes planned → **checked & loaded** (every document ticked, packages
  counted) → **out for delivery** → each document **delivered** (received by, money collected) or **not delivered**
  (reason) → **closed**; undelivered documents come back to the list. A document can be on one live trip only, and a
  bill or challan on a live trip cannot be cancelled. **Load sheet** print (with signature column); **Deliveries
  (trips)** report by trip, vehicle, delivery person or status.
- **Import / export** (Tools): import **products, customers, suppliers, opening stock and sales orders** from Excel —
  a CSV file or cells pasted from Excel, with a template per kind. Every import is **checked first** (same rules as the
  master screens: GSTIN, PIN, mobile, GST %, duplicates in the file) and nothing is saved until the check is clean;
  existing codes are updated (blank cells leave the value alone), new categories / manufacturers / areas are created.
  A **supplier's invoice file** opens a new purchase with every line matched to products (code, barcode or name) and the
  supplier found by GSTIN. **Export** masters in the import layout (edit in Excel, import back) and a **Tally XML**
  (ledgers with groups, GSTIN and openings; every accounting voucher of a period, each balanced). **Messages**: "Send…"
  on a bill or receipt and "Send reminder…" in Outstanding make the text from templates (Settings → Messages) and open
  WhatsApp or e-mail with it (or copy it for SMS); nothing is sent without you.
- **E-invoice & e-way bill** (Reports): with e-invoicing switched on (Settings → GST), B2B bills are listed for an IRN
  and bills of ₹ 50,000 or more (setting) for an e-way bill, with what is missing (company / customer PIN, address,
  HSN). Download the **e-invoice JSON** (NIC schema 1.1, values exactly as on the bill) and the **e-way bill JSON**
  (bulk generation format, with transport details: vehicle, distance, transporter, LR); upload the portal's **response
  file** to record IRN, acknowledgement, signed QR and any e-way bill number — or type them in. A bill with an IRN is
  locked (no edit; cancel only after the IRN is cancelled and recorded). The printed invoice shows IRN, Ack no./date,
  e-way bill and the **QR code** (drawn by a built-in encoder, `apps/api/src/print/qr.ts`). Sending to the portals
  directly needs a GSP / API account.
- **Production, BOM & QC** (Master → BOM, Inventory → Production, Alt+F): a BOM says what one run of a finished product
  uses (materials with scrap %, labour and overhead per run). Plan a run (materials needed vs stock), then complete it:
  consumption batch by batch (filled in earliest expiry first, editable), quantity made, quantity **rejected in QC**
  (goes to the damage godown, needs a QC note) and the new finished batch (expiry, MRP, sale rate). Materials leave
  stock at cost; the finished batch comes in at (materials + labour + overhead) ÷ units made. Standard vs actual
  consumption gives the **variance**. Cancelling puts materials back (refused if the finished goods were sold).
  **Production register** and **Material consumption & variance** reports.
- **Loyalty** (Master → Loyalty programme, Accounts → Loyalty points & redemption): points per ₹ 100 by bill-amount
  slabs, value of a point, minimum to redeem, expiry. Customers with a card earn points on every saved bill (a changed
  or cancelled bill re-works its points). Redeem as a **discount** (a credit note on the customer's account) or for a
  **gift** (gift master); a redemption can be cancelled (its credit note too). Old points lapse oldest first. Per-member
  statement and balance.
- **Multi-company billing** (Inventory → Multi-company bill, Alt+M): companies with the same **billing group** (Company
  profile; "Set up a sister company" copies tax codes, chart, ledgers, godowns, areas, reps, price levels and optionally
  the product master) are switched from the status bar without signing in again and billed from **one counter**: one
  bill screen with items of every company, saved as **one tax invoice per company** (own numbers, GST and books), all or
  nothing. The customer is found in each company through a customer link, GSTIN, mobile or name — or copied over and
  linked. **GST summary (all companies)** side by side.
- **Owner approvals** (Tools → Approvals): instead of a refusal, a credit-limit breach (Settings → Sales → APPROVAL),
  a discount above the product's limit, a payment or purchase order above an amount (Settings → Approvals) raises a
  request. The counter's screen shows "waiting for the owner" and **saves by itself** once approved (or shows the
  rejection reason). An approval fits only what was asked (same party, amount, lines) and is used once. The owner sees a
  badge with the count and decides from a page that works on a phone (same network).
- **Customer web ordering** (`/shop`; Master → Customer web access, Inventory → Web orders, Alt+I): give a customer a
  login id and a password (or a temporary one, shown once; they choose their own at the first sign-in). At `/shop`
  they see the catalogue at **their own prices** (special rate, price level) with their **offers**, stock as "In stock /
  Few left / Out of stock" (or quantities, by setting), and "my usual items"; the cart is priced by the server exactly
  as the order will be (free goods, discount, GST) with credit warnings (Settings → Portal: IGNORE / WARN / BLOCK,
  minimum order, out-of-stock orders). An order becomes a **sales order marked "web"**; staff **confirm** it (a badge
  shows how many wait) or **turn it down** with a reason the customer sees, then bill it as any order. The customer
  follows it — placed, confirmed, part supplied, supplied, out for delivery / delivered (from the dispatch trips) — can
  cancel it until it is confirmed, order the same again, view and print their bills, and see unpaid bills, overdue
  amounts and payments received. Portal sign-ins are separate from staff ones: a portal token opens only `/portal`
  routes (staff tokens never do), every read is limited to the signed-in customer, 5 wrong passwords lock the account
  for 15 minutes, and switching access off stops a signed-in customer at once. Products can be kept off the web
  ("Allow online order" in the product master).
- **Sales rep app** (`/rep` on the rep's phone; Master → Rep app access & beat plan; Reports → Rep activity &
  collections): staff give a rep a login (a temporary password, shown once; the rep chooses their own at the first
  sign-in) and a **beat plan** (which beats on which weekday). On the phone the rep sees today's beat and its
  customers with what they owe and what was done today, their **target** for the month (billed against target and
  where they should be by today), and per customer: unpaid bills, recent orders, **Take order** (the customer's own
  rate and offers, stock, sold-in multiples; priced by the server with free goods and a credit warning, or BLOCK by
  setting), **No order** with a reason (list in Settings → Rep app), **Collect payment** (cash / cheque / UPI). Every
  call carries the phone's **GPS** position: the first accurate call pins the shop, later calls show how far the rep
  was from it; day start and end complete the **route and km**. It **works without network**: the day's data stays on
  the phone and actions queue there (shown as "Offline · n waiting"), then go through one sync call that takes each
  action **once** (its own id) even if it is sent twice. An order becomes a sales order marked **rep** with the rep on
  it; a collection waits for the office (a "Rep collections" badge) to **approve** it into a receipt (oldest bills
  first) or **reject** it with a reason the rep sees. Reports: the day per rep (calls, with order, orders, collected,
  km, route sketch, every call with outcome and distance from the shop, beat customers not called), collections, and
  performance over a period (productive %, orders, billed against target, collected, km, no-order reasons). Rep tokens
  open only `/rep` routes; staff and customer tokens never do. A switched-off rep stops at once; 5 wrong passwords lock
  the account for 15 minutes.
- **Branch / head-office sync** (Tools → Branch sync; Reports → Consolidated (all branches)): each outlet runs its own
  DistroERP and keeps billing when the network is down. Head office makes itself the head office and adds each branch
  (a key is shown once and kept only as a hash); at the outlet, *Connect* with head office's API address, the branch
  code and key. Every sync (every N minutes, or *Sync now*) collects changed bills and sales returns into a **queue**,
  pulls the **masters** (GST rates, manufacturers, categories, products, price levels and their rates, schemes for
  everyone) only when they changed, then sends the queue with a stock and outstanding snapshot. Offline, the queue
  waits and goes when head office answers again. **Conflict rules**: head office wins on what it owns — at a branch
  these masters and price lists are read-only (screens, price lists, imports), and a row changed there behind the
  screens' back is overwritten and logged; the branch keeps its own rack and reorder / min / max levels, its customers,
  suppliers and schemes for one customer or area (a scheme code that clashes with head office's is renamed); something
  missing at head office is switched off at the branch, never deleted; at head office a document that arrives older
  than the copy it has is ignored, and products it does not know are logged. Head office sees per branch: last sync,
  queue waiting, masters up to date, documents, and can switch a branch off or give it a new key. The consolidated
  reports show head office live and each branch as of its last sync: sales by outlet and day, item sales, stock and
  outstanding by outlet.

## Run it
Requirements: Node.js 22+, PostgreSQL (running locally).

```powershell
npm install
npm run db:migrate      # creates/updates the distro_erp database
npm run db:seed         # demo company, admin user, GST codes, chart of accounts, sample data
npm run dev:api         # API on http://localhost:3000/api
npm run dev:web         # web app on http://localhost:5173 (or the next free port)
```

Sign in as **admin** with the password in `apps/api/.env` → `SEED_ADMIN_PASSWORD`.

Settings live in `apps/api/.env` (copy from `.env.example`). Helper scripts:
- `scripts/set-db-password.ps1` – write the PostgreSQL password into `.env` (checks it first)
- `scripts/reset-postgres-password.ps1` – reset a forgotten `postgres` password (run as administrator)
- `scripts/smoke-test.ps1` – end-to-end API test of sign-in, masters, settings and roles
- `scripts/purchase-test.ps1` – purchase module test (GST maths, stock, edit, cancel); leaves one demo purchase
- `scripts/sales-test.ps1` – sales billing test (GST, rounding, stock, credit limit, IGST, edit/print/cancel rules)
- `scripts/voucher-test.ps1` – receipts/payments/outstanding test (allocation rules, on-account, ageing, guards);
  needs a customer with two unpaid credit bills
- `scripts/returns-test.ps1` – returns and notes test (qty caps, stock, damaged goods, notes settling bills, guards)
- `scripts/books-test.ps1` – posting/books test (every document balances, trial balance tallies, ledgers agree
  with outstanding, Sales and GST ledgers agree with bills, live posting on save/cancel)
- `scripts/journal-test.ps1` – journal and expense test (balancing, GST split, IGST, mode/account rules, edit, cancel,
  trial balance); leaves capital, rent and a contra as demo data
- `scripts/final-accounts-test.ps1` – P&L and balance sheet test (gross/net profit arithmetic, stock valuation,
  balance sheet tallies, expense moves profit, period opening stock)
- `scripts/opening-test.ps1` – opening stock and balances test (validation, replace not double, billing stock,
  books still tally, capital clears the difference, settled customer openings protected); leaves demo openings
- `scripts/reports-test.ps1` – reports agree with the books (sales/purchase vs ledgers, GST registers vs GST ledgers,
  stock reports vs closing stock and stock ledger, filters, bad dates); read-only
- `scripts/orders-test.ps1` – sales orders (validation, to-bill proposal, part billing, over-billing and wrong
  customer refused, edit rules, cancel rules, bill cancel reopens the order, bill in full, close/reopen/cancel);
  cleans up after itself
- `scripts/advances-test.ps1` – advances (on-account receipt, apply to one bill / capped / oldest first, paid bill
  can't be cancelled, outstanding agrees, release, refusals, ledger unchanged); uses its own test customer, cleans up
- `scripts/schemes-test.ps1` – schemes and special rates (master rules, which schemes apply to whom and when, best
  scheme on the bill, free beyond the scheme not claimed, agreed discount vs product limit, claims report, used
  scheme cannot be deleted); cleans up after itself
- `scripts/dashboard-test.ps1` – dashboard boxes agree with the sales register and cash book; read-only
- `scripts/po-quotes-test.ps1` – purchase orders (receive in parts, refusals, edit/cancel/close rules, reorder
  suggestion) and quotations (validity, no direct billing, convert, expired); cleans up
- `scripts/pricing-test.ps1` – slab schemes, price levels and price lists, which rate wins; cleans up
- `scripts/print-test.ps1` – print model for the document types, batch print, labels; read-only
- `scripts/gst-returns-test.ps1` – GSTR-1 equals the GST sales register; GSTR-2B matching sorts invoices correctly
- `scripts/admin-test.ps1` – change log, data check, backup, download, restore (of a backup taken seconds before)
- `scripts/stock-ops-test.ps1` – godowns and transfers, damaged returns to the damage godown, purchase return and
  write-off from it, counts and adjustments, delivery challans from an order and billing them; cancels all it makes
- `scripts/banking-closing-test.ps1` – PDC register, BRS, statement matching, bank dates, bounce / undo bounce, day end,
  month end, lock up to a day (entries and cancels refused), year end readiness; cancels all it makes
- `scripts/dispatch-test.ps1` – pending list, pick slip, trip through loading, sending, delivery and closing; refusals
- `scripts/io-test.ps1` – master imports (check, create, update, errors), export round trip, opening stock check, order
  import, supplier invoice file, Tally XML (every voucher balances), messages; cleans up
- `scripts/einvoice-test.ps1` – e-invoice JSON agrees with the bill, B2C refused, IRN by hand and by response file,
  locked bill, printed QR, e-way bill JSON and number, IRN cancel; restores the setting
- `scripts/production-test.ps1` – BOM rules, requirement, plan, complete with QC rejects, costing, variance, cancel
- `scripts/loyalty-test.ps1` – slabs, enrolment, points follow bills, redemption (credit note / gift), limits, expiry
- `scripts/approvals-test.ps1` – payment, PO, credit limit and discount held for approval; approve / reject; used once
- `scripts/multi-company-test.ps1` – sister company set-up (creates DEMOB once), switch, one bill → two invoices,
  customer copied and linked, all-or-nothing, group GST summary
- `scripts/portal-test.ps1` – web access and first-time password, sign-in rules and lockout, tokens kept apart,
  catalogue prices and offers, cart pricing, credit WARN / BLOCK, place / cancel / confirm / turn down, billing a web
  order, bills / print / dues, no access to another customer's data
- `scripts/rep-test.ps1` – app access and first-time password, tokens kept apart, beat plan by weekday, pricing with
  credit warning, an order taken once though sent twice, no-order reason and distance from the pinned shop, another
  rep's customer refused, collections approved / rejected, credit BLOCK and GPS required, day route and km, target
  from a bill, switched-off and locked accounts; cancels what it made
- `scripts/sync-test.ps1` – a second API on a copy of the database (port 3012) acts as a branch of the running one:
  wrong key, connect, a price change coming down, head-office masters refused at the branch (rack allowed and kept),
  bills and cancel reaching the consolidated reports, offline queue then catch-up, a stale copy ignored, a conflict
  logged, branch switched off, new key, disconnect; removes the test branch and drops the copy afterwards
- `scripts/year-end-test.ps1` – closes the year on a throw-away copy of the database (second API on port 3011 with
  `YEAR_END_ANY_TIME=true`), cancels draft stock counts on the copy, checks the next year's books, reopens, drops the copy; needs a built API (`dist/`)

## Sample data
`scripts/demo-data.ps1` (API running) loads a few weeks of trading into Demo Distributors so every workflow can be
seen: customers, suppliers, purchases with a part-received PO, quotations → orders → challans → bills, receipts with
cheques in every state, returns, godown transfers, counts and write-offs, production, delivery trips, loyalty, approvals
waiting for the owner, e-invoice to-do, a two-company bill, customer web orders, two outlets reporting to head office and two days of a rep's calls. `docs/Demo-Walkthrough.md` walks through each one.

## Keyboard
Every master screen: **F3** New · **F4** Modify · **F5** Delete · **F6** Save · **F7** Cancel.
Purchase entry: **Enter** next cell (new row after the last) · **F2** Save · **F4** Modify · **F8** remove row · **Esc** back.
Sales bill: same keys, plus **F9** print; product → Enter opens the batch pop-up (↑ ↓ Enter, Esc).
Journal / expense: **Enter** account → amount → next line (a balanced journal jumps to the narration) · **F2** Save · **F4** Modify · **Esc** back.
**Ctrl+M** menu search · **Ctrl+D** products · **Ctrl+K** customers.

## Layout
```
apps/api   NestJS + Prisma (PostgreSQL)
  prisma/schema.prisma      database design
  prisma/seed.ts            demo data
  src/masters/master-config.ts   one entry per master (fields, validation, search)
apps/web   React + Vite
  src/masters/screens.ts         one entry per master screen (list columns, tabs, fields)
  src/masters/MasterScreen.tsx   the shared list + form screen
docs/      specification and module catalog
```

## Next (per docs/Module-Build-Catalog.md)
Every module of the catalog is built (phases 1–3 and modules 29–35). Still open: direct GSP / payment gateway connections when there are accounts for them; the rep app is a phone web app (add it to the home screen), a native app can use the same `/rep` API later.
