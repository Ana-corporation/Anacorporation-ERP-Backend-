import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequirePermissions } from '@/common/decorators/auth.decorators';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { AuthenticatedUser } from '@/common/interfaces/auth.interface';
import { assertCompanyAccess } from '@/common/utils/company-access.util';
import { CreateSalesOrderDto, NoteDto, ReasonDto, RowVersionDto, SalesOrderListQueryDto, UpdateSalesOrderDto } from '../dto/sales.dto';
import { SalesOrdersService } from './sales-orders.service';

@ApiTags('Sales orders')
@ApiBearerAuth()
@Controller('companies/:companyId/sales-orders')
export class SalesOrdersController {
  constructor(private readonly orders: SalesOrdersService) {}

  @Get()
  @RequirePermissions('sales_orders:view')
  list(@Param('companyId') companyId: string, @Query() query: SalesOrderListQueryDto, @CurrentUser() user: AuthenticatedUser) {
    assertCompanyAccess(companyId, user);
    return this.orders.list(companyId, query);
  }

  @Get('next-number')
  @RequirePermissions('sales_orders:view')
  nextNumber(@Param('companyId') companyId: string, @CurrentUser() user: AuthenticatedUser) {
    assertCompanyAccess(companyId, user);
    return this.orders.nextNumber(companyId);
  }

  @Get(':id')
  @RequirePermissions('sales_orders:view')
  detail(@Param('companyId') companyId: string, @Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    assertCompanyAccess(companyId, user);
    return this.orders.detail(companyId, id);
  }

  @Post()
  @RequirePermissions('sales_orders:create')
  create(
    @Param('companyId') companyId: string,
    @Body() dto: CreateSalesOrderDto,
    @Headers('idempotency-key') key: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    assertCompanyAccess(companyId, user);
    return this.orders.create(companyId, dto, user, key);
  }

  @Put(':id')
  @RequirePermissions('sales_orders:edit')
  update(@Param('companyId') companyId: string, @Param('id') id: string, @Body() dto: UpdateSalesOrderDto, @CurrentUser() user: AuthenticatedUser) {
    assertCompanyAccess(companyId, user);
    return this.orders.update(companyId, id, dto, user);
  }

  @Post(':id/submit')
  @HttpCode(200)
  @RequirePermissions('sales_orders:edit')
  submit(@Param('companyId') companyId: string, @Param('id') id: string, @Body() dto: RowVersionDto, @CurrentUser() user: AuthenticatedUser) {
    assertCompanyAccess(companyId, user);
    return this.orders.submit(companyId, id, dto, user);
  }

  @Post(':id/confirm')
  @HttpCode(200)
  @RequirePermissions('sales_orders:approve')
  confirm(@Param('companyId') companyId: string, @Param('id') id: string, @Body() dto: NoteDto, @CurrentUser() user: AuthenticatedUser) {
    assertCompanyAccess(companyId, user);
    return this.orders.confirm(companyId, id, dto, user);
  }

  @Post(':id/return')
  @HttpCode(200)
  @RequirePermissions('sales_orders:approve')
  returnToDraft(@Param('companyId') companyId: string, @Param('id') id: string, @Body() dto: ReasonDto, @CurrentUser() user: AuthenticatedUser) {
    assertCompanyAccess(companyId, user);
    return this.orders.returnToDraft(companyId, id, dto, user);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermissions('sales_orders:delete')
  cancel(@Param('companyId') companyId: string, @Param('id') id: string, @Body() dto: ReasonDto, @CurrentUser() user: AuthenticatedUser) {
    assertCompanyAccess(companyId, user);
    return this.orders.cancel(companyId, id, dto, user);
  }
}
