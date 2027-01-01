// Exercise the built SPA on loopback. Never send credentials to an external server.
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { launch } = require('puppeteer');
const root = path.resolve(__dirname, '../frontend/dist');
const requests = [];
let finishLicense;
let disconnected = false;
const server = http.createServer((req,res) => {
  if (disconnected) return req.socket.destroy();
  requests.push(req.url);
  if (req.url.startsWith('/api/')) {
    res.setHeader('Content-Type','application/json');
    if (req.url === '/api/licensing/status') {
      finishLicense = () => res.end(JSON.stringify({isActivated:true,hwid:'lab'}));
      return;
    }
    if (req.url === '/api/auth/login') res.statusCode = 401;
    return res.end('{}');
  }
  if (req.url === '/login' || req.url === '/index.html') {
    res.setHeader('Content-Type','text/html');
    return res.end(fs.readFileSync(path.join(root,'index.html')));
  }
  if (/^\/assets\/[\w.-]+\.(js|css)$/.test(req.url) || req.url==='/pos-offline-sw.js') {
    res.setHeader('Content-Type',req.url.endsWith('.js')?'application/javascript':'text/css');
    return res.end(fs.readFileSync(path.join(root,req.url)));
  }
  res.writeHead(404).end();
});
async function run(){
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
  const origin='http://127.0.0.1:'+server.address().port;
  const browser=await launch({headless:true,executablePath:process.env.CHROME_PATH});
  try {
    const page=await browser.newPage();
    await page.setRequestInterception(true);
    page.on('request',r=>r.url().startsWith(origin+'/') ? r.continue() : r.abort());
    await page.goto(origin+'/login',{waitUntil:'domcontentloaded'});
    await page.waitForSelector('form input[type=text]');
    await page.type('form input[type=text]','localtest');
    await page.type('form input[type=password]','lab-only');
    await page.keyboard.press('Enter');
    assert.equal(await page.$eval('form button[type=submit]',b=>b.disabled),true);
    assert.equal(requests.includes('/api/auth/login'),false);
    assert.equal(requests.filter(p=>p==='/api/licensing/status').length,1);
    assert.equal(requests.filter(p=>p==='/api/branding').length,1);
    finishLicense();
    await page.waitForSelector('form button[type=submit]:enabled');
    assert.equal(await page.$eval('form input[type=text]',e=>e.value),'localtest');
    assert.equal(requests.some(p=>/ReportPage|exceljs|DashboardPage/i.test(p)),false);
    await page.evaluate(async()=>{await navigator.serviceWorker.ready});
    const offline = await browser.newPage();
    const served = [];
    offline.on('response', r => {
      if (r.fromServiceWorker()) served.push(new URL(r.url()).pathname);
    });
    disconnected = true;
    await offline.setOfflineMode(true);
    await offline.goto(origin+'/pos',{waitUntil:'domcontentloaded',timeout:15000});
    await offline.waitForFunction(()=>document.querySelector('#root')?.children.length>0,{timeout:8000}).catch(err=>{console.error('Offline assets',served);throw err});
    assert(served.includes('/pos'),JSON.stringify(served));
    assert(served.some(p=>p.endsWith('.js')),JSON.stringify(served));
    console.log('PASS slow license, single checks, retained input, lazy reports and cached POS shell');
  } finally {await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{server.close();server.closeAllConnections()});
