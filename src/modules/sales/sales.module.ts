import { Module } from '@nestjs/common';
import { NumberSeriesModule } from '@/modules/shared/number-series/number-series.module';
import { SalesAttachmentsController } from './attachments/sales-attachments.controller';
import { CustomerPosController } from './customer-pos/customer-pos.controller';
import { CustomerPosService } from './customer-pos/customer-pos.service';
import { SalesDashboardController } from './dashboard/sales-dashboard.controller';
import { EnquiriesController } from './enquiries/enquiries.controller';
import { EnquiriesService } from './enquiries/enquiries.service';
import { QuotationsController } from './quotations/quotations.controller';
import { QuotationsService } from './quotations/quotations.service';
import { SalesOrdersController } from './sales-orders/sales-orders.controller';
import { SalesOrdersService } from './sales-orders/sales-orders.service';
import { SalesSupportService } from './sales-support.service';

@Module({
  imports: [NumberSeriesModule],
  controllers: [
    SalesDashboardController,
    EnquiriesController,
    QuotationsController,
    CustomerPosController,
    SalesOrdersController,
    SalesAttachmentsController,
  ],
  providers: [SalesSupportService, EnquiriesService, QuotationsService, CustomerPosService, SalesOrdersService],
})
export class SalesModule {}
