import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequirePermissions } from '@/common/decorators/auth.decorators';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { AuthenticatedUser } from '@/common/interfaces/auth.interface';
import { assertCompanyAccess } from '@/common/utils/company-access.util';
import { CustomerPoListQueryDto, ReasonDto, SaveCustomerPoDto, VerifyCustomerPoDto } from '../dto/sales.dto';
import { CustomerPosService } from './customer-pos.service';

@ApiTags('Customer purchase orders')
@ApiBearerAuth()
@Controller('companies/:companyId/customer-purchase-orders')
export class CustomerPosController {
  constructor(private readonly customerPos: CustomerPosService) {}

  @Get()
  @RequirePermissions('customer_purchase_orders:view')
  list(@Param('companyId') companyId: string, @Query() query: CustomerPoListQueryDto, @CurrentUser() user: AuthenticatedUser) {
    assertCompanyAccess(companyId, user);
    return this.customerPos.list(companyId, query);
  }

  @Get('eligible-revisions')
  @RequirePermissions('customer_purchase_orders:view')
  eligibleRevisions(@Param('companyId') companyId: string, @Query('search') search: string | undefined, @CurrentUser() user: AuthenticatedUser) {
    assertCompanyAccess(companyId, user);
    return this.customerPos.eligibleRevisions(companyId, search);
  }

  @Get(':id')
  @RequirePermissions('customer_purchase_orders:view')
  detail(@Param('companyId') companyId: string, @Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    assertCompanyAccess(companyId, user);
    return this.customerPos.detail(companyId, id);
  }

  @Post()
  @RequirePermissions('customer_purchase_orders:create')
  create(
    @Param('companyId') companyId: string,
    @Body() dto: SaveCustomerPoDto,
    @Headers('idempotency-key') key: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    assertCompanyAccess(companyId, user);
    return this.customerPos.create(companyId, dto, user, key);
  }

  @Put(':id')
  @RequirePermissions('customer_purchase_orders:edit')
  update(@Param('companyId') companyId: string, @Param('id') id: string, @Body() dto: SaveCustomerPoDto, @CurrentUser() user: AuthenticatedUser) {
    assertCompanyAccess(companyId, user);
    return this.customerPos.update(companyId, id, dto, user);
  }

  @Post(':id/verify')
  @HttpCode(200)
  @RequirePermissions('customer_purchase_orders:approve')
  verify(@Param('companyId') companyId: string, @Param('id') id: string, @Body() dto: VerifyCustomerPoDto, @CurrentUser() user: AuthenticatedUser) {
    assertCompanyAccess(companyId, user);
    return this.customerPos.verify(companyId, id, dto, user);
  }

  @Post(':id/clarify')
  @HttpCode(200)
  @RequirePermissions('customer_purchase_orders:approve')
  clarify(@Param('companyId') companyId: string, @Param('id') id: string, @Body() dto: ReasonDto, @CurrentUser() user: AuthenticatedUser) {
    assertCompanyAccess(companyId, user);
    return this.customerPos.returnPo(companyId, id, dto, user, 'CLARIFICATION');
  }

  @Post(':id/reject')
  @HttpCode(200)
  @RequirePermissions('customer_purchase_orders:approve')
  reject(@Param('companyId') companyId: string, @Param('id') id: string, @Body() dto: ReasonDto, @CurrentUser() user: AuthenticatedUser) {
    assertCompanyAccess(companyId, user);
    return this.customerPos.returnPo(companyId, id, dto, user, 'REJECTED');
  }
}
