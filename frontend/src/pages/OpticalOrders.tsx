import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import axios from 'axios';

import { Picker, Prescription, LensSummary, type Rx, type Unit, type Lens } from './OpticalSelection';
export type Order = {
  customerId:string; status:string; technician?:string; inspection?:string; invoice?:{invoiceNumber:string};
  labCost?:string; grossProfit?:string; stockCost?:string; collected?:string; deliveredAt?:string;
  id:string;orderNumber:string;companyName:string;branchName:string;customerName:string;currency:string;
  createdAt:string;dueOn:string;lab:string;prescriptionId:string;total:string;deposit:string;
  items:{slot:Slot;fittingFee?:string;lens?:Lens;name:string;code:string;price:string}[];
};
type List = {orders:Order[];config:{internal:boolean;external:boolean}};
type Props = {scope:string;customerId:string;active:boolean;rx:Rx};
const labels = {frame:'الإطار',right:'العدسة اليمنى',left:'العدسة اليسرى'};
type Slot = keyof typeof labels;
const slots = Object.keys(labels) as Slot[];
const field = 'w-full border border-slate-300 rounded-lg p-2 bg-white';
const button = 'px-4 py-2 bg-teal-700 text-white rounded-lg disabled:opacity-50';
const cents = (s:string) => Math.round(Number(s)*100);
const money = (n:number) => (n/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});

// Local network installations can use HTTP where randomUUID is unavailable.
export function newRequestId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  return Array.from(bytes, (b,i)=>([4,6,8,10].includes(i)?'-':'')+b.toString(16).padStart(2,'0')).join('');
}

export function OpticalOrders({scope,customerId,rx,active}:Props) {
  const path = '/api/optical/customers/'+encodeURIComponent(customerId)+'/orders';
  const [draft,start] = useState<{id:string;rx:Props['rx']}>();
  const [receipt,show] = useState<Order>();
  const list = useQuery<List>({queryKey:['optical-orders',scope,customerId], gcTime:0,retry:false,
    queryFn:async()=> (await axios.get<List>(path)).data});
  if (!list.data) return <p>{list.isError?'تعذر تحميل طلبات النظارات':'جارٍ تحميل الطلبات…'}</p>;
  const {config,orders} = list.data;
  if (!config.internal && !config.external && !orders.length) return null;
  return <section className="bg-white rounded-xl border p-4 space-y-4">
    <h2 className="font-bold text-lg">طلبات النظارات</h2>
    {!draft && active && (config.internal || config.external) && <button className={button} onClick={()=>{
      show(undefined); start({id:newRequestId(),rx});
    }}>طلب جديد للوصفة المعروضة</button>}
    {draft && <Draft {...draft} config={config} path={path} scope={scope} cancel={()=>start(undefined)}
      done={o=>{start(undefined);show(o);void list.refetch();}}/>}
    {receipt && <>
      <div className="border rounded-xl p-4 space-y-2"><Receipt order={receipt}/>
        <button className={button} onClick={()=>window.print()}>طباعة إيصال الطلب</button>
      </div>
      {createPortal(<article id="optical-order-print" dir="rtl">
        <style>{`#optical-order-print{display:none}@media print{body > *:not(#optical-order-print){display:none!important}#optical-order-print{display:block!important;color:black;padding:8mm;line-height:2;overflow-wrap:anywhere}#optical-order-print p{border-bottom:1px solid #ccc}}`}</style>
        <Receipt order={receipt}/>
      </article>,document.body)}
    </>}
    {orders.map(o=><button key={o.id} className="flex flex-wrap gap-3 w-full border-t pt-3 justify-between text-sm" onClick={()=>show(o)}>
      <bdi>{o.orderNumber}</bdi><span>تسليم {o.dueOn.slice(0,10)}</span>
      <span>المتبقي {money(cents(o.total)-cents(o.deposit)-cents(o.collected||'0'))} {o.currency}</span>
      <strong className="text-teal-700">عرض الإيصال</strong>
    </button>)}
  </section>;
}

function Draft({id,rx,path,scope,config,done,cancel}:{id:string;rx:Props['rx'];path:string;scope:string;config:List['config'];done:(o:Order)=>void;cancel:()=>void}) {
  const [fee,setFee]=useState('0');
  const [approved,confirmReview]=useState(false);
  const [chosen,select] = useState<Partial<Record<Slot,Unit>>>({});
  const [deposit,setDeposit] = useState('0');
  const [error,fail] = useState('');
  const [busy,setBusy] = useState(false);
  const parts = slots.reduce((v,s)=>v+cents(chosen[s]?.price || '0'),0);
  const total = parts+cents(fee);
  const low=slots.some(slot=>{
    const unit=chosen[slot];
    return unit && unit.available<slots.filter(k=>chosen[k]?.medicine.id===unit.medicine.id).length;
  });
  async function save(e:React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = new FormData(e.currentTarget);
    const lens=(slot:string)=>({
      type:String(form.get(slot+'Type')).trim(),index:Number(form.get(slot+'Index')),
      coating:String(form.get(slot+'Coating')).trim(),color:String(form.get(slot+'Color')).trim(),
    });
    if(!approved || !chosen.frame || !chosen.left || !chosen.right) return;
    if(!window.confirm('تأكيد الطلب وقبض عربون نقدي قدره '+money(cents(deposit))+'؟')) return;
    setBusy(true); fail('');
    try {
      const result = await axios.post<Order>(path,{requestId:id,prescriptionId:rx.id,
        specialistConfirmed:approved,rightLens:lens('right'),leftLens:lens('left'),fittingFee:Number(fee),
        frame:chosen.frame?.id,right:chosen.right?.id,left:chosen.left?.id,lab:form.get('lab'),
        dueOn:form.get('due'),deposit:Number(deposit),quotedTotal:total/100});
      done(result.data);
    } catch(err) {
      const message = axios.isAxiosError(err) && err.response?.data?.message;
      fail(typeof message==='string'?message:'تعذر تأكيد الحفظ. أعد المحاولة من نفس النموذج دون قبض مبلغ آخر.');
    } finally {setBusy(false);}
  }
  return <form onSubmit={save}><fieldset disabled={busy} className="space-y-4">
    <Prescription rx={rx}/>
    <p className="text-sm">تظهر المطابقات الأولية أولاً ضمن نتائج الصفحة حسب القياسات المكتوبة في اسم العدسة، مثل <bdi dir="ltr">SPH -1.00 CYL -0.50 AXIS 90</bdi>. راجع الوصفة ومواصفات الصنف مع المختص.</p>
    <datalist id="optical-types"><option>أحادية البؤرة</option><option>ثنائية البؤرة</option><option>متدرجة</option></datalist>
    <datalist id="optical-coats"><option>بدون</option><option>مضاد للانعكاس</option><option>مقاوم للخدش</option></datalist>
    <div className="grid xl:grid-cols-3 gap-3" onChange={()=>confirmReview(false)}>
      {slots.map(slot=><Picker key={slot} scope={scope} path={path} title={labels[slot]} slot={slot}
        eye={slot==='frame'?undefined:slot==='right'?rx.rightEye:rx.leftEye} selected={chosen[slot]}
        choose={unit=>{select(prev=>({...prev,[slot]:unit}));confirmReview(false);}}/>)}
    </div>
    <p className="text-sm">المتاح وقت البحث. يُحجز المخزون من شاشة المعمل بعد حفظ الطلب.</p>
    {low&&<p role="alert" className="rounded-lg p-3 bg-amber-50 text-amber-900">الكمية المتاحة لا تكفي للطلب. يلزم توفير الناقص قبل الحجز.</p>}
    <label className="flex gap-2 font-bold"><input name="confirmed" type="checkbox" required checked={approved}
      onChange={e=>confirmReview(e.target.checked)}/>أؤكد أن المختص راجع العدستين ومواصفاتهما واعتمد مطابقتهما للوصفة</label>
    <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-3">
      <label>أجرة التركيب على العميل<input name="fee" type="number" min="0" max="9999999999.99" step="0.01" required className={field} value={fee} onChange={e=>setFee(e.target.value)}/></label>
      <label>المعمل<select name="lab" className={field} required>
        {config.internal && <option value="INTERNAL">داخلي</option>}{config.external && <option value="EXTERNAL">خارجي</option>}
      </select></label>
      <label>موعد التسليم<input className={field} name="due" type="date" min={rx.examinedOn.slice(0,10)} required/></label>
      <label>العربون النقدي<input name="deposit" className={field} type="number" min="0" max={total/100} step="0.01" required value={deposit} onChange={e=>setDeposit(e.target.value)}/></label>
    </div>
    <div className="rounded-xl p-4 space-y-2 bg-teal-950 text-white">
      <p>الأصناف {money(parts)} · أجرة التركيب {money(cents(fee))}</p>
      <p className="text-lg font-bold">الإجمالي {money(total)} · المتبقي {money(total-cents(deposit))}</p>
      <p className="text-sm">تُسجّل تكلفة المعمل بشكل مستقل عند الاستلام للفحص.</p>
    </div>
    {error && <p className="text-red-700" role="alert">{error}</p>}
    <button type="submit" className={button}>حفظ الطلب وإصدار الإيصال</button>
    <button type="button" className="mx-4" onClick={cancel}>إلغاء</button>
  </fieldset></form>;
}

function Receipt({order:o}:{order:Order}) {
  return <>
    <h3 className="font-bold text-lg">{o.companyName} · {o.branchName}</h3>
    <p className="font-bold">لا يوجد ضمان على المنتج بعد خروجه من المركز.</p>
    <p>إيصال طلب نظارة <bdi>{o.orderNumber}</bdi> · {new Date(o.createdAt).toLocaleDateString('ar')}</p>
    <p>العميل {o.customerName} · مرجع الوصفة <bdi>{o.prescriptionId.slice(0,8)}</bdi></p>
    {o.items.map(i=><p key={i.slot}>{labels[i.slot]} · {i.name} ({i.code}) · {money(cents(i.price))}<LensSummary lens={i.lens}/></p>)}
    {o.items[0]?.fittingFee && <p>أجرة التركيب {money(cents(o.items[0].fittingFee))}</p>}
    <p>الإجمالي {money(cents(o.total))} {o.currency}</p>
    <p>العربون النقدي {money(cents(o.deposit))} {o.currency}</p>
    {o.deliveredAt && <p>تم التسليم · {o.invoice?.invoiceNumber} · المحصل عند التسليم {money(cents(o.collected||'0'))} {o.currency}</p>}
    <p className="font-bold">المتبقي {money(cents(o.total)-cents(o.deposit)-cents(o.collected||'0'))} {o.currency}</p>
    <p>المعمل {o.lab==='INTERNAL'?'داخلي':'خارجي'} · التسليم المتوقع {o.dueOn.slice(0,10)}</p>
  </>;
}
