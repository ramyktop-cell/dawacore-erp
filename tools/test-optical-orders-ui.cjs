// Render only the orders screen with synthetic data, without any connection to the ERP.
const assert = require('node:assert/strict');
const path = require('node:path');
const esbuild = require('../frontend/node_modules/esbuild');
const {launch} = require('puppeteer');
async function run(){
  const bundle=await esbuild.build({bundle:true,write:false,platform:'browser',stdin:{loader:'tsx',resolveDir:path.resolve(__dirname,'../frontend'),contents:`
    import React from 'react';
    import {createRoot} from 'react-dom/client';
    import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
    import {OpticalOrders} from './src/pages/OpticalOrders';
    import axios from 'axios';
    const units=['Frame','Lens'].map((id,i)=>({id,price:i?'27500':'45000',medicine:{tradeName:id,category:id,code:id}}));
    const orders=[];
    axios.get=async url=>({data:url.endsWith('/catalog')?units:{orders,config:{internal:true,external:true}}});
    axios.post=async (url,body)=>{
      window.payload=body;
      const data={...body,id:'1',orderNumber:'OPT-123',companyName:'Lab',branchName:'Branch',customerName:'Demo',
        currency:'SDG',createdAt:new Date().toISOString(),total:body.quotedTotal,items:['frame','right','left'].map((slot,i)=>({slot,price:units[i?1:0].price,name:body[slot],code:body[slot]}))};
      orders.push(data);return {data};
    };
    createRoot(document.getElementById('app')).render(<QueryClientProvider client={new QueryClient()}><OpticalOrders scope="lab" customerId="c" active={true} rx={{id:'rx123456',examinedOn:'2026-01-01'}}/></QueryClientProvider>);
  `}});
  const browser=await launch({executablePath:process.env.CHROME_PATH,headless:true});
  try{
    const page=await browser.newPage();
    page.setDefaultTimeout(7000);
    await page.setRequestInterception(true);
    page.on('request',r=>r.abort());
    await page.setContent('<main id="app"></main>');
    await page.evaluate(()=>{window.confirm=()=>true;window.print=()=>window.printed=true;});
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    await page.waitForSelector('button');
    await page.click('button');
    await page.waitForSelector('option[value="Frame"]');
    for(const [i,select] of (await page.$$('select')).entries())await select.select(['Frame','Lens','Lens','EXTERNAL'][i]);
    await page.$eval('input[type=date]',el=>el.value='2026-03-02');
    await page.focus('input[type=number]');
    await page.keyboard.press('End');
    await page.keyboard.press('Backspace');
    await page.keyboard.type('40000');
    await page.click('form button');
    await page.waitForSelector('#optical-order-print');
    assert.equal(await page.evaluate(()=>window.payload.prescriptionId),'rx123456');
    await page.evaluate(()=>Array.from(document.querySelectorAll('button')).find(b=>b.innerText.includes('طباعة')).click());
    assert.ok(await page.evaluate(()=>window.printed));
    await page.emulateMediaType('print');
    const text=await page.evaluate(()=>document.body.innerText);
    for(const value of ['OPT-123','100,000.00','40,000.00','60,000.00','rx123456','خارجي','لا يوجد ضمان'])assert.ok(text.includes(value),value);
    assert.ok(!text.includes('طباعة إيصال'));
    const pdf=await page.pdf({format:'A4'});
    assert.ok(pdf.length>1000);
    console.log('PASS Chrome order form, amounts, prescription and print-only PDF');
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e.message);process.exitCode=1});
