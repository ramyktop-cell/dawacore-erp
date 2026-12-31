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
  const rx=await db.opticalPrescription.create({data:{companyId,branchId,customerId,createdBy:actor.id,examinedOn:new Date('2026-01-01'),source:'EXTERNAL',examiner:'Lab',rightEye:{sph:-1},leftEye:{sph:0}}});
  async function product(code,price){
    const p=await db.medicine.create({data:{companyId,code,barcode:code,tradeName:code,category:code,scientificName:'',units:{create:{unitType:'UNIT',multiplier:1,price}}},include:{units:true}});
    return p.units[0].id;
  }
  const lensDetails={type:'Single',index:1.6,coating:'AR',color:'Clear'};
  const frame=await product('Frame',45000);
  const lens=await product('Lens',27500);
  const dto=await validate({requestId:randomUUID(),lab:'INTERNAL',frame,right:lens,left:lens,prescriptionId:rx.id,specialistConfirmed:true,rightLens:lensDetails,leftLens:lensDetails,fittingFee:0,deposit:40000,quotedTotal:100000,dueOn:'2026-12-30'});
  const create = (patch={},user=actor)=>api.create(customerId,user,{...dto,...patch});
  for(const deposit of [-1,0.001])await assert.rejects(validate({...dto,deposit}),e=>e.getStatus()===400);
  for(const patch of [{deposit:100001},{quotedTotal:1},{prescriptionId:randomUUID()},{left:randomUUID()},{frame:lens}])
    await assert.rejects(create(patch),e=>[400,409,404].includes(e.getStatus()));
  for(const patch of [{companyId:randomUUID()},{branchId:randomUUID()},{role:'CASHIER'}])
    await assert.rejects(create({},{...actor,...patch}),e=>[403,404].includes(e.getStatus()));
  assert.equal((await api.catalog(customerId,actor,'Frame')).length,1);
  await assert.rejects(create(),/وردية/);
  const shift=await db.shift.create({data:{companyId,branchId,userId:actor.id,shiftNumber:1,openingBalance:100,expectedCash:100}});
  await assert.rejects(create(),/الصندوق/);
  for(const [code,type] of [['1101','ASSET'],['2199','LIABILITY']])await db.account.create({data:{companyId,code,type,name:code}});
  const broken=new OpticalOrdersController(db,{createAutoEntry:async()=>{throw Error('rollback probe')}});
  await assert.rejects(broken.create(customerId,actor,dto),/rollback probe/);
  const cash=async()=>Number((await db.shift.findUnique({where:{id:shift.id}})).expectedCash);
  assert.equal(await cash(),100);
  assert.equal(await db.cashMovement.count({where:{shiftId:shift.id}}),0);
  const [first,retry]=await Promise.all([create(),create()]);
  assert.equal(first.id,retry.id);
  assert.equal(first.prescriptionId,rx.id);
  assert.equal(first.total.minus(first.deposit).toNumber(),60000);
  assert.equal(await cash(),40100);
  assert.equal(await db.cashMovement.count({where:{shiftId:shift.id}}),1);
  assert.equal(await db.journalEntry.count({where:{companyId}}),1);
  const lines=await db.journalLine.findMany({where:{journalEntryId:first.journalId},include:{account:true}});
  assert.equal(lines.length,2);
  assert.equal(Number(lines.find(l=>l.account.code==='1101').debit),40000);
  assert.equal(Number(lines.find(l=>l.account.code==='2199').credit),40000);
  await assert.rejects(create({deposit:500}),e=>e.getStatus()===409);
  const free=await create({requestId:randomUUID(),deposit:0,lab:'EXTERNAL'});
  assert.equal(free.journalId,null);
  assert.equal(await cash(),40100);
  await db.medicineUnit.update({where:{id:frame},data:{price:123}});
  const {orders}=await api.list(customerId,actor);
  assert.equal(orders.length,2);
  assert.equal(orders[0].items[0].price,'45000.00');
  assert.equal(await db.salesInvoice.count({where:{companyId}}),0);
  assert.equal(await db.inventoryTransaction.count({where:{branchId}}),0);
  if(process.argv.includes('--delivery')) await require('./test-optical-delivery.cjs')({
    api,db,customerId,actor,first,free,shift,broken,cash,frame,lens,create
  });
  for(const mode of ['DIRECT','EXTERNAL']){
    await db.companySetting.update({where:{companyId_key:{companyId,key:'opticalMode'}},data:{value:mode}});
    await assert.rejects(create({requestId:randomUUID()}),e=>e.getStatus()===403);
  }
  for(const value of ['PHARMACY','CLOTHING','TRADING','SUPERMARKET']){
    await db.companySetting.update({where:{companyId_key:{companyId,key:'businessType'}},data:{value}});
    await assert.rejects(api.list(customerId,actor),e=>e.getStatus()===403);
  }
  const ordinary = await new AccountingService(db).createAutoEntry({
    companyId,branchId,source:'MANUAL',referenceId:randomUUID(),createdBy:actor.id,description:'Existing posting flow',
    lines:[{accountCode:'1101',debit:5,credit:0},{accountCode:'2199',debit:0,credit:5}],
  });
  assert.equal(await db.journalLine.count({where:{journalEntryId:ordinary.id}}),2);
  assert.equal(await cash(),process.argv.includes('--delivery')?200100:40100);
  console.log('PASS original accounting flow without an outer transaction');
  console.log('PASS optical orders, 100000 - 40000 = 60000, concurrent retry, rollback, GL, cash, zero advance, history, tenant isolation');
}
test().catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>db.$disconnect());
