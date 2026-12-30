import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import axios from 'axios';
import { newRequestId, type Order } from './OpticalOrders';

const slots:Record<string,string>={frame:'الإطار',right:'العدسة اليمنى',left:'العدسة اليسرى'};
const kinds:Record<string,string>={ORDER:'نظارات',REPAIR:'إصلاح',REPLACEMENT:'استبدال'};
const stages:Record<string,string>={RECEIVED:'مستلم',IN_PROGRESS:'قيد العمل',READY:'جاهز للتحصيل',CLOSED:'تم التسليم',CANCELLED:'ملغى'};
const field='block w-full border rounded-lg bg-white p-2 mt-1';
const btn='bg-teal-700 text-white rounded-lg px-4 py-2 disabled:opacity-50';
const money=(v:string|number)=>Number(v).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const base='/api/optical/';
const policy='لا يوجد ضمان على المنتج بعد خروجه من المركز. الإصلاح والاستبدال خدمات مدفوعة مستقلة.';
type Ticket={id:string;order:Order;kind:string;slot:string;lab:string;technician:string;reason:string;status:string;
  currency:string;charge:string;stockCost?:string;labCost?:string;grossProfit?:string;createdAt:string};
type Row={kind:string;lab:string;technician:string;currency:string;_count:number;
  _sum:{total?:string;charge?:string;stockCost:string;labCost:string;grossProfit:string}};

function useService(scope:string){
  const client=useQueryClient();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  async function send(path:string,data:object){
    if(busy)return false;
    setBusy(true); setError('');
    try{
      await axios.post(base+'customers/'+path,data);
      await client.invalidateQueries({queryKey:['optical-aftercare',scope]});
      return true;
    }catch(e){
      const msg=axios.isAxiosError(e) && e.response?.data?.message;
      setError(typeof msg==='string'?msg:'تعذر تأكيد العملية. راجع القائمة قبل إعادة المحاولة.');
      return false;
    }finally{setBusy(false);}
  }
  return {busy,error,send};
}

export function ServiceForm({order,scope,internal,external}:{order:Order;scope:string;internal:boolean;external:boolean}){
  const {busy,error,send}=useService(scope);
  const [request,setRequest]=useState('');
  if(!request)return <div className="space-y-2 mt-3">
    <p className="text-amber-900">{policy}</p>
    <button className={btn} onClick={()=>setRequest(newRequestId())}>طلب إصلاح أو استبدال</button>
  </div>;
  if(request==='done')return <p role="status">تم الاستلام. تابع الطلب في قسم خدمة ما بعد البيع.</p>;
  return <form onSubmit={async e=>{
    e.preventDefault();
    const form=new FormData(e.currentTarget);
    const data={requestId:request,kind:form.get('kind'),slot:form.get('slot'),reason:form.get('reason'),
      lab:form.get('lab'),technician:form.get('technician'),charge:Number(form.get('charge'))};
    if(await send(order.customerId+'/orders/'+order.id+'/services',data))setRequest('done');
  }}><fieldset disabled={busy} className="mt-3 grid gap-3 sm:grid-cols-2">
    <p className="sm:col-span-2 text-amber-900">{policy}</p>
    <label>نوع الخدمة<select className={field} name="kind"><option value="REPAIR">إصلاح</option>
      <option value="REPLACEMENT">استبدال بقطعة مطابقة من المخزون عند التسليم</option></select></label>
    <label>القطعة<select required className={field} name="slot">{order.items.map(i=>
      <option key={i.slot} value={i.slot}>{slots[i.slot]} · {i.name}</option>)}</select></label>
    <label>مكان العمل<select className={field} name="lab" defaultValue={order.lab}>
      {internal && <option value="INTERNAL">داخلي</option>}{external && <option value="EXTERNAL">خارجي</option>}</select></label>
    <label>الفني أو المعمل<input className={field} name="technician" maxLength={120} required pattern=".*\S.*"/></label>
    <label>وصف العطل<input className={field} name="reason" maxLength={400} required pattern=".*\S.*"/></label>
    <label>السعر المتفق عليه شاملاً القطعة ({order.currency})<input className={field} name="charge" type="number" min="0.01" step="0.01" required/></label>
    {error && <p role="alert">{error}</p>}
    <button className={btn}>تسجيل طلب الخدمة</button>
    <button type="button" onClick={()=>setRequest('')}>رجوع</button>
  </fieldset></form>;
}

function TicketCard({t,scope}:{t:Ticket;scope:string}){
  const {busy,error,send}=useService(scope);
  const start=t.status==='RECEIVED', work=t.status==='IN_PROGRESS', ready=t.status==='READY';
  const path=t.order.customerId+'/services/'+t.id;
  return <div className="p-3 border rounded-xl space-y-2 text-sm">
    <div className="flex flex-wrap justify-between gap-2">
      <strong>{t.order.customerName} · {t.order.orderNumber} · {kinds[t.kind]} {slots[t.slot]}</strong>
      <span>{t.order.branchName} · {new Date(t.createdAt).toLocaleDateString('ar')}</span>
      <b className="text-teal-800">{stages[t.status]}</b>
    </div>
    <p className="break-words">{t.reason} · {t.technician} ({t.lab==='INTERNAL'?'داخلي':'خارجي'})</p>
    <p>سعر الخدمة {money(t.charge)} {t.currency}
      {t.labCost!=null && ' · تكلفة العمل '+money(t.labCost)}
      {t.stockCost!=null && ' · تكلفة القطعة '+money(t.stockCost)+' · مجمل الربح '+money(t.grossProfit!)}</p>
    {(start||work||ready) && <form onSubmit={e=>{
      e.preventDefault();
      if(ready && !window.confirm('تأكيد التحصيل النقدي والتسليم'+(t.kind==='REPLACEMENT'?' وصرف قطعة مطابقة من المخزون':'')+'؟'))return;
      void send(path,start?{action:'START'}:{action:work?'READY':'CLOSE',amount:Number(new FormData(e.currentTarget).get('amount'))});
    }}><fieldset disabled={busy} className="flex flex-wrap items-end gap-3">
      {!start && <label>{ready?'المبلغ المقبوض نقداً':'تكلفة العمل المستحقة دون القطعة أو مصاريف سبق قيدها'}
        <input required type="number" className={field} name="amount" step="0.01" min={ready?t.charge:0} max={ready?t.charge:undefined}/></label>}
      <button className={btn}>{start?'بدء العمل':work?'تأكيد الجاهزية':'تحصيل وتسليم'}</button>
      {ready && <button type="button" onClick={()=>{if(window.confirm('إعادة الطلب للعمل وإدخال التكلفة مجدداً؟'))void send(path,{action:'REVIEW'});}}>إعادة للمراجعة</button>}
      {!ready && <button type="button" onClick={()=>{if(window.confirm('إلغاء الطلب دون قيد أي تكاليف؟'))void send(path,{action:'CANCEL'});}}>إلغاء الطلب</button>}
    </fieldset></form>}
    {error && <p role="alert" className="text-red-700">{error}</p>}
  </div>;
}

export function Aftercare({scope}:{scope:string}){
  const [status,filter]=useState('');
  const [page,setPage]=useState(1);
  const [report,toggle]=useState(false);
  const queue=useQuery<{tickets:Ticket[];total:number}>({
    queryKey:['optical-aftercare',scope,'queue',status,page],gcTime:0,retry:false,
    queryFn:async()=> (await axios.get(base+'services',{params:{status,page}})).data,
  });
  return <section className="rounded-2xl bg-white p-4 border space-y-4">
    <div className="flex justify-between flex-wrap gap-2">
      <h2 className="font-bold text-lg">خدمة ما بعد البيع</h2>
      <button className={btn} aria-expanded={report} onClick={()=>toggle(!report)}>أرباح البصريات والمعامل</button>
    </div>
    {report && <Profits scope={scope}/>}
    <p className="bg-amber-50 p-3 rounded-lg">{policy}</p>
    <p className="text-sm">افتح الطلب من «تم التسليم» أعلاه لتسجيل خدمة جديدة.</p>
    <div className="flex gap-2 flex-wrap">{Object.entries({'':'كل المفتوح',...stages}).map(([k,v])=>
      <button key={k} className={status===k?btn:'border px-3 rounded-lg'} onClick={()=>{filter(k);setPage(1);}}>{v}</button>)}
      <button onClick={()=>queue.refetch()}>تحديث</button></div>
    {queue.isLoading && <p>جارٍ تحميل الخدمات…</p>}
    {queue.isError && <p role="alert">تعذر تحميل طلبات الخدمة.</p>}
    {queue.data?.total===0 && <p>لا توجد خدمات في هذه المرحلة.</p>}
    {queue.data?.tickets.map(t=><TicketCard key={t.id+t.status} t={t} scope={scope}/>)}
    {(page>1 || (queue.data?.total??0)>25) && <div className="flex justify-center gap-4">
      <button disabled={page===1} onClick={()=>setPage(page-1)}>السابق</button>{page}
      <button disabled={page*25>=(queue.data?.total??0)} onClick={()=>setPage(page+1)}>التالي</button></div>}
  </section>;
}

function Profits({scope}:{scope:string}){
  const today=new Date().toISOString().slice(0,10);
  const [from,start]=useState(today.slice(0,8)+'01');
  const [to,end]=useState(today);
  const valid=!!from && !!to && from<=to;
  const report=useQuery<Row[]>({
    queryKey:['optical-aftercare',scope,'profits',from,to],gcTime:0,retry:false,enabled:valid,
    queryFn:async()=> (await axios.get(base+'profits',{params:{from,to}})).data,
  });
  const rows=report.data??[];
  return <div className="space-y-3 bg-slate-50 rounded-xl p-3">
    <p>حسب تاريخ التسليم بالتوقيت العالمي UTC. مجمل الربح قبل المصروفات العامة، منسوب لمعمل أو فني الطلب.</p>
    <div className="flex gap-2 flex-wrap items-end">
      <label>من<input className={field} type="date" value={from} onChange={e=>start(e.target.value)}/></label>
      <label>إلى<input className={field} type="date" value={to} onChange={e=>end(e.target.value)}/></label>
      <button disabled={!valid} onClick={()=>report.refetch()}>تحديث التقرير</button>
    </div>
    {!valid && <p>راجع التواريخ.</p>}
    {report.isLoading && <p>جارٍ حساب الأرباح…</p>}
    {report.isError && <p role="alert">تعذر تحميل التقرير.</p>}
    {report.isSuccess && !rows.length && <p>لا توجد عمليات مسلّمة في الفترة.</p>}
    {Array.from(new Set(rows.map(r=>r.currency))).map(currency=>{
      const group=rows.filter(r=>r.currency===currency);
      const values=(r:Row)=>[r._sum.total??r._sum.charge!,r._sum.stockCost,r._sum.labCost,r._sum.grossProfit];
      const totals=[0,1,2,3].map(i=>group.reduce((n,r)=>n+Math.round(Number(values(r)[i])*100),0)/100);
      return <div key={currency} className="overflow-x-auto"><table className="w-full text-sm text-right whitespace-nowrap">
        <caption className="font-bold py-2">{currency}</caption>
        <thead><tr>{['المعمل أو الفني','النشاط','العدد','الإيراد','القطع','العمل','مجمل الربح'].map(h=><th className="p-2" key={h}>{h}</th>)}</tr></thead>
        <tbody>{group.map((r,i)=><tr key={i} className="border-t">
          <td className="p-2">{r.technician} · {r.lab==='INTERNAL'?'داخلي':'خارجي'}</td><td>{kinds[r.kind]}</td><td>{r._count}</td>
          {values(r).map((v,j)=><td key={j} className={Number(v)<0?'text-red-700 p-2':'p-2'}>{money(v)}</td>)}</tr>)}</tbody>
        <tfoot><tr className="font-bold border-t"><td colSpan={2}>الإجمالي</td><td>{group.reduce((n,r)=>n+r._count,0)}</td>
          {totals.map((v,j)=><td className="p-2" key={j}>{money(v)}</td>)}</tr></tfoot>
      </table></div>;
    })}
  </div>;
}
