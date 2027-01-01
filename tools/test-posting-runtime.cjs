const assert = require('node:assert/strict');
const {randomUUID, randomBytes} = require('node:crypto');
if (process.env.GITHUB_ACTIONS === 'true') {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.equal(process.env.DATABASE_URL, 'postgresql://test:test@127.0.0.1:5433/dawacore_test');
} else {
  assert.equal(process.env.DATABASE_URL,'postgresql://optical_lab@127.0.0.1:46318/ci_test_1071303');
}
process.env.JWT_SECRET=randomBytes(64).toString('hex');
process.env.DISABLE_BACKGROUND_JOBS='true';
const {NestFactory}=require('@nestjs/core');
const {AppModule}=require('../dist/app.module');
const {PrismaService}=require('../dist/prisma/prisma.service');
const {ExpensesService}=require('../dist/expenses/expenses.service');
const {ReceiptsService}=require('../dist/receipts/receipts.service');
const {OutboxProcessorService}=require('../dist/accounting/outbox.processor.service');
const {AccountingEventListener}=require('../dist/accounting/accounting.listener');
async function run(){
  const app=await NestFactory.createApplicationContext(AppModule,{abortOnError:false,logger:false});
  try {
    const db=app.get(PrismaService);
    const modules=app.get(require('@nestjs/core').ModulesContainer);
    assert.equal([...modules.values()].filter(m=>m.providers.has(PrismaService)).length,1);
    assert.equal(app.get(ExpensesService).prisma,db);
    assert.equal(app.get(OutboxProcessorService).prisma,db);
    assert.equal(typeof db.postCommittedEvent,'function');
    const companyId=(await db.company.create({data:{name:'Runtime '+randomUUID()}})).id;
    const branchId=(await db.branch.create({data:{companyId,name:'Test',code:'TEST'}})).id;
    const user=await db.user.create({data:{companyId,branchId,username:randomUUID(),role:'BRANCH_MANAGER',name:'test',passwordHash:'disabled'}});
    const create=(code,type)=>db.account.create({data:{companyId,branchId,code,type,name:code}});
    const cash=await create('1101','ASSET');
    const expense=await create('5201','EXPENSE');
    const revenue=await create('4201','REVENUE');
    await create('4101','REVENUE');
    const shift=await db.shift.create({data:{companyId,branchId,userId:user.id,shiftNumber:1,openingBalance:1000,expectedCash:1000}});
    const base={companyId,branchId,shiftId:shift.id};
    const balance=async account=>Number((await db.account.findUniqueOrThrow({where:{id:account.id}})).balance);
    const check=async (delta,entries)=>{
      assert.equal(await balance(cash),delta);
      assert.equal(Number((await db.shift.findUniqueOrThrow({where:{id:shift.id}})).expectedCash),1000+delta);
      const journals=await db.journalEntry.findMany({where:{companyId},include:{lines:true}});
      assert.equal(journals.length,entries);
      for(const j of journals)assert.equal(j.lines.reduce((sum,l)=>sum+Number(l.debit)-Number(l.credit),0),0);
    };
    await app.get(ExpensesService).createExpense({...base,accountId:expense.id,amount:30,paidFrom:'CASH',expenseType:'lab'},user);
    await check(-30,1);
    const api=app.get(ReceiptsService);
    const rec=await api.createReceipt({...base,accountId:revenue.id,amount:80,receivedTo:'CASH',receiptType:'lab'},user);
    await check(50,2);
    await api.cancelReceipt(rec.id,user);
    await check(-30,3);
    assert.equal(await balance(revenue),0);
    assert.equal(await balance(expense),30);
    const payload={companyId,branchId,saleId:randomUUID(),invoiceNumber:randomUUID(),cashierId:user.id,grandTotal:120,payments:[{method:'CASH',amount:120}]};
    const listener=app.get(AccountingEventListener);
    await Promise.all([listener.handleSaleCompleted(payload),listener.handleSaleCompleted(payload)]);
    assert.equal(await balance(cash),90);
    assert.equal(await db.journalEntry.count({where:{companyId,source:'SALE'}}),1);
    const queue=db.accountingOutbox;
    const invalid=await queue.create({data:{eventType:'LAB_INVALID',payload:{}}});
    const worker=app.get(OutboxProcessorService);
    for(let n=0;n<4;n++) await worker.processOutbox();
    const failed=await queue.findUniqueOrThrow({where:{id:invalid.id}});
    assert.equal(failed.status,'FAILED');
    assert.equal(failed.retryCount,3);
    assert.equal(await balance(cash),90);
    console.log('PASS Nest wiring, expense, receipt, cancellation, concurrent sale posting and bounded failure');
  } finally {await app.close()}
}
run().catch(e=>{console.error(e.stack);process.exitCode=1});
