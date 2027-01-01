const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {PrismaClient}=require('@prisma/client');
const {ValidationPipe}=require('@nestjs/common');
const {PurchasingService}=require('../dist/purchasing/purchasing.service');
const {PurchaseRequestsController,PurchaseRequestDto,DecisionDto,ConvertRequestDto}=require('../dist/purchasing/purchase-requests.controller');
const url=process.env.DATABASE_URL;
if (process.env.GITHUB_ACTIONS === 'true') {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.equal(process.env.DATABASE_URL, 'postgresql://test:test@127.0.0.1:5433/dawacore_test');
} else {
  assert.match(url,/^postgresql:\/\/optical_lab@127\.0\.0\.1:(?:59643|46318)\/ci_test_\d+$/);
}
const db=new PrismaClient({datasourceUrl:url});
const purchase=new PurchasingService(db,{emit(){}});
const api=new PurchaseRequestsController(db,purchase);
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
      units:{create:{unitType:isWeighed?'UNIT':'BOX',price:1000,multiplier:isWeighed?1:20,label:isWeighed?'kg':'Carton'}}},include:{units:true}});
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
  const supply=(companyId,branchId)=>db.supplier.create({data:{name:'Supplier',phone:'0000',companyId,branchId}});
  const supplier=await supply(a,home),bad=await supply(b,other),wrong=await supply(a,away);
  const catalog=await api.suppliers(mgr,request.id);
  assert.deepEqual(catalog.map(s=>s.id),[supplier.id]);
  const offer={supplierId:supplier.id,supplierConfirmed:true,confirmation:'Quote 10',items:[
    {unitId:own,costPrice:300,batchNumber:'PK-A',expiryDate:'2099-03-01'},
    {unitId:weight,costPrice:160,batchNumber:'WT-B',expiryDate:'2099-03-01'}]};
  const convert=async(actor,patch={},id=request.id)=>api.convert(actor,id,await validate({...offer,...patch},ConvertRequestDto));
  await denied(()=>convert(stock),403);
  await denied(()=>convert(west),404);
  await denied(()=>convert(outsider),404);
  await denied(()=>convert(mgr,{supplierConfirmed:false}),400);
  await denied(()=>convert(mgr,{confirmation:' '}),400);
  await denied(()=>convert(mgr,{supplierId:bad.id}),400);
  await denied(()=>convert(mgr,{supplierId:wrong.id}),400);
  await denied(()=>convert(mgr,{items:[offer.items[0]]}),400);
  await denied(()=>convert(mgr,{items:[{...offer.items[0],quantity:500},offer.items[1]]}),400);
  await denied(()=>convert(mgr,{},ownRequest.id),409);
  const pending=await submit(stock,{requestKey:randomUUID()});
  await denied(()=>convert(mgr,{},pending.id),409);
  await denied(()=>convert(mgr,{items:[{...offer.items[0],expiryDate:'2000-01-01'},offer.items[1]]}),400);
  assert.equal((await db.purchaseRequest.findUnique({where:{id:request.id}})).status,'APPROVED');
  const orders=await Promise.allSettled([convert(mgr),convert(admin)]);
  assert.equal(orders.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(orders.find(r=>r.status==='rejected').reason.getStatus(),409);
  const po=orders.find(r=>r.status==='fulfilled').value;
  assert.equal(Number(po.total),640);
  const debt=async()=>Number((await db.supplier.findUnique({where:{id:supplier.id}})).currentDebt);
  const linked=async()=>(await api.list(stock,'CONVERTED')).requests[0].purchaseOrder;
  assert.equal((await linked()).status,'PENDING');
  assert.equal((await linked()).id,po.id);
  assert.equal(await db.purchaseOrder.count({where:{companyId:a}}),1);
  assert.equal(await debt(),0);
  assert.equal(await db.batch.count({where:{branchId:home}}),0);
  await denied(()=>purchase.receiveOrder(po.id,outsider.id,outsider),400);
  const {AccountingService}=require('../dist/accounting/accounting.service');
  const {AccountingEventListener}=require('../dist/accounting/accounting.listener');
  const {OutboxProcessorService}=require('../dist/accounting/outbox.processor.service');
  const {SupplierPaymentsService}=require('../dist/suppliers/supplier-payments.service');
  const {SupplierStatementsService}=require('../dist/suppliers/supplier-statements.service');
  const ledger=new AccountingService(db);
  const listener=new AccountingEventListener(ledger,db);
  const worker=new OutboxProcessorService(db,ledger,listener);
  const payments=new SupplierPaymentsService(db,null);
  const statements=new SupplierStatementsService(db,null);
  const companyId=a, branchId=home, supplierId=supplier.id;
  const acct=async(code,type)=>db.account.create({data:{companyId,branchId,code,name:code,type}}).then(r=>r.id);
  const cash=await acct('1101-B','ASSET'), inv=await acct('1104-B','ASSET'), ap=await acct('2101-B','LIABILITY');
  const equity=await acct('3001','EQUITY');
  for(const [code,type] of [['1101','ASSET'],['1104','ASSET'],['2101','LIABILITY']])await acct(code,type);
  await db.branchAccountMapping.create({data:{branchId,cashAccountId:cash,inventoryAccountId:inv,apAccountId:ap,
    bankAccountId:await acct('1102','ASSET'),salesAccountId:await acct('4101','REVENUE'),cogsAccountId:await acct('5101','EXPENSE'),
    arAccountId:await acct('1103','ASSET'),shortageAccountId:await acct('5201','EXPENSE'),surplusAccountId:await acct('4201','REVENUE')}});
  const year=new Date().getUTCFullYear();
  const fiscal=await db.fiscalYear.create({data:{companyId,year,startDate:new Date(Date.UTC(year,0,1)-86400000),endDate:new Date(Date.UTC(year+1,0,2)),status:'OPEN'}});
  const shift=await db.shift.create({data:{companyId,branchId,userId:mgr.id,shiftNumber:1,openingBalance:1000,expectedCash:1000}});
  const opening=await ledger.createAutoEntry({companyId,branchId,createdBy:mgr.id,description:'Lab cash',source:'OPENING',
    lines:[{accountCode:'1101-B',debit:1000,credit:0},{accountCode:'3001',credit:1000,debit:0}]});
  await db.openingBalance.create({data:{companyId,branchId,status:'POSTED',effectiveDate:new Date(Date.now()-60000),
    documentNumber:'OB-'+randomUUID(),journalEntryId:opening.id,totalDebit:1000,totalCredit:1000,
    items:{create:[{accountId:cash,debit:1000},{accountId:equity,credit:1000},{accountId:ap,referenceType:'SUPPLIER',referenceId:supplierId,debit:0,credit:0}]}}});
  worker.onModuleInit();
  const receive=()=>purchase.receiveOrder(po.id,stock.id,stock);
  const receipts=await Promise.allSettled([receive(),receive()]);
  assert.equal(receipts.filter(r=>r.status==='fulfilled').length,1);
  assert.equal((await linked()).status,'RECEIVED');
  assert.equal(await debt(),640);
  const batches=await db.batch.findMany({where:{branchId:home},orderBy:{batchNumber:'asc'}});
  assert.deepEqual(batches.map(b=>b.quantityInBase),[40,250]);
  assert.deepEqual(batches.map(b=>Number(b.costPrice)),[15,0.16]);
  assert.equal(await db.inventoryTransaction.count({where:{branchId:home}}),2);
  assert.equal(await db.accountingOutbox.count({where:{eventType:'PURCHASE_RECEIVED',payload:{path:['purchaseOrderId'],equals:po.id}}}),1);
  assert.equal(await db.auditLog.count({where:{entityId:request.id,action:'PURCHASE_REQUEST_CONVERTED'}}),1);
  const event=await db.accountingOutbox.findFirstOrThrow({where:{eventType:'PURCHASE_RECEIVED',payload:{path:['purchaseOrderId'],equals:po.id}}});
  assert.equal(event.status,'PROCESSED','must post before any scheduled run');
  assert.match(event.processedBy,/^direct-/);
  await Promise.all([worker.processOutbox(),db.postCommittedEvent(event.id)]);
  assert.equal((await db.accountingOutbox.findUnique({where:{id:event.id}})).status,'PROCESSED');
  await listener.handlePurchaseReceived(event.payload);
  const check=async paid=>{
    const due=640-paid;
    const entries=await db.journalEntry.findMany({where:{companyId},include:{lines:true}});
    const purchases=entries.filter(e=>e.source==='PURCHASE');
    assert.equal(purchases.length,1);
    assert.equal(purchases[0].referenceId,po.id);
    assert.deepEqual(purchases[0].lines.map(l=>[l.accountId,Number(l.debit),Number(l.credit),l.supplierId]).sort(),
      [[inv,640,0,null],[ap,0,640,supplierId]].sort());
    const balances=new Map();
    for(const entry of entries){
      if(entry.source!=='OPENING')assert.equal(entry.fiscalYearId,fiscal.id);
      let sum=0;
      for(const line of entry.lines){
        const delta=Number(line.debit)-Number(line.credit);
        if(line.accountId===ap)assert.equal(line.supplierId,supplierId);
        balances.set(line.accountId,(balances.get(line.accountId)||0)+delta);
        sum+=delta;
      }
      assert.equal(sum,0);
    }
    for(const account of await db.account.findMany({where:{companyId}})){
      assert.equal(Number(account.balance),balances.get(account.id)??0);
      assert.equal(Number(account.balance),({[cash]:1000-paid,[ap]:paid-640,[inv]:640,[equity]:-1000})[account.id]??0);
    }
    assert.equal(batches.reduce((v,b)=>v+b.quantityInBase*Number(b.costPrice),0),640);
    assert.equal(await debt(),due);
    assert.equal(Number((await db.shift.findUnique({where:{id:shift.id}})).expectedCash),1000-paid);
    const remaining=await payments.getOutstandingInvoices(supplierId,{branchId},mgr);
    assert.equal(remaining.invoices.reduce((v,l)=>v+l.remaining,0),due);
    const {summary}=await statements.getSupplierStatement(supplierId,{branchId},mgr);
    assert.equal(summary.endingBalance,due);
    assert.equal(summary.variance,0);
    console.log('MATCH purchase 640, paid',paid,'AP',due,'cash',1000-paid,'statement variance',summary.variance);
  };
  await check(0);
  const pay=async amount=>{
    const dto={branchId,method:'CASH',amount,idempotencyKey:randomUUID(),allocations:[{purchaseOrderId:po.id,amount}]};
    await payments.createPayment(supplierId,dto,mgr);
    await payments.createPayment(supplierId,dto,mgr);
  };
  await pay(40);
  await check(40);
  await denied(()=>pay(601),409);
  await pay(600);
  await check(640);
  assert.equal(await db.cashMovement.count({where:{shiftId:shift.id,type:'CASH_OUT'}}),2);
  assert.equal(await db.journalEntry.count({where:{companyId,source:'SUPPLIER_PAYMENT'}}),2);
  const {postingTransaction}=require('../dist/accounting/posting-transaction');
  const events=db.accountingOutbox;
  const before=await events.count();
  await assert.rejects(postingTransaction(db,async (tx,enqueue)=>{
    await enqueue({data:{eventType:event.eventType,payload:event.payload}});
    throw new Error('simulated rollback');
  }),/simulated rollback/);
  assert.equal(await events.count(),before);
  const retryId=randomUUID();
  const original=listener.handlePurchaseReceived.bind(listener);
  listener.handlePurchaseReceived=async()=>{throw new Error('simulated posting failure')};
  const committed=await postingTransaction(db,async (tx,enqueue)=>{
    await enqueue({data:{id:retryId,eventType:event.eventType,payload:event.payload}});
    return 'committed';
  });
  assert.equal(committed,'committed');
  const read=()=>events.findUniqueOrThrow({where:{id:retryId}});
  assert.equal((await read()).status,'PENDING');
  assert.equal((await read()).retryCount,1);
  listener.handlePurchaseReceived=original;
  await Promise.all([worker.processOutbox(),worker.processOutbox(),db.postCommittedEvent(retryId)]);
  assert.equal((await read()).status,'PROCESSED');
  assert.equal((await read()).error,null);
  await events.update({where:{id:retryId},data:{status:'PROCESSING',processedAt:null,createdAt:new Date(Date.now()-700000)}});
  await worker.processOutbox();
  assert.equal((await read()).status,'PROCESSED');
  await check(640);
  worker.onModuleDestroy();
  console.log('PASS direct before cron, rollback, failed posting, competing retries and stale lease');
  console.log('PASS supplier, approval and rollback, one conversion, one receipt, 40 units + 250g, debt 0 -> 640, one outbox');
  console.log('PASS requests: validation, isolated catalog and lists, roles, approval races, retries, rejection, audit and no posting');
}
run().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>db.$disconnect());
