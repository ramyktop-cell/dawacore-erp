const assert=require('node:assert/strict');
const path=require('node:path');
const {launch}=require('puppeteer');
const esbuild=require('../frontend/node_modules/esbuild');
async function test(){
  const bundle=await esbuild.build({bundle:true,write:false,platform:'browser',stdin:{loader:'tsx',resolveDir:path.resolve(__dirname,'../frontend'),contents:`
    import React from 'react';
    import {createRoot} from 'react-dom/client';
    import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
    import {Workshop} from './src/pages/OpticalWorkshop';
    import axios from 'axios';
    let order={id:'a',customerId:'b',orderNumber:'OPT-42',customerName:'Demo',dueOn:'2027-01-04',
      currency:'SDG',total:'100000',deposit:'40000',lab:'EXTERNAL',items:[{slot:'frame',name:'Frame',code:'A'}],status:'NEW'};
    window.actions=[];
    let tickets=[];
    axios.get=async url=>url.endsWith("/services")?{data:{tickets,total:tickets.length}}:url.endsWith("/profits")?{data:[{currency:"SDG",kind:"REPAIR",lab:"EXTERNAL",technician:"Test",_count:1,_sum:{charge:"1200",stockCost:"0",labCost:"300",grossProfit:"900"}}]}:({data:{orders:[order],total:1,counts:[{status:order.status,_count:1}]}});
    axios.post=async(url,dto)=>{
      window.actions.push(dto);
      if(url.includes('/services')){
        tickets=[dto.kind?{...dto,id:'test',order,status:'RECEIVED',createdAt:'2027-01-01',currency:'SDG'}:
          {...tickets[0],status:{START:'IN_PROGRESS',READY:'READY',CLOSE:'CLOSED'}[dto.action]}];
        return {data:tickets[0]};
      }
      const status={RESERVE:'RESERVED',SEND:'LAB',RECEIVE:'INSPECTION',APPROVE:'READY',DELIVER:'DELIVERED'}[dto.action];
      order={...order,status,...(status==='DELIVERED'?{deliveredAt:'2027-01-04',stockCost:'55000',grossProfit:'40000',collected:'60000',invoice:{invoiceNumber:'INV-42'}}:{})};
      return {data:order};
    };
    createRoot(document.getElementById('app')).render(<QueryClientProvider client={new QueryClient()}><Workshop scope="lab" internal external/></QueryClientProvider>);
  `}});
  const browser=await launch({executablePath:process.env.CHROME_PATH,headless:true});
  try{
    const page=await browser.newPage();
    page.setDefaultTimeout(10000);
    await page.setRequestInterception(true);
    page.on('request',r=>r.abort());
    await page.setContent('<main id="app"></main>');
    await page.evaluate(()=>window.confirm=()=>true);
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    await page.waitForSelector('article button');
    await page.click('article button');
    for(const [action,input,text] of [['RESERVE'],['SEND','technician','Lab'],['RECEIVE','amount','5000'],['APPROVE','inspection','OK'],['DELIVER','amount','60000']]){
      const selector='button[value='+action+']';
      await page.waitForSelector(selector);
      if(input)await page.type('[name='+input+']',text);
      await page.click(selector);
    }
    await page.waitForFunction(()=>document.body.innerText.includes('INV-42'));
    const actions=await page.evaluate(()=>window.actions);
    assert.deepEqual(actions.map(a=>a.action),['RESERVE','SEND','RECEIVE','APPROVE','DELIVER']);
    assert.equal(actions[4].amount,60000);
    assert.ok((await page.evaluate(()=>document.body.innerText)).includes('40,000.00'));
    async function click(text){
      await page.waitForFunction(text=>[...document.querySelectorAll('button')].some(b=>b.innerText===text),{},text);
      await page.evaluate(text=>[...document.querySelectorAll('button')].find(b=>b.innerText===text).click(),text);
    }
    await click('طلب إصلاح أو استبدال');
    await page.waitForSelector('[name=charge]');
    await page.type('[name=technician]','Test');
    await page.type('[name=reason]','fix');
    await page.type('[name=charge]','1200');
    await click('تسجيل طلب الخدمة');
    await click('بدء العمل');
    await page.waitForSelector('[name=amount]');
    await page.type('[name=amount]','300');
    await click('تأكيد الجاهزية');
    await page.waitForSelector('[name=amount][min="1200"]');
    await page.type('[name=amount]','1200');
    await click('تحصيل وتسليم');
    await page.waitForFunction(()=>window.actions.length===9);
    assert.deepEqual(await page.evaluate(()=>window.actions.slice(5).map(d=>d.action||d.kind)),['REPAIR','START','READY','CLOSE']);
    await click('أرباح البصريات والمعامل');
    await page.waitForFunction(()=>document.body.innerText.includes('900.00'));
    console.log('PASS Chrome paid repair, settlement and report');
    console.log('PASS Chrome workshop flow, cash confirmation and profit');
  } finally {await browser.close();}
}
test().catch(e=>{console.error(e.message);process.exitCode=1});
