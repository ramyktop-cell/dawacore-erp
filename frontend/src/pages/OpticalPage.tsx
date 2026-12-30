import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, Navigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import axios from 'axios';
import { useAuthStore } from '../stores/auth.store';
import { Workshop } from './OpticalWorkshop';
import { opticalModes } from '../utils/business-terminology';
import { useBusinessTerminology } from '../hooks/useBusinessTerminology';

type Config = { mode: keyof typeof opticalModes; internal: boolean; external: boolean };

export function OpticalPage() {
  const user = useAuthStore(s => s.user);
  const active = useBusinessTerminology().type === 'OPTICAL';
  const config = useQuery({
    queryKey: ['optical-config', user?.companyId, user?.id],
    enabled: active && !!user?.companyId,
    queryFn: async () => (await axios.get<Config>('/api/settings/optical/config')).data,
    retry: false, gcTime: 0,
  });
  if (!active || !user?.companyId) return <Navigate to="/pos" replace />;
  if (config.isError) return <p role="alert" className="p-6">تعذر التحقق من إعدادات البصريات. <button onClick={() => config.refetch()}>إعادة المحاولة</button></p>;
  if (!config.data) return <p className="p-6">جارٍ تحميل إعدادات البصريات…</p>;
  const { mode, internal, external } = config.data;
  return <main dir="rtl" className="max-w-4xl mx-auto p-5 space-y-5">
    <header className="bg-teal-900 text-white p-6 rounded-2xl">
      <p className="text-teal-100">{user.companyName} · {user.branchName}</p>
      <h1 className="font-bold text-2xl my-2">مركز البصريات</h1>
      <p>{opticalModes[mode]}</p>
    </header>
    <div className="grid gap-3 sm:grid-cols-3">
      <Link className="rounded-xl bg-teal-700 text-white p-4 font-bold" to="/pos">بيع مباشر</Link>
      <Link className="rounded-xl border bg-white p-4" to="/medicines">الإطارات والعدسات</Link>
      <Link className="rounded-xl border bg-white p-4" to="/sales/invoices">فواتير البيع</Link>
    </div>
    {['SUPER_ADMIN','COMPANY_ADMIN','BRANCH_MANAGER'].includes(user.role) &&
      <Link to="/optical/files" className="block bg-white border border-teal-200 rounded-xl p-4 text-teal-800 font-bold">ملفات العملاء والوصفات وطلبات النظارات ←</Link>}
    {(internal || external) && ['SUPER_ADMIN','COMPANY_ADMIN','BRANCH_MANAGER'].includes(user.role) &&
      <Workshop internal={internal} external={external} key={[user.companyId,user.branchId,user.id].join('/')} scope={[user.companyId,user.branchId,user.id].join('/')} />}
    {(internal || external) && <Worksheet key={[user.companyId, user.id, mode].join('/')} config={config.data} />}
  </main>;
}

function Worksheet({ config }: { config: Config }) {
  const user = useAuthStore(s => s.user);
  const [external, setExternal] = useState(!config.internal);
  const [fields, setFields] = useState<Record<string, string>>({});
  const rows = [
    ['reference', 'مرجع الطلب أو الفاتورة'],
    external ? ['lab', 'اسم المعمل الخارجي'] : ['technician', 'اسم الفني المسؤول'],
    ['frame', 'الإطار والموديل والمقاس'], ['lenses', 'نوع العدسات ومواصفاتها'],
    ['due', 'موعد التسليم'], ['notes', 'ملاحظات التجهيز'],
  ];
  const heading = external ? 'طلب تجهيز لدى معمل خارجي' : 'أمر تجهيز داخلي';
  return <form className="rounded-2xl border bg-white p-5 space-y-4" onSubmit={e => { e.preventDefault(); window.print(); }}>
    <h2 className="font-bold text-lg">ورقة تجهيز نظارة</h2>
    <p className="text-sm text-slate-600">للطباعة فقط. لا تُحفظ المدخلات ولا تتغير الأرصدة. أرفق الوصفة المعتمدة عند الحاجة.</p>
    {config.internal && config.external && <div className="flex gap-3">
      {[false,true].map(v => <button key={String(v)} type="button" aria-pressed={v === external}
        onClick={() => setExternal(v)} className={v === external ? 'rounded-xl bg-teal-700 text-white p-3' : 'rounded-xl border p-3'}>
        {v ? 'معمل خارجي' : 'معمل داخلي'}</button>)}
    </div>}
    <div className="grid gap-4 sm:grid-cols-2">
      {rows.map(([key,label]) => <label className="text-sm" key={key}>{label}
        <input className="w-full border rounded-lg p-3 mt-1" type={key === 'due' ? 'date' : 'text'}
          maxLength={150} required={key !== 'notes'} pattern={key === 'due' ? undefined : '.*\\S.*'}
          value={fields[key] || ''} onChange={e => setFields({...fields,[key]:e.target.value})} />
      </label>)}
    </div>
    <button type="submit" className="bg-teal-700 text-white p-3 rounded-lg">طباعة {heading}</button>
    {createPortal(<article id="optical-print" dir="rtl">
      <style>{`#optical-print{display:none}@media print{body > *:not(#optical-print){display:none!important}#optical-print{display:block!important;color:black;padding:1cm;line-height:2;overflow-wrap:anywhere}#optical-print p{border-bottom:1px solid #ccc;padding:8px}}`}</style>
      <h1>{user?.companyName} · {user?.branchName}</h1><h2>{heading}</h2>
      {rows.map(([key,label]) => <p key={key}><strong>{label} </strong>{fields[key]}</p>)}
      <p>توقيع المستلم ................................... توقيع المراجع ...................................</p>
    </article>, document.body)}
  </form>;
}
