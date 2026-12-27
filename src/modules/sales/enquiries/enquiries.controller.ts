import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequirePermissions } from '@/common/decorators/auth.decorators';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { AuthenticatedUser } from '@/common/interfaces/auth.interface';
import { assertCompanyAccess } from '@/common/utils/company-access.util';
import { EnquiryListQueryDto, ReasonDto, RowVersionDto, SaveEnquiryDto } from '../dto/sales.dto';
import { EnquiriesService } from './enquiries.service';

@ApiTags('Customer enquiries')
@ApiBearerAuth()
@Controller('companies/:companyId/customer-enquiries')
export class EnquiriesController {
  constructor(private readonly enquiries: EnquiriesService) {}

  @Get()
  @RequirePermissions('customer_enquiries:view')
  list(@Param('companyId') companyId: string, @Query() query: EnquiryListQueryDto, @CurrentUser() user: AuthenticatedUser) {
    assertCompanyAccess(companyId, user);
    return this.enquiries.list(companyId, query);
  }

  @Get('next-number')
  @RequirePermissions('customer_enquiries:view')
  nextNumber(@Param('companyId') companyId: string, @CurrentUser() user: AuthenticatedUser) {
    assertCompanyAccess(companyId, user);
    return this.enquiries.nextNumber(companyId);
  }

  @Get(':id')
  @RequirePermissions('customer_enquiries:view')
  detail(@Param('companyId') companyId: string, @Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    assertCompanyAccess(companyId, user);
    return this.enquiries.detail(companyId, id);
  }

  @Post()
  @RequirePermissions('customer_enquiries:create')
  create(
    @Param('companyId') companyId: string,
    @Body() dto: SaveEnquiryDto,
    @Headers('idempotency-key') key: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    assertCompanyAccess(companyId, user);
    return this.enquiries.create(companyId, dto, user, key);
  }

  @Put(':id')
  @RequirePermissions('customer_enquiries:edit')
  update(@Param('companyId') companyId: string, @Param('id') id: string, @Body() dto: SaveEnquiryDto, @CurrentUser() user: AuthenticatedUser) {
    assertCompanyAccess(companyId, user);
    return this.enquiries.update(companyId, id, dto, user);
  }

  @Post(':id/submit')
  @HttpCode(200)
  @RequirePermissions('customer_enquiries:edit')
  submit(@Param('companyId') companyId: string, @Param('id') id: string, @Body() dto: RowVersionDto, @CurrentUser() user: AuthenticatedUser) {
    assertCompanyAccess(companyId, user);
    return this.enquiries.submit(companyId, id, dto, user);
  }

  @Post(':id/close-lost')
  @HttpCode(200)
  @RequirePermissions('customer_enquiries:edit')
  closeLost(@Param('companyId') companyId: string, @Param('id') id: string, @Body() dto: ReasonDto, @CurrentUser() user: AuthenticatedUser) {
    assertCompanyAccess(companyId, user);
    return this.enquiries.close(companyId, id, dto, user, 'CLOSED_LOST');
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermissions('customer_enquiries:delete')
  cancel(@Param('companyId') companyId: string, @Param('id') id: string, @Body() dto: ReasonDto, @CurrentUser() user: AuthenticatedUser) {
    assertCompanyAccess(companyId, user);
    return this.enquiries.close(companyId, id, dto, user, 'CANCELLED');
  }
}
