# ManageEasy exploration notes (raw, screen by screen)

## 0. Login screen
- Left: Select company (list), Select financial year (e.g. 2026_2027)
- Right: Username, Password, Forgot Password, Login, Clear
- Shortcuts: F2 Create Company, F3 Modify Company, F4 Delete Company, F5 View Company,
  F6 Exit, F7 Change password, F8 Practise user (demo/training login), F12 Set default company
- Edition dropdown (Professional), version 6.5.2.1
- On login: license-days notice; background DB backup tool runs
- Post-login progress bar: "Configuring ... Day Openings" (daily day-open routine runs at login)
- Then promo pop-up (data-encryption add-on), Esc to skip
- Multi-company + multi-year: each company/year = separate dataset; year-end tool closes a year

## 1. Product Master screen (Master > Product) - General tab
- Window title "Product Master Screen (2026-2027)", company name banner
- LEFT: search box + product list (all items), Sort by: Prod. Name / Drug Name / Prod. Code /
  Company / Type / Advance Search. Status bar: mode ("View Mode") + record counter "Rec.1/23"
- TABS: General | GST | Pack & Tax | Others | Details
- General tab fields:
  - Allow checkboxes: Billing, Sales Return, Inward, Purchase ; Active ; Inclusive Tax
  - Pcode* (auto no.), Allow Online Order/Bill ; Name* ; Alt Name (dropdown) ;
    Cmp./Div.* (manufacturer/division lookup with "..." picker, shows NAME^code) ;
    Supplier (default supplier NAME^code) ; Alias Code ; Unit Per Case ; MFR (short) ; PTR
  - Right: Packing* (n X n) ; Box Packing ; Recent Cost Rate ; MFR Material Code ;
    Rate Increase % ; Product Manufacturer ; ONDC group: Return Days (30), Allow Cancel
  - BATCH GRID (read-only stock per batch): Batch No, Qty, Free, Sal.Rate, M.R.P., NetRate,
    Expiry Date, Offer, Last (purchase date)...
  - Footer tiles: Offer (Check Batch), Offline Quantity, Total Stock, Stock Value,
    Current Month Sales, Last Month Sales
- Buttons / keys: F3 New, F4 Modify, F5 Delete, F6 Save, F7 Cancel, F8 Print
  (View mode -> F3/F4 switch to edit mode; Save/Cancel enabled only while editing)
- GST tab: HSN Code ; GST Code* (dropdown "5003 - GST 5%") ; Purchase tax on (Purchase Rate / MRP...) ;
  Purchase Abatement % ; Sales tax on (Sales Rate / MRP...) ; Sales Abatement % ;
  GST UOM Code (code + description, e.g. N/A UNSPECIFIED) ; Tax Slab (NONE / slab master) ;
  checkbox "Show Old MRP (pre 21/09/25) = New MRP + GST deduct % in sales print" (GST-rate-cut transition)
- Pack & Tax tab: Sales Tax / Purchase Tax (legacy VAT codes "301 - VAT 0%") ; Category (product category) ;
  Medicine Type ; Sales / Purchase / Report / Final Packing (pack code + name) ; Rack No ;
  Multiples in Billing (sell only in multiples) ; Maximum Disc
  Flags: DPCO product, HQ Order, FSSAI product, Non MRP, Exempted for CST sales, Don't allow commission,
  Allow replacement in billing, Don't allow any discount (blocks discounts in billing), Schedule H product ;
  Barcode Type, Barcode Profile, Max Cash Disc %
  Multi-pack grid: Sales(y/n) | Purchase(y/n) | Pack Name | Pack Code | Qty (units per pack) | Rate | Amount
  -> one product can be bought/sold in several pack units (e.g. piece, box, case)
- Others tab:
  Item Wise Controls: Allow Sale Qty for/Customer (qty + period e.g. offerperiod) ; Allow Sale Qty for/Rep (qty + period) ;
  Allow Sale Value ; Min Billing Qty ; Purchase Disc ; Sales Disc ; Min Margin % ; Last Sale Date (ro) ;
  Create Date (ro) ; Commodity (VAT commodity) ; Commission per QTY
  Pur.Order Controls: Min Stock Level ; Max Stock Level ; Reorder Ratio
  Auto Rate Calc (checkbox) with CATEGORY (Control-CATEGORY), WHAT%, ED%, R% (retail margin), WS (wholesale margin),
  MRP incl / ED incl flags -> derive sale rates from MRP/cost automatically
  Flags: High Alert Drug, Product Rate Changeable
  OFFER/SCHEME GRID: mode Product Wise | Batch Wise ; Customer Category ; Batch No ;
  rows: Qty | FQty (free) | PDisc% | GradeRate | OfferRate ; Max Offer Qty ; From Date - To Date (validity)
- Details tab: Length/Width/Height (inch) ; Gross Weight (grams) ; Shelf Life ; Shelf Life % ; Min Shelf Life ;
  Volume Per Base Unit* ; UOM (Grams...) ; Selling Price Policy (Batch Master / ...) ; Conversion Type ;
  Production Yield % ; Production Waste % ; Packed Conf (Not Require/...) ; Batch Conf (No/Yes) ;
  Preparation Status (Standard Preparation/...) ; Location (MAIN) ; Item Selection Mode (Both/...) ;
  Daily Audit (Yes/No) ; FSSAI No. ; checkbox "Change Selling Rate and MRP for all Batches"
  PURCHASE FLAT OFFER grid (supplier scheme on buying): Qty | FQty | PDisc% | GradeRate | OfferRate, Offer Qty, From-To dates
- Pattern: master screens = list on left + tabbed detail form on right + F-key toolbar

## 2. Customer Master screen (Master > Customer)
- Same pattern: list left (search, Sort by Cust.Name / Cust.Code / Area / Rep / Cell / Alias Code /
  Market Beat / Sales Beat / Delivery Beat / Advance Search), tabs right, F3-F8 keys, "Rec. 1/6" + date
- Sample customers: CASH BILL (default cash customer, code 0000), parlours, food zones
- TABS: General | Sales | Outstand | Others | Web Access | Delivery Address | Sales Order
- General tab:
  Left: Bill Type (Cash/Credit) ; Status (Active/...) ; Code* ; Cust. Name* (title M/S + name) ; Street ; Address ;
  City/Town ; District ; LandMark ; Pincode ; Contact ; Phone/Fax ; Cell No [Alert] (for SMS) ; Phone ; Email ;
  Aadhar No ; Alias code ; CST Tax % ; Tax Area (Local / Inter-state) ; Credit Limit ; Credit Days ;
  Due Bills (max unpaid bills) ; Due Days ; Int% (interest on overdue) ; Goods TCS Exempted ; GST Exempted ;
  TCS/TDS Applicable (TCS/TDS/None) ; Rep* [+New Rep] ; Cust.Cat* [+New] ; Bank* [+New] ; Transport [+New]
  Right: flags Allow Returns, Allow Billing, Partner Tag, Show in HQ, Less Excise Duty for Disc,
  Allow Product Disc. from Offer ; D.L No.1* ; D.L No.2* ; D.L Exp Date ; CST No ; TIN No ;
  GST No.* with "Lookup (F9)" (fetch from GST portal) ; PAN ; FSSAI ; Homeopathic LIC ; Professional Tax No ;
  LBT No ; Rep.Com.% ; Rate Increase % ; Currency (INR) ; DPCO Disc % ; Cash Disc % ; Credit Disc % ;
  Doctor Reg. No ; Save as Single Ledger ; Sales Area* [+New] ; Market* [+New] ; Sales Beat* [+New] ;
  Dely.Beat* [+New] ; GST Reg.* (Registered / Un-Registered / Composition...) ; Place of Supply ; Customer Group
  SMS consent: "I wish to receive SMS from <company>" Yes/No
- Sales tab (read-only analytics): bar chart per month of Sales / Sales Return / Collections, and grid
  Month | Sales | Sales Return | Collections with Total row (e.g. 04/2026 sales 665.00)
- Remaining tabs (not opened): Outstand (bill-wise outstanding), Others, Web Access (customer web-order login),
  Delivery Address (multiple ship-to), Sales Order (pending orders)
- Inline "New X" buttons create related masters without leaving the screen

## 3. Sales Bill screen (Inventory > Sales Bill) - full-screen window "Sales Bill (2026-2027)"
- HEADER (top-left): Pro.Bill / bill series (SA dropdown) + bill no ; Type: Credit Bill / Cash Bill ;
  Bill Date ; F3 = NEW CUSTOMER (create on the fly) ; Phone No. (search by phone) ; Cust Code ;
  Cust Name ; Address ; Street ; Place ; Rep. Name (F7 = change rep)
- Counters: No of Items, Total Qty
- TOTALS PANEL (top-right):
  inputs: Cash Disc [%], Spl Disc [%], Freight [-/+], Credit Note [-] (adjust customer's open CN),
  DB. No, Debit Note [+], Total Balance (customer's outstanding), SR. No (link a sales return)
  computed: Goods Value, Spl Disc Amount, Cash Disc. Amount, Prod Disc. Amount, GST Amt, SR Amount,
  Freight Tax %; big red "Bill Amount: Rs 0.00"
- ITEM GRID columns: No | Product Name | Packing | Batch | Qty | Free | Rate | Tax % | PDisc. | Amount |
  Mfr | DC | Disc.Amount | CSt.Amount | St.Amount | Goods Value | Prod. Code | SDisAmt ...
- RIGHT SIDEBAR (keys): F2 Save ; F3 Alt Menu ; F4 Indent ; F5 Change Item ; F7 Offer Menu ; F8 Delete Item ;
  Esc Exit ; SHIFT+R rate history (this customer) ; CTRL+R all-customer rate history ;
  SHIFT+P purchase history ; Ctrl+Q change offer details ; Ctrl+P convert pending order to bill ;
  Alt+F1 show all shortcut keys
  Checkboxes: Direct Supply, Lorry Supply
  "Pending Vouchers" panel for selected customer: DC, UP (unpaid?), SR (returns), Incomplete, Expiry
- Alt+F1 shortcut list:
  Shift+C bill checked by ; Shift+H hide columns ; Shift+L change LR date ; Shift+P purchase history ;
  Shift+R rate history ; Shift+S change supply mode ; Shift+E last 90 days sale history ; Ctrl+I stock audit ;
  Ctrl+L change lorry supply ; Ctrl+N change net rate ; Ctrl+O change offer rate ; Ctrl+P convert pending order to bill ;
  Ctrl+H invoice history ; Ctrl+Y convert old sales bill to new bill ; Alt+D generate rebill ; Ctrl+E generate e-invoice ;
  Ctrl+Q change offer details ; Ctrl+R all-customer rate history ; Ctrl+S enter sales-return item adjust ;
  Ctrl+X currency calculator ; Alt+C convert order type ; Alt+P show profit ; Shift+F3 show product kit ;
  Alt+R batch-wise rate master ; F6 substitute item names ; F7 change remarks ; Alt+Q search window ;
  Ctrl+T convert purchase to bill / running bill to DC ; Shift+D delivery address ; Alt+E export bill details ;
  Alt+M change mfr (mfr-wise billing) ; Ctrl+U document upload
- After choosing a customer: bill no. auto-assigned (SA 000014); header line shows "DueDays : 0, CrDays : 0, GST:";
  Total Balance filled; Pending Vouchers shows "UP: 1 Bills" highlighted red (unpaid bills warning)
- Typing a product with no stock -> status bar "No Products Currently Available (Nil Stock)" and a yellow
  "POSSIBILITIES" help panel listing likely causes + where to fix (Masters > Mfr Master > check MFR status;
  Masters > Product > check product status). => contextual troubleshooting hints for errors
- Product picked -> Packing and Prod. Code fill in; cursor goes to Batch; BATCH POP-UP opens:
  title "Batch", "Records : 1/1", filter row above columns, grid Sno | batch | Qty | Fqty | rate | mrp | expiry,
  footer BATCHID (internal id 26). Enter selects batch -> Qty column next.
- Flow: pick customer (code/name/phone) -> outstanding + pending DC/SR/orders shown -> add items
  (product -> batch picker -> qty/free -> rate auto from batch/customer rate/offer) -> bill-level discounts,
  freight, CN/DN adjust -> F2 Save -> print

## 4. Purchase screen (Inventory > Purchase) - full-screen "PURCHASE (2026-2027)"
- First open launched an online product tour in the browser (first-use guided tour)
- HEADER: Purchase No (auto, 000012) ; Purchase Date ; Purchase Type (Local/Interstate/Import...) ; Manufacturer ;
  Bill Type (Credit/Cash) ; Invoice No (supplier's) ; Invoice Date ; Cash Disc% ; Cash Disc Amt ; Invoice Amt
  (entered from supplier bill, used to cross-check) ; Supplier Code ; Supplier Name ; Supplier Ads ; Supp. Pin/GST ;
  Total Outstand (to supplier) ; Parcel No ; No of Items ; Total Qty ; Different Amt (invoice amt vs computed) ; Total Bills
- ITEM GRID: Sno | Product Name | Packing | Batch | Qty | Free | Pur.Rate | Sal.Rate | MRP | PDis.% | MFR (mfg date) |
  Expiry | Tax % | Offer | St.Amt (tax) | Amt
- ITEM DETAIL strip (for current row), rows "This Purchase" vs "Last Purchase":
  Qty | Free | GdsValue | Disc | Tax | Net | Profit | W% | R% (margins) | MrpValue | Cdis | Cost | Cost_WF (cost incl. free) |
  Net | Net_WF | PTR | PTS | Prate | Srate   -> buyer compares with last purchase price instantly
- FOOTER totals:
  Add: Goods Value, Pack Charge, Tax Paid, Insure Amt, Freight Tax [Incl], Total, Inv. Amount
  LessDisc: Cash Disc (%/value), Prod disc, Spl Disc, Freight Tax %, DB.Note No, Db.Note Amt, Total
  Others: -Credit, +Debit, Freight, Coin Adjust (round-off), Cr.Note No, Cr.Note Amt, Total, Net Payable
  GST summary: per tax slab rows 0%(5001), 0%(5002), 5%(5003), 12%(5004), 18%(5005) x Input (Pur.val) x GST Tax ; MRP.Value
- KEYS: Esc Exit ; F2 Save ; F3 MRP Search ; F4 Offer Menu ; F5 Change Item ; F8 Delete Item ;
  Ctrl+S Purchase Return (adjust) ; Ctrl+P PO (pull from purchase order) ; buttons Parcel, PO, Add Product (new item on the fly)
- Status line: "New purchase entry."
- Flow: choose supplier -> enter supplier invoice no/date/amount -> optionally pull PO (Ctrl+P) -> add items with batch,
  expiry, mfg, qty/free, purchase rate, MRP, sale rate (margins shown) -> add freight/pack/insurance, discounts, CN/DN ->
  "Different Amt" must be 0 vs supplier invoice -> F2 save -> stock batches created + supplier ledger credited

## 5. Accounts = separate application "AccountsEasy" (Accounts.exe, ver 5.0.0.0-RC 84.6)
- Launched from ManageEasy Accounts > Voucher Entry; runs as its own window, same user (POPPYES) signed in
- Menu bar: Master | Transactions | Banking | Process | Settings | Reports | Tools | Help | Exit
- Toolbar icons (quick vouchers/reports), Menu Search, header shows company "DEMO COMPANY_1", division "DEMO DIVISION_1",
  year 2026_2027 -> accounts support company + DIVISION level
- Same Recently Viewed / Favourite menus panel
- TRANSACTIONS menu: Payment > (sub) ; Receipt > (sub) ; Purchase (Ctrl+F5) ; Sales > (sub) ; Journal (Ctrl+F7) ;
  Contra (Ctrl+F8) ; Debit Note > ; Credit Note > ; Bill-wise Receipts (Ctrl+F11) ; Bill-wise Payments (Ctrl+F12) ;
  Pre Approval process ; Incomplete Entry (Ctrl+I) ; Template Voucher (Ctrl+T) ; Memo Voucher ; Approval Pending ;
  Auto Scheduled Transactions ; Bill Inquiry & Proposal ; Pending PreApproved Transactions ;
  Route Note ; Route Note Collection ; Route Note Collection Settlement ; Route Note Collection Report ;
  Route Note Collection (Detail) ; Route Note Collection Summary ; Voucher Reprint
  (Route note = list of bills given to a collection agent for a route; collections settled against it)
- MASTER menu: Company ; Group ; Ledger Master (Ctrl+L) | Cheque Book | Bank-List (Customer) ;
  RTGS/NEFT Beneficiary Master ; Ledger Beneficiary Import ; Narration ; Transaction Templates ; Opening Balance Entry |
  Voucher Type Settings ; Transaction Prefix Settings ; Category > ; Location ; Statutory Master > ; Budget ;
  Division Master ; Payment/Expenses Schedule ; Credit Limit Enhancement
- BANKING menu: Cheque Deposits ; Cheque Printing ; Cheque Issue ; Cheques in Transit ; Cheque Bounce ;
  Cheque Represent ; Bank Reconciliation Statement ; Quick Cheque-Print ; Track Cheque ; Bank Payment Advice ;
  Connected Banking ; Download E-Bank Statement ; Online Payment status
- PROCESS menu: Account Merge ; DayEnd Process ; MonthEnd Process ; YearEnd Process ; VoucherNo Regeneration ;
  Data Merge ; Audit Freezing (lock periods after audit)
- SETTINGS menu: Company/Financial period settings | Configuration/Settings ; Userwise Configuration ;
  Other Common Configuration ; Discount Slab Settings | Voucher Rule ; Themes ; User Notes ; Chat Window ;
  Functionkey settings (remappable keys) ; URA - Item Resync, Stock adjustment ; Tax Filing Services Authentication
- REPORTS menu: Home Page ; Daily Reports > | Account Books > ; Outstanding > ; Registers > ;
  Banking/Cheque Reports > ; Ledger Reports > ; Receipt/Payment reports > | Trial Balance ; Profit & Loss A/c ;
  Balance Sheet | Miscellaneous Reports > ; Cash Flow ; Funds Flow ; Projected Cash Flow ; Accounting Ratio ;
  Statutory Reports > ; Exceptional Reports >
- TOOLS menu: Calculator (Ctrl+C) ; Audit Viewer > ; Doctor > (diagnostics) ; Print Design ; Security Manager ;
  User Privileges ; Freeze Auditing Log ; Ledger Wise Comments (Ctrl+D) ; Tally Integration >
- TEMPLATE VOUCHER screen (typical AccountsEasy voucher layout):
  Header: Account ; Vch Date (+weekday) ; Voucher # ; Ref.No ; Ref.Date ; "Todays Date" banner
  Grid: Ledger | Balance (live ledger balance) | Debit | Credit
  Document Attachment (Ctrl+Shift+F8)
  Instrument panel: Bank Name ; BankRef.No/UTR No. ; Chq No ; Chq Date ; Branch ; Narration box
  Keys: More Fn ; F3 New ; F6 Save ; F7 Clear ; F8 KeySetting ; F12 Exit
- AccountsEasy is also elevated (admin) -> user must click
- Architecture note: inventory app and accounts app are separate programs sharing the database;
  inventory transactions post into accounts ("AccountsEasyPostLog" in ManageEasy status bar)

## 6. ManageEasy Master menu as actually shown (Professional edition, after edition/add-on filtering)
Customer (Ctrl+C) ; Supplier ; Product (Ctrl+D) ; Packing ; Tax ; GST Tax master ; Branch ; HSN Code vs GST Mapping ;
Godown ; Currency Master ; Bank ; MFR/Company Master | Executive ; Designation | Area / Beat Master ; Transporter |
Customer Wise Rate Setting ; Product Category (Ctrl+Shift+R) ; Customer Category ; Area Type ; Tax Category ;
Price Master ; Tax Slab Master ; PO Approval-User Mapping
(separator lines group: core masters | people | territory/logistics | pricing & classification)

## 7. ManageEasy Tools menu as actually shown (Professional)
PrePrint Bill Setting ; Bulk Printing > ; UnPrinted Bill ; Bill Acknowledgment Report ; Attendance ; Attendance Report |
Day End Process > ; Month End Process > ; Vat Commodity ; GST Reverse Charge Posting | Options >
(much shorter than the full 39-item tool list in the DB: edition and role filtering hides the rest)

## 8. Options = "Business Configuration 7.0.92" (separate tool window, shows user)
- LEFT accordion sections: Masters Setting | Sales | Purchase | Accounts | Common Setting | Approval config
  Sales expands to: Billing ; Common Settings ; Bill Print Setting ; Bill Offer Settings ; Billing Rate Setting ;
  Item Wise Option ; Proforma setting ; Sale Return
- RIGHT: page title (e.g. Billing), gear icon + search box (search any setting), grid # | Particulars | Value
  (checkbox / dropdown / number), bottom tabs per setting: Help | Example | SideEffects (explains what the
  option does, an example, and what else it affects), Save / Exit buttons
- Sales > Billing settings seen (1-13): Cash or Credit option for bill [Y] ; Default bill type [CreditBill] ;
  From customer master [N] ; Date changeable [Y] ; Allow modify bill [Y] ; Modify previous dated bill [Y] ;
  Delete previous dated bill [Y] ; Modify the bill already printed [Y] ; Delete the bill already printed [Y] ;
  Re-use cancelled bill number [N] ; Show outstand in billing [Y] ; Remarks in all bills [N] ; Show profit in billing [N] ...

- Purchase section has one page "Purchase Settings"; Approval config section has one page "Approval config".
  Page shown (titled Purchase Settings, approval items): Enable voucher approval for the user [Y] ;
  Enable discount/rate approval for the user [Y] ; Enable purchase order approval for the user [Y] ;
  Enable credit limit approval in sales order [N]
  Help text: "Marked -> enable the approval access in the mobile owner app; unmarked -> disable"
  (approvals are done from the owner's mobile app)

- Masters Setting pages: Additional Settings ; Master Settings ; General settings
  Additional Settings: Tax code wise filter [N] ; Octroi calculation on [BillAmt] ; Currency Rupees label ["Rupees"] ;
  Currency Paise label ["Paise"] (amount-in-words) ; Search option large font size [N] ;
  Delete old indents even un-supplied [N] ; Minimum days once data sync must happen to HO [0]
  (blue item names = settings with extended help; value types: checkbox, dropdown, text with keyboard icon)

  Master Settings (1-12, list continues): Product code auto number [Y] ; Customer code auto number [Y] ;
  CST suffered rate in product master [N] ; Show stock batch only in product master [N] ; MFR-wise rack number [N] ;
  Show stock batch only in batchwise offer [N] ; Show only executive reps for mapping in customer master [N] ;
  Item-wise rack number maintained at HQ only [N] ; Auto-insert customer vs MFR mapping on customer create [Y] ;
  MFR "allow billing" maintained at HQ only [Y] ; DL expiry date mandatory in customer master [N] ;
  MFR active status maintained at HQ only [Y] ...
  Help example: "sets whether product code is auto-generated or manual"

## Install-folder hints (help PDFs present)
- Multi-company billing, offer management, production, rack number in product master,
  tax in sales bill, opening stock, VAT report, voucher entry groups, Tally export,
  purchase import, invoice import, year-end, transaction prefix (bill numbering series)
