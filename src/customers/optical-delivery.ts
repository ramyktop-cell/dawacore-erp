import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { IsIn, IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { OpticalOrder, Prisma } from '@prisma/client';
import { AccountingService } from '../accounting/accounting.service';

const transitions = {
  RESERVE: ['NEW','RESERVED'], RELEASE: ['RESERVED','NEW'],
  SEND: ['RESERVED','LAB'], RECEIVE: ['LAB','INSPECTION'],
  REWORK: ['INSPECTION','LAB'], APPROVE: ['INSPECTION','READY'], DELIVER: ['READY','DELIVERED'],
} as const;
export class WorkshopDto {
  @IsIn(Object.keys(transitions)) action: keyof typeof transitions;
  @IsOptional() @IsString() @MaxLength(120) technician?: string;
  @IsOptional() @IsString() @MaxLength(400) inspection?: string;
  @IsOptional() @IsNumber({maxDecimalPlaces:2}) @Min(0) @Max(9999999999.99) amount?: number;
}

type Tx = Prisma.TransactionClient;
type Scope = {companyId:string; branchId:string; customerId:string};
type Item = {slot:string; fittingFee?:string; productId:string; price:string; name:string};
const include = {invoice:{select:{invoiceNumber:true}}} as const;

export async function progressOrder(tx:Tx, accounting:AccountingService, scope:Scope, id:string,
  userId:string, dto:WorkshopDto, settings:Map<string,string>) {
  const {companyId,branchId,customerId} = scope;
  await tx.$queryRaw`SELECT id FROM "OpticalOrder" WHERE id=${id} AND "companyId"=${companyId}
    AND "branchId"=${branchId} AND "customerId"=${customerId} FOR UPDATE`;
  const order = await tx.opticalOrder.findFirst({where:{id,...scope},include});
  if (!order) throw new NotFoundException('الطلب غير متاح');
  const [from,status] = transitions[dto.action];
  if (order.status==='DELIVERED' && dto.action==='DELIVER' && order.collected?.eq(dto.amount ?? -1)) return order;
  if (order.status!==from) throw new ConflictException('تغيرت مرحلة الطلب. أعد تحميله قبل المتابعة');
  const data:Prisma.OpticalOrderUncheckedUpdateInput = {status};
  const items = order.items as unknown as Item[];
  if (dto.action==='RESERVE') {
    for (const item of [...items].sort((a,b)=>a.productId.localeCompare(b.productId))) {
      const [batch] = await tx.$queryRaw<{id:string}[]>`
        SELECT b.id FROM "Batch" b JOIN "Medicine" m ON m.id=b."medicineId"
        WHERE m."companyId"=${companyId} AND b."branchId"=${branchId} AND b."medicineId"=${item.productId}
        AND NOT b."isFrozen" AND b."expiryDate">NOW() AND b."quantityInBase">b."opticalReserved"
        ORDER BY b."expiryDate", b.id LIMIT 1 FOR UPDATE OF b`;
      if (!batch) throw new ConflictException('لا توجد كمية متاحة للحجز من '+item.name);
      await tx.batch.update({where:{id:batch.id},data:{opticalReserved:{increment:1}}});
      await tx.opticalHold.create({data:{orderId:id,slot:item.slot,batchId:batch.id}});
    }
  }
  if (dto.action==='RELEASE') {
    const holds = await tx.opticalHold.findMany({where:{orderId:id},orderBy:{batchId:'asc'}});
    for(const hold of holds) await tx.batch.update({where:{id:hold.batchId},data:{opticalReserved:{decrement:1}}});
    await tx.opticalHold.deleteMany({where:{orderId:id}});
  }
  if(dto.action==='SEND') {
    if(!dto.technician?.trim()) throw new BadRequestException('حدد الفني أو المعمل المسؤول');
    data.technician=dto.technician.trim();
  }
  if(dto.action==='RECEIVE'){
    if(dto.amount==null) throw new BadRequestException('سجل إجمالي تكلفة التجهيز الفعلية');
    data.labCost=new Prisma.Decimal(dto.amount);
  }
  if(dto.action==='APPROVE' || dto.action==='REWORK'){
    if(!dto.inspection?.trim()) throw new BadRequestException('سجل نتيجة الفحص');
    data.inspection=dto.inspection.trim();
    if(dto.action==='APPROVE') data.readyAt=new Date();
  }
  if(dto.action==='DELIVER') Object.assign(data,await deliver(tx,accounting,order,items,userId,dto.amount,settings));
  const result = await tx.opticalOrder.update({where:{id},data,include});
  await tx.auditLog.create({data:{companyId,branchId,userId,entityType:'OpticalOrder',entityId:id,
    action:'OPTICAL_'+dto.action,changes:{from,status,amount:dto.amount ?? null,inspection:dto.inspection ?? null}}});
  return result;
}

export async function opticalAccounts(tx:Tx,{companyId,branchId}:Pick<Scope,'companyId'|'branchId'>,
  userId:string,settings:Map<string,string>){
  const shifts=await tx.shift.findMany({where:{companyId,branchId,userId,status:'OPEN'},take:2});
  if(shifts.length!==1) throw new BadRequestException('افتح وردية واحدة باسمك في فرع الطلب');
  const shiftId=shifts[0].id;
  const now=new Date();
  const fiscal=await tx.fiscalYear.findFirst({where:{companyId,startDate:{lte:now},endDate:{gte:now}}});
  if(fiscal ? fiscal.status!=='OPEN' : await tx.fiscalYear.count({where:{companyId}}))
    throw new ConflictException('الفترة المالية غير مفتوحة');
  const mapping=await tx.branchAccountMapping.findUnique({where:{branchId}});
  const code=async (accountId:string|undefined, fallback:string|undefined, type:'ASSET'|'REVENUE'|'EXPENSE'|'LIABILITY')=>{
    if(!accountId && !fallback) throw new BadRequestException('حدد رمز حساب تكاليف التجهيز المستحقة في إعدادات البصريات');
    const account=await tx.account.findFirst({where:{companyId,type,isActive:true,isLeaf:true,
      OR:[{branchId},{branchId:null}],...(accountId?{id:accountId}:{code:fallback})}});
    if(!account) throw new BadRequestException('راجع ربط حسابات الفرع وحسابات التجهيز');
    return account.code;
  };
  const revenue=await code(mapping?.salesAccountId,settings.get('defaultRevenueAccountCode') || '4101','REVENUE');
  const inventory=await code(mapping?.inventoryAccountId,settings.get('defaultInventoryAccountCode') || '1104','ASSET');
  const cogs=await code(mapping?.cogsAccountId,settings.get('defaultCOGSAccountCode') || '5101','EXPENSE');
  return {shiftId,now,fiscal,mapping,code,revenue,inventory,cogs};
}

async function deliver(tx:Tx, accounting:AccountingService, order:OpticalOrder, items:Item[],
  userId:string, amount:number|undefined, settings:Map<string,string>) {
  const {id,companyId,branchId,customerId,total,deposit,labCost} = order;
  const due=total.minus(deposit);
  if(amount==null || !due.eq(amount) || due.lt(0) || labCost==null) throw new BadRequestException('المبلغ لا يطابق المتبقي أو تكلفة التجهيز مفقودة');
  const {shiftId,now,fiscal,mapping,code,revenue,inventory,cogs}=await opticalAccounts(tx,order,userId,settings);
  const lines:{accountCode:string;debit:number;credit:number}[]=[{accountCode:revenue,debit:0,credit:total.toNumber()}];
  let advance:string|undefined;
  if(deposit.gt(0)){
    const original=await tx.journalLine.findFirst({where:{journalEntryId:order.journalId ?? '',credit:deposit,
      journalEntry:{companyId,branchId,referenceId:id,source:'OPTICAL_ADVANCE'}}});
    if(!original) throw new ConflictException('تعذر مطابقة قيد العربون الأصلي');
    advance=await code(original.accountId,undefined,'LIABILITY');
    lines.push({accountCode:advance,debit:deposit.toNumber(),credit:0});
  }
  if(due.gt(0)){
    const cash=await code(mapping?.cashAccountId,settings.get('defaultCashAccountCode') || '1101','ASSET');
    if(cash===inventory) throw new ConflictException('راجع حساب الصندوق');
    lines.push({accountCode:cash,debit:amount,credit:0});
  }
  if(labCost.gt(0)){
    const payable=await code(undefined,settings.get('opticalLabPayableCode'),'LIABILITY');
    if(payable===advance || payable===settings.get('opticalAdvanceAccountCode')) throw new ConflictException('افصل حساب التجهيز عن حساب العربون');
    lines.push({accountCode:payable,debit:0,credit:labCost.toNumber()});
  }
  const invoiceNumber='INV-'+order.orderNumber;
  const holds=await tx.opticalHold.findMany({where:{orderId:id},orderBy:{batchId:'asc'}});
  if(holds.length!==3 || items.length!==3) throw new ConflictException('الحجز غير مكتمل');
  const fittingFee=new Prisma.Decimal(items.find(i=>i.slot==='frame')?.fittingFee??0);
  if(fittingFee.lt(0) || !items.reduce((sum,item)=>sum.plus(item.price),fittingFee).eq(total))
    throw new ConflictException('راجع تطابق بنود الطلب وأجرة التركيب');
  const invoiceItems:Prisma.SaleInvoiceItemCreateManyInvoiceInput[]=[];
  let stockCost=new Prisma.Decimal(0);
  for(const hold of holds){
    const item=items.find(i=>i.slot===hold.slot);
    if(!item) throw new ConflictException('تعذر مطابقة الحجز');
    const changed=await tx.batch.updateMany({where:{id:hold.batchId,branchId,medicineId:item.productId,
      medicine:{companyId},isFrozen:false,expiryDate:{gt:now},opticalReserved:{gt:0},quantityInBase:{gt:0}},
      data:{opticalReserved:{decrement:1},quantityInBase:{decrement:1}}});
    if(changed.count!==1) throw new ConflictException('الدفعة المحجوزة مجمدة أو منتهية أو غير متاحة');
    const batch=await tx.batch.findUniqueOrThrow({where:{id:hold.batchId}});
    if(batch.costPrice.lt(0)) throw new ConflictException('تكلفة الدفعة سالبة');
    await tx.batch.update({where:{id:batch.id},data:{quantity:batch.quantityInBase}});
    stockCost=stockCost.plus(batch.costPrice);
    // Each invoice row requires a physical batch. Charge fitting once with the frame.
    const price=item.slot==='frame'?fittingFee.plus(item.price).toFixed(2):item.price;
    invoiceItems.push({batchId:batch.id,medicineId:item.productId,quantity:1,unitPrice:price,subtotal:price,costPrice:batch.costPrice});
    await tx.inventoryTransaction.create({data:{batchId:batch.id,branchId,userId,transactionType:'SALE',quantity:-1,
      runningBalance:batch.quantityInBase,unitCost:batch.costPrice,referenceId:invoiceNumber}});
  }
  stockCost=stockCost.toDecimalPlaces(2);
  const cost=stockCost.plus(labCost);
  if(stockCost.gt(0)) lines.push({accountCode:inventory,debit:0,credit:stockCost.toNumber()});
  if(cost.gt(0)) lines.push({accountCode:cogs,debit:cost.toNumber(),credit:0});
  const shift=await tx.shift.updateMany({where:{id:shiftId,userId,companyId,branchId,status:'OPEN'},data:{
    expectedCash:{increment:due},totalSalesCash:{increment:due},totalSales:{increment:total}}});
  if(!shift.count) throw new ConflictException('أغلقت الوردية');
  const reason='تسليم نظارة '+order.orderNumber;
  const movement=due.gt(0)?await tx.cashMovement.create({data:{shiftId,type:'CASH_IN',amount:due,reason,authorizedBy:userId}}):null;
  const invoice=await tx.salesInvoice.create({data:{companyId,branchId,userId,customerId,shiftId,invoiceNumber,
    totalAmount:total,netAmount:total,paidAmount:total,remainingAmount:0,paymentMethod:'CASH',
    notes:reason+' • عربون '+deposit.toFixed(2)+' • عند التسليم '+due.toFixed(2)+
      (fittingFee.gt(0)?' • يشمل بند الإطار أجرة تركيب '+fittingFee.toFixed(2):''),items:{create:invoiceItems}}});
  const entry=await accounting.createAutoEntry({companyId,branchId,source:'OPTICAL_DELIVERY',referenceId:id,description:reason,createdBy:userId,lines},tx);
  if(fiscal) await tx.journalEntry.update({where:{id:entry.id},data:{fiscalYearId:fiscal.id}});
  await tx.opticalHold.deleteMany({where:{orderId:id}});
  return {stockCost,grossProfit:total.minus(cost),collected:due,deliveredAt:now,deliveredBy:userId,
    invoiceId:invoice.id,settlementId:entry.id,finalMovementId:movement?.id};
}
