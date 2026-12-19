import { Module } from '@nestjs/common';
import { GstinController } from './gstin.controller';
import { GstinService } from './gstin.service';
import { HsnController } from './hsn.controller';
import { HsnService } from './hsn.service';

@Module({
  controllers: [GstinController, HsnController],
  providers: [GstinService, HsnService],
  exports: [GstinService, HsnService],
})
export class GstinModule {}
