import React, { useState } from 'react';
import axios from 'axios';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Aftercare, ServiceForm } from './OpticalAftercare';
import { LensSummary } from './OpticalSelection';
import type { Order } from './OpticalOrders';

const stages:Record<string,string> = {NEW:'جديد',RESERVED:'محجوز',LAB:'في المعمل',INSPECTION:'فحص الجودة',READY:'جاهز للتسليم',DELIVERED:'تم التسليم'};
const next:Record<string,string[]> = {
  NEW:['RESERVE','حجز الإطار والعدستين'], RESERVED:['SEND','إرسال للمعمل'],
  LAB:['RECEIVE','استلام للفحص'], INSPECTION:['APPROVE','اعتماد الجودة والجاهزية'], READY:['DELIVER','تحصيل المتبقي وتسليم النظارة'],
};
const money=(n:number)=>n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const due=(o:Order)=>Math.round((Number(o.total)-Number(o.deposit))*100)/100;
type Board={orders:Order[];total:number;counts:{status:string;_count:number}[]};
const field='w-full rounded-lg border p-2 my-2';
const button='rounded-lg bg-teal-700 text-white py-2 px-4 disabled:opacity-50';

export function Workshop({scope,internal,external}:{scope:string;internal:boolean;external:boolean}){
  const [status,filter]=useState('');
  const [page,setPage]=useState(1);
  const [selected,select]=useState('');
  const [notice,notify]=useState('');
  const client=useQueryClient();
  const board=useQuery<Board>({
    queryKey:['optical-workshop',scope,status,page],gcTime:0,retry:false,
    queryFn:async()=> (await axios.get('/api/optical/workshop',{params:{status,page}})).data,
  });
  const counts=board.data?.counts??[];
  const ready=counts.find(c=>c.status==='READY')?._count??0;
  return <><section className="bg-white rounded-2xl p-4 border space-y-4">
    <div className="flex justify-between"><h2 className="font-bold text-lg">متابعة المعمل والتسليم</h2>
      <button onClick={()=>board.refetch()} disabled={board.isFetching}>تحديث</button></div>
    {ready>0 && <p className="bg-emerald-50 text-emerald-800 p-3 rounded-lg">طلبات جاهزة للتسليم ({ready})</p>}
    <div className="flex flex-wrap gap-2">{Object.entries({'':'كل المفتوح',...stages}).map(([key,label])=>
      <button key={key} className={key===status?button:'rounded-lg border px-3 py-2 text-sm'}
        onClick={()=>{filter(key);setPage(1);select('');notify('');}}>{label} {key && (counts.find(c=>c.status===key)?._count??0)}</button>)}</div>
    {notice && <p role="status" className="p-3 bg-teal-50">{notice}</p>}
    {board.isError && <p role="alert">تعذر تحميل الطلبات، حاول التحديث.</p>}
    {board.isLoading && <p>جارٍ التحميل…</p>}
    {board.data?.total===0 && <p>لا توجد طلبات في هذه المرحلة.</p>}
    {board.data?.orders.map(o=><article className="border rounded-xl p-3" key={o.id}>
      <button className="flex flex-wrap gap-3 w-full justify-between text-right" aria-expanded={selected===o.id}
        onClick={()=>{select(selected===o.id?'':o.id);notify('');}}>
        <strong>{o.customerName} · <bdi>{o.orderNumber}</bdi></strong>
        <span>{o.branchName} · {o.lab==='INTERNAL'?'داخلي':'خارجي'}</span>
        <span>{o.dueOn.slice(0,10)}</span><b className="text-teal-700">{stages[o.status]} ▾</b>
      </button>
      {selected===o.id && <Progress key={o.status} order={o} done={async saved=>{
        notify(saved.orderNumber+' · '+stages[saved.status]+(saved.invoice?' · '+saved.invoice.invoiceNumber+' · مجمل الربح '+money(Number(saved.grossProfit))+' '+saved.currency:''));
        await client.invalidateQueries({queryKey:['optical-workshop',scope]});
        await client.invalidateQueries({queryKey:['optical-orders']});
        await client.invalidateQueries({queryKey:['optical-aftercare',scope]});
      }}/>}
      {selected===o.id && o.deliveredAt && <ServiceForm order={o} scope={scope} internal={internal} external={external}/>}
    </article>)}
    {board.data && (board.data.total>25 || page>1) && <div className="flex justify-center gap-4">
      <button disabled={page===1} onClick={()=>setPage(page-1)}>السابق</button>{page}
      <button disabled={page*25>=board.data.total} onClick={()=>setPage(page+1)}>التالي</button></div>}
  </section><Aftercare scope={scope}/></>;
}

function Progress({order:o,done}:{order:Order;done:(saved:Order)=>Promise<void>}){
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [action,label]=next[o.status]??[];
  async function move(step:string,form?:FormData){
    if(busy)return;
    const payload:Record<string,string|number>={action:step};
    if(form)for(const k of ['technician','inspection','amount']){
      const v=form.get(k);
      if(v!==null)payload[k]=k==='amount'?Number(v):String(v);
    }
    if(step==='DELIVER' && !window.confirm('تأكيد تسليم '+o.orderNumber+' وقبض '+money(due(o))+' '+o.currency+' نقداً؟'))return;
    setBusy(true); setError('');
    try{
      const result=await axios.post<Order>('/api/optical/customers/'+o.customerId+'/orders/'+o.id+'/progress',payload);
      await done(result.data);
    }catch(err){
      const msg=axios.isAxiosError(err)&&err.response?.data?.message;
      setError(typeof msg==='string'?msg:'تعذر تأكيد العملية. حدّث الطلب قبل أي تحصيل آخر.');
    }finally{setBusy(false);}
  }
  return <div className="space-y-2 mt-4 border-t pt-3 text-sm">
    {o.items.map(i=><p key={i.slot}>{i.slot==='frame'?'الإطار':i.slot==='right'?'اليمنى':'اليسرى'} · {i.name} ({i.code})<LensSummary lens={i.lens}/></p>)}
    {o.items[0]?.fittingFee && <p>أجرة التركيب على العميل {money(Number(o.items[0].fittingFee))}</p>}
    <p>إجمالي الطلب {money(Number(o.total))} · العربون {money(Number(o.deposit))} · المتبقي {money(o.deliveredAt?0:due(o))} {o.currency}</p>
    {o.technician && <p>المسؤول عن التجهيز — {o.technician}</p>}
    {o.inspection && <p>نتيجة الفحص — {o.inspection}</p>}
    {o.labCost!=null && <p>تكلفة التجهيز {money(Number(o.labCost))} {o.currency}</p>}
    {o.deliveredAt && <div className="rounded-lg bg-slate-50 p-3 space-y-1">
      <p>فاتورة {o.invoice?.invoiceNumber} · {new Date(o.deliveredAt).toLocaleString('ar')}</p>
      <p>المحصل عند التسليم {money(Number(o.collected))} · تكلفة الإطار والعدستين {money(Number(o.stockCost))}</p>
      <strong>مجمل ربح النظارة {money(Number(o.grossProfit))} {o.currency}</strong>
    </div>}
    {action && <form onSubmit={e=>{
      e.preventDefault();
      const step=(e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') || action;
      void move(step,new FormData(e.currentTarget));
    }}><fieldset disabled={busy}>
      {action==='SEND' && <label>{o.lab==='INTERNAL'?'اسم الفني':'اسم المعمل الخارجي'}<input className={field} required name="technician" maxLength={120}/></label>}
      {action==='RECEIVE' && <label>إجمالي تكلفة التجهيز المستحقة بعد أي إعادة عمل، دون تكلفة الأصناف أو مبالغ سبق قيدها
        <input name="amount" className={field} type="number" min="0" step="0.01" required defaultValue={o.labCost??''}/></label>}
      {action==='APPROVE' && <label>نتيجة فحص الجودة أو سبب الإعادة<textarea className={field} required name="inspection" maxLength={400}/></label>}
      {action==='DELIVER' && <label>أدخل المبلغ المقبوض الآن لتأكيد التسليم
        <input name="amount" className={field} type="number" min={due(o)} max={due(o)} step="0.01" required/></label>}
      {error && <p role="alert" className="text-red-700 my-2">{error}</p>}
      <button className={button} value={action}>{label}</button>
      {action==='SEND' && <button type="button" className="mx-3" onClick={()=>move('RELEASE')}>فك الحجز</button>}
      {action==='APPROVE' && <button value="REWORK" className="mx-3 text-amber-800">إعادة للمعمل</button>}
    </fieldset></form>}
  </div>;
}
