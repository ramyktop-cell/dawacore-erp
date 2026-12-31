import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import axios from 'axios';
import { ClipboardList, Plus, Trash2 } from 'lucide-react';
import { purchasingApi, type PurchaseStatus } from '../api/purchasing';
import { PageHeader } from '../components/common/PageHeader';
import { useAuthStore } from '../stores/auth.store';

const api='/api/purchasing/requests';
const states={PENDING:'بانتظار المراجعة',APPROVED:'معتمد',REJECTED:'مرفوض',CONVERTED:'تم التحويل'};
const field='block mt-1 rounded-lg px-3 py-2 border border-slate-300 bg-white w-full';
const primary='rounded-lg bg-[#582949] text-white font-bold px-4 py-2 disabled:opacity-50';
const secondary='rounded-lg border bg-white px-4 py-2 disabled:opacity-50';
const panel='rounded-xl border bg-white p-4 sm:p-5 space-y-4';
type Branch={id:string;name:string};
type Unit={id:string;label:string;multiplier:number;medicine:{tradeName:string;code:string;isWeighed:boolean}};
type Line={unitId:string;name:string;code:string;quantity:number;label:string};
type LinkedOrder={id:string;orderNumber:string;status:PurchaseStatus;totalAmount:string;supplier:{name:string};
  items:{quantity:string;costPrice:string;subtotal:string;batchNumber:string;expiryDate:string;medicine:{tradeName:string}}[]};
type Row={id:string;branchId:string;purchaseOrder?:LinkedOrder;supplierConfirmation?:string;number:string;branchName:string;requesterName:string;createdBy:string;createdAt:string;
  status:keyof typeof states;items:Line[];reason:string;decisionNote?:string;reviewerName?:string;reviewedAt?:string};
type Result={requests:Row[];count:number;branches:Branch[];canReview:boolean};

function key(){
  const bytes=crypto.getRandomValues(new Uint8Array(16));
  bytes[6]=(bytes[6]&15)|64;
  bytes[8]=(bytes[8]&63)|128;
  return Array.from(bytes,(v,i)=>([4,6,8,10].includes(i)?'-':'')+v.toString(16).padStart(2,'0')).join('');
}
function message(err:unknown){
  const text=axios.isAxiosError(err)&&err.response?.data?.message;
  return typeof text==='string'?text:'تعذر إتمام العملية. راجع البيانات واتصال الشبكة.';
}
export function PurchaseRequestsPage(){
  const user=useAuthStore(s=>s.user);
  if(!user) return null;
  const scope=[user.companyId,user.branchId,user.id,user.role].join('/');
  return <Requests key={scope} scope={scope} userId={user.id}/>;
}

function Requests({scope,userId}:{scope:string;userId:string}){
  const client=useQueryClient();
  const [status,filter]=useState('');
  const [page,go]=useState(1);
  const [editing,edit]=useState(false);
  const [notice,notify]=useState('');
  const list=useQuery<Result>({queryKey:['purchase-requests',scope,status,page],gcTime:0,retry:false,
    queryFn:async()=> (await axios.get(api,{params:{status,page}})).data});
  function refresh(text:string){
    notify(text);
    void client.invalidateQueries({queryKey:['purchase-requests',scope]});
  }
  const data=list.data;
  return <main dir="rtl" className="mx-auto max-w-5xl p-4 space-y-4 text-slate-800">
    <PageHeader title="طلبات الشراء" subtitle="اطلب احتياجات الفرع وتابع قرار الإدارة. لا يغيّر الاعتماد المخزون أو حساب المورد."
      action={!editing&&<button className={primary} disabled={!data?.branches.length} onClick={()=>{edit(true);notify('');}}>
        <Plus size={17} className="inline ml-1"/>طلب شراء جديد</button>}/>
    {notice&&<p role="status" className="bg-teal-50 text-teal-900 rounded-lg p-3">{notice}</p>}
    {list.isError&&<p role="alert">تعذر تحميل الطلبات. <button onClick={()=>list.refetch()}>إعادة المحاولة</button></p>}
    {list.isLoading&&<p>جارٍ تحميل الطلبات…</p>}
    {data&&!data.branches.length&&<p>لا يوجد فرع نشط متاح لك.</p>}
    {data&&editing&&<Draft branches={data.branches} scope={scope} cancel={()=>edit(false)}
      done={row=>{edit(false);filter('');go(1);refresh('تم إرسال طلب الشراء '+row.number+' للمراجعة');}}/>}
    {data&&!editing&&<>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-bold"><ClipboardList className="inline ml-1" size={18}/>{data.canReview?'سجل الطلبات':'طلباتي'} ({data.count})</h2>
        <select className={secondary} aria-label="حالة الطلب" value={status} onChange={e=>{filter(e.target.value);go(1);notify('');}}>
          <option value="">كل الحالات</option>
          {Object.entries(states).map(([value,label])=><option key={value} value={value}>{label}</option>)}
        </select>
      </div>
      {!data.requests.length&&<p className={panel}>لا توجد طلبات هنا.</p>}
      {data.requests.map(row=><RequestCard key={row.id} row={row} scope={scope} manager={data.canReview} review={data.canReview&&row.createdBy!==userId} refresh={refresh}/>)}
      {(page>1||data.count>15)&&<div className="flex items-center justify-center gap-4">
        <button disabled={page===1} className={secondary} onClick={()=>go(page-1)}>السابق</button>
        {page}<button disabled={page*15>=data.count} className={secondary} onClick={()=>go(page+1)}>التالي</button>
      </div>}
    </>}
  </main>;
}

const label=(unit:Unit)=>unit.medicine.isWeighed?'كجم':unit.label;
function Draft({scope,branches,cancel,done}:{scope:string;branches:Branch[];cancel:()=>void;done:(row:Row)=>void}){
  const [requestKey]=useState(key);
  const [text,setText]=useState('');
  const [q,search]=useState('');
  const [lines,setLines]=useState<{unit:Unit;qty:string}[]>([]);
  const [busy,setBusy]=useState(false);
  const [error,fail]=useState('');
  useEffect(()=>{const timer=setTimeout(()=>search(text.trim()),250);return ()=>clearTimeout(timer);},[text]);
  const catalog=useQuery<Unit[]>({queryKey:['request-catalog',scope,q],enabled:!!q,gcTime:0,
    queryFn:async({signal})=>(await axios.get(api+'/catalog',{params:{q},signal})).data});
  async function send(e:React.FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(busy||!lines.length)return;
    const fields=new FormData(e.currentTarget);
    setBusy(true);fail('');
    try{
      const response=await axios.post<Row>(api,{requestKey,branchId:fields.get('branchId'),reason:fields.get('reason'),
        items:lines.map(({unit,qty})=>({unitId:unit.id,quantity:Number(qty)}))});
      done(response.data);
    }catch(err){fail(message(err));}finally{setBusy(false);}
  }
  return <form className={panel} onSubmit={send}>
    <fieldset disabled={busy} className="space-y-4">
      <h2 className="text-lg font-bold">طلب شراء داخلي</h2>
      <label className="block">الفرع المطلوب له
        <select name="branchId" className={field} required defaultValue={branches.length===1?branches[0].id:''}>
          <option value="">اختر الفرع</option>{branches.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
      </label>
      <label className="block">إضافة صنف
        <input type="search" className={field} value={text} placeholder="اسم الصنف أو الكود أو الباركود" maxLength={100}
          onChange={e=>setText(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')e.preventDefault();}}/>
      </label>
      {q&&text.trim()===q&&<div className="max-h-52 overflow-auto rounded-lg divide-y bg-slate-50">
        {catalog.isLoading?'جارٍ البحث…':catalog.isError?'تعذر البحث':!catalog.data?.length?'لم نجد صنفًا مطابقًا':
          catalog.data.map(unit=><button type="button" className="w-full px-3 py-2 text-right hover:bg-teal-50 disabled:opacity-50"
            key={unit.id} disabled={lines.some(l=>l.unit.id===unit.id)||lines.length>=100}
            onClick={()=>{setLines([...lines,{unit,qty:'1'}]);setText('');search('');}}>
            <Plus size={16} className="inline"/> {unit.medicine.tradeName} · <bdi>{unit.medicine.code}</bdi> · {label(unit)}
            {!unit.medicine.isWeighed&&unit.multiplier>1&&' × '+unit.multiplier}
          </button>)}
      </div>}
      <h3 className="font-bold">الأصناف المطلوبة ({lines.length})</h3>
      {lines.map(({unit,qty},i)=><div key={unit.id} className="flex flex-wrap items-center gap-3 border-t pt-3">
        <div className="flex-1 min-w-32 break-words">{unit.medicine.tradeName}<small className="block text-slate-500">{unit.medicine.code}</small></div>
        <label>الكمية ({label(unit)})<input dir="ltr" className="block w-28 border rounded-lg p-2" type="number"
          min={unit.medicine.isWeighed?0.001:1} step={unit.medicine.isWeighed?0.001:1} value={qty} required
          onChange={e=>setLines(lines.map((line,k)=>k===i?{unit,qty:e.target.value}:line))}/></label>
        <button aria-label={'حذف '+unit.medicine.tradeName} type="button" className="p-2 text-rose-700"
          onClick={()=>setLines(lines.filter((_,k)=>i!==k))}><Trash2 size={18}/></button>
      </div>)}
      <label className="block">سبب الطلب<textarea className={field} name="reason" required maxLength={500} placeholder="مثال — تعويض نقص مخزون الفرع"/></label>
      {error&&<p role="alert" className="text-rose-700">{error}</p>}
      <div className="flex gap-3"><button className={primary} type="submit" disabled={!lines.length}>{busy?'جارٍ الإرسال…':'إرسال للمراجعة'}</button>
        <button type="button" className={secondary} onClick={cancel}>إلغاء</button></div>
    </fieldset>
  </form>;
}

function RequestCard({row,scope,manager,review,refresh}:{row:Row;scope:string;manager:boolean;review:boolean;refresh:(text:string)=>void}){
  const [converting,convert]=useState(false);
  const client=useQueryClient();
  const [note,setNote]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,fail]=useState('');
  async function decide(status:'APPROVED'|'REJECTED'){
    if(status==='REJECTED'&&!note.trim()){fail('أدخل سبب الرفض');return;}
    if(busy||!window.confirm((status==='APPROVED'?'اعتماد':'رفض')+' الطلب '+row.number+'؟'))return;
    setBusy(true);fail('');
    try{
      await axios.post(api+'/'+row.id+'/decision',{status,note});
      refresh(row.number+' · '+states[status]);
    }catch(err){fail(message(err));if(axios.isAxiosError(err)&&err.response?.status===409)refresh('تمت مراجعة الطلب مسبقًا');}
    finally{setBusy(false);}
  }
  const color=row.status==='PENDING'?'bg-amber-50 text-amber-900':row.status==='APPROVED'?'bg-teal-50 text-teal-900':'bg-rose-50 text-rose-900';
  return <details className={panel}>
    <summary className="cursor-pointer">
      <bdi className="font-bold">{row.number}</bdi> · {row.branchName} · {row.requesterName}
      <span className={'inline-block rounded-full mx-2 px-3 py-1 text-sm '+color}>{states[row.status]}</span>
      <span className="block mt-1 text-slate-500 text-sm">{new Date(row.createdAt).toLocaleString('ar')} · عدد البنود {row.items.length}</span>
    </summary>
    <p className="break-words">{row.reason}</p>
    {row.items.map(line=><div key={line.unitId} className="flex gap-3 justify-between border-t pt-2">
      <span>{line.name} · <bdi>{line.code}</bdi></span><strong>{line.quantity} {line.label}</strong>
    </div>)}
    {row.reviewedAt&&<p className="break-words">المراجع {row.reviewerName} · {new Date(row.reviewedAt).toLocaleString('ar')} · {row.decisionNote}</p>}
    {row.status==='APPROVED'&&manager&&!converting&&<button className={primary} onClick={()=>convert(true)}>تحويل إلى أمر شراء</button>}
    {row.status==='APPROVED'&&converting&&manager&&<Conversion row={row} scope={scope} close={()=>convert(false)}
      complete={number=>{
        convert(false);
        void client.invalidateQueries({queryKey:['purchase-orders']});
        refresh('تم إنشاء '+number+' بانتظار وصول البضاعة. افتح الطلب من قائمة «تم التحويل» للاستلام.');
      }}/>}
    {row.purchaseOrder&&<LinkedPurchase row={row} order={row.purchaseOrder} refresh={refresh}/>}
    {review&&row.status==='PENDING'&&<fieldset disabled={busy} className="space-y-3">
      <label>ملاحظة المراجعة (إلزامية للرفض)<textarea className={field} maxLength={500} value={note} onChange={e=>setNote(e.target.value)}/></label>
      {error&&<p role="alert" className="text-rose-700">{error}</p>}
      <div className="flex gap-3"><button className={primary} onClick={()=>decide('APPROVED')}>اعتماد الطلب</button>
        <button className={secondary+' text-rose-700'} onClick={()=>decide('REJECTED')}>رفض الطلب</button></div>
    </fieldset>}
  </details>;
}

function Conversion({row,scope,complete,close}:{row:Row;scope:string;complete:(n:string)=>void;close:()=>void}){
  const [prices,setPrices]=useState<Record<string,string>>({});
  const [error,fail]=useState('');
  const [busy,setBusy]=useState(false);
  const suppliers=useQuery<{id:string;name:string;companyName?:string}[]>({
    queryKey:['request-suppliers',scope,row.id],gcTime:0,retry:false,
    queryFn:async()=> (await axios.get(api+'/'+row.id+'/suppliers')).data
  });
  // Millis of quantity times ten-thousandths of cost, rounded half up to cents per line.
  const subtotal=(line:Line)=>{
    const price=Number(prices[line.unitId]||0);
    if(!Number.isFinite(price)||price<=0||price>99999999.9999)return 0;
    const exact=BigInt(Math.round(line.quantity*1000))*BigInt(Math.round(price*10000));
    return Number((exact+50000n)/100000n);
  };
  const total=row.items.reduce((sum,i)=>sum+subtotal(i),0)/100;
  async function submit(e:React.FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(busy)return;
    const form=new FormData(e.currentTarget);
    if(total>9999999999.99||row.items.some(line=>subtotal(line)<1)){
      fail('راجع إجمالي تكلفة الأصناف قبل التحويل');return;
    }
    if(!window.confirm('تأكيد إنشاء أمر شراء آجل بمبلغ '+total.toFixed(2)+' دون استلام البضاعة الآن؟'))return;
    setBusy(true);fail('');
    try{
      const result=await axios.post(api+'/'+row.id+'/convert',{
        supplierId:form.get('supplier'),supplierConfirmed:form.has('confirmed'),confirmation:form.get('confirmation'),
        items:row.items.map(i=>({unitId:i.unitId,costPrice:Number(prices[i.unitId]),
          batchNumber:form.get('batch-'+i.unitId),expiryDate:form.get('expiry-'+i.unitId)}))
      });
      complete(result.data.orderNumber);
    }catch(err){fail(message(err));}finally{setBusy(false);}
  }
  return <form onSubmit={submit} className="bg-slate-50 rounded-xl p-4">
    <fieldset disabled={busy} className="space-y-4">
      <h3 className="font-bold">تأكيد المورد وتحويل الطلب المعتمد</h3>
      <p className="text-sm">أدخل بيانات المورد الفعلية لكل بند. لا يمكن تغيير الكميات المعتمدة. يُسجّل السداد لاحقًا من سندات الموردين.</p>
      <div className="grid sm:grid-cols-2 gap-3">
        <label>المورد في {row.branchName}
          <select required name="supplier" className={field} defaultValue="">
            <option value="">اختر المورد</option>
            {suppliers.data?.map(s=><option key={s.id} value={s.id}>{s.name} {s.companyName}</option>)}
          </select>
        </label>
        <label>مرجع موافقة المورد<input name="confirmation" required maxLength={160} className={field} placeholder="رقم عرض السعر أو مرجع التأكيد"/></label>
      </div>
      {suppliers.isError&&<p role="alert">تعذر تحميل الموردين. <button type="button" onClick={()=>suppliers.refetch()}>تحديث</button></p>}
      {suppliers.data?.length===0&&<p role="alert">لا يوجد مورد نشط في هذا الفرع.</p>}
      {row.items.map(line=><div key={line.unitId} className="border-t pt-3 space-y-2">
        <p className="font-bold">{line.name} · {line.quantity} {line.label} · الإجمالي {(subtotal(line)/100).toFixed(2)}</p>
        <div className="grid md:grid-cols-3 gap-3">
          <label>تكلفة {line.label}<input type="number" min="0.0001" max="99999999.9999" step="0.0001" required className={field}
            value={prices[line.unitId]??''} onChange={e=>setPrices({...prices,[line.unitId]:e.target.value})}/></label>
          <label>رقم الدفعة<input required name={'batch-'+line.unitId} maxLength={100} className={field}/></label>
          <label>تاريخ الصلاحية<input type="date" required className={field} name={'expiry-'+line.unitId}/></label>
        </div>
      </div>)}
      <label className="block"><input name="confirmed" type="checkbox" required/> أؤكد موافقة المورد على الأصناف والكميات والأسعار أعلاه</label>
      <p className="font-bold text-lg">إجمالي أمر الشراء {total.toFixed(2)}</p>
      {error&&<p role="alert" className="text-rose-700">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primary} disabled={!suppliers.data?.length}>إنشاء أمر شراء معلّق</button>
        <button type="button" className={secondary} onClick={close}>رجوع</button>
      </div>
    </fieldset>
  </form>;
}

function LinkedPurchase({row,order,refresh}:{row:Row;order:LinkedOrder;refresh:(text:string)=>void}){
  const client=useQueryClient();
  const [busy,setBusy]=useState(false);
  const [error,fail]=useState('');
  const labels={PENDING:'بانتظار الاستلام',RECEIVED:'تم الاستلام والتوريد',CANCELLED:'أمر ملغى'};
  async function receive(){
    if(busy||!window.confirm('هل وصلت كل البضاعة وطابقت الدفعات؟ سيتم توريدها وإضافة '+order.totalAmount+' إلى حساب المورد '+order.supplier.name))return;
    setBusy(true);fail('');
    try{
      await purchasingApi.receiveOrder(order.id);
      refresh('تم استلام '+order.orderNumber+' وتحديث المخزون وحساب المورد');
      for(const key of ['purchase-orders','suppliers','batches','medicines','inventory'])
        void client.invalidateQueries({queryKey:[key]});
    }catch(err){fail(message(err));void client.invalidateQueries({queryKey:['purchase-requests']});}
    finally{setBusy(false);}
  }
  return <section className="space-y-3 bg-teal-50 p-4 rounded-xl">
    <h3 className="font-bold">أمر الشراء <bdi>{order.orderNumber}</bdi> · {labels[order.status]}</h3>
    <p>{order.supplier.name} · مرجع الموافقة {row.supplierConfirmation}</p>
    {order.items.map((i,k)=><p key={k} className="break-words">{i.medicine.tradeName} · دفعة {i.batchNumber} · صلاحية {i.expiryDate.slice(0,10)} · {i.quantity} × {i.costPrice} = {i.subtotal}</p>)}
    <p className="font-bold">الإجمالي {order.totalAmount}</p>
    {error&&<p role="alert">{error}</p>}
    {order.status==='PENDING'&&<button className={primary} disabled={busy} onClick={receive}>استلام وتوريد كامل الشحنة</button>}
    <a className="block underline" href={'/purchasing/orders?'+new URLSearchParams({order:order.orderNumber,branch:row.branchId})}>عرض في أوامر الشراء</a>
  </section>;
}
