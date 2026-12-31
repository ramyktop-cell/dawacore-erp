// One-time conversion for the Render preview prior to tenant-local products.
// All statements run under the caller's transaction and exclusive writer locks.
const {createHash} = require('node:crypto');
const endpointDigest='b8f07fdae6a55f7589fa8ed5e3c344f1855419c045aa45d124ccd1fcfb8d634d';

async function separateCatalog(tx) {
  const target=new URL(process.env.DATABASE_URL);
  if (target.hostname!=='127.0.0.1' || target.port!=='59643' || !/^\/opt_release_\d+$/.test(target.pathname)) {
    const endpoint=target.hostname.split('.')[0].replace(/-pooler$/,'');
    if (process.env.RENDER_EXTERNAL_HOSTNAME!=='dawacore-erp.onrender.com' ||
        !target.hostname.endsWith('.neon.tech') || target.pathname!=='/neondb' ||
        createHash('sha256').update(endpoint).digest('hex')!==endpointDigest) {
      throw Error('Production snapshot target mismatch');
    }
  }
  const exec=sql=>tx.$executeRawUnsafe(sql);
  const check=async(sql,reason)=>{
    const [row]=await tx.$queryRawUnsafe('SELECT EXISTS ('+sql+') AS failed');
    if(row.failed) { console.error('Catalog integrity check:',reason); throw Error(reason); }
  };
  const unchanged=['Company','Branch','Customer','Supplier','SalesInvoice','PurchaseOrder',
    'Account','JournalEntry','JournalLine','InventoryTransaction','Shift','CashMovement'];
  const refs=['Batch','SaleInvoiceItem','PurchaseItem'];
  const tables=[...unchanged,...refs,'Medicine','MedicineUnit'];
  await exec('LOCK TABLE '+tables.map(t=>'"'+t+'"').join(',')+' IN SHARE ROW EXCLUSIVE MODE');
  await exec(`CREATE TEMP TABLE item_evidence ON COMMIT DROP AS
    SELECT b."medicineId" old_id,r."companyId" owner FROM "Batch" b JOIN "Branch" r ON b."branchId"=r.id
    UNION SELECT i."medicineId",p."companyId" FROM "PurchaseItem" i JOIN "PurchaseOrder" p ON p.id=i."purchaseOrderId"
    UNION SELECT i."medicineId",s."companyId" FROM "SaleInvoiceItem" i JOIN "SalesInvoice" s ON s.id=i."invoiceId"`);
  const [counts]=await tx.$queryRaw`SELECT count(*) FILTER (WHERE n=0)::int AS unknown,
    count(*) FILTER (WHERE n>1)::int AS shared FROM (
      SELECT m.id,count(e.owner) n FROM "Medicine" m LEFT JOIN item_evidence e ON e.old_id=m.id GROUP BY m.id
    ) x`;
  if(counts.unknown!==1 || counts.shared!==5) throw Error('Evidence changed since snapshot');
  await check(`SELECT FROM "SaleInvoiceItem" i JOIN "SalesInvoice" s ON s.id=i."invoiceId"
    JOIN "Batch" b ON b.id=i."batchId" JOIN "Branch" r ON r.id=b."branchId"
    WHERE s."companyId"<>r."companyId" OR i."medicineId"<>b."medicineId"`,'invoice batch mismatch');
  await check(`SELECT FROM "PurchaseOrder" p JOIN "Branch" r ON p."branchId"=r.id WHERE p."companyId"<>r."companyId"
    UNION ALL SELECT FROM "SalesInvoice" s JOIN "Branch" r ON s."branchId"=r.id WHERE s."companyId"<>r."companyId"`,'branch mismatch');
  await check(`SELECT FROM pg_constraint WHERE contype='f' AND
    ((confrelid='"Medicine"'::regclass AND conrelid NOT IN ('"MedicineUnit"'::regclass,'"Batch"'::regclass,
     '"PurchaseItem"'::regclass,'"SaleInvoiceItem"'::regclass)) OR confrelid='"MedicineUnit"'::regclass)`,'unexpected foreign key');

  // Temporary copies never leave the session. Verify full rows, not just sums.
  for(const table of tables) await exec('CREATE TEMP TABLE "before_'+table+'" ON COMMIT DROP AS TABLE public."'+table+'"');
  const compare=async(a,b,label)=>check('((' +a+ ') EXCEPT ALL (' +b+ ')) UNION ALL ((' +b+ ') EXCEPT ALL (' +a+ '))',label);
  await exec('CREATE SCHEMA optical_review');
  await exec('REVOKE ALL ON SCHEMA optical_review FROM PUBLIC');
  await exec(`CREATE TABLE optical_review.item_map AS
    SELECT old_id,owner,CASE WHEN row_number() OVER(PARTITION BY old_id ORDER BY owner)=1
      THEN old_id ELSE gen_random_uuid()::text END AS new_id FROM item_evidence`);
  await exec('ALTER TABLE optical_review.item_map ADD PRIMARY KEY (old_id,owner), ADD UNIQUE(new_id)');
  // Move only completely unreferenced items and their units to the review archive.
  await exec(`CREATE TABLE optical_review.pending AS SELECT m.* FROM "Medicine" m
    WHERE NOT EXISTS(SELECT FROM item_evidence e WHERE e.old_id=m.id)`);
  await exec(`CREATE TABLE optical_review.pending_units AS SELECT u.* FROM "MedicineUnit" u
    JOIN optical_review.pending p ON p.id=u."medicineId"`);
  await exec('REVOKE ALL ON ALL TABLES IN SCHEMA optical_review FROM PUBLIC');
  await exec('DELETE FROM "MedicineUnit" WHERE id IN (SELECT id FROM optical_review.pending_units)');
  await exec('DELETE FROM "Medicine" WHERE id IN (SELECT id FROM optical_review.pending)');
  await exec('ALTER TABLE "Medicine" ADD COLUMN "companyId" TEXT');
  await exec('UPDATE "Medicine" m SET "companyId"=k.owner FROM optical_review.item_map k WHERE m.id=k.new_id');
  await exec('ALTER TABLE "Medicine" ALTER COLUMN "companyId" SET NOT NULL, ADD CONSTRAINT "Medicine_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"(id) ON DELETE RESTRICT ON UPDATE CASCADE');
  for(const col of ['barcode','code','scalePlu']){
    await exec('CREATE UNIQUE INDEX "Medicine_companyId_'+col+'_key" ON "Medicine" ("companyId","'+col+'")');
    await exec('DROP INDEX IF EXISTS "Medicine_'+col+'_key"');
  }
  await exec('CREATE INDEX "Medicine_companyId_idx" ON "Medicine" ("companyId")');
  await exec('CREATE INDEX IF NOT EXISTS "MedicineUnit_barcode_idx" ON "MedicineUnit"(barcode)');
  await exec('DROP INDEX IF EXISTS "MedicineUnit_barcode_key"');
  await exec(`INSERT INTO "Medicine" SELECT (jsonb_populate_record(NULL::"Medicine",
    to_jsonb(m)||jsonb_build_object('id',k.new_id,'companyId',k.owner))).*
    FROM "before_Medicine" m JOIN optical_review.item_map k ON k.old_id=m.id WHERE k.new_id<>k.old_id`);
  await exec(`INSERT INTO "MedicineUnit" SELECT (jsonb_populate_record(NULL::"MedicineUnit",
    to_jsonb(u)||jsonb_build_object('id',gen_random_uuid()::text,'medicineId',k.new_id))).*
    FROM "before_MedicineUnit" u JOIN optical_review.item_map k ON k.old_id=u."medicineId" WHERE k.new_id<>k.old_id`);
  for(const [table,parent,fk] of [['Batch','Branch','branchId'],['PurchaseItem','PurchaseOrder','purchaseOrderId'],['SaleInvoiceItem','SalesInvoice','invoiceId']]){
    await exec(`UPDATE "${table}" i SET "medicineId"=k.new_id FROM "${parent}" p, optical_review.item_map k
      WHERE p.id=i."${fk}" AND p."companyId"=k.owner AND i."medicineId"=k.old_id AND k.old_id<>k.new_id`);
    await compare(`SELECT to_jsonb(i) FROM "before_${table}" i`,
      `SELECT (to_jsonb(i)||jsonb_build_object('medicineId',k.old_id)) FROM "${table}" i
       JOIN "${parent}" p ON p.id=i."${fk}" JOIN optical_review.item_map k ON k.new_id=i."medicineId" AND k.owner=p."companyId"`,table);
  }
  for(const t of unchanged) await compare('SELECT to_jsonb(r) FROM "before_'+t+'" r','SELECT to_jsonb(r) FROM "'+t+'" r',t);
  await compare(`SELECT to_jsonb(m) FROM "before_Medicine" m`,
    `SELECT to_jsonb(m)-'companyId' FROM "Medicine" m JOIN optical_review.item_map k ON k.old_id=m.id AND k.new_id=m.id
      UNION ALL SELECT to_jsonb(p) FROM optical_review.pending p`,'original items');
  await compare(`SELECT to_jsonb(u) FROM "before_MedicineUnit" u`,
    `SELECT to_jsonb(u) FROM "MedicineUnit" u JOIN optical_review.item_map k ON k.old_id=u."medicineId" AND k.new_id=k.old_id
      UNION ALL SELECT to_jsonb(p) FROM optical_review.pending_units p`,'original units');
  await compare(`SELECT to_jsonb(m)||jsonb_build_object('id',k.new_id,'companyId',k.owner)
      FROM "before_Medicine" m JOIN optical_review.item_map k ON m.id=k.old_id`,
    'SELECT to_jsonb(m) FROM "Medicine" m','company items');
  await compare(`SELECT (to_jsonb(u)-'id')||jsonb_build_object('medicineId',k.new_id)
      FROM "before_MedicineUnit" u JOIN optical_review.item_map k ON k.old_id=u."medicineId"`,
    `SELECT to_jsonb(u)-'id' FROM "MedicineUnit" u`,'company units');
  console.log('Catalog reconciled: 5 shared, 1 archived. All stock, invoice, customer and ledger comparisons passed.');
}
module.exports={separateCatalog};
