// Additive rollout for the existing MadarCore Render service only.
// No schema push, seed, historical migration replay or customer data updates.
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const releases = [
  [
    "20261219000000_optical_prescriptions",
    "5fdee14511cf9373fe3e6ab7c13744edbe634da151efe64c559b0a017ca6213c"
  ],
  [
    "20261220000000_optical_orders",
    "eba5b8a7222fada6c62fbe5fe3dbde3f22889d8da9c4e7256b4cb8efaf745c6e"
  ],
  [
    "20261221000000_optical_delivery",
    "e39d1604b9861e65e338f2df9e736c88853814d8658b31b24071cb53ba72cc38"
  ],
  [
    "20261222000000_optical_aftercare",
    "15f1af5c999d885b4962a11ed15b126a9457dd6c7ffc8f278ad1cc8f2bbe64a3"
  ]
];
const digest = sql => createHash('sha256').update(sql).digest('hex');

// Run the same conversion twice under one transaction. Discard rehearsal changes.
async function ensureCatalog(tx) {
  const [schema]=await tx.$queryRaw`SELECT EXISTS(SELECT FROM information_schema.columns
    WHERE table_schema='public' AND table_name='Medicine' AND column_name='companyId') AS owned`;
  if(schema.owned) return;
  const {separateCatalog}=require('./optical-catalog.cjs');
  await tx.$executeRawUnsafe('SAVEPOINT optical_rehearsal');
  await separateCatalog(tx);
  await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT optical_rehearsal');
  await separateCatalog(tx);
}

async function migrateOptical(db) {
  let stage='lock';
  await db.$transaction(async tx => {
    await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '3s'");
    await tx.$executeRawUnsafe("SET LOCAL statement_timeout = '15s'");
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(427831, 20261222)`;
    stage='schema';
    const [state] = await tx.$queryRaw`
      SELECT current_schema() AS schema,
        to_regclass('public._prisma_migrations') IS NOT NULL AS history,
        (SELECT count(*)::int FROM information_schema.tables WHERE table_schema='public'
          AND table_name IN ('OpticalPrescription','OpticalOrder','OpticalHold','OpticalServiceTicket')) AS tables,
        EXISTS (SELECT FROM information_schema.columns WHERE table_schema='public'
          AND table_name='Batch' AND column_name='opticalReserved') AS stock`;
    if (state.schema !== 'public') throw Error('Unexpected schema');
    stage='catalog';
    if (state.tables === 0 && !state.stock) await ensureCatalog(tx);
    stage='catalog checks';
    await tx.$queryRaw`SELECT a."companyId", p."companyId", p."scalePlu", p."isWeighed"
      FROM "AuditLog" a, "Medicine" p LIMIT 0`;
    if (state.tables === 0 && !state.stock) {
      stage='core checks';
      await tx.$queryRaw`SELECT c."companyId", c."branchId", b."quantityInBase", b."medicineId",
        j."companyId", s."companyId", m."shiftId", u."companyId"
        FROM "Customer" c, "Batch" b, "JournalEntry" j, "SalesInvoice" s, "CashMovement" m, "User" u LIMIT 0`;
      if (state.history) {
        const conflicts = await tx.$queryRaw`SELECT 1 AS conflict FROM "_prisma_migrations"
          WHERE rolled_back_at IS NULL AND (finished_at IS NULL OR migration_name LIKE '%optical%') LIMIT 1`;
        if (conflicts.length) throw Error('Conflicting migration history');
      }
      for (const [name, hash] of releases) {
        stage=name;
        const sql = readFileSync(join(__dirname,'..','prisma','migrations',name,'migration.sql'),'utf8').replace(/\r\n/g,'\n');
        if (digest(sql) !== hash) throw Error('Unexpected migration checksum');
        for (const part of sql.replace(/^--.*$/gm,'').split(';')) {
          const statement = part.trim();
          if (!statement) continue;
          if (!/^(CREATE (TABLE|(?:UNIQUE )?INDEX) "Optical|ALTER TABLE "(?:Batch|Optical\w+)" ADD )/.test(statement))
            throw Error('Unexpected DDL');
          await tx.$executeRawUnsafe(statement);
        }
        if (state.history) await tx.$executeRaw`INSERT INTO "_prisma_migrations"
          (id,checksum,migration_name,started_at,finished_at,applied_steps_count)
          VALUES (${randomUUID()},${hash},${name},now(),clock_timestamp(),1)`;
      }
    }
    stage='final checks';
    // Partial installations fail closed. Read no business records.
    await tx.$queryRaw`SELECT p."rightEye", o."grossProfit", o."settlementId", h."batchId",
      t."journalId", t."movementId", t."grossProfit", b."opticalReserved"
      FROM "OpticalPrescription" p, "OpticalOrder" o, "OpticalHold" h, "OpticalServiceTicket" t, "Batch" b LIMIT 0`;
    const [check] = await tx.$queryRaw`SELECT EXISTS (SELECT FROM pg_constraint
      WHERE conrelid='public."Batch"'::regclass AND conname='Batch_optical_reserved_available' AND convalidated) AS ok`;
    if (!check.ok) throw Error('Missing stock safeguard');
  }, { timeout: 45000 }).catch(err=>{
    const code=String(err?.meta?.code || '');
    console.error('Optical rollout stage:',stage,'SQLSTATE:',/^[A-Z0-9]{5}$/.test(code)?code:'n/a');
    throw err;
  });
}
module.exports = { migrateOptical };
