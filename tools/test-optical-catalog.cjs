// Run only against an empty, disposable old-preview schema.
const assert=require('node:assert/strict');
assert.match(process.env.DATABASE_URL||'',/^postgresql:\/\/optical_lab@127\.0\.0\.1:59643\/opt_release_\d+$/);
const db=new(require('@prisma/client').PrismaClient)();
const {migrateOptical}=require('../scripts/render-optical.cjs');
async function run(){
  assert.equal(await db.company.count(),0);
  await db.$executeRawUnsafe('CREATE TABLE "_prisma_migrations" (id text PRIMARY KEY,checksum text,migration_name text,started_at timestamptz,finished_at timestamptz,applied_steps_count integer,rolled_back_at timestamptz)');
  await db.$executeRawUnsafe(`INSERT INTO "Medicine" (id,code,barcode,"tradeName","scientificName",category)
    SELECT 'p'||i,'C'||i,'B'||i,'Name'||i,'Name'||i,'Frame' FROM generate_series(1,7) i`);
  await db.$executeRawUnsafe(`INSERT INTO "MedicineUnit" (id,"medicineId","unitType",multiplier,barcode,price)
    SELECT 'u'||i,'p'||i,'UNIT',1,'U'||i,10 FROM generate_series(1,7) i`);
  const saved=[];
  for(const n of [1,2,3]){
    const companyId=(await db.company.create({data:{name:'Company '+n}})).id;
    const branchId=(await db.branch.create({data:{companyId,name:'Branch',code:'B'+n}})).id;
    const scope={companyId,branchId};
    const customer=await db.customer.create({data:{...scope,name:'Existing',phone:'000'}});
    const userId=(await db.user.create({data:{...scope,username:'u'+n,name:'U',passwordHash:'unused'}})).id;
    const supplierId=(await db.supplier.create({data:{...scope,name:'S',phone:'000'}})).id;
    const shiftId=(await db.shift.create({data:{...scope,userId,shiftNumber:n,expectedCash:100}})).id;
    const invoice=await db.salesInvoice.create({data:{...scope,userId,shiftId,customerId:customer.id,
      invoiceNumber:'S'+n,totalAmount:50,netAmount:50,paidAmount:50}});
    const po=await db.purchaseOrder.create({data:{...scope,supplierId,orderNumber:'P'+n,createdBy:userId}});
    saved.push({customer,invoice,po});
    for(let i=1;i<=(n===1?6:5);i++){
      const medicineId='p'+i, batchNumber='B'+i,expiryDate=new Date('2099-01-01');
      const batch={id:require('node:crypto').randomUUID()};
      await db.$executeRaw`INSERT INTO "Batch" (id,"branchId","medicineId","batchNumber","expiryDate","costPrice","salePrice","quantityInBase",quantity)
        VALUES (${batch.id},${branchId},${medicineId},${batchNumber},${expiryDate},3,10,${n},${n})`;
      if(i===6)continue;
      await db.purchaseItem.create({data:{purchaseOrderId:po.id,medicineId,batchNumber,expiryDate,quantity:n+1,costPrice:3,subtotal:(n+1)*3}});
      await db.saleInvoiceItem.create({data:{invoiceId:invoice.id,batchId:batch.id,medicineId,quantity:1,unitPrice:10,costPrice:3,subtotal:10}});
    }
  }
  await db.$executeRawUnsafe('CREATE TABLE "OpticalOrder_invoiceId_key" (id text)');
  await assert.rejects(migrateOptical(db));
  assert.equal(await db.medicine.count(),7);
  assert.equal(await db.medicineUnit.count(),7);
  assert.equal((await db.$queryRawUnsafe("SELECT to_regnamespace('optical_review') IS NULL AS ok"))[0].ok,true);
  await db.$executeRawUnsafe('DROP TABLE "OpticalOrder_invoiceId_key"');
  await migrateOptical(db); await migrateOptical(db);
  assert.equal(await db.medicine.count(),16);
  assert.equal(await db.medicineUnit.count(),16);
  assert.equal((await db.$queryRawUnsafe('SELECT id FROM optical_review.pending'))[0].id,'p7');
  assert.equal((await db.$queryRawUnsafe('SELECT id FROM optical_review.pending_units'))[0].id,'u7');
  for(const {customer,invoice,po} of saved){
    assert.deepEqual(await db.customer.findUnique({where:{id:customer.id}}),customer);
    assert.deepEqual(await db.salesInvoice.findUnique({where:{id:invoice.id}}),invoice);
    assert.deepEqual(await db.purchaseOrder.findUnique({where:{id:po.id}}),po);
    const lines=await db.saleInvoiceItem.findMany({where:{invoiceId:invoice.id},include:{medicine:true,batch:true}});
    assert.equal(lines.length,5);
    for(const line of lines){
      assert.equal(line.medicine.companyId,invoice.companyId);
      assert.equal(line.batch.medicineId,line.medicineId);
    }
  }
  assert.equal((await db.$queryRawUnsafe('SELECT * FROM "_prisma_migrations"')).length,4);
  console.log('PASS 3 owners, 5 shared, 1 dedicated, 1 pending, 15 sale + 15 purchase lines, rollback and replay');
}
run().catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>db.$disconnect());
