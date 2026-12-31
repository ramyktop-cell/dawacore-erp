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
    import {matchesLabel} from './src/pages/OpticalSelection';
    window.labels=[
      matchesLabel('Lens SPH -1.00',{sph:-1}),
      matchesLabel('Lens SPH -1.00',{sph:1}),
      matchesLabel('Lens SPH -1.00',{sph:-1,cyl:-0.5,axis:90}),
      matchesLabel('Lens SPH -1.00 CYL -0.50 AXIS 90',{sph:-1,cyl:-0.5,axis:90})
    ];
    const units=['Frame','Lens'].map((id,i)=>({id,price:i?'27500':'45000',available:i?2:1,medicine:{id,tradeName:i?"Lens SPH -1.00":id,category:id,code:id}}));
    const orders=[];
    axios.get=async (url,opts)=>({data:url.endsWith('/catalog')?units.filter(u=>u.id.toLowerCase()===opts.params.kind):{orders,config:{internal:true,external:true}}});
    axios.post=async (url,body)=>{
      window.payload=body;
      const data={...body,id:'1',orderNumber:'OPT-123',companyName:'Lab',branchName:'Branch',customerName:'Demo',
        currency:'SDG',createdAt:new Date().toISOString(),total:body.quotedTotal,items:['frame','right','left'].map((slot,i)=>({slot,...(i?{lens:body.rightLens}:{fittingFee:body.fittingFee}),price:units[i?1:0].price,name:body[slot],code:body[slot]}))};
      orders.push(data);return {data};
    };
    createRoot(document.getElementById('app')).render(<QueryClientProvider client={new QueryClient()}><OpticalOrders scope="lab" customerId="c" active={true} rx={{rightEye:{sph:-1},leftEye:{sph:-1},id:'rx123456',examinedOn:'2026-01-01'}}/></QueryClientProvider>);
  `}});
  const browser=await launch({executablePath:process.env.CHROME_PATH,headless:true});
  try{
    const page=await browser.newPage();
    page.setDefaultTimeout(7000);
    await page.setRequestInterception(true);
    page.on('request',r=>r.abort());
    await page.setContent('<main id="app" dir="rtl" class="max-w-5xl mx-auto p-5"></main>');
    const assets=path.resolve(__dirname,'../frontend/dist/assets');
    const fs=require('node:fs');
    if(fs.existsSync(assets)){
      for(const file of fs.readdirSync(assets).filter(f=>f.endsWith('.css')))
        await page.addStyleTag({path:path.join(assets,file)});
    }
    await page.evaluate(()=>{window.confirm=()=>true;window.print=()=>window.printed=true;});
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    await page.waitForSelector('button');
    await page.click('button');
    await page.waitForSelector('option[value="Frame"]');
    assert.deepEqual(await page.evaluate(()=>window.labels),[true,false,false,true]);
    assert.equal((await page.$$('input[type=search]')).length,3);
    await page.waitForSelector('select[name=left] option[value="Lens"]');
    assert.equal((await page.$$('select[name=frame] option[value="Lens"]')).length,0);
    assert.ok(await page.evaluate(()=>document.body.textContent.includes('مطابقة أولية')));
    for(const [name,value] of Object.entries({frame:'Frame',right:'Lens',left:'Lens',lab:'EXTERNAL'}))
      await page.select('select[name='+name+']',value);
    for(const slot of ['right','left']){
      for(const [field,value] of Object.entries({Type:'Single',Index:'1.60',Coating:'AR',Color:'Clear'}))
        await page.type('input[name='+slot+field+']',value);
    }
    await page.click('input[name=confirmed]');
    await page.focus('input[name=fee]');
    await page.keyboard.press('End');
    await page.keyboard.press('Backspace');
    await page.keyboard.type('3000');
    await page.$eval('input[type=date]',el=>el.value='2026-03-02');
    await page.focus('input[name=deposit]');
    await page.keyboard.press('End');
    await page.keyboard.press('Backspace');
    await page.keyboard.type('40000');
    if(fs.existsSync(assets)){
      for(const width of [390,1366]){
        await page.setViewport({width,height:900});
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'horizontal overflow '+width);
        if(process.env.OPTICAL_UI_CAPTURE && width===1366)
          await page.screenshot({path:process.env.OPTICAL_UI_CAPTURE,fullPage:true});
      }
    }
    await page.click('button[type=submit]');
    await page.waitForSelector('#optical-order-print');
    assert.equal(await page.evaluate(()=>window.payload.prescriptionId),'rx123456');
    await page.evaluate(()=>Array.from(document.querySelectorAll('button')).find(b=>b.innerText.includes('طباعة')).click());
    assert.ok(await page.evaluate(()=>window.printed));
    await page.emulateMediaType('print');
    const text=await page.evaluate(()=>document.body.innerText);
    for(const value of ['OPT-123','103,000.00','40,000.00','63,000.00','Single','3,000.00','rx123456','خارجي','لا يوجد ضمان'])assert.ok(text.includes(value),value);
    assert.ok(!text.includes('طباعة إيصال'));
    const pdf=await page.pdf({format:'A4'});
    assert.ok(pdf.length>1000);
    console.log('PASS Chrome order form, amounts, prescription and print-only PDF');
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e.message);process.exitCode=1});
