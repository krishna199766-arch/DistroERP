# Sample data walkthrough

`scripts/demo-data.ps1` loads a few weeks of realistic trading into the **Demo Distributors** company, through the
API (so stock, accounts and every rule apply exactly as from the screens). It runs once; it stops if the sample data
is already there. Sign in as `admin` (password in `apps/api/.env`), company **Demo Distributors**, year 2026-2027.

Dates are relative to the day the script was run ("D−10" = ten days before).

## Who is who

| | |
|---|---|
| **Customers** | Annapoorna Stores (Anna Nagar, GST), Saravana Super Market (Adyar, GST, *Wholesale* price level), Lakshmi Bakery (Velachery, unregistered, small limit), Hotel Sangeetha Residency (contract rate, GST), New Moon Cool Bar (credit limit ₹ 2,000), Bengaluru Fresh Mart (Karnataka — inter-state, IGST) |
| **Suppliers** | Sunrise Foods (ice cream), Aavin-style Dairy Co-op (milk, curd, ghee), Chennai Packaging Works (cartons) |
| **Reps / beats** | Kumar S, Priya M · Anna Nagar, Adyar, Velachery |
| **New products** | Butterscotch Tub, Strawberry Cone, Toned Milk, Curd Cup, Ghee Tin, Kulfi Party Pack (made in-house), Party Pack Carton (packing material) |
| **Godowns** | Main, Expiry & damage, **Adyar branch** |

## Follow each workflow

### Buying
1. **Inventory → Purchase order**: the weekly indent to Sunrise is *part received* — 160 of 200 Butterscotch and all the Strawberry came in; the Party Packs are still pending. **Reports → Pending purchase orders** shows what is left. Make a purchase from the order to receive the rest.
2. **Inventory → Purchase**: three supplier bills (dairy, ice cream, cartons). Note the milk batch **MK1125 expires in 4 days** and Strawberry lot **ST2601 in 10 days**.
3. **Inventory → Purchase return**: 10 curd sent back to the dairy (debit note on its account).

### Selling
1. **Inventory → Quotation**: one quotation was converted into sales order **SO** for Hotel Sangeetha; one for Saravana (ghee) is still open — try *Convert to order*.
2. **Inventory → Sales order**: the Hotel order is *part billed* — the Butterscotch went on a challan and was billed, the 60 Vanilla is delivered on the challan but **not billed**.
3. **Inventory → Delivery challan**: the Hotel challan (part billed) and a Saravana challan (curd, not billed). Tick the unbilled ones of one customer → **Make bill**.
4. **Inventory → Sales bill**: eleven bills — a cash bill (Lakshmi), the Strawberry 10 + 1 **scheme** (free goods), the Hotel **contract rate** ₹ 128 on Butterscotch, an **inter-state IGST** bill to Bengaluru.
5. **Inventory → Sales return**: Saravana returned 10 Mango (back into stock); Annapoorna returned 4 *damaged* Chocolate Cones — they went to the **Expiry & damage** godown.

### Money
1. **Accounts → Receipt**: cash, UPI, cheques. **Accounts → Cheques** shows every cheque state: Bengaluru's **post-dated** cheque (due in 15 days), Saravana's cheque *due, not cleared*, Hotel's *cleared*, Lakshmi's **bounced** (her bill is due again — see **Accounts → Outstanding**).
2. **Accounts → Bank reconciliation**: two entries carry a bank date; give the rest one, or paste a bank statement to match.
3. **Accounts → Payment**: the dairy bill was paid by NEFT. **Accounts → Expense voucher**: rent (with GST) and electricity.

### Stock
1. **Inventory → Godown transfer**: stock moved to the Adyar branch; 20 near-expiry milk moved to the damage godown. Try **Move expired stock**.
2. **Inventory → Stock count & adjustment**: a posted count (1 ghee tin short), a breakage adjustment (−3 Strawberry), a milk **write-off**, and an ice-cream count **left in draft** — open it, type what you "find", and *Post to stock*.
3. **Reports**: *Stock adjustments*, *Expiry & damage register* (the damaged cones and the milk, by supplier to claim from), *Batch & expiry stock* (set "expiring within 30 days"), *Current stock* with the godown filter.

### Production
1. **Master → BOM**: *Kulfi Party Pack (12)* = 12 Mango Kulfi + 1 carton (+2 % scrap), labour ₹ 8 and overhead ₹ 4 per pack.
2. **Inventory → Production**: one run **completed** (19 packs made, 1 rejected in QC → damage godown, cost per pack worked out) and one **planned** — open it, adjust what was used, and *Complete & QC*. The planned run is short of Mango: plan a smaller quantity or buy more.
3. **Reports → Production register** and **Material consumption & variance**.

### Dispatch
1. **Inventory → Dispatch & delivery → Trips**: one trip is **out for delivery** (1 of 3 delivered) — mark the others delivered / not delivered and *Close trip*; one is **planned** — print the *Pick slip*, tick *Checked & loaded*, *Send out*.
2. **To dispatch** tab: bills waiting to go out, by beat — tick some and *Make trip*.

### Loyalty
1. **Master → Loyalty programme**: 1 point per ₹ 100 (1.5 from ₹ 5,000), a point is worth ₹ 0.50; gifts: bottle (150), clock (400).
2. **Accounts → Loyalty points & redemption**: four members with points from their bills; Saravana redeemed 60 points as a credit note. Redeem a gift, or bill a member and watch the points grow.

### Owner approvals
The rules are on (Settings → Approvals): payments above ₹ 50,000, purchase orders above ₹ 75,000, and discount above a product's limit (Butterscotch: 5 %). **Three requests are waiting** — the *Approvals* badge in the top bar. Approve one, then make the same document again (e.g. the 12 % discount bill to Annapoorna): it saves. Make a new one while the page is open at the counter and watch it save by itself when approved.

### E-invoice & e-way bill
E-invoicing is switched on. **Reports → E-invoice & e-way bill** lists the B2B bills needing an IRN; the Bengaluru bill (over ₹ 50,000) needs an e-way bill too and already has its transport (vehicle KA01AB2345, 350 km). Tick bills and *Download e-invoice JSON / e-way bill JSON*; record an IRN with *IRN…* to see the bill lock and the QR on its print.

### Two companies
**Demo Foods (sister concern)** is in the same billing group. **Inventory → Multi-company bill**: one counter bill for Annapoorna was split into an invoice of each company (the customer was copied to the sister company and linked). Switch company from the status bar; see **Reports → GST summary (all companies)**.

### Customer web ordering
Web ordering is switched on (Settings → Portal). Open **http://localhost:5173/shop** (a separate sign-in from the staff
app) and sign in as a customer:

| Customer | Login id | Password |
|---|---|---|
| Annapoorna Stores | 9841000001 | Shop@2026 |
| Saravana Super Market | 9841000002 | Shop@2026 |
| Lakshmi Bakery | 9841000003 | Welcome@1 (temporary: she is asked to choose her own) |

These are test values for this local demo only.
1. **Order**: the catalogue at the customer's own prices (Saravana sees the *Wholesale* level), the Strawberry 10 + 1
   offer, stock as "In stock / Few left", and *My usual items*. Add items, open **Cart**: free goods, discount and GST
   are worked out as the bill will be, with a warning if the order would go over the credit limit.
2. **My orders**: Annapoorna's order *AS/WEB/14* is **confirmed**; Saravana's is **placed, waiting** — she can still
   cancel it. *Order again* refills the cart. **Bills** shows each bill with what is left to pay and opens the invoice;
   **Account** lists unpaid bills, overdue amounts and payments received.
3. Back in the staff app: the **Web orders** badge in the top bar, **Inventory → Web orders** (Alt+I): *Confirm* or
   *Turn down…* (the customer sees the reason), then *Open to bill* → *Make bill*. Put the bill on a trip and the
   customer sees "Out for delivery" / "Delivered".
4. **Master → Customer web access**: give another customer access (a temporary password is shown once), switch access
   off, unlock after wrong passwords. **Product master → Controls → Allow online order** keeps a product off the web.

### Sales rep app
Kumar S works Anna Nagar on Mon / Wed / Fri / Sun and Velachery on Tue / Thu / Sat; Priya M works Adyar and Velachery.
Open **http://localhost:5173/rep** (best in a phone-sized window, or on a phone on the same network) and sign in:

| Rep | Login id | Password |
|---|---|---|
| Kumar S | 9840011111 | Field@2026 |
| Priya M | 9840022222 | Welcome@1 (temporary: she is asked to choose her own) |

These are test values for this local demo only.
1. **Today**: the day's beat, the customers on it (ticked when called, with dues), the month's target and where Kumar
   should be by today. Kumar started his day at 9:05, took an order at Hotel Sangeetha and a cheque at Annapoorna.
2. Open a customer: unpaid bills, recent orders, **Take order** (their own prices and offers; *Review* shows free
   goods, GST and any credit warning), **No order** (pick a reason), **Collect payment**. Switch the network off (or
   the browser's offline mode) and carry on: the top shows "Offline · n waiting"; it is all sent when the network is back.
   **My work** lists what is waiting, what was sent (with the order numbers) and collections approved or rejected.
3. Staff app: **Reports → Rep activity & collections** — *Day* (yesterday and today: calls, route sketch, km, distance
   from each shop, beat customers not called), *Collections* (yesterday's cash is a receipt; today's cheque of
   ₹ 12,000 waits: *Approve* or *Reject…*; the **Rep collections** badge in the top bar), *Performance* (calls, with
   order %, orders, billed against target, no-order reasons).
4. **Master → Rep app access & beat plan**: give a rep access (temporary password shown once), *Beat plan…* (tick beats
   per weekday), switch off, unlock. **Settings → Rep app**: no-order reasons, credit check, GPS required, pinning shops.

### Head office and outlets
Demo Distributors is set up as the **head office** of two outlets, **ADYAR** and **TNAGAR**, which have sent a week of
bills, a sales return, their stock and their customer outstanding.
1. **Reports → Consolidated (all branches)**: *Sales* by outlet (head office live, outlets as of their last sync) and by
   day; *Item sales* and *Stock* with a column per outlet; *Outstanding* by outlet and the largest balances.
2. **Tools → Branch sync**: the branches with last sync, masters up to date, documents received; *Add branch* (its key
   is shown once), *New key…*, *Switch off*. *Recent syncs* lists what came in.
3. To try a real outlet, run a second copy of DistroERP (another database), and in its **Tools → Branch sync** choose
   *Connect* with this server's API address (e.g. http://localhost:3000/api), a branch code and its key. There, products
   and prices become read-only (rack and stock levels stay editable), bills queue while head office is unreachable,
   and *Sync now* sends them. `scripts/sync-test.ps1` does all of this automatically.

### Closing the books
**Tools → Day end & period closing**: the day-end report shows today's bills, receipts, cash and the exceptions to look at (unprinted bills, cheques due, the draft count, expired stock). Lock the day, then try to change an older bill.

## Start again
Restore the backup taken just before the sample data (**Tools → Backup & restore**, file `…before-sample-data.dump`), or keep working on top of it.
