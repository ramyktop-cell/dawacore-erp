// Only run against the disposable optical lab after compiling the server.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { ValidationPipe } = require('@nestjs/common');
const { OpticalController, PrescriptionDto } = require('../dist/customers/optical.controller');
const { GlobalAuditInterceptor } = require('../dist/common/interceptors/global-audit.interceptor');
const { of } = require('rxjs');
const url = process.env.DATABASE_URL;
assert.equal(url,'postgresql://optical_lab@127.0.0.1:59643/optical_test');
const db = new PrismaClient({datasourceUrl:url});
const api = new OpticalController(db);
const pipe = new ValidationPipe({whitelist:true, transform:true, forbidNonWhitelisted:true});
const validate = body => pipe.transform(body,{ type:'body', metatype:PrescriptionDto });
async function run() {
  const prefix = randomUUID();
  async function fixture(type) {
    const company = await db.company.create({data:{name:prefix,settings:{create:{key:'businessType',value:type}}}});
    const companyId = company.id;
    const branch = await db.branch.create({data:{companyId,code:'LAB',name:'Lab'}});
    const user = { id:randomUUID(),companyId,branchId:branch.id,role:'BRANCH_MANAGER' };
    const customer = await db.customer.create({data:{name:'Lab',phone:'000000',companyId,branchId:branch.id}});
    return {user,id:customer.id};
  }
  const {user,id} = await fixture('OPTICAL');
  const other = await fixture('OPTICAL');
  const body = {examinedOn:'2026-01-01',source:'EXTERNAL',examiner:'Test',
    rightEye:{sph:-1.25,cyl:-0.5,axis:90,pd:31.5},leftEye:{sph:0,add:1.5},notes:prefix};
  for(const change of [{examinedOn:'2026-02-30'},{leftEye:{}},{rightEye:{sph:1,axis:181}},{rightEye:{sph:1,pd:0}},{companyId:other.user.companyId},{leftEye:{sph:0,extra:1}}]) {
    await assert.rejects(validate({...body,...change}), e=>e.getStatus()===400);
  }
  const data = await validate(body);
  assert.throws(()=>api.create(id,user,{...data,leftEye:{sph:0,cyl:1}}),e=>e.getStatus()===400);
  for (const actor of [other.user,{...user,branchId:randomUUID()},{...user,role:'CASHIER'},{...user,role:'ACCOUNTANT'}]) {
    await assert.rejects(api.history(id,actor),e=>[403,404].includes(e.getStatus()));
    await assert.rejects(api.create(id,actor,data),e=>[403,404].includes(e.getStatus()));
  }
  for(const type of ['PHARMACY','TRADING','CLOTHING','SUPERMARKET']){
    const x = await fixture(type);
    await assert.rejects(api.create(x.id,x.user,data),e=>e.getStatus()===403);
    await assert.rejects(api.history(x.id,x.user),e=>e.getStatus()===403);
  }
  const first = await api.create(id,user,data);
  const second = await api.create(id,user,await validate({...body,examinedOn:'2026-02-01',leftEye:{sph:1.25}}));
  const history = await api.history(id,user);
  assert.deepEqual(history.map(r=>r.id),[second.id,first.id]);
  assert.deepEqual(history[1].rightEye,body.rightEye);
  assert.deepEqual(history[1].leftEye,body.leftEye);
  assert.equal(history[0].leftEye.sph,1.25);
  assert.equal(history[0].examinedOn.toISOString().slice(0,10),'2026-02-01');
  await assert.rejects(db.customer.delete({where:{id}}),e=>e.code==='P2003');
  const logs = await db.auditLog.findMany({where:{companyId:user.companyId}});
  assert.equal(logs.length,3);
  assert.ok(logs.every(l=>!l.changes));
  const audit = new GlobalAuditInterceptor(db);
  audit.recordAuditEntry = () => {throw Error('Body logging forbidden')};
  audit.intercept({getClass:()=>OpticalController,switchToHttp:()=>({getRequest:()=>({method:'POST',body,user})})},{handle:()=>of(first)}).subscribe();
  console.log('PASS validation, scope, previous activities, history, decimal values, delete protection, audit');
}
run().catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>db.$disconnect());
