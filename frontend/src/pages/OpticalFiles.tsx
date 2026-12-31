import React, { useState } from 'react';
import { OpticalOrders } from './OpticalOrders';
import { Link, Navigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import axios from 'axios';
import { Customer, customersApi } from '../api/customers';
import { CustomerFormModal } from '../components/customers/CustomerFormModal';
import { useAuthStore } from '../stores/auth.store';
import { useBusinessTerminology } from '../hooks/useBusinessTerminology';

const eyes = { rightEye: 'اليمنى OD', leftEye: 'اليسرى OS' } as const;
const eyeKeys = ['rightEye','leftEye'] as const;
const measures = ['sph','cyl','axis','add','pd'] as const;
type Measure = typeof measures[number];
type Rx = Record<keyof typeof eyes, Partial<Record<Measure, number>>> & {
  id: string; examiner: string; examinedOn: string; source: string; notes?: string;
};
const input = 'rounded-lg border border-slate-300 bg-white px-3 py-2 w-full';
const button = 'rounded-lg bg-teal-700 px-4 py-2 text-white disabled:opacity-50';
const title = (r: Rx) => r.examinedOn.slice(0,10) + ' · ' + r.examiner + ' · ' + r.id.slice(0,8);
const display = (v: number | undefined, k: Measure) => v == null ? '—' :
  k === 'axis' ? v + '°' : (v > 0 && k !== 'pd' ? '+' : '') + v.toFixed(2);

export function OpticalFiles() {
  const user = useAuthStore(s => s.user);
  const active = useBusinessTerminology().type === 'OPTICAL';
  const scope = [user?.companyId,user?.branchId,user?.id].join('/');
  const config = useQuery({ queryKey: ['optical-files',scope], enabled: !!user && active,
    queryFn: async () => (await axios.get('/api/settings/optical/config')).data, retry: false, gcTime: 0 });
  if (!active || !user) return <Navigate to="/dashboard" replace />;
  if (config.isError) return <p role="alert">تعذر التحقق من نشاط الشركة.</p>;
  if (!config.data) return <p>جارٍ التحميل…</p>;
  return <Files key={scope} scope={scope} />;
}

function Files({scope}: {scope: string}) {
  const [search,setSearch] = useState('');
  const [page,setPage] = useState(1);
  const [customer,select] = useState<Customer | null>(null);
  const [modal,open] = useState(false);
  const list = useQuery<{ items: Customer[]; total: number }>({
    queryKey: ['optical-customers', scope, search, page], gcTime: 0, enabled: !customer,
    queryFn: () => customersApi.getAll({search,page,limit:10}),
  });
  return <main dir="rtl" className="max-w-5xl mx-auto p-5 space-y-4 text-slate-800">
    <Link to="/optical" className="text-teal-700">مركز البصريات</Link>
    <h1 className="text-2xl font-bold">ملفات العملاء ومقاسات النظر</h1>
    {customer ? <FileView key={customer.id} customer={customer} scope={scope} back={() => select(null)} /> : <>
      <div className="flex gap-3"><input className={input} placeholder="بحث بالاسم أو الهاتف" value={search}
        onChange={e => {setSearch(e.target.value); setPage(1);}} />
        <button className={button + ' whitespace-nowrap'} onClick={() => open(true)}>عميل جديد</button></div>
      {list.isError && <p role="alert">تعذر تحميل العملاء.</p>}
      {list.isLoading && <p>جارٍ البحث…</p>}
      {list.data?.items.length === 0 && <p>لا توجد نتائج.</p>}
      {list.data?.items.map(c => <button key={c.id} className="w-full bg-white rounded-xl border p-4 flex flex-wrap justify-between gap-2 hover:border-teal-500" onClick={() => select(c)}>
        <strong>{c.name}</strong><span dir="ltr">{c.phone}</span><span>{c.branch?.name}</span><span className="text-teal-700">فتح الملف ←</span>
      </button>)}
      <div className="flex gap-4"><button disabled={page===1} onClick={()=>setPage(page-1)}>السابق</button>{page}
        <button disabled={page*10 >= (list.data?.total ?? 0)} onClick={()=>setPage(page+1)}>التالي</button></div>
      <CustomerFormModal isOpen={modal} onClose={()=>open(false)} onSuccess={c=>{if(c?.id) select(c);}} />
    </>}
  </main>;
}

function FileView({customer:c,scope,back}: {customer:Customer;scope:string;back:()=>void}) {
  const url = '/api/optical/customers/' + encodeURIComponent(c.id) + '/prescriptions';
  const history = useQuery<Rx[]>({ queryKey:['optical-history',scope,c.id], gcTime:0, retry:false,
    refetchOnWindowFocus:false, queryFn:async () => (await axios.get<Rx[]>(url)).data });
  const [editing,edit] = useState(false);
  const [saving,save] = useState(false);
  const [error,setError] = useState('');
  const [selected,pick] = useState('');
  const [other,compare] = useState('');
  const records = history.data ?? [];
  const current = records.find(r=>r.id===selected) ?? records[0];
  const previous = records.find(r=>r.id===other && r!==current);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return;
    const data = new FormData(e.currentTarget);
    const values = (eye:string) => Object.fromEntries(measures.flatMap(k=>{
      const raw = String(data.get(eye+k) ?? '').trim();
      return raw ? [[k, Number(raw)]] : [];
    }));
    save(true); setError('');
    try {
      const {data:rx} = await axios.post<Rx>(url, {
        examiner:data.get('examiner'), examinedOn:data.get('date'), source:data.get('source'),
        notes:data.get('notes'), rightEye:values('rightEye'), leftEye:values('leftEye'),
      });
      pick(rx.id); compare(current?.id ?? ''); edit(false);
      await history.refetch();
    } catch (err) {
      const msg = axios.isAxiosError(err) && err.response?.data?.message;
      setError(typeof msg==='string' ? msg : 'تعذر تأكيد الحفظ. راجع السجل والحقول قبل إعادة المحاولة.');
    } finally {save(false);}
  }
  return <>
    <section className="bg-teal-900 text-white p-5 rounded-xl space-y-2">
      <h2 className="text-xl font-bold">{c.name} · <bdi>{c.phone}</bdi></h2>
      <p>{c.branch?.name} · رقم الملف <bdi>{c.id}</bdi></p>
      <button disabled={saving} onClick={()=>{if(!editing || window.confirm('مغادرة الملف دون حفظ الوصفة؟')) back();}}>العودة للعملاء</button>
    </section>
    {history.isError ? <p role="alert">تعذر تحميل الوصفات. <button onClick={()=>history.refetch()}>إعادة التحميل</button></p> :
      history.isLoading ? <p>جارٍ فتح السجل…</p> : <>
      {!editing && c.isActive && <button className={button} onClick={()=>{edit(true);setError('');}}>إضافة وصفة جديدة</button>}
      {editing && <form onSubmit={submit} autoComplete="off" className="rounded-xl border p-4 bg-white space-y-4">
        <fieldset disabled={saving} className="space-y-4">
          <div className="grid sm:grid-cols-3 gap-3">
            <label>تاريخ الفحص<input type="date" name="date" required className={input}/></label>
            <label>اسم الفاحص<input name="examiner" required pattern=".*\S.*" maxLength={120} className={input}/></label>
            <label>مصدر الوصفة<select name="source" required className={input}><option value="">اختر المصدر</option>
              <option value="INTERNAL">داخلية</option><option value="EXTERNAL">خارجية</option></select></label>
          </div>
          <p className="text-sm">أدخل SPH لكل عين، واكتب 0 للقيمة الصفرية. اترك المقاسات غير المدونة فارغة. قياس PD لكل عين بالملليمتر.</p>
          {eyeKeys.map(eye=><fieldset key={eye}><legend className="font-bold">{eyes[eye]}</legend>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">{measures.map(k=><label key={k}>{k.toUpperCase()}
              <input dir="ltr" className={input} name={eye+k} type="number" step={k==='axis'?1:0.01} required={k==='sph'}
                min={k==='axis'?0:k==='pd'?0.01:undefined} max={k==='axis'?180:undefined}/></label>)}</div></fieldset>)}
          <label className="block">ملاحظات<textarea name="notes" maxLength={600} className={input}/></label>
          {error && <p role="alert" className="text-red-700">{error}</p>}
          <button className={button}>{saving?'جارٍ الحفظ…':'حفظ كوصفة مستقلة'}</button>
          <button type="button" className="mx-4" onClick={()=>edit(false)}>إلغاء</button>
        </fieldset>
      </form>}
      {!current ? <p>لا توجد وصفات محفوظة لهذا العميل.</p> : <section className="bg-white p-4 rounded-xl border space-y-4">
        <h2 className="font-bold">سجل الوصفات ({records.length})</h2>
        <div className="grid sm:grid-cols-2 gap-3">
          <label>الوصفة المعروضة<select className={input} value={current.id} onChange={e=>{pick(e.target.value);compare('');}}>
            {records.map(r=><option key={r.id} value={r.id}>{title(r)}</option>)}</select></label>
          <label>المقارنة مع<select className={input} value={previous?.id ?? ''} onChange={e=>compare(e.target.value)}>
            <option value="">عرض وصفة واحدة</option>{records.filter(r=>r!==current).map(r=><option key={r.id} value={r.id}>{title(r)}</option>)}</select></label>
        </div>
        <div className="overflow-x-auto"><table className="w-full text-center text-sm">
          <thead><tr><th>العين</th><th>تاريخ الفحص</th>{measures.map(k=><th className="p-2" key={k}>{k.toUpperCase()}</th>)}</tr></thead>
          <tbody>{eyeKeys.map(eye=><React.Fragment key={eye}>{[current,previous].map((r,i)=>r &&
            <tr key={r.id} className="border-t"><th className="p-2 whitespace-nowrap">{eyes[eye]}</th><td>{r.examinedOn.slice(0,10)} · {r.id.slice(0,8)}</td>
              {measures.map(k=><td key={k} dir="ltr" className={!i && previous && r[eye][k]!==previous[eye][k]?'bg-amber-100 font-bold p-2':'p-2'}>{display(r[eye][k],k)}</td>)}</tr>)}</React.Fragment>)}</tbody>
        </table></div>
        {previous && <p className="text-sm">التظليل يبيّن اختلاف القيم. الشرطة تعني أن القياس غير مسجل.</p>}
        {[current,previous].map(r=>r && <p key={r.id} className="border-t pt-2 break-words">{title(r)} · {r.source==='INTERNAL'?'داخلية':'خارجية'}<br/>{r.notes}</p>)}
      </section>}
      {!editing && current && <OpticalOrders key={current.id} scope={scope} customerId={c.id} active={c.isActive} rx={current} />}
    </>}
  </>;
}
