const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {PrismaClient} = require('@prisma/client');
const {ValidationPipe} = require('@nestjs/common');
const {OpticalOrdersController, OpticalOrderDto} = require('../dist/customers/optical-orders.controller');
const {AccountingService} = require('../dist/accounting/accounting.service');
const url = process.env.DATABASE_URL;
assert.equal(url,'postgresql://optical_lab@127.0.0.1:59643/optical_test');
const db = new PrismaClient({datasourceUrl:url});
const api = new OpticalOrdersController(db,new AccountingService(db));
const pipe = new ValidationPipe({whitelist:true,transform:true,forbidNonWhitelisted:true});
const validate = value => pipe.transform(value,{type:'body',metatype:OpticalOrderDto});
async function test(){
  const company = await db.company.create({data:{name:'Optical lab',settings:{create:[
    {key:'businessType',value:'OPTICAL'},{key:'opticalMode',value:'BOTH'},
    {key:'opticalAdvanceAccountCode',value:'2199'}]}}});
  const companyId=company.id;
  const branchId=(await db.branch.create({data:{companyId,code:'LAB',name:'Lab'}})).id;
  const actor=await db.user.create({data:{companyId,branchId,name:'Lab',username:randomUUID(),passwordHash:'unused',role:'BRANCH_MANAGER'}});
  const customerId=(await db.customer.create({data:{companyId,branchId,name:'Demo',phone:'0000'}})).id;
  const {OpticalController,PrescriptionDto}=require('../dist/customers/optical.controller');
  const prescription=await pipe.transform({
    examinedOn:'2026-01-01',examiner:'Demo',source:'EXTERNAL',
    rightEye:{sph:-1,pd:31},leftEye:{sph:-1.5,pd:32}
  },{type:'body',metatype:PrescriptionDto});
  const rx=await new OpticalController(db).create(customerId,actor,prescription);
  async function product(code,price){
    const p=await db.medicine.create({data:{companyId,code,barcode:code,tradeName:code,category:code,scientificName:'',units:{create:{unitType:'UNIT',multiplier:1,price}}},include:{units:true}});
    return p.units[0].id;
  }
  const batch=async (unit,n,costPrice)=>{
    const {medicineId}=await db.medicineUnit.findUniqueOrThrow({where:{id:unit}});
    return db.batch.create({data:{branchId,medicineId,batchNumber:randomUUID(),quantity:n,quantityInBase:n,costPrice,salePrice:1,expiryDate:new Date('2099-01-01')}});
  };
  const frame=await product('Frame-52-18-140',45000);
  const right=await product('Lens-R-1.00',27500);
  const left=await product('Lens-L-1.50',27500);
  const stock=[await batch(frame,1,25000),await batch(right,1,15000),await batch(left,1,15000)];
  const shift=await db.shift.create({data:{companyId,branchId,userId:actor.id,shiftNumber:1,openingBalance:100,expectedCash:100}});
  await db.companySetting.create({data:{companyId,key:'opticalLabPayableCode',value:'2198'}});
  for(const [code,type] of [['1101','ASSET'],['2199','LIABILITY'],['1104','ASSET'],['4101','REVENUE'],['5101','EXPENSE'],['2198','LIABILITY']])
    await db.account.create({data:{companyId,code,type,name:code}});
  const order=await api.create(customerId,actor,await validate({
    requestId:randomUUID(),lab:'INTERNAL',frame,right,left,prescriptionId:rx.id,
    deposit:40000,quotedTotal:100000,dueOn:'2099-01-01'
  }));
  assert.equal(order.prescriptionId,rx.id);
  assert.equal(Number(order.total)-Number(order.deposit),60000);
  const step=(action,fields={})=>api.progress(customerId,order.id,actor,{action,...fields});
  await step('RESERVE');
  await step('SEND',{technician:'Demo'});
  await step('RECEIVE',{amount:5000});
  await step('APPROVE',{inspection:'Passed'});
  const a=await step('DELIVER',{amount:60000});
  assert.equal(a.status,'DELIVERED');
  assert.equal(Number(a.stockCost),55000);
  assert.equal(Number(a.grossProfit),40000);
  assert.equal(Number(a.collected),60000);
  for(const b of stock){
    const item=await db.batch.findUniqueOrThrow({where:{id:b.id}});
    assert.equal(item.quantityInBase,0);
    assert.equal(item.opticalReserved,0);
  }
  assert.equal(await db.inventoryTransaction.count({where:{branchId,transactionType:'SALE'}}),3);
  assert.equal(await db.salesInvoice.count({where:{companyId}}),1);
  assert.equal(await db.saleInvoiceItem.count({where:{invoiceId:a.invoiceId}}),3);
  assert.equal(await db.cashMovement.count({where:{shiftId:shift.id}}),2);
  const balances=await db.account.findMany({where:{companyId}});
  assert.deepEqual(Object.fromEntries(balances.map(r=>[r.code,Number(r.balance)])),
    {'1101':100000,'2199':0,'1104':-55000,'4101':-100000,'5101':60000,'2198':-5000});
  console.log(JSON.stringify({invoice:a.invoice.invoiceNumber,total:order.total,deposit:order.deposit,collected:a.collected,stockCost:a.stockCost,grossProfit:a.grossProfit}));
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>db.$disconnect());
