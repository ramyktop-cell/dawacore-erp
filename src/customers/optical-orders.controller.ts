import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Header, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { categoryKind, LensOptions } from './optical-catalog';
import { Equals, IsDefined, IsObject, ValidateNested, IsDateString, IsIn, IsNumber, IsUUID, Matches, Max, Min } from 'class-validator';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AuthenticatedUser, Permission, POLICY } from '../auth/security.policy';
import { AccountingService } from '../accounting/accounting.service';
import { PrismaService } from '../prisma/prisma.service';
import { progressOrder, WorkshopDto } from './optical-delivery';
import { receiveService, serviceStep, ServiceRequestDto, ServiceStepDto } from './optical-aftercare';
import { opticalConfig } from '../shared/optical';

export class OpticalOrderDto {
  @IsUUID() requestId: string;
  @IsUUID() prescriptionId: string;
  @IsDefined() @IsObject() @ValidateNested() @Type(()=>LensOptions) rightLens: LensOptions;
  @IsDefined() @IsObject() @ValidateNested() @Type(()=>LensOptions) leftLens: LensOptions;
  @Equals(true) specialistConfirmed: boolean;
  @IsNumber({maxDecimalPlaces:2}) @Min(0) @Max(9999999999.99) fittingFee: number;
  @IsUUID() frame: string;
  @IsUUID() right: string;
  @IsUUID() left: string;
  @IsIn(['INTERNAL','EXTERNAL']) lab: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) @IsDateString({strict:true}) dueOn: string;
  @IsNumber({maxDecimalPlaces:2}) @Min(0) @Max(9999999999.99) deposit: number;
  @IsNumber({maxDecimalPlaces:2}) @Min(0.01) @Max(9999999999.99) quotedTotal: number;
}

const slots = ['frame','right','left'] as const;
const unitFields = { id:true, price:true, minSalePrice:true, medicine:{select:{id:true,tradeName:true,code:true,category:true}} } as const;

@Controller('optical')
@Permission('optical:prescriptions')
export class OpticalOrdersController {
  constructor(private prisma: PrismaService, private accounting: AccountingService) {}

  private async context(tx: Prisma.TransactionClient, user: AuthenticatedUser, customerId: string) {
    if (!user?.companyId || !POLICY['optical:prescriptions'].includes(user.role) ||
        (user.role==='BRANCH_MANAGER' && !user.branchId)) throw new ForbiddenException();
    const companyId = user.companyId;
    const settings = await tx.companySetting.findMany({where:{companyId,key:{in:[
      'businessType','BUSINESS_TYPE','opticalMode','opticalAdvanceAccountCode','defaultCashAccountCode', 'opticalLabPayableCode',
      'defaultRevenueAccountCode','defaultCOGSAccountCode','defaultInventoryAccountCode',
    ]}},select:{key:true,value:true}});
    const values = new Map(settings.map(s=>[s.key,s.value]));
    const config = opticalConfig(values.get('businessType') ?? values.get('BUSINESS_TYPE'),values.get('opticalMode'));
    const customer = await tx.customer.findFirst({
      where:{id:customerId,companyId,branchId:user.branchId || undefined,branch:{companyId}},
      select:{name:true,isActive:true,branchId:true,branch:{select:{name:true,isActive:true}},
        company:{select:{name:true,currency:true}}},
    });
    if (!customer) throw new NotFoundException('ملف العميل غير متاح');
    return {config,values,customer,scope:{companyId,branchId:customer.branchId,customerId}};
  }

  private async workshopScope(user:AuthenticatedUser){
    if (!user?.companyId || !POLICY['optical:prescriptions'].includes(user.role) ||
        (user.role==='BRANCH_MANAGER' && !user.branchId)) throw new ForbiddenException();
    const {companyId,branchId}=user;
    const settings=await this.prisma.companySetting.findMany({where:{companyId,key:{in:['businessType','BUSINESS_TYPE']}}});
    opticalConfig((settings.find(s=>s.key==='businessType')??settings[0])?.value);
    const scoped={companyId,branchId:branchId||undefined};
    return scoped;
  }

  @Post('customers/:customerId/orders/:orderId/services')
  @Header('Cache-Control','private, no-store')
  receive(@Param('customerId') id:string,@Param('orderId') orderId:string,@CurrentUser() user:AuthenticatedUser,@Body() dto:ServiceRequestDto){
    return this.prisma.$transaction(async tx=>{
      const {scope,config,customer}=await this.context(tx,user,id);
      if(!(dto.lab==='INTERNAL'?config.internal:config.external)) throw new ForbiddenException('المعمل غير متاح');
      if(!customer.isActive || !customer.branch.isActive) throw new BadRequestException('العميل أو الفرع غير نشط');
      return receiveService(tx,scope,orderId,user.id,dto);
    });
  }

  @Post('customers/:customerId/services/:ticketId')
  @Header('Cache-Control','private, no-store')
  advanceService(@Param('customerId') id:string,@Param('ticketId') ticketId:string,@CurrentUser() user:AuthenticatedUser,@Body() dto:ServiceStepDto){
    return this.prisma.$transaction(async tx=>{
      const {scope,values,customer}=await this.context(tx,user,id);
      if((!customer.isActive || !customer.branch.isActive) && dto.action!=='CANCEL') throw new BadRequestException('العميل أو الفرع غير نشط');
      return serviceStep(tx,this.accounting,scope,ticketId,user.id,dto,values);
    },{timeout:20000});
  }

  @Get('services')
  @Header('Cache-Control','private, no-store')
  async services(@CurrentUser() user:AuthenticatedUser,@Query('status') status='',@Query('page') page='1'){
    const scope=await this.workshopScope(user);
    const where={...scope,order:scope,status:status || {notIn:['CLOSED','CANCELLED']}};
    const [tickets,total]=await this.prisma.$transaction([
      this.prisma.opticalServiceTicket.findMany({where,orderBy:[{updatedAt:'desc'},{id:'asc'}],
        skip:25*(Math.min(100000,Math.max(1,parseInt(page,10)||1))-1),take:25,
        include:{order:{select:{customerId:true,customerName:true,orderNumber:true,branchName:true}}}}),
      this.prisma.opticalServiceTicket.count({where}),
    ]);
    return {tickets,total};
  }

  @Get('profits')
  @Header('Cache-Control','private, no-store')
  async profits(@CurrentUser() user:AuthenticatedUser,@Query('from') from:string,@Query('to') to:string){
    const scope=await this.workshopScope(user);
    const gte=new Date(from), lt=new Date(to);
    if(![from,to].every(v=>typeof v==='string' && /^\d{4}-\d\d-\d\d$/.test(v) &&
      Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0,10)===v) || gte>lt)
      throw new BadRequestException('راجع فترة التقرير');
    lt.setUTCDate(lt.getUTCDate()+1);
    const ordersQuery=this.prisma.opticalOrder.groupBy({by:['currency','lab','technician'],where:{...scope,status:'DELIVERED',deliveredAt:{gte,lt}},
        _count:true,_sum:{total:true,stockCost:true,labCost:true,grossProfit:true}});
    const serviceQuery=this.prisma.opticalServiceTicket.groupBy({by:['currency','lab','technician','kind'],where:{...scope,order:scope,status:'CLOSED',closedAt:{gte,lt}},
        _count:true,_sum:{charge:true,stockCost:true,labCost:true,grossProfit:true}});
    const [orders,services]=await this.prisma.$transaction([ordersQuery,serviceQuery],{isolationLevel:'RepeatableRead'});
    return [...orders.map(r=>({...r,kind:'ORDER'})),...services];
  }

  @Get('workshop')
  @Header('Cache-Control','private, no-store')
  async workshop(@CurrentUser() user:AuthenticatedUser,@Query('status') status?:string,@Query('page') page='1') {
    const scoped=await this.workshopScope(user);
    const where={...scoped,status:status || {not:'DELIVERED'}};
    const grouped=this.prisma.opticalOrder.groupBy({by:['status'],where:scoped,_count:true});
    const [orders,total,counts]=await this.prisma.$transaction([
      this.prisma.opticalOrder.findMany({where,include:{invoice:{select:{invoiceNumber:true}}},
        orderBy:[{dueOn:status==='DELIVERED'?'desc':'asc'},{id:'asc'}],take:25,
        skip:25*(Math.min(100000,Math.max(1,parseInt(page,10)||1))-1)}),
      this.prisma.opticalOrder.count({where}),
      grouped,
    ]);
    return {orders,total,counts};
  }

  @Get('customers/:customerId/orders/catalog')
  @Header('Cache-Control','private, no-store')
  catalog(@Param('customerId') id:string,@CurrentUser() user:AuthenticatedUser,@Query('q') q='', @Query('kind') kind='', @Query('page') page='1') {
    return this.prisma.$transaction(async tx=>{
      const {scope,config} = await this.context(tx,user,id);
      if (!config.internal && !config.external) throw new ForbiddenException();
      const term = String(q).trim().slice(0,100);
      if (!['','frame','lens','unknown'].includes(kind)) throw new BadRequestException('فئة غير صحيحة');
      const companyId=scope.companyId;
      const categories=kind ? await tx.medicine.groupBy({by:['category'],where:{companyId}}) : [];
      const match={contains:term,mode:'insensitive' as const};
      const units=await tx.medicineUnit.findMany({where:{
        multiplier:1,price:{gt:0},medicine:{companyId,isWeighed:false,
          category:kind?{in:categories.filter(c=>categoryKind(c.category)===kind).map(c=>c.category)}:undefined},
        OR:[{barcode:match},{medicine:{OR:[{tradeName:match},{code:match},{barcode:match}]}}],
      },select:unitFields,orderBy:[{medicine:{tradeName:'asc'}},{id:'asc'}],
        skip:40*(Math.min(10000,Math.max(1,parseInt(page,10)||1))-1),take:40});
      const stock=await tx.batch.groupBy({by:['medicineId'],where:{
        branchId:scope.branchId,medicineId:{in:units.map(u=>u.medicine.id)},
        isFrozen:false,expiryDate:{gt:new Date()},
      },_sum:{quantityInBase:true,opticalReserved:true}});
      return units.map(u=>{
        const sums=stock.find(b=>b.medicineId===u.medicine.id)?._sum;
        return {...u,available:Math.max(0,(sums?.quantityInBase??0)-(sums?.opticalReserved??0))};
      });
    });
  }

  @Get('customers/:customerId/orders')
  @Header('Cache-Control','private, no-store')
  list(@Param('customerId') id:string,@CurrentUser() user:AuthenticatedUser) {
    return this.prisma.$transaction(async tx=>{
      const {scope,config} = await this.context(tx,user,id);
      const orders = await tx.opticalOrder.findMany({where:scope,orderBy:{createdAt:'desc'},include:{invoice:{select:{invoiceNumber:true}}}});
      return {config,orders};
    });
  }

  @Post('customers/:customerId/orders/:orderId/progress')
  @Header('Cache-Control','private, no-store')
  progress(@Param('customerId') id:string,@Param('orderId') orderId:string,
    @CurrentUser() user:AuthenticatedUser,@Body() dto:WorkshopDto) {
    return this.prisma.$transaction(async tx=>{
      const {scope,values,customer} = await this.context(tx,user,id);
      if ((!customer.isActive || !customer.branch.isActive) && dto.action !== 'RELEASE')
        throw new BadRequestException('العميل أو الفرع غير نشط');
      return progressOrder(tx,this.accounting,scope,orderId,user.id,dto,values);
    },{timeout:20000});
  }

  @Post('customers/:customerId/orders')
  @Header('Cache-Control','private, no-store')
  create(@Param('customerId') id:string,@CurrentUser() user:AuthenticatedUser,@Body() dto:OpticalOrderDto) {
    return this.prisma.$transaction(async tx=>{
      const {scope,config,customer,values} = await this.context(tx,user,id);
      const {companyId,branchId} = scope;
      const requestId = dto.requestId;
      const dueOn = new Date(dto.dueOn);
      const deposit = new Prisma.Decimal(dto.deposit);
      const fittingFee = new Prisma.Decimal(dto.fittingFee);
      const options = (slot:'left'|'right')=>{
        const lens=slot==='right'?dto.rightLens:dto.leftLens;
        return {type:lens.type.trim(),index:lens.index,coating:lens.coating.trim(),color:lens.color.trim()};
      };
      if(dto.specialistConfirmed!==true || !fittingFee.isFinite() || fittingFee.lt(0) || fittingFee.dp()>2)
        throw new BadRequestException('راجع اعتماد المختص وأجرة التركيب');
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${companyId}),hashtext(${requestId}))`;
      const prior = await tx.opticalOrder.findUnique({where:{companyId_requestId:{companyId,requestId}}});
      if (prior) {
        if (prior.customerId!==id || prior.branchId!==branchId || prior.createdBy!==user.id ||
            prior.prescriptionId!==dto.prescriptionId || prior.lab!==dto.lab || !prior.deposit.eq(deposit) ||
            !prior.total.eq(dto.quotedTotal) || prior.dueOn.getTime()!==dueOn.getTime() ||
            !fittingFee.eq(prior.items[0].fittingFee??0) ||
            slots.some((k,i)=>{
              if(prior.items[i].unitId!==dto[k]) return true;
              if(k==='frame') return false;
              const lens=options(k);
              return Object.entries(lens).some(([key,value])=>prior.items[i].lens?.[key]!==value);
            })) throw new ConflictException('معرّف الطلب مستخدم لطلب مختلف');
        return prior;
      }
      if (!(dto.lab==='INTERNAL' ? config.internal : config.external)) throw new ForbiddenException('المعمل غير متاح');
      if (!customer.isActive || !customer.branch.isActive) throw new BadRequestException('العميل أو الفرع غير نشط');
      const rx = await tx.opticalPrescription.findFirst({where:{...scope,id:dto.prescriptionId},select:{examinedOn:true}});
      if (!rx) throw new NotFoundException('الوصفة غير متاحة لهذا العميل');
      if (dueOn < rx.examinedOn) throw new BadRequestException('موعد التسليم يسبق الوصفة');
      const units = await tx.medicineUnit.findMany({where:{id:{in:slots.map(k=>dto[k])},
        multiplier:1, medicine:{companyId,isWeighed:false}},select:unitFields});
      const items = slots.map(slot=>{
        const unit = units.find(u=>u.id===dto[slot]);
        if (!unit || unit.price.lte(0) || unit.price.lt(unit.minSalePrice)) throw new BadRequestException('راجع صنف الطلب وسعر القطعة');
        const kind=categoryKind(unit.medicine.category);
        if(kind!=='unknown' && kind!==(slot==='frame'?'frame':'lens'))
          throw new BadRequestException('راجع تصنيف الإطار والعدسات');
        const detail=slot==='frame'?{fittingFee:fittingFee.toFixed(2),confirmedBy:user.id}:{lens:options(slot)};
        return {...detail,slot,unitId:unit.id,productId:unit.medicine.id,name:unit.medicine.tradeName,code:unit.medicine.code,price:unit.price.toFixed(2)};
      });
      if (items.slice(1).some(i=>i.productId===items[0].productId)) throw new BadRequestException('اختر إطاراً مختلفاً عن العدسات');
      const total = items.reduce((sum,i)=>sum.plus(i.price),fittingFee);
      if (!total.eq(dto.quotedTotal)) throw new ConflictException('تغير السعر. أعد تحميل الأصناف وراجع الإجمالي');
      if (deposit.gt(total) || deposit.lt(0)) throw new BadRequestException('العربون خارج حدود الطلب');
      const year = new Date().getFullYear();
      const key = {type:'OPTICAL_ORDER',year,branchId};
      const seq = await tx.documentSequence.upsert({where:{type_year_branchId:key},create:{...key,lastValue:1},update:{lastValue:{increment:1}}});
      const orderNumber = 'OPT-'+year+'-'+String(seq.lastValue).padStart(6,'0');
      const orderId = randomUUID();
      let movementId:string | undefined;
      let journalId:string | undefined;
      if (deposit.gt(0)) {
        const shifts = await tx.shift.findMany({where:{companyId,branchId,userId:user.id,status:'OPEN'},select:{id:true},take:2});
        if (shifts.length!==1) throw new BadRequestException('يلزم وجود وردية واحدة مفتوحة باسمك في فرع العميل');
        const shiftId = shifts[0].id;
        const mapping = await tx.branchAccountMapping.findUnique({where:{branchId}});
        const accountScope = {companyId,isLeaf:true,isActive:true,OR:[{branchId},{branchId:null}]};
        const cash = await tx.account.findFirst({where:{...accountScope,type:'ASSET',
          ...(mapping ? {id:mapping.cashAccountId} : {code:values.get('defaultCashAccountCode') || '1101'})}});
        const code = values.get('opticalAdvanceAccountCode');
        const advance = code && await tx.account.findFirst({where:{...accountScope,type:'LIABILITY',code}});
        if (!cash || !advance || advance.id===mapping?.apAccountId || advance.code==='2101')
          throw new BadRequestException('راجع حساب الصندوق ورمز حساب عربون العملاء في إعدادات البصريات');
        const now = new Date();
        const fiscal = await tx.fiscalYear.findFirst({where:{companyId,startDate:{lte:now},endDate:{gte:now}}});
        if (fiscal ? fiscal.status!=='OPEN' : await tx.fiscalYear.count({where:{companyId}}))
          throw new BadRequestException('لا توجد فترة مالية مفتوحة لهذا التاريخ');
        const changed = await tx.shift.updateMany({where:{id:shiftId,companyId,branchId,userId:user.id,status:'OPEN'},data:{expectedCash:{increment:deposit}}});
        if (changed.count!==1) throw new ConflictException('تغيرت حالة الوردية');
        const reason = 'عربون طلب نظارة '+orderNumber;
        const movement = await tx.cashMovement.create({data:{shiftId,type:'CASH_IN',amount:deposit,reason,authorizedBy:user.id}});
        movementId = movement.id;
        const entry = await this.accounting.createAutoEntry({companyId,branchId,description:reason,source:'OPTICAL_ADVANCE',
          referenceId:orderId,createdBy:user.id,lines:[
            {accountCode:cash.code,debit:dto.deposit,credit:0},
            {accountCode:advance.code,debit:0,credit:dto.deposit},
          ]},tx);
        journalId = entry.id;
        if (fiscal) await tx.journalEntry.update({where:{id:journalId},data:{fiscalYearId:fiscal.id}});
      }
      const order = await tx.opticalOrder.create({data:{...scope,id:orderId,requestId,orderNumber,
        prescriptionId:dto.prescriptionId,createdBy:user.id,lab:dto.lab,dueOn,items,total,deposit,movementId,journalId,
        customerName:customer.name,companyName:customer.company.name,branchName:customer.branch.name,currency:customer.company.currency}});
      await tx.auditLog.create({data:{companyId,branchId,userId:user.id,entityType:'OpticalOrder',entityId:orderId,
        action:'OPTICAL_ORDER_CREATED',changes:{orderNumber,fittingFee:fittingFee.toFixed(2),confirmedBy:user.id,total:total.toFixed(2),deposit:deposit.toFixed(2)}}});
      return order;
    },{timeout:15000});
  }
}
