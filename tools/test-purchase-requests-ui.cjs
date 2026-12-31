const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const esbuild=require('../frontend/node_modules/esbuild');
const {launch}=require('puppeteer');
async function test(){
  const frontend=path.resolve(__dirname,'../frontend');
  const bundle=await esbuild.build({bundle:true,write:false,platform:'browser',stdin:{
    loader:'tsx',resolveDir:frontend,contents:`
    import React from 'react';
    import {createRoot} from 'react-dom/client';
    import {QueryClientProvider,QueryClient} from '@tanstack/react-query';
    import {PurchaseRequestsPage} from './src/pages/PurchaseRequestsPage';
    import {useAuthStore} from './src/stores/auth.store';
    import axios from 'axios';
    const records=[];
    const user={companyId:'a',branchId:'b',id:'u',role:'INVENTORY'};
    useAuthStore.setState({user});
    window.manager=()=>useAuthStore.setState({user:{...user,id:'m',role:'BRANCH_MANAGER'}});
    axios.get=async url=>({data:url.endsWith('/catalog')?
      [{id:'unit',label:'Piece',multiplier:1,medicine:{tradeName:'Frame',code:'F01',isWeighed:false}}]:
      {requests:records.slice(),branches:[{id:'b',name:'Main'}],canReview:useAuthStore.getState().user.id==='m',count:records.length}});
    axios.post=async(url,data)=>{
      if(url.endsWith('/decision')){
        records[0]={...records[0],status:data.status,reviewerName:'Manager',reviewedAt:new Date().toISOString(),decisionNote:data.note};
        window.decision=data;
      }else{
        window.payload=data;
        records.push({...data,id:'pr1',number:'PR-MAIN-00001',createdBy:'u',createdAt:new Date().toISOString(),
          status:'PENDING',branchName:'Main',requesterName:'Inventory',items:[{...data.items[0],label:'Piece',name:'Frame',code:'F01'}]});
      }
      return {data:records[0]};
    };
    createRoot(document.querySelector('#app')).render(<QueryClientProvider client={new QueryClient()}>
      <PurchaseRequestsPage/>
    </QueryClientProvider>);
  `}});
  const browser=await launch({executablePath:process.env.CHROME_PATH,headless:true});
  try{
    const page=await browser.newPage();
    page.setDefaultTimeout(15000);
    await page.setRequestInterception(true);
    page.on('request',r=>r.abort());
    await page.setContent('<div id="app"></div>');
    const dir=path.join(frontend,'dist/assets');
    for(const f of fs.readdirSync(dir).filter(n=>n.endsWith('.css')))await page.addStyleTag({path:path.join(dir,f)});
    await page.evaluate(()=>window.confirm=()=>true);
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    await page.waitForSelector('button:enabled');
    await page.click('button');
    await page.type('input[type=search]','Frame');
    await page.waitForSelector('form button.w-full');
    await page.click('form button.w-full');
    await page.focus('input[type=number]');
    await page.keyboard.press('End');
    await page.keyboard.press('Backspace');
    await page.keyboard.type('12');
    await page.type('textarea','Branch restock');
    for(const width of [390,1366]){
      await page.setViewport({width,height:820});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
    }
    await page.click('button[type=submit]');
    await page.waitForSelector('summary');
    assert.equal(await page.evaluate(()=>window.payload.items[0].quantity),12);
    await page.click('summary');
    assert.equal((await page.$$('details button')).length,0);
    await page.evaluate(()=>window.manager());
    await page.waitForSelector('details textarea');
    await page.click('summary');
    await page.click('details button:last-child');
    await page.waitForSelector('[role=alert]');
    await page.type('details textarea','Received');
    await page.click('details button:last-child');
    await page.waitForFunction(()=>window.decision?.status==='REJECTED');
    console.log('PASS Chrome: mobile, search, quantity, send, requester view, manager rejection reason');
  }finally{await browser.close();}
}
test().catch(e=>{console.error(e);process.exitCode=1;});
