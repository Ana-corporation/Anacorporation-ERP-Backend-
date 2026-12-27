import { Controller, Delete, Get, HttpStatus, Logger, Param, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { ConfigService } from '@nestjs/config';
import { memoryStorage } from 'multer';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { ForbiddenException, NotFoundException } from '@/common/exceptions/business.exception';
import { AuthenticatedUser } from '@/common/interfaces/auth.interface';
import { parseBigIntId } from '@/common/utils/bigint.util';
import { assertCompanyAccess } from '@/common/utils/company-access.util';
import { checkPermissionCode } from '@/common/utils/permission-check.util';
import { PrismaService } from '@/infrastructure/prisma/prisma.service';
import { StorageService } from '@/infrastructure/storage/storage.service';
import { fail } from '@/modules/purchase/orders/purchase.util';
import { SALES_DOCUMENTS, SALES_ERROR, SalesDocumentType } from '../sales.constants';

const MAX_BYTES = 10 * 1024 * 1024;
const EXTENSIONS = ['pdf', 'png', 'jpg', 'jpeg', 'webp', 'doc', 'docx', 'xls', 'xlsx', 'csv', 'dwg', 'dxf'];

/** Files of an enquiry, quotation, customer PO or sales order. */
@ApiTags('Sales attachments')
@ApiBearerAuth()
@Controller('companies/:companyId/sales-documents/:type/:id/attachments')
export class SalesAttachmentsController {
  private readonly logger = new Logger(SalesAttachmentsController.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly config: ConfigService,
  ) {}

  @Get()
  async list(@Param('companyId') companyId: string, @Param('type') type: string, @Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    const entityType = await this.authorize(companyId, type, id, 'view', user);
    const files = await this.prisma.fileAsset.findMany({
      where: { organizationId: companyId, entityType, entityId: id, status: 'UPLOADED', deletedAt: null },
      orderBy: { createdAt: 'asc' },
    });
    return Promise.all(
      files.map(async (file) => ({
        fileAssetId: file.id,
        fileName: file.originalName,
        mimeType: file.mimeType,
        sizeBytes: file.sizeBytes,
        createdAt: file.createdAt,
        url: await this.storage.resolveReadableUrl(file.publicUrl, 3600),
      })),
    );
  }

  @Post()
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: MAX_BYTES } }))
  async upload(
    @Param('companyId') companyId: string,
    @Param('type') type: string,
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const entityType = await this.authorize(companyId, type, id, 'edit', user);
    if (!file) fail('Choose a file to upload', SALES_ERROR.FILE_INVALID);
    const extension = file!.originalname.split('.').pop()?.toLowerCase() ?? '';
    if (!EXTENSIONS.includes(extension)) fail(`Allowed file types: ${EXTENSIONS.join(', ')}`, SALES_ERROR.FILE_INVALID);
    if (!this.config.get<string>('gcs.bucket')?.trim()) {
      fail('File storage is not set up on this server, so the file was not saved', SALES_ERROR.STORAGE_UNAVAILABLE, HttpStatus.SERVICE_UNAVAILABLE);
    }
    try {
      const saved = await this.storage.uploadFile({
        organizationId: companyId,
        buffer: file!.buffer,
        originalName: file!.originalname,
        mimeType: file!.mimetype,
        entityType,
        entityId: id,
        uploadedById: user.sub,
      });
      return { fileAssetId: saved.id, fileName: saved.originalName, mimeType: saved.mimeType, sizeBytes: saved.sizeBytes };
    } catch (error) {
      this.logger.error(`Upload failed for ${entityType} ${id}`, error instanceof Error ? error.stack : String(error));
      return fail('The file could not be saved. Try again', SALES_ERROR.STORAGE_UNAVAILABLE, HttpStatus.SERVICE_UNAVAILABLE);
    }
  }

  @Delete(':fileId')
  async remove(
    @Param('companyId') companyId: string,
    @Param('type') type: string,
    @Param('id') id: string,
    @Param('fileId') fileId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const entityType = await this.authorize(companyId, type, id, 'edit', user);
    if (!/^[0-9a-f-]{36}$/i.test(fileId)) throw new NotFoundException('File');
    const removed = await this.storage.deleteFile(companyId, fileId, { entityType, entityId: id });
    if (!removed) throw new NotFoundException('File');
    return { fileAssetId: fileId };
  }

  /** The document type decides the permission, so it is checked here instead of with @RequirePermissions. */
  private async authorize(companyId: string, rawType: string, id: string, action: 'view' | 'edit', user: AuthenticatedUser) {
    assertCompanyAccess(companyId, user);
    const type = rawType.toUpperCase().replace(/-/g, '_') as SalesDocumentType;
    const document = Object.prototype.hasOwnProperty.call(SALES_DOCUMENTS, type) ? SALES_DOCUMENTS[type] : null;
    if (!document) throw new NotFoundException('Document type');
    if (!checkPermissionCode(user, `${document.resource}:${action}`)) throw new ForbiddenException('Insufficient permissions');
    const company = parseBigIntId(companyId, 'companyId');
    const key = parseBigIntId(id);
    const found = await {
      ENQUIRY: () => this.prisma.customerEnquiry.count({ where: { enquiryId: key, companyId: company } }),
      QUOTATION: () => this.prisma.salesQuotation.count({ where: { quotationId: key, companyId: company } }),
      CUSTOMER_PO: () => this.prisma.customerPurchaseOrder.count({ where: { customerPoId: key, companyId: company } }),
      SALES_ORDER: () => this.prisma.salesOrder.count({ where: { salesOrderId: key, companyId: company } }),
    }[type]();
    if (!found) throw new NotFoundException('Document');
    return document.entityType;
  }
}
