const assert=require('node:assert/strict');
const crypto=require('node:crypto');
assert.equal(process.env.DATABASE_URL,'postgresql://optical_lab@127.0.0.1:59643/optical_test');
process.env.JWT_SECRET=crypto.randomBytes(64).toString('hex');
process.env.NODE_ENV='production';
const { NestFactory }=require('@nestjs/core');
const { AppModule }=require('../dist/app.module');
const { PrismaService }=require('../dist/prisma/prisma.service');
async function run(){
  const app=await NestFactory.create(AppModule,{abortOnError:false,logger:false});
  try{
    // Test double for the Render-only license, never write a local license file.
    const {LicensingService}=require('../dist/licensing/licensing.service');
    app.get(LicensingService).getStatus=()=>({isActivated:true});
    app.setGlobalPrefix('api');
    await app.listen(0,'127.0.0.1');
    const base=(await app.getUrl())+'/api/';
    const db=app.get(PrismaService);
    assert.equal((await fetch(base+'health')).status,200);
    assert.equal((await fetch(base+'optical/services')).status,401);
    const password=crypto.randomBytes(25).toString('hex');
    const passwordHash=await require('bcryptjs').hash(password,10);
    for(const activity of ['OPTICAL','PHARMACY']){
      const c=await db.company.create({data:{name:'Lab '+activity,settings:{create:[
        {key:'businessType',value:activity},{key:'opticalMode',value:'BOTH'}]}}});
      const username=crypto.randomUUID();
      await db.user.create({data:{companyId:c.id,name:'Lab',username,passwordHash,role:'COMPANY_ADMIN'}});
      const response=await fetch(base+'auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username,password})});
      assert.equal(response.status,200,'login '+response.status);
      const {accessToken}=await response.json();
      for(const endpoint of ['settings/optical/config','optical/services','optical/workshop','optical/profits?from=2026-01-01&to=2026-12-31']){
        const res=await fetch(base+endpoint,{headers:{Authorization:'Bearer '+accessToken}});
        assert.equal(res.status,activity==='OPTICAL'?200:403,endpoint+' '+activity+' '+res.status);
      }
    }
    console.log('PASS app boot, health, login, protected optical endpoints + pharmacy isolation');
  }finally{await app.close();}
}
run().then(()=>process.exit(0)).catch(e=>{console.error(e.message);process.exit(1)});
