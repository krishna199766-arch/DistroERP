import { Controller, Get, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { PrismaService } from './prisma.service';
import { AuditService } from './common/audit.service';
import { AuthController } from './auth/auth.controller';
import { AuthGuard } from './auth/auth.guard';
import { PermissionsService } from './auth/permissions.service';
import { Public } from './auth/auth.types';
import { MastersController } from './masters/masters.controller';
import { MastersService } from './masters/masters.service';
import { SettingsController } from './settings/settings.controller';
import { RolesController } from './security/roles.controller';
import { CompanyController } from './security/company.controller';
import { SettingsService } from './settings/settings.service';
import { DocSequenceService } from './common/doc-sequence.service';
import { StockService } from './stock/stock.service';
import { PurchaseService } from './purchase/purchase.service';
import { PurchaseController, StockController } from './purchase/purchase.controller';
import { SalesService } from './sales/sales.service';
import { SalesController } from './sales/sales.controller';
import { OutstandingService } from './accounts/outstanding.service';
import { VoucherService } from './accounts/voucher.service';
import { VoucherController } from './accounts/voucher.controller';
import { ReturnsService } from './returns/returns.service';
import { ReturnsController } from './returns/returns.controller';
import { PostingService } from './accounts/posting.service';
import { BooksService } from './accounts/books.service';
import { BooksController } from './accounts/books.controller';
import { JournalService } from './accounts/journal.service';
import { JournalController } from './accounts/journal.controller';
import { OpeningService } from './opening/opening.service';
import { OpeningController } from './opening/opening.controller';
import { ReportsService } from './reports/reports.service';
import { ReportsController } from './reports/reports.controller';
import { DashboardService } from './reports/dashboard.service';
import { AdvancesService } from './accounts/advances.service';
import { AdvancesController } from './accounts/advances.controller';
import { SalesOrderService } from './sales/sales-order.service';
import { SalesOrderController } from './sales/sales-order.controller';
import { PurchaseOrderService } from './purchase/purchase-order.service';
import { PurchaseOrderController } from './purchase/purchase-order.controller';
import { PriceListController, PriceListService } from './sales/price-list.service';
import { PrintController, PrintService } from './print/print.service';
import { GstController, GstService } from './gst/gst.service';
import { AdminController, AdminService } from './admin/admin.service';
import { PeriodService } from './common/period.service';
import { DispatchController, DispatchService } from './dispatch/dispatch.service';
import { IoController, IoService } from './io/io.service';
import { EinvoiceController, EinvoiceService } from './gst/einvoice.service';
import { ClosingController, ClosingService } from './admin/closing.service';
import { BankingController, BankingService } from './accounts/banking.service';
import { ChallanController, ChallanService } from './sales/challan.service';
import { StockCountController, StockDocsService, StockTransferController } from './stock/stock-docs.service';
import { ApprovalController, ApprovalService } from './approvals/approval.service';
import { LoyaltyController, LoyaltyService } from './loyalty/loyalty.service';
import { ProductionController, ProductionService } from './production/production.service';
import { MultiCompanyController, MultiCompanyService } from './multi/multi-company.service';
import { RepAdminController, RepController, RepService } from './rep/rep.service';
import { PortalAdminController, PortalController, PortalService } from './portal/portal.service';
import { SyncController, SyncHqController, SyncService } from './sync/sync.service';
import { SyncGuardService } from './sync/sync-guard.service';

@Controller()
class HealthController {
  @Public()
  @Get('health')
  health() {
    return { ok: true, at: new Date().toISOString() };
  }
}

const secret = process.env.JWT_SECRET;
if (!secret || secret.length < 32) {
  throw new Error('JWT_SECRET must be set in apps/api/.env (at least 32 characters).');
}

@Module({
  imports: [JwtModule.register({ global: true, secret, signOptions: { expiresIn: '12h' } })],
  controllers: [
    HealthController, AuthController, MastersController, SettingsController, RolesController, CompanyController,
    PurchaseController, StockController, SalesController, VoucherController, ReturnsController, BooksController, JournalController, OpeningController, ReportsController, AdvancesController, SalesOrderController, PurchaseOrderController, PriceListController, PrintController, GstController, AdminController, StockTransferController, StockCountController, ChallanController, BankingController, ClosingController, DispatchController, IoController, EinvoiceController, ApprovalController, LoyaltyController, ProductionController, MultiCompanyController, PortalController, PortalAdminController, SyncController, SyncHqController, RepController, RepAdminController,
  ],
  providers: [
    PrismaService, AuditService, PermissionsService, MastersService, SettingsService, DocSequenceService, StockService, PurchaseService,
    SalesService, OutstandingService, VoucherService, ReturnsService, PostingService, BooksService, JournalService, OpeningService, ReportsService, DashboardService, AdvancesService, SalesOrderService, PurchaseOrderService, PriceListService, PrintService, GstService, AdminService, PeriodService, StockDocsService, ChallanService, BankingService, ClosingService, DispatchService, IoService, EinvoiceService, ApprovalService, LoyaltyService, ProductionService, MultiCompanyService, PortalService, SyncService, SyncGuardService,
    RepService,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AppModule {}
