import { Module } from '@nestjs/common';
import { MmqAlertService } from './mmq-alert.service';
import { StockPostingService } from './stock-posting.service';

/** Shared stock write path — imported by inventory docs and warehouse bin-mgmt migration. */
@Module({
  providers: [StockPostingService, MmqAlertService],
  exports: [StockPostingService, MmqAlertService],
})
export class StockPostingModule {}
