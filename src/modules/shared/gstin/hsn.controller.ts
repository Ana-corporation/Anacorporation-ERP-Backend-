import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequirePermissions } from '@/common/decorators/auth.decorators';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { AuthenticatedUser } from '@/common/interfaces/auth.interface';
import { assertCompanyAccess } from '@/common/utils/company-access.util';
import { HsnSearchQueryDto } from './dto/hsn.dto';
import { HsnService } from './hsn.service';

@ApiTags('HSN')
@ApiBearerAuth()
@Controller('companies/:companyId/hsn')
export class HsnController {
  constructor(private readonly hsnService: HsnService) {}

  @Get('search')
  @RequirePermissions('items:view')
  @ApiOperation({
    summary:
      'Search GST HSN (goods) codes by code or description (gstinapi.in). No GST rate is returned.',
  })
  search(
    @Param('companyId') companyId: string,
    @Query() query: HsnSearchQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    assertCompanyAccess(companyId, user);
    return this.hsnService.search(companyId, query);
  }

  @Get(':code')
  @RequirePermissions('items:view')
  @ApiOperation({ summary: 'Look up one HSN code (2–8 digits) with its hierarchy (gstinapi.in).' })
  lookup(
    @Param('companyId') companyId: string,
    @Param('code') code: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    assertCompanyAccess(companyId, user);
    return this.hsnService.lookup(companyId, code);
  }
}
