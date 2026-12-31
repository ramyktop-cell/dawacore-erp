import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Header, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { PurchasingService } from './purchasing.service';
import { Equals, IsDateString, ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsNumber, IsObject, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AuthenticatedUser, Permission, POLICY } from '../auth/security.policy';

class RequestLine {
  @IsUUID() unitId: string;
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) @Max(2147483647) quantity: number;
}
export class PurchaseRequestDto {
  @IsUUID() branchId: string;
  @IsUUID() requestKey: string;
  @IsString() @Matches(/\S/) @MaxLength(500) reason: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @IsObject({each:true})
  @ValidateNested({each:true}) @Type(()=>RequestLine) items: RequestLine[];
}
export class DecisionDto {
  @IsIn(['APPROVED','REJECTED']) status: string;
  @IsString() @MaxLength(500) note: string;
}

class QuotedLine {
  @IsUUID() unitId: string;
  @IsNumber({maxDecimalPlaces:4}) @Min(0.0001) @Max(99999999.9999) costPrice: number;
  @IsString() @Matches(/\S/) @MaxLength(100) batchNumber: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) @IsDateString({strict:true}) expiryDate: string;
}
export class ConvertRequestDto {
  @IsUUID() supplierId: string;
  @Equals(true) supplierConfirmed: boolean;
  @Matches(/\S/) @MaxLength(160) confirmation: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @IsObject({each:true})
  @ValidateNested({each:true}) @Type(()=>QuotedLine) items: QuotedLine[];
}
const createPermission='purchase-requests:create';
const reviewPermission='purchase-requests:review';
const canReview=(user:AuthenticatedUser)=>POLICY[reviewPermission].includes(user.role);
function scope(user:AuthenticatedUser){
  if(!user?.companyId || !user.id || !POLICY[createPermission].includes(user.role) ||
    (!user.branchId && ['INVENTORY','BRANCH_MANAGER'].includes(user.role))) throw new ForbiddenException();
  return {companyId:user.companyId,branchId:user.branchId||undefined};
}
async function staffName(tx:Prisma.TransactionClient,user:AuthenticatedUser){
  const staff=await tx.user.findFirst({where:{id:user.id,companyId:user.companyId,branchId:user.branchId,
    role:user.role,isActive:true},select:{name:true}});
  if(!staff) throw new ForbiddenException();
  return staff.name;
}

@Controller('purchasing/requests')
export class PurchaseRequestsController {
  constructor(private db:PrismaService,private purchasing:PurchasingService) {}

  @Get()
  @Permission(createPermission)
  @Header('Cache-Control','private, no-store')
  async list(@CurrentUser() user:AuthenticatedUser,@Query('status') status='',@Query('page') page='1'){
    const access=scope(user);
    if(!['','PENDING','APPROVED','REJECTED','CONVERTED'].includes(status)) throw new BadRequestException();
    const where={...access,createdBy:canReview(user)?undefined:user.id,status:status||undefined};
    const [requests,count,branches]=await this.db.$transaction([
      this.db.purchaseRequest.findMany({where,
        include:{purchaseOrder:{select:{id:true,orderNumber:true,status:true,totalAmount:true,
          supplier:{select:{name:true}},items:{select:{quantity:true,costPrice:true,subtotal:true,batchNumber:true,
            expiryDate:true,medicine:{select:{tradeName:true}}}}}}},
        orderBy:[{createdAt:'desc'},{id:'desc'}],
        take:15,skip:15*(Math.min(100000,Math.max(1,parseInt(page,10)||1))-1)}),
      this.db.purchaseRequest.count({where}),
      this.db.branch.findMany({where:{companyId:access.companyId,id:access.branchId,isActive:true},
        select:{id:true,name:true},orderBy:{name:'asc'}}),
    ]);
    return {requests,count,branches,canReview:canReview(user)};
  }

  @Get('catalog')
  @Permission(createPermission)
  @Header('Cache-Control','private, no-store')
  catalog(@CurrentUser() user:AuthenticatedUser,@Query('q') query=''){
    const {companyId}=scope(user);
    const match={contains:String(query).trim().slice(0,100),mode:'insensitive' as const};
    return this.db.medicineUnit.findMany({where:{medicine:{companyId},multiplier:{gt:0},
      OR:[{barcode:match},{medicine:{OR:[{tradeName:match},{barcode:match},{code:match}]}}]},
      select:{id:true,label:true,multiplier:true,medicine:{select:{tradeName:true,code:true,isWeighed:true}}},
      orderBy:[{medicine:{tradeName:'asc'}},{id:'asc'}],take:40});
  }

  @Post()
  @Permission(createPermission)
  submit(@CurrentUser() user:AuthenticatedUser,@Body() dto:PurchaseRequestDto){
    const {companyId,branchId:limit}=scope(user);
    const {branchId,requestKey}=dto;
    if(limit && branchId!==limit) throw new ForbiddenException();
    const ids=dto.items.map(i=>i.unitId);
    if(new Set(ids).size!==ids.length) throw new BadRequestException('اجمع كمية الوحدة المكررة في سطر واحد');
    return this.db.$transaction(async tx=>{
      const requesterName=await staffName(tx,user);
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext(${companyId}),hashtext(${requestKey}))`;
      const prior=await tx.purchaseRequest.findUnique({where:{companyId_requestKey:{companyId,requestKey}}});
      const reason=dto.reason.trim();
      if(prior){
        const old=prior.items as {unitId:string;quantity:number}[];
        if(prior.createdBy!==user.id || prior.branchId!==branchId || prior.reason!==reason ||
          old.length!==ids.length || dto.items.some((i,k)=>old[k].unitId!==i.unitId || old[k].quantity!==i.quantity))
          throw new ConflictException('سبق إرسال طلب مختلف بنفس المعرف. حدّث السجل قبل المتابعة');
        return prior;
      }
      const branch=await tx.branch.findFirst({where:{id:branchId,companyId,isActive:true}});
      if(!branch) throw new BadRequestException('الفرع غير متاح');
      const units=await tx.medicineUnit.findMany({where:{id:{in:ids},medicine:{companyId},multiplier:{gt:0}},
        include:{medicine:{select:{tradeName:true,code:true,isWeighed:true}}}});
      const items=dto.items.map(({unitId,quantity})=>{
        const unit=units.find(u=>u.id===unitId);
        if(!unit) throw new BadRequestException('الصنف أو الوحدة غير متاحة للشركة');
        const base=new Prisma.Decimal(quantity).times(unit.medicine.isWeighed?1000:unit.multiplier);
        if(!base.isInteger() || base.gt(2147483647) || (!unit.medicine.isWeighed && !Number.isInteger(quantity)))
          throw new BadRequestException('راجع الكمية. الكسور للأصناف الموزونة فقط');
        return {unitId,quantity,name:unit.medicine.tradeName,code:unit.medicine.code,
          label:unit.medicine.isWeighed?'كجم':unit.label,multiplier:unit.multiplier};
      });
      const year=new Date().getFullYear();
      const key={type:'PURCHASE_REQUEST',year,branchId};
      const seq=await tx.documentSequence.upsert({where:{type_year_branchId:key},
        update:{lastValue:{increment:1}},create:{...key,lastValue:1}});
      const number='PR-'+branch.code+'-'+year+'-'+String(seq.lastValue).padStart(5,'0');
      const request=await tx.purchaseRequest.create({data:{companyId,branchId,branchName:branch.name,
        requestKey,number,reason,createdBy:user.id,requesterName,items}});
      await tx.auditLog.create({data:{companyId,branchId,userId:user.id,entityType:'PurchaseRequest',
        entityId:request.id,action:'PURCHASE_REQUEST_SUBMITTED',changes:{number,lines:items.length}}});
      return request;
    });
  }

  @Get(':id/suppliers')
  @Permission(reviewPermission)
  @Header('Cache-Control','private, no-store')
  async suppliers(@CurrentUser() user:AuthenticatedUser,@Param('id') id:string){
    const access=scope(user);
    if(!canReview(user) || !POLICY['purchasing:write'].includes(user.role)) throw new ForbiddenException();
    const row=await this.db.purchaseRequest.findFirst({where:{...access,id,status:'APPROVED'}});
    if(!row) throw new NotFoundException();
    return this.db.supplier.findMany({where:{companyId:row.companyId,branchId:row.branchId,isActive:true},
      select:{id:true,name:true,companyName:true},orderBy:{name:'asc'}});
  }

  @Post(':id/convert')
  @Permission(reviewPermission)
  convert(@CurrentUser() user:AuthenticatedUser,@Param('id') id:string,@Body() dto:ConvertRequestDto){
    const access=scope(user);
    if(!canReview(user) || !POLICY['purchasing:write'].includes(user.role)) throw new ForbiddenException();
    if(dto.supplierConfirmed!==true || !dto.confirmation?.trim()) throw new BadRequestException('وثّق موافقة المورد أولاً');
    return this.db.$transaction(async tx=>{
      await staffName(tx,user);
      const row=await tx.purchaseRequest.findFirst({where:{...access,id}});
      if(!row) throw new NotFoundException();
      const {companyId,branchId}=row;
      if(!row.reviewedBy || row.reviewedBy===row.createdBy || row.status!=='APPROVED' || row.purchaseOrderId)
        throw new ConflictException('يلزم طلب معتمد لم يتحول لأمر شراء بعد');
      const supplier=await tx.supplier.findFirst({where:{id:dto.supplierId,companyId,branchId,isActive:true,
        branch:{companyId,isActive:true}}});
      if(!supplier) throw new BadRequestException('المورد غير متاح لهذا الفرع');
      const lines=row.items as {unitId:string;quantity:number;code:string;multiplier:number;label:string}[];
      const quotes=new Map(dto.items.map(i=>[i.unitId,i]));
      if(lines.length!==dto.items.length || quotes.size!==lines.length)
        throw new BadRequestException('يجب تسعير كل بند معتمد مرة واحدة');
      const units=await tx.medicineUnit.findMany({where:{id:{in:lines.map(l=>l.unitId)},medicine:{companyId}},
        include:{medicine:{select:{isWeighed:true,code:true}}}});
      const items=lines.map(line=>{
        const unit=units.find(u=>u.id===line.unitId);
        const quote=quotes.get(line.unitId);
        if(!unit || !quote || unit.medicine.code!==line.code || unit.multiplier!==line.multiplier ||
          (unit.medicine.isWeighed?'كجم':unit.label)!==line.label)
          throw new BadRequestException('تغير الصنف أو الوحدة أو لا يطابق التسعير الطلب المعتمد');
        return {medicineId:unit.medicineId,unitType:unit.unitType,quantity:line.quantity,
          costPrice:quote.costPrice,batchNumber:quote.batchNumber.trim(),expiryDate:quote.expiryDate};
      });
      const confirmation=dto.confirmation.trim();
      const claim=await tx.purchaseRequest.updateMany({where:{id,companyId,branchId,status:'APPROVED',purchaseOrderId:null},
        data:{status:'CONVERTED',supplierConfirmation:confirmation,convertedAt:new Date()}});
      if(claim.count!==1) throw new ConflictException('تم تحويل الطلب مسبقًا. حدّث السجل');
      const order=await this.purchasing.create({companyId,branchId,supplierId:supplier.id,items,
        notes:'طلب شراء '+row.number+' · موافقة المورد '+confirmation},user.id,user,
        {tx,multipliers:lines.map(l=>l.multiplier)});
      await tx.purchaseRequest.update({where:{id},data:{purchaseOrderId:order.id}});
      await tx.auditLog.create({data:{companyId,branchId,userId:user.id,entityType:'PurchaseRequest',entityId:id,
        action:'PURCHASE_REQUEST_CONVERTED',changes:{number:row.number,orderId:order.id,orderNumber:order.orderNumber,
          supplierId:supplier.id,confirmation,reviewedBy:row.reviewedBy}}});
      return {id:order.id,orderNumber:order.orderNumber,total:order.totalAmount};
    },{timeout:15000});
  }

  @Post(':id/decision')
  @Permission(reviewPermission)
  decide(@CurrentUser() user:AuthenticatedUser,@Param('id') id:string,@Body() dto:DecisionDto){
    const access=scope(user);
    if(!canReview(user)) throw new ForbiddenException();
    const decisionNote=dto.note.trim();
    if(dto.status==='REJECTED'&&!decisionNote) throw new BadRequestException('أدخل سبب الرفض');
    return this.db.$transaction(async tx=>{
      const reviewerName=await staffName(tx,user);
      const row=await tx.purchaseRequest.findFirst({where:{...access,id}});
      if(!row) throw new NotFoundException();
      if(row.createdBy===user.id) throw new ForbiddenException('يلزم مدير آخر لمراجعة طلبك');
      const updated=await tx.purchaseRequest.updateMany({where:{...access,id,status:'PENDING'},
        data:{status:dto.status,decisionNote,reviewerName,reviewedBy:user.id,reviewedAt:new Date()}});
      if(!updated.count) throw new ConflictException('تمت مراجعة الطلب بالفعل');
      await tx.auditLog.create({data:{companyId:row.companyId,branchId:row.branchId,userId:user.id,
        entityType:'PurchaseRequest',entityId:id,action:'PURCHASE_REQUEST_'+dto.status,changes:{number:row.number,decisionNote}}});
      return {status:dto.status};
    });
  }
}
