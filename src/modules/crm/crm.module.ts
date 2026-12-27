import { Module } from '@nestjs/common';
import { SalesModule } from '@/modules/sales/sales.module';
import { CustomersModule } from './customers/customers.module';

@Module({
  imports: [CustomersModule, SalesModule],
  exports: [CustomersModule],
})
export class CrmModule {}
