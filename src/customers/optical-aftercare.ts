import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { IsIn, IsNumber, IsOptional, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import { OpticalOrder, OpticalServiceTicket, Prisma } from '@prisma/client';
import { AccountingService } from '../accounting/accounting.service';
import { opticalAccounts } from './optical-delivery';

type Tx=Prisma.TransactionClient;
type Scope={companyId:string;branchId:string;customerId:string};
export class ServiceRequestDto {
  @IsUUID() requestId:string;
  @IsIn(['REPAIR','REPLACEMENT']) kind:string;
  @IsIn(['frame','right','left']) slot:string;
  @Matches(/\S/) @MaxLength(400) reason:string;
  @Matches(/\S/) @MaxLength(120) technician:string;
  @IsIn(['INTERNAL','EXTERNAL']) lab:string;
  @IsNumber({maxDecimalPlaces:2}) @Min(0.01) @Max(9999999999.99) charge:number;
}
export class ServiceStepDto {
  @IsIn(['START','READY','CLOSE','CANCEL','REVIEW']) action:string;
  @IsOptional() @IsNumber({maxDecimalPlaces:2}) @Min(0) @Max(9999999999.99) amount?:number;
}

async function replacementPart(tx:Tx,order:OpticalOrder,t:Pick<OpticalServiceTicket,'slot'|'charge'>){
  const {companyId}=order;
  const {charge}=t;
  const item=(order.items as unknown as {slot:string;productId:string;unitId:string}[]).find(i=>i.slot===t.slot);
  if(!item?.productId || !item.unitId) throw new ConflictException('تعذر تحديد القطعة');
  const unit=await tx.medicineUnit.findFirst({where:{id:item.unitId,medicineId:item.productId,multiplier:1,medicine:{companyId}}});
  if(!unit || charge.lt(unit.minSalePrice)) throw new ConflictException('راجع القطعة والحد الأدنى لسعر البيع');
  return item;
}

export async function receiveService(tx:Tx,scope:Scope,orderId:string,userId:string,dto:ServiceRequestDto){
  const {companyId,branchId}=scope;
  const {requestId,kind,slot,lab,charge}=dto;
  await tx.$queryRaw`SELECT id FROM "OpticalOrder" WHERE id=${orderId} AND "companyId"=${companyId}
    AND "branchId"=${branchId} AND "customerId"=${scope.customerId} FOR UPDATE`;
  const order=await tx.opticalOrder.findFirst({where:{...scope,id:orderId,status:'DELIVERED',deliveredAt:{not:null},invoiceId:{not:null}}});
  if(!order) throw new NotFoundException('اختر طلباً تم تسليمه بالفعل');
  const reason=dto.reason.trim(), technician=dto.technician.trim();
  const prior=await tx.opticalServiceTicket.findUnique({where:{companyId_requestId:{companyId,requestId}}});
  if(prior){
    if(prior.orderId!==orderId || prior.createdBy!==userId || prior.kind!==kind || prior.slot!==slot ||
       prior.lab!==lab || prior.reason!==reason || prior.technician!==technician || !prior.charge.eq(charge))
      throw new ConflictException('رقم الطلب مستخدم');
    return prior;
  }
  if(await tx.opticalServiceTicket.count({where:{orderId,slot,status:{notIn:['CANCELLED','CLOSED']}}}))
    throw new ConflictException('يوجد طلب خدمة مفتوح لهذه القطعة');
  if(kind==='REPLACEMENT') await replacementPart(tx,order,{slot,charge:new Prisma.Decimal(charge)});
  const ticket=await tx.opticalServiceTicket.create({data:{companyId,branchId,orderId,requestId,kind,slot,lab,
    reason,technician,charge,currency:order.currency,createdBy:userId}});
  await tx.auditLog.create({data:{companyId,branchId,userId,entityType:'OpticalServiceTicket',entityId:ticket.id,
    action:'OPTICAL_SERVICE_RECEIVED',changes:{orderId,kind,slot,charge}}});
  return ticket;
}

export async function serviceStep(tx:Tx,accounting:AccountingService,scope:Scope,id:string,userId:string,
  dto:ServiceStepDto,settings:Map<string,string>){
  const {companyId,branchId}=scope;
  await tx.$queryRaw`SELECT id FROM "OpticalServiceTicket" WHERE id=${id} AND "companyId"=${companyId}
    AND "branchId"=${branchId} FOR UPDATE`;
  const ticket=await tx.opticalServiceTicket.findFirst({where:{id,companyId,branchId,order:{...scope,status:'DELIVERED'}},include:{order:true}});
  if(!ticket) throw new NotFoundException('طلب الخدمة غير متاح');
  const {action,amount}=dto;
  const from=ticket.status;
  const data:Prisma.OpticalServiceTicketUncheckedUpdateInput={};
  if(action==='START' && from==='RECEIVED') data.status='IN_PROGRESS';
  else if(action==='REVIEW' && from==='READY'){
    data.status='IN_PROGRESS';
    data.labCost=null;
  }
  else if(action==='CANCEL' && ['RECEIVED','IN_PROGRESS'].includes(from)) data.status='CANCELLED';
  else if(action==='READY' && from==='IN_PROGRESS'){
    if(amount==null) throw new BadRequestException('أدخل تكلفة العمل الفعلية');
    data.labCost=amount;
    data.status='READY';
  }else if(action==='CLOSE' && from==='READY'){
    if(amount==null || !ticket.charge.eq(amount)) throw new BadRequestException('المقبوض لا يطابق سعر الخدمة');
    Object.assign(data,await settle(tx,accounting,ticket,ticket.order,userId,settings));
  }else throw new ConflictException('تغيرت مرحلة الخدمة. حدّث القائمة');
  const result=await tx.opticalServiceTicket.update({where:{id},data});
  await tx.auditLog.create({data:{companyId,branchId,userId,entityType:'OpticalServiceTicket',entityId:id,
    action:'OPTICAL_SERVICE_'+action,changes:{from,status:result.status,amount:amount??null}}});
  return result;
}

async function settle(tx:Tx,accounting:AccountingService,t:OpticalServiceTicket,order:OpticalOrder,userId:string,settings:Map<string,string>){
  const {companyId,branchId,id,charge,labCost}=t;
  if(!labCost || labCost.lt(0) || !charge.gt(0)) throw new ConflictException('راجع سعر الخدمة والتكلفة');
  const {shiftId,now,fiscal,mapping,code,revenue,inventory,cogs}=await opticalAccounts(tx,t,userId,settings);
  const cash=await code(mapping?.cashAccountId,settings.get('defaultCashAccountCode')||'1101','ASSET');
  if(cash===inventory) throw new ConflictException('راجع حساب الصندوق');
  const lines=[
    {accountCode:cash,debit:charge.toNumber(),credit:0},
    {accountCode:revenue,debit:0,credit:charge.toNumber()},
  ];
  if(labCost.gt(0)){
    const payable=await code(undefined,settings.get('opticalLabPayableCode'),'LIABILITY');
    if(payable===settings.get('opticalAdvanceAccountCode')) throw new ConflictException('افصل حساب التجهيز عن العربون');
    lines.push({accountCode:payable,debit:0,credit:labCost.toNumber()});
  }
  let stockCost=new Prisma.Decimal(0);
  if(t.kind==='REPLACEMENT'){
    const item=await replacementPart(tx,order,t);
    const [row]=await tx.$queryRaw<{id:string}[]>`
      SELECT id FROM "Batch" WHERE "branchId"=${branchId} AND "medicineId"=${item.productId}
      AND NOT "isFrozen" AND "expiryDate">NOW() AND "quantityInBase">="opticalReserved"+1
      ORDER BY "expiryDate",id LIMIT 1 FOR UPDATE`;
    if(!row) throw new ConflictException('القطعة غير متاحة للاستبدال');
    const batch=await tx.batch.update({where:{id:row.id},data:{quantityInBase:{decrement:1}}});
    await tx.batch.update({where:{id:row.id},data:{quantity:batch.quantityInBase}});
    if(batch.costPrice.lt(0)) throw new ConflictException('تكلفة غير صالحة');
    stockCost=batch.costPrice.toDecimalPlaces(2);
    await tx.inventoryTransaction.create({data:{branchId,userId,batchId:row.id,transactionType:'SALE',quantity:-1,
      runningBalance:batch.quantityInBase,unitCost:batch.costPrice,referenceId:id}});
    if(stockCost.gt(0)) lines.push({accountCode:inventory,debit:0,credit:stockCost.toNumber()});
  }
  const cost=labCost.plus(stockCost);
  if(cost.gt(0)) lines.push({accountCode:cogs,debit:cost.toNumber(),credit:0});
  const reason=(t.kind==='REPAIR'?'إصلاح ':'استبدال ')+order.orderNumber+' / '+id;
  const shift=await tx.shift.updateMany({where:{id:shiftId,companyId,branchId,userId,status:'OPEN'},data:{expectedCash:{increment:charge}}});
  if(!shift.count) throw new ConflictException('أغلقت الوردية');
  const movement=await tx.cashMovement.create({data:{shiftId,type:'CASH_IN',amount:charge,reason,authorizedBy:userId}});
  const journal=await accounting.createAutoEntry({companyId,branchId,source:'OPTICAL_SERVICE',referenceId:id,
    description:reason,createdBy:userId,lines},tx);
  if(fiscal) await tx.journalEntry.update({where:{id:journal.id},data:{fiscalYearId:fiscal.id}});
  return {status:'CLOSED',closedAt:now,closedBy:userId,stockCost,grossProfit:charge.minus(cost),movementId:movement.id,journalId:journal.id};
}
