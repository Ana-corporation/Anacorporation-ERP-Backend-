import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequirePermissions } from '@/common/decorators/auth.decorators';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { ForbiddenException } from '@/common/exceptions/business.exception';
import { AuthenticatedUser } from '@/common/interfaces/auth.interface';
import { assertCompanyAccess } from '@/common/utils/company-access.util';
import { checkPermissionCode } from '@/common/utils/permission-check.util';
import {
  AvailableQtyQueryDto,
  CurrentStockQueryDto,
  StockLedgerQueryDto,
  UpdateAlertBufferDto,
  UpdateDailyStockAlertScheduleDto,
  UpdateMinimumQuantityDto,
} from './dto/stock-query.dto';
import { DailyStockAlertService } from './daily-stock-alert.service';
import { StockQueryService } from './stock-query.service';

/** On-hand quantity changes only through posted documents. Minimum quantity is editable per store. */
@ApiTags('Inventory — Stock')
@ApiBearerAuth()
@Controller('companies/:companyId/inventory/stock')
export class StockController {
  constructor(
    private readonly stockQueryService: StockQueryService,
    private readonly dailyStockAlertService: DailyStockAlertService,
  ) {}

  @Patch('minimum-quantity')
  @ApiOperation({ summary: 'Set or clear the minimum quantity for one material in a store' })
  updateMinimumQuantity(
    @Param('companyId') companyId: string,
    @Body() dto: UpdateMinimumQuantityDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    assertCompanyAccess(companyId, user);
    const required = dto.minimumQuantity == null ? 'mmq:delete' : 'mmq:edit';
    if (!checkPermissionCode(user, required)) {
      throw new ForbiddenException('Insufficient permissions');
    }
    return this.stockQueryService.updateMinimumQuantity(companyId, user.sub, dto);
  }

  @Patch('alert-buffer')
  @ApiOperation({ summary: 'Set the low-stock alert buffer for one material in a store' })
  updateAlertBuffer(
    @Param('companyId') companyId: string,
    @Body() dto: UpdateAlertBufferDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    assertCompanyAccess(companyId, user);
    if (!checkPermissionCode(user, 'mmq:edit')) {
      throw new ForbiddenException('Insufficient permissions');
    }
    return this.stockQueryService.updateAlertBuffer(companyId, user.sub, dto);
  }

  @Get()
  @RequirePermissions('inventory_stock:view')
  @ApiOperation({ summary: 'Current stock per item / site / location / bin' })
  currentStock(
    @Param('companyId') companyId: string,
    @Query() query: CurrentStockQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    assertCompanyAccess(companyId, user);
    return this.stockQueryService.currentStock(companyId, user.sub, query);
  }

  @Get('available')
  @RequirePermissions('inventory_stock:view')
  @ApiOperation({ summary: 'Available qty for one part at a store (and optional bin) — Issue / Transfer' })
  available(
    @Param('companyId') companyId: string,
    @Query() query: AvailableQtyQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    assertCompanyAccess(companyId, user);
    return this.stockQueryService.availableQty(companyId, user.sub, query);
  }

  @Get('ledger')
  @RequirePermissions('inventory_stock:view')
  @ApiOperation({ summary: 'Stock ledger with running balance (includes balance before fromDate)' })
  ledger(
    @Param('companyId') companyId: string,
    @Query() query: StockLedgerQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    assertCompanyAccess(companyId, user);
    return this.stockQueryService.ledger(companyId, user.sub, query);
  }

  @Get('daily-alert/preview')
  @RequirePermissions('inventory_stock:view')
  @ApiOperation({ summary: "Preview today's consolidated daily stock alert email and user trigger time" })
  dailyAlertPreview(
    @Param('companyId') companyId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    assertCompanyAccess(companyId, user);
    return this.dailyStockAlertService.getUserEmailPreview(companyId, user.sub);
  }

  @Patch('daily-alert/schedule')
  @RequirePermissions('inventory_stock:view')
  @ApiOperation({ summary: 'Update the current authorized user daily stock alert trigger time' })
  updateDailyAlertSchedule(
    @Param('companyId') companyId: string,
    @Body() dto: UpdateDailyStockAlertScheduleDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    assertCompanyAccess(companyId, user);
    return this.dailyStockAlertService.updateUserSchedule(companyId, user.sub, dto);
  }

  @Post('daily-alert/trigger')
  @RequirePermissions('inventory_stock:view')
  @ApiOperation({ summary: "Trigger today's consolidated daily stock alert email immediately" })
  triggerDailyAlertNow(
    @Param('companyId') companyId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    assertCompanyAccess(companyId, user);
    return this.dailyStockAlertService.triggerNowForAuthorizedUser(companyId, user.sub);
  }
}
