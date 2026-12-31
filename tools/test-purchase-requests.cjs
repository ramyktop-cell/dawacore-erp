const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {PrismaClient}=require('@prisma/client');
const {ValidationPipe}=require('@nestjs/common');
const {PurchaseRequestsController,PurchaseRequestDto,DecisionDto}=require('../dist/purchasing/purchase-requests.controller');
const url=process.env.DATABASE_URL;
assert.match(url,/^postgresql:\/\/optical_lab@127\.0\.0\.1:59643\/ci_test_\d+$/);
const db=new PrismaClient({datasourceUrl:url});
const api=new PurchaseRequestsController(db);
const pipe=new ValidationPipe({transform:true,whitelist:true,forbidNonWhitelisted:true});
const validate=(value,metatype=PurchaseRequestDto)=>pipe.transform(value,{type:'body',metatype});
const denied=(fn,code)=>assert.rejects(async()=>fn(),e=>e.getStatus?.()===code);
async function run(){
  const company=()=>db.company.create({data:{name:'Request Lab'}}).then(c=>c.id);
  const a=await company(),b=await company();
  const branch=(companyId,code)=>db.branch.create({data:{companyId,name:code,code}}).then(r=>r.id);
  const home=await branch(a,'MAIN'),away=await branch(a,'WEST'),other=await branch(b,'MAIN');
  const user=(role,companyId=a,branchId=home)=>db.user.create({data:{
    companyId,branchId,name:role,role,username:randomUUID(),passwordHash:'unused'}});
  const stock=await user('INVENTORY'),mgr=await user('BRANCH_MANAGER'),admin=await user('COMPANY_ADMIN',a,null);
  const cashier=await user('CASHIER'),second=await user('INVENTORY'),west=await user('BRANCH_MANAGER',a,away);
  const outsider=await user('COMPANY_ADMIN',b,other);
  const item=async(companyId,code,isWeighed=false)=>{
    const r=await db.medicine.create({data:{companyId,code,barcode:code,tradeName:code,scientificName:'',category:'Lab',isWeighed,
      units:{create:{unitType:'UNIT',price:10,multiplier:1}}},include:{units:true}});
    return r.units[0].id;
  };
  const own=await item(a,'FRAME'),foreign=await item(b,'FRAME'),weight=await item(a,'WEIGHT',true);
  const dto={branchId:home,reason:'Restock',requestKey:randomUUID(),items:[{unitId:own,quantity:2},{unitId:weight,quantity:0.25}]};
  const submit=async(actor,patch={})=>api.submit(actor,await validate({...dto,...patch}));
  assert.deepEqual((await api.catalog(stock,'FRAME')).map(u=>u.id),[own]);
  await denied(()=>api.catalog(cashier,'FRAME'),403);
  await denied(()=>submit(cashier),403);
  await denied(()=>submit(stock,{companyId:b}),400);
  await denied(()=>submit(stock,{branchId:away}),403);
  await denied(()=>submit(admin,{branchId:other}),400);
  for(const items of [[],[{unitId:own,quantity:0}],[{unitId:own,quantity:0.25}],[{unitId:foreign,quantity:1}],[dto.items[0],dto.items[0]]])
    await denied(()=>submit(stock,{items}),400);
  const [request,retry]=await Promise.all([submit(stock),submit(stock)]);
  assert.equal(request.id,retry.id);
  assert.equal(request.items[1].quantity,0.25);
  await denied(()=>submit(stock,{reason:'different'}),409);
  assert.equal((await api.list(stock)).count,1);
  for(const actor of [second,west,outsider])assert.equal((await api.list(actor)).count,0);
  assert.equal((await api.list(mgr)).count,1);
  const decide=async(actor,id=request.id,status='APPROVED',note='')=>api.decide(actor,id,await validate({status,note},DecisionDto));
  await denied(()=>decide(stock),403);
  await denied(()=>decide(west),404);
  await denied(()=>decide(outsider),404);
  await denied(()=>decide(mgr,request.id,'REJECTED'),400);
  const results=await Promise.allSettled([decide(mgr),decide(admin)]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(results.find(r=>r.status==='rejected').reason.getStatus(),409);
  const ownRequest=await submit(mgr,{requestKey:randomUUID()});
  await denied(()=>decide(mgr,ownRequest.id),403);
  await decide(admin,ownRequest.id,'REJECTED','Already ordered');
  assert.equal((await api.list(mgr,'REJECTED')).requests[0].decisionNote,'Already ordered');
  assert.equal(await db.auditLog.count({where:{companyId:a,entityType:'PurchaseRequest'}}),4);
  for(const model of ['purchaseOrder','journalEntry','supplierPayment'])assert.equal(await db[model].count({where:{companyId:a}}),0);
  assert.equal(await db.inventoryTransaction.count({where:{branchId:home}}),0);
  assert.equal(await db.batch.count({where:{branchId:home}}),0);
  console.log('PASS requests: validation, isolated catalog and lists, roles, approval races, retries, rejection, audit and no posting');
}
run().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>db.$disconnect());
