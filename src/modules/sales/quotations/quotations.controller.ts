import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequirePermissions } from '@/common/decorators/auth.decorators';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { AuthenticatedUser } from '@/common/interfaces/auth.interface';
import { assertCompanyAccess } from '@/common/utils/company-access.util';
import {
  CalculateDto,
  CompareQueryDto,
  CreateQuotationDto,
  CreateRevisionDto,
  NoteDto,
  QuotationListQueryDto,
  ReasonDto,
  RowVersionDto,
  UpdateQuotationDto,
} from '../dto/sales.dto';
import { QuotationsService } from './quotations.service';

@ApiTags('Sales quotations')
@ApiBearerAuth()
@Controller('companies/:companyId/sales-quotations')
export class QuotationsController {
  constructor(private readonly quotations: QuotationsService) {}

  @Get()
  @RequirePermissions('sales_quotations:view')
  list(@Param('companyId') companyId: string, @Query() query: QuotationListQueryDto, @CurrentUser() user: AuthenticatedUser) {
    assertCompanyAccess(companyId, user);
    return this.quotations.list(companyId, query);
  }

  @Get('next-number')
  @RequirePermissions('sales_quotations:view')
  nextNumber(@Param('companyId') companyId: string, @CurrentUser() user: AuthenticatedUser) {
    assertCompanyAccess(companyId, user);
    return this.quotations.nextNumber(companyId);
  }

  @Post('calculate')
  @HttpCode(200)
  @RequirePermissions('sales_quotations:view')
  calculate(@Param('companyId') companyId: string, @Body() dto: CalculateDto, @CurrentUser() user: AuthenticatedUser) {
    assertCompanyAccess(companyId, user);
    return this.quotations.calculate(dto);
  }

  @Get(':id')
  @RequirePermissions('sales_quotations:view')
  detail(@Param('companyId') companyId: string, @Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    assertCompanyAccess(companyId, user);
    return this.quotations.detail(companyId, id);
  }

  @Get(':id/compare')
  @RequirePermissions('sales_quotations:view')
  compare(@Param('companyId') companyId: string, @Param('id') id: string, @Query() query: CompareQueryDto, @CurrentUser() user: AuthenticatedUser) {
    assertCompanyAccess(companyId, user);
    return this.quotations.compare(companyId, id, query);
  }

  @Post()
  @RequirePermissions('sales_quotations:create')
  create(
    @Param('companyId') companyId: string,
    @Body() dto: CreateQuotationDto,
    @Headers('idempotency-key') key: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    assertCompanyAccess(companyId, user);
    return this.quotations.create(companyId, dto, user, key);
  }

  @Put(':id')
  @RequirePermissions('sales_quotations:edit')
  update(@Param('companyId') companyId: string, @Param('id') id: string, @Body() dto: UpdateQuotationDto, @CurrentUser() user: AuthenticatedUser) {
    assertCompanyAccess(companyId, user);
    return this.quotations.update(companyId, id, dto, user);
  }

  @Post(':id/revisions')
  @RequirePermissions('sales_quotations:edit')
  createRevision(@Param('companyId') companyId: string, @Param('id') id: string, @Body() dto: CreateRevisionDto, @CurrentUser() user: AuthenticatedUser) {
    assertCompanyAccess(companyId, user);
    return this.quotations.createRevision(companyId, id, dto, user);
  }

  @Post(':id/send')
  @HttpCode(200)
  @RequirePermissions('sales_quotations:approve')
  send(@Param('companyId') companyId: string, @Param('id') id: string, @Body() dto: RowVersionDto, @CurrentUser() user: AuthenticatedUser) {
    assertCompanyAccess(companyId, user);
    return this.quotations.send(companyId, id, dto, user);
  }

  @Post(':id/accept')
  @HttpCode(200)
  @RequirePermissions('sales_quotations:approve')
  accept(@Param('companyId') companyId: string, @Param('id') id: string, @Body() dto: NoteDto, @CurrentUser() user: AuthenticatedUser) {
    assertCompanyAccess(companyId, user);
    return this.quotations.accept(companyId, id, dto, user);
  }

  @Post(':id/reject')
  @HttpCode(200)
  @RequirePermissions('sales_quotations:approve')
  reject(@Param('companyId') companyId: string, @Param('id') id: string, @Body() dto: ReasonDto, @CurrentUser() user: AuthenticatedUser) {
    assertCompanyAccess(companyId, user);
    return this.quotations.reject(companyId, id, dto, user);
  }
}
