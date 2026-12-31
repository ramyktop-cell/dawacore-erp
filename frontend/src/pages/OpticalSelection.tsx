import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import axios from 'axios';

export type Unit = {id:string;available:number;price:string;medicine:{id:string;tradeName:string;code:string;category:string}};
export type Lens = {type:string;index:number;coating:string;color:string};
export type Eye = Partial<Record<'sph'|'cyl'|'axis'|'add'|'pd',number>>;
export type Rx = {id:string;examinedOn:string;rightEye:Eye;leftEye:Eye};
const measures = ['sph','cyl','axis','add','pd'] as const;
const field='block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 mt-1';
export function LensSummary({lens}:{lens?:Lens}) {
  return lens ? <span className="block text-sm">{[lens.type,lens.index,lens.coating,lens.color].join(' · ')}</span> : null;
}

export function Prescription({rx}:{rx:Rx}){
  return <div className="bg-teal-50 rounded-xl p-4 text-teal-950">
    <h3 className="font-bold">الوصفة المرتبطة بالطلب · <bdi>{rx.examinedOn.slice(0,10)}</bdi> · {rx.id.slice(0,8)}</h3>
    <div className="overflow-x-auto"><table className="text-center text-sm w-full mt-2">
      <thead><tr><th>العين</th>{measures.map(m=><th key={m} className="p-2">{m.toUpperCase()}</th>)}</tr></thead>
      <tbody>{[rx.rightEye,rx.leftEye].map((eye,i)=><tr key={i} className="border-t border-teal-200">
        <th className="whitespace-nowrap">{i?'اليسرى OS':'اليمنى OD'}</th>
        {measures.map(m=>{
          const v=eye[m];
          return <td key={m} dir="ltr" className="tabular-nums p-2">{v==null?'—':m==='axis'?v+'°':(v>0&&m!=='pd'?'+':'')+v.toFixed(2)}</td>;
        })}
      </tr>)}</tbody>
    </table></div>
  </div>;
}

// Compare explicit catalog labels only. Never infer optical power from a SKU or price.
export function matchesLabel(name:string,eye:Eye){
  if(eye.sph==null) return false;
  const tags=new Map<string,number>();
  for(const match of name.matchAll(/(?:^|[\s;,])(?:SPH|CYL|AXIS|ADD|PD)\s*[:=]?\s*[+−-]?\d+(?:\.\d+)?°?(?=$|[\s;,])/gi)){
    const key=match[0].match(/[a-z]+/i)![0].toLowerCase();
    if(tags.has(key)) return false;
    tags.set(key,Number(match[0].replace(/[^0-9.+−-]/g,'').replace('−','-')));
  }
  return measures.every(m=>m==='pd'&&!tags.has(m) || tags.get(m)===eye[m]);
}

export function Picker({scope,path,slot,title,eye,selected,choose}:{scope:string;path:string;slot:string;title:string;eye?:Eye;selected?:Unit;choose:(u?:Unit)=>void}){
  const [text,search]=useState('');
  const [q,change]=useState('');
  const [page,go]=useState(1);
  const [unknown,manual]=useState(false);
  const kind=unknown?'unknown':eye?'lens':'frame';
  useEffect(()=>{
    const timer=setTimeout(()=>{change(text.trim());go(1);},250);
    return ()=>clearTimeout(timer);
  },[text]);
  const query=useQuery({queryKey:['optical-catalog-v2',scope,path,kind,q,page],gcTime:0,retry:false,
    queryFn:async({signal})=>(await axios.get<Unit[]>(path+'/catalog',{params:{kind,q,page},signal})).data});
  const results=query.data??[];
  const live=results.find(u=>u.id===selected?.id)??selected;
  const options=live?[live,...results.filter(u=>u.id!==live.id)]:results;
  const suggested=(u:Unit)=>!!eye&&!unknown&&matchesLabel(u.medicine.tradeName,eye);
  const ranked=[...options].sort((a,b)=>Number(suggested(b))-Number(suggested(a)));
  return <section className="min-w-0 rounded-xl border p-3 space-y-3 bg-slate-50 text-sm">
    <h4 className="font-bold text-base">{title}</h4>
    <label className="block">بحث عن {title}
      <input type="search" className={field} placeholder="اسم الصنف أو الكود أو الباركود" maxLength={100}
        value={text} onChange={e=>search(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')e.preventDefault();}}/></label>
    <label className="flex gap-2"><input type="checkbox" checked={unknown} onChange={e=>{manual(e.target.checked);go(1);choose();}}/>عرض غير المصنّف فقط</label>
    {query.isError?<p role="alert">تعذر تحميل الأصناف <button type="button" onClick={()=>query.refetch()}>إعادة المحاولة</button></p>:
      query.isLoading?<p>جارٍ البحث…</p>:!results.length?<p>لا توجد نتائج. راجع فئة الصنف أو جرّب غير المصنّف.</p>:null}
    <select aria-label={title} name={slot} className={field} required value={live?.id??''}
      onChange={e=>choose(options.find(u=>u.id===e.target.value))}>
      <option value="">اختر الصنف</option>
      {ranked.map(u=><option key={u.id} value={u.id}>{suggested(u)?'مطابقة أولية · ':''}{u.medicine.tradeName} · {u.medicine.code} · {Number(u.price).toLocaleString('en-US')} · المتاح {u.available}</option>)}
    </select>
    {(page>1||results.length===40)&&<div className="flex justify-between">
      <button type="button" disabled={page===1} onClick={()=>go(page-1)}>السابق</button>
      <span>صفحة {page}</span><button type="button" disabled={results.length<40} onClick={()=>go(page+1)}>التالي</button></div>}
    {live&&<div className="bg-white p-3 rounded-lg border break-words">
      <b>{live.medicine.tradeName}</b><p>{live.medicine.category} · {live.medicine.code}</p>
      <p className={live.available?'text-teal-800':'text-red-700'}>المتاح بالفرع {live.available} · السعر {Number(live.price).toLocaleString('en-US')}</p>
      {eye&&<p>{suggested(live)?'مطابقة أولية للقياسات المكتوبة':'تحتاج لمراجعة يدوية للمقاسات'}</p>}
    </div>}
    {eye&&<div className="grid grid-cols-2 gap-2" key={selected?.id??'empty'}>
      <label>نوع العدسة<input required maxLength={60} name={slot+'Type'} list="optical-types" placeholder="مثال أحادية" className={field}/></label>
      <label>معامل الانكسار<input required type="number" step="0.001" min="1" max="3" dir="ltr" name={slot+'Index'} placeholder="1.60" className={field}/></label>
      <label>الطلاء<input required maxLength={60} name={slot+'Coating'} list="optical-coats" placeholder="بدون أو النوع" className={field}/></label>
      <label>اللون<input required maxLength={60} name={slot+'Color'} placeholder="مثال شفاف" className={field}/></label>
    </div>}
  </section>;
}
