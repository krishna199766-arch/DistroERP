import { Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { useAuth } from './auth';
import Login from './pages/Login';
import Shell from './layout/Shell';
import Home from './pages/Home';
import MasterScreen from './masters/MasterScreen';
import SettingsPage from './pages/Settings';
import RolesPage from './pages/Roles';
import CompanyPage from './pages/Company';
import PurchaseList from './purchase/PurchaseList';
import PurchaseEntry from './purchase/PurchaseEntry';
import SalesList from './sales/SalesList';
import SalesEntry from './sales/SalesEntry';
import OrderList from './sales/OrderList';
import OrderEntry from './sales/OrderEntry';
import PoList from './purchase/PoList';
import PriceListPage from './sales/PriceListPage';
import GstReturnsPage from './reports/GstReturnsPage';
import { AuditPage, BackupsPage, DataCheckPage } from './admin/AdminPages';
import PoEntry from './purchase/PoEntry';
import PrintPage from './print/PrintPage';
import { BatchPrintPage, LabelsPage, PrintSettingsPage } from './print/PrintTools';

/** Old invoice print link → the common print page. */
function SalePrintRedirect() {
  const { id } = useParams();
  const { search } = useLocation();
  return <Navigate to={`/print/SALE/${id}${search}`} replace />;
}
import VoucherList from './accounts/VoucherList';
import VoucherEntry from './accounts/VoucherEntry';
import OutstandingPage from './accounts/OutstandingPage';
import AdvancesPage from './accounts/AdvancesPage';
import ReturnList from './returns/ReturnList';
import ReturnEntry from './returns/ReturnEntry';
import LedgerPage from './books/LedgerPage';
import CashBookPage from './books/CashBookPage';
import DayBookPage from './books/DayBookPage';
import TrialBalancePage from './books/TrialBalancePage';
import JournalList from './accounts/JournalList';
import { BalanceSheetPage, ProfitLossPage } from './books/FinalAccounts';
import { OpeningBalancesPage, OpeningStockPage } from './opening/OpeningPages';
import ReportPage, { ReportsHome } from './reports/ReportPage';
import JournalEntry from './accounts/JournalEntry';
import ChallanList from './sales/ChallanList';
import ChallanEntry from './sales/ChallanEntry';
import { TransferEntry, TransferList } from './stock/TransferPages';
import { CountEntry, CountList } from './stock/CountPages';
import { BrsPage, ChequesPage } from './accounts/BankingPages';
import ClosingPage from './admin/ClosingPage';
import { DispatchHome, PickSlipPage, TripPage } from './dispatch/DispatchPages';
import ImportExportPage from './io/ImportExportPage';
import EinvoicePage from './reports/EinvoicePage';
import ApprovalsPage from './approvals/ApprovalsPage';
import { BomEntry, BomList, ProductionEntry, ProductionList } from './production/ProductionPages';
import { LoyaltyMembersPage, LoyaltyProgramPage } from './loyalty/LoyaltyPages';
import { GroupGstPage, MultiBillPage } from './multi/MultiPages';
import { PortalAccessPage, WebOrdersPage } from './portal/PortalPages';
import { BranchReportsPage, SyncPage } from './sync/SyncPages';
import { RepAccessPage, RepActivityPage } from './rep/RepPages';

export default function App() {
  const { session, loading } = useAuth();
  const location = useLocation();
  if (loading) return <div className="center muted">Loading…</div>;
  if (!session) return <Login />;
  return (
    <Routes>
      {/* Print view has no menus around it */}
      <Route path="sales/:id/print" element={<SalePrintRedirect />} />
      <Route path="print/batch/:type" element={<PrintPage batch />} />
      <Route path="print/:type/:id" element={<PrintPage />} />
      <Route element={<Shell />}>
        <Route index element={<Home />} />
        <Route path="masters/:entity" element={<MasterScreen />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="roles" element={<RolesPage />} />
        <Route path="company" element={<CompanyPage />} />
        <Route path="purchases" element={<PurchaseList />} />
        <Route path="purchases/:id" element={<PurchaseEntry key={location.pathname} />} />
        <Route path="sales-orders" element={<OrderList key="so" />} />
        <Route path="sales-orders/:id" element={<OrderEntry key={location.pathname} />} />
        <Route path="quotations" element={<OrderList key="qt" kind="QUOTE" />} />
        <Route path="quotations/:id" element={<OrderEntry key={location.pathname} kind="QUOTE" />} />
        <Route path="price-lists" element={<PriceListPage />} />
        <Route path="print-settings" element={<PrintSettingsPage />} />
        <Route path="gst-returns" element={<GstReturnsPage />} />
        <Route path="audit" element={<AuditPage />} />
        <Route path="data-check" element={<DataCheckPage />} />
        <Route path="backups" element={<BackupsPage />} />
        <Route path="print-batch" element={<BatchPrintPage />} />
        <Route path="labels" element={<LabelsPage />} />
        <Route path="purchase-orders" element={<PoList />} />
        <Route path="purchase-orders/:id" element={<PoEntry key={location.pathname} />} />
        <Route path="delivery-challans" element={<ChallanList />} />
        <Route path="delivery-challans/:id" element={<ChallanEntry key={location.pathname + location.search} />} />
        <Route path="stock-transfers" element={<TransferList />} />
        <Route path="stock-transfers/:id" element={<TransferEntry key={location.pathname + location.search} />} />
        <Route path="stock-counts" element={<CountList />} />
        <Route path="stock-counts/:id" element={<CountEntry key={location.pathname + location.search} />} />
        <Route path="cheques" element={<ChequesPage />} />
        <Route path="bank-reconciliation" element={<BrsPage />} />
        <Route path="period-closing" element={<ClosingPage />} />
        <Route path="dispatch" element={<DispatchHome />} />
        <Route path="dispatch/pick-slip" element={<PickSlipPage />} />
        <Route path="dispatch/:id" element={<TripPage key={location.pathname + location.search} />} />
        <Route path="import-export" element={<ImportExportPage />} />
        <Route path="approvals" element={<ApprovalsPage />} />
        <Route path="production" element={<ProductionList />} />
        <Route path="production/boms" element={<BomList />} />
        <Route path="production/boms/:id" element={<BomEntry key={location.pathname} />} />
        <Route path="production/:id" element={<ProductionEntry key={location.pathname + location.search} />} />
        <Route path="loyalty" element={<LoyaltyProgramPage />} />
        <Route path="loyalty/members" element={<LoyaltyMembersPage />} />
        <Route path="multi-bill" element={<MultiBillPage />} />
        <Route path="portal-access" element={<PortalAccessPage />} />
        <Route path="web-orders" element={<WebOrdersPage />} />
        <Route path="sync" element={<SyncPage />} />
        <Route path="branch-reports" element={<BranchReportsPage />} />
        <Route path="rep-access" element={<RepAccessPage />} />
        <Route path="rep-activity" element={<RepActivityPage />} />
        <Route path="group-gst" element={<GroupGstPage />} />
        <Route path="einvoice" element={<EinvoicePage key={location.search} />} />
        <Route path="sales" element={<SalesList />} />
        <Route path="sales/:id" element={<SalesEntry key={location.pathname + location.search} />} />
        <Route path="receipts" element={<VoucherList key="r" type="RECEIPT" />} />
        <Route path="receipts/:id" element={<VoucherEntry key={location.pathname} type="RECEIPT" />} />
        <Route path="payments" element={<VoucherList key="p" type="PAYMENT" />} />
        <Route path="payments/:id" element={<VoucherEntry key={location.pathname} type="PAYMENT" />} />
        <Route path="outstanding" element={<OutstandingPage />} />
        <Route path="advances" element={<AdvancesPage />} />
        <Route path="credit-notes" element={<VoucherList key="cn" type="CREDIT_NOTE" />} />
        <Route path="credit-notes/:id" element={<VoucherEntry key={location.pathname} type="CREDIT_NOTE" />} />
        <Route path="debit-notes" element={<VoucherList key="dn" type="DEBIT_NOTE" />} />
        <Route path="debit-notes/:id" element={<VoucherEntry key={location.pathname} type="DEBIT_NOTE" />} />
        <Route path="sales-returns" element={<ReturnList key="sr" kind="SALES" />} />
        <Route path="sales-returns/:id" element={<ReturnEntry key={location.pathname} kind="SALES" />} />
        <Route path="purchase-returns" element={<ReturnList key="pr" kind="PURCHASE" />} />
        <Route path="purchase-returns/:id" element={<ReturnEntry key={location.pathname} kind="PURCHASE" />} />
        <Route path="journals" element={<JournalList key="j" type="JOURNAL" />} />
        <Route path="journals/:id" element={<JournalEntry key={location.pathname} type="JOURNAL" />} />
        <Route path="expenses" element={<JournalList key="e" type="EXPENSE" />} />
        <Route path="expenses/:id" element={<JournalEntry key={location.pathname} type="EXPENSE" />} />
        <Route path="books/ledger" element={<LedgerPage />} />
        <Route path="books/cashbook" element={<CashBookPage />} />
        <Route path="books/daybook" element={<DayBookPage />} />
        <Route path="books/trial-balance" element={<TrialBalancePage />} />
        <Route path="books/profit-loss" element={<ProfitLossPage />} />
        <Route path="opening-stock" element={<OpeningStockPage />} />
        <Route path="reports" element={<ReportsHome />} />
        <Route path="reports/:key" element={<ReportPage key={location.pathname} />} />
        <Route path="opening-balances" element={<OpeningBalancesPage />} />
        <Route path="books/balance-sheet" element={<BalanceSheetPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
