const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {ValidationPipe}=require('@nestjs/common');
const {ServiceRequestDto}=require('../dist/customers/optical-aftercare');
module.exports=async ({api,db,customerId,actor,first,free,broken,frame,newShift,batch})=>{
  const dto={requestId:randomUUID(),kind:'REPAIR',slot:'frame',lab:'EXTERNAL',reason:'repair',technician:'Lab X',charge:1000};
  const pipe=new ValidationPipe({whitelist:true,transform:true,forbidNonWhitelisted:true});
  for(const bad of [{charge:0},{warranty:true},{charge:-1}]){
    await assert.rejects(pipe.transform({...dto,...bad},{type:'body',metatype:ServiceRequestDto}),e=>e.getStatus()===400);
  }
  const open=(patch={},order=first,user=actor)=>api.receive(customerId,order.id,user,{...dto,...patch});
  const move=(ticket,action,amount,client=api)=>client.advanceService(customerId,ticket.id,actor,{action,amount});
  const report=(who=actor)=>api.profits(who,'2000-01-01','2099-12-31');
  await assert.rejects(open({},free),e=>e.getStatus()===404);
  for(const user of [{...actor,companyId:randomUUID()},{...actor,branchId:randomUUID()},{...actor,role:'CASHIER'}]){
    await assert.rejects(open({},first,user),e=>[403,404].includes(e.getStatus()));
  }
  const [a,b]=await Promise.all([open(),open()]);
  assert.equal(a.id,b.id);
  await assert.rejects(open({requestId:randomUUID()}),e=>e.getStatus()===409);
  assert.equal((await api.services(actor)).total,1);
  assert.equal((await api.services({...actor,branchId:randomUUID()})).total,0);
  assert.equal((await report({...actor,branchId:randomUUID()})).length,0);
  await assert.rejects(report({...actor,role:'CASHIER'}),e=>e.getStatus()===403);
  await assert.rejects(move(a,'CLOSE',1000),e=>e.getStatus()===409);
  await move(a,'START');
  await move(a,'READY',1200);
  assert.equal((await move(a,'REVIEW')).labCost,null);
  await move(a,'READY',1200);
  await assert.rejects(move(a,'CLOSE',999),e=>e.getStatus()===400);
  assert.equal(Number((await move(a,'CLOSE',1000)).grossProfit),-200);
  await db.medicineUnit.update({where:{id:frame},data:{minSalePrice:100}});
  await assert.rejects(open({requestId:randomUUID(),kind:'REPLACEMENT',charge:99}),e=>e.getStatus()===409);
  const r=await open({requestId:randomUUID(),kind:'REPLACEMENT',charge:45000});
  await move(r,'START');
  await move(r,'READY',2000);
  const close=(client)=>move(r,'CLOSE',45000,client);
  await assert.rejects(close(),e=>e.getStatus()===409);
  const part=await batch(frame,1,25000);
  await db.batch.update({where:{id:part.id},data:{opticalReserved:1}});
  await assert.rejects(close(),e=>e.getStatus()===409);
  await db.batch.update({where:{id:part.id},data:{opticalReserved:0}});
  await assert.rejects(close(broken),/rollback probe/);
  const qty=async()=> (await db.batch.findUniqueOrThrow({where:{id:part.id}})).quantityInBase;
  assert.equal(await qty(),1);
  const results=await Promise.allSettled([close(),close()]);
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(await qty(),0);
  assert.equal(await db.inventoryTransaction.count({where:{referenceId:r.id}}),1);
  assert.equal(await db.cashMovement.count({where:{shiftId:newShift.id}}),2);
  assert.equal(Number((await db.shift.findUniqueOrThrow({where:{id:newShift.id}})).expectedCash),46025);
  assert.equal(await db.journalEntry.count({where:{companyId:actor.companyId,source:'OPTICAL_SERVICE'}}),2);
  const cancel=await open({requestId:randomUUID()});
  await move(cancel,'CANCEL');
  assert.equal((await api.services(actor)).total,0);
  const rows=await report();
  assert.equal(Number(rows.find(x=>x.kind==='REPLACEMENT')._sum.grossProfit),18000);
  assert.equal(rows.reduce((n,x)=>n+Number(x._sum.grossProfit),0),102800);
  assert.equal((await api.profits(actor,'2000-01-01','2000-01-01')).length,0);
  const where={companyId_key:{companyId:actor.companyId,key:'businessType'}};
  for(const value of ['PHARMACY','CLOTHING','TRADING','SUPERMARKET']){
    await db.companySetting.update({where,data:{value}});
    await assert.rejects(api.services(actor),e=>e.getStatus()===403);
    await assert.rejects(report(),e=>e.getStatus()===403);
    await assert.rejects(open(),e=>e.getStatus()===403);
  }
  await db.companySetting.update({where,data:{value:'OPTICAL'}});
  console.log('PASS aftercare: access, no warranty, no reserved issue, rollback, duplicate close, cash 46000, profit 102800');
};
