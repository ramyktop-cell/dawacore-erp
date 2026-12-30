import { BadRequestException, Body, Controller, ForbiddenException, Get, Header, NotFoundException, Param, Post } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsDateString, IsDefined, IsIn, IsInt, IsNumber, IsObject, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AuthenticatedUser, Permission, POLICY } from '../auth/security.policy';
import { PrismaService } from '../prisma/prisma.service';
import { opticalConfig } from '../shared/optical';

class Eye {
  @IsNumber({ maxDecimalPlaces: 2 }) sph: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) cyl?: number;
  @IsOptional() @IsInt() @Min(0) @Max(180) axis?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) add?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) pd?: number;
}

export class PrescriptionDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/) @IsDateString({ strict: true }) examinedOn: string;
  @IsString() @Matches(/\S/) @MaxLength(120) examiner: string;
  @IsIn(['INTERNAL','EXTERNAL']) source: string;
  @IsDefined() @IsObject() @ValidateNested() @Type(() => Eye) rightEye: Eye;
  @IsDefined() @IsObject() @ValidateNested() @Type(() => Eye) leftEye: Eye;
  @IsOptional() @IsString() @MaxLength(600) notes?: string;
}

@Controller('optical/customers/:customerId/prescriptions')
@Permission('optical:prescriptions')
export class OpticalController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  history(@Param('customerId') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.access(id, user);
  }

  @Post()
  @Header('Cache-Control', 'private, no-store')
  create(@Param('customerId') id: string, @CurrentUser() user: AuthenticatedUser, @Body() dto: PrescriptionDto) {
    if (!dto) throw new BadRequestException();
    for (const eye of [dto.rightEye, dto.leftEye]) {
      if (eye.cyl && eye.axis == null) throw new BadRequestException('أدخل المحور عند تسجيل قيمة CYL غير صفرية');
    }
    return this.access(id, user, dto);
  }

  private async access(customerId: string, user: AuthenticatedUser, dto?: PrescriptionDto) {
    if (!user?.companyId || !POLICY['optical:prescriptions'].includes(user.role) ||
        (user.role === 'BRANCH_MANAGER' && !user.branchId)) throw new ForbiddenException();
    const companyId = user.companyId;
    return this.prisma.$transaction(async tx => {
      const settings = await tx.companySetting.findMany({
        where: { companyId, key: { in: ['businessType','BUSINESS_TYPE'] } },
        select: { key: true, value: true },
      });
      opticalConfig((settings.find(s => s.key === 'businessType') ?? settings[0])?.value);
      const customer = await tx.customer.findFirst({
        where: { id: customerId, companyId, branchId: user.branchId || undefined, branch: { companyId } },
        select: { branchId: true, isActive: true },
      });
      if (!customer) throw new NotFoundException('ملف العميل غير متاح');
      if (dto && !customer.isActive) throw new BadRequestException('العميل غير نشط');
      const scope = { customerId, companyId, branchId: customer.branchId };
      const record = dto ? await tx.opticalPrescription.create({
        data: { ...scope, createdBy: user.id, examinedOn: new Date(dto.examinedOn),
          examiner: dto.examiner.trim(), source: dto.source, notes: dto.notes?.trim() || null,
          rightEye: { ...dto.rightEye }, leftEye: { ...dto.leftEye } },
      }) : null;
      await tx.auditLog.create({ data: {
        companyId, branchId: customer.branchId, userId: user.id,
        action: record ? 'OPTICAL_PRESCRIPTION_CREATED' : 'OPTICAL_HISTORY_VIEWED',
        entityType: record ? 'OpticalPrescription' : 'Customer', entityId: record?.id ?? customerId,
      } });
      return record ?? tx.opticalPrescription.findMany({
        where: scope, orderBy: [{ examinedOn: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      });
    });
  }
}
