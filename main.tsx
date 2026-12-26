import { useEffect, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { createClient } from '@supabase/supabase-js'
import './style.css'
import logo from './logo.png'

const db = createClient('https://gmbvqyqdhxihudymtzxp.supabase.co', 'sb_publishable_Mqsea9tJu6ofiDyePZcahQ_G8gEdtnA')
type Access = { roles: string[]; permissions: string[] }
const money = (n: number) => 'GH₵ ' + Number(n).toLocaleString('en-GH', { minimumFractionDigits: 2 })
const values = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); return Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string> }

function useRows(table: string, select = '*', dep = 0) {
  const [s, set] = useState<{ rows: any[]; loading: boolean; error?: string }>({ rows: [], loading: true })
  useEffect(() => { (table === 'financial_transactions' ? db.from(table).select(select).order('created_at', { ascending: false }) : db.from(table).select(select)).limit(200).then(r => set({ rows: (r.data as any[]) ?? [], loading: false, error: r.error?.message })) }, [table, select, dep])
  return s
}
const State = ({ s, empty }: { s: { rows: any[]; loading: boolean; error?: string }; empty: string }) =>
  <p className="py-2 text-gray-500">{s.loading ? 'Loading…' : s.error ?? (s.rows.length ? '' : empty)}</p>

function Login() {
  const [msg, setMsg] = useState(''), [see, setSee] = useState(false), [busy, setBusy] = useState(false)
  return <main className="flex min-h-screen flex-col bg-forest">
    <div className="px-6 pt-12 pb-8 text-white"><p className="text-xl font-light">Welcome to</p><p className="text-2xl font-bold">Samcious Susu</p></div>
    <div className="flex-1 rounded-t-[3rem] bg-white px-6 pt-8 pb-10">
      <div className="mx-auto max-w-sm">
        <img src={logo} alt="Samcious Susu Savings and Loan" className="mx-auto mb-8 w-64" />
        <form className="space-y-4" onSubmit={async e => { const v = values(e); setBusy(true); const { error } = await db.auth.signInWithPassword({ email: v.email, password: v.password }); setBusy(false); setMsg(error?.message ?? '') }}>
          <input name="email" type="email" aria-label="Email" placeholder="Email" autoComplete="username" required />
          <div className="relative"><input name="password" type={see ? 'text' : 'password'} aria-label="Password" placeholder="Password" autoComplete="current-password" required />
            <button type="button" className="absolute inset-y-0 right-0 px-4 text-sm font-semibold text-forest" onClick={() => setSee(!see)}>{see ? 'Hide' : 'Show'}</button></div>
          <button className="btn w-full !rounded-full" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
          <p role="alert" className="text-center text-red-700">{msg}</p>
        </form>
        <p className="mt-6 text-center text-sm text-gray-500">Staff access only</p>
      </div>
    </div>
  </main>
}

const icons: Record<string, string> = {
  Home: 'M3 11l9-8 9 8M5 10v10h14V10', Customers: 'M16 20v-2a4 4 0 00-8 0v2M12 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7',
  Transactions: 'M7 7h13l-4-4M17 17H4l4 4', Approvals: 'M5 12l4 4L19 6', Staff: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  Deposit: 'M12 4v12M7 11l5 5 5-5M5 20h14', Withdraw: 'M12 16V4M7 9l5-5 5 5M5 20h14', Out: 'M12 3v9M7 6a8 8 0 1010 0', Eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 100-6 3 3 0 000 6', Bell: 'M6 17v-6a6 6 0 0112 0v6l2 2H4zM10 22h4' }
const Round = ({ n, label, onClick }: { n: string; label: string; onClick: () => void }) => <button onClick={onClick} className="flex flex-col items-center gap-2 text-center text-sm leading-tight text-gray-700"><span className="grid h-14 w-14 place-items-center rounded-full bg-forest text-gold shadow"><Icon n={n} /></span>{label}</button>
const Icon = ({ n }: { n: string }) => <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={icons[n]} /></svg>
const Avatar = ({ name }: { name: string }) => <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-mint font-bold text-forest">{name.split(' ').map(w => w[0]).slice(0, 2).join('').toUpperCase()}</span>

function Home({ can, go, me, last, signOut }: { can: (p: string) => boolean; go: (t: string, type?: string) => void; me: string; last?: string; signOut: () => void }) {
  const staff = useRows('staff_profiles', 'id,full_name')
  const t = useRows('financial_transactions', 'id,txn_type,amount,status,created_at,customers(full_name)')
  const [hide, setHide] = useState(true), [view, setView] = useState('Recent activities')
  const name = staff.rows.find(r => r.id === me)?.full_name ?? 'Colleague'
  const days = [...Array(7)].map((_, i) => new Date(Date.now() - (6 - i) * 864e5).toISOString().slice(0, 10))
  const total = (k: string, d: string) => t.rows.filter(r => r.txn_type === k && r.status === 'posted' && r.created_at.startsWith(d)).reduce((a, r) => a + Math.round(r.amount * 100), 0) / 100
  const week = days.map(d => total('deposit', d)), max = Math.max(...week, 1)
  const wait = t.rows.filter(r => r.status === 'pending').length
  const amount = (n: number) => t.loading ? '…' : t.error ? '—' : hide ? 'GH₵ XXXX.XX' : money(n)
  return <div>
    <section className="bg-forest px-5 pt-8 pb-16 text-white md:rounded-t-3xl">
      <div className="flex items-center gap-3"><Avatar name={name} />
        <p className="flex-1 font-light">Welcome,<b className="block text-lg">{name}</b>{last && <small className="block text-emerald-100">Last sign in {new Date(last).toLocaleString('en-GH', { dateStyle: 'medium', timeStyle: 'short' })}</small>}</p>
        {can('transactions.approve') && <button className="relative p-2 text-gold" aria-label={`${wait} waiting for approval`} onClick={() => go('Approvals')}><Icon n="Bell" />{wait > 0 && <span className="absolute top-0 right-0 rounded-full bg-red-600 px-1.5 text-xs text-white">{wait}</span>}</button>}
        <button className="p-2 text-gold" aria-label="Sign out" onClick={signOut}><Icon n="Out" /></button></div>
    </section>
    <section className="-mt-10 rounded-t-[3rem] rounded-b-3xl bg-white px-5 py-6 text-center shadow-md">
      <p>Deposits today</p>
      <p className="mt-3 flex items-center justify-center gap-3 text-2xl font-semibold tabular-nums">{amount(total('deposit', days[6]))}<button aria-label={hide ? 'Show amounts' : 'Hide amounts'} aria-pressed={!hide} className={hide ? 'p-2 text-gray-400' : 'p-2 text-forest'} onClick={() => setHide(!hide)}><Icon n="Eye" /></button></p>
      <p className="text-sm text-gray-500">Withdrawals {amount(total('withdrawal', days[6]))}</p>
    </section>
    <div className="px-5">
      {t.error && <p role="alert" className="mt-3 text-red-700">{t.error}</p>}
      <h2 className="mt-6 mb-3 font-bold">Quick access</h2>
      <div className="grid grid-cols-4 gap-2">
        {can('savings.deposit') && <Round n="Deposit" label="Deposit" onClick={() => go('Transactions', 'deposit')} />}
        {can('savings.withdraw') && <Round n="Withdraw" label="Withdraw" onClick={() => go('Transactions', 'withdrawal')} />}
        {(can('customers.view') || can('customers.view_assigned') || can('customers.register')) && <Round n="Customers" label="Customers" onClick={() => go('Customers')} />}
        {can('transactions.approve') && <Round n="Approvals" label="Approvals" onClick={() => go('Approvals')} />}
      </div>
      <div className="mt-6 flex rounded-full bg-gray-200 p-1">{['Recent activities', 'This week'].map(v => <button key={v} aria-pressed={v === view} onClick={() => setView(v)} className={`min-h-11 flex-1 rounded-full ${v === view ? 'bg-forest text-white' : 'text-gray-500'}`}>{v}</button>)}</div>
      {view === 'This week' ? <div className="mt-4 flex h-40 items-end gap-2" aria-label="Deposits, last 7 days">{days.map((d, i) => <div key={d} className="flex h-full flex-1 flex-col justify-end text-center text-xs text-gray-500" title={hide ? undefined : money(week[i])}><div className={`rounded-t-md ${i === 6 ? 'bg-gold' : 'bg-emerald-700'}`} style={{ height: `${Math.max(week[i] / max * 85, 2)}%` }} />{new Date(d).toLocaleDateString('en-GH', { weekday: 'short' })}</div>)}</div>
        : <><State s={t} empty="No transactions yet. New deposits will appear here." />
          {t.rows.slice(0, 10).map(r => <div className="row" key={r.id}><span className="flex items-center gap-3"><Avatar name={r.customers?.full_name ?? 'Customer'} /><span>{r.customers?.full_name ?? 'Customer'}<small className="block text-gray-500 capitalize">{r.txn_type}, {r.status}</small></span></span><b>{money(r.amount)}</b></div>)}</>}
    </div>
  </div>
}

const fields: [string, string, string?][] = [['customer_code', 'Customer ID'], ['full_name', 'Full name'], ['date_of_birth', 'Date of birth', 'date'], ['gender', 'Gender'], ['id_type', 'ID type'], ['id_number', 'ID number'], ['phone', 'Phone', 'tel'], ['alt_phone', 'Alternative phone', 'tel'], ['residential_address', 'Residential address'], ['digital_address', 'Digital address'], ['occupation', 'Occupation'], ['employer', 'Employer or business'], ['next_of_kin', 'Next of kin'], ['next_of_kin_phone', 'Next of kin phone', 'tel'], ['status', 'Status']]
const choices: Record<string, string[]> = { gender: ['Female', 'Male'], id_type: ['Ghana Card', 'Passport', 'Voter ID', "Driver's licence"], status: ['active', 'inactive'] }
const sections: [string, string[]][] = [['Identity', ['customer_code', 'full_name', 'date_of_birth', 'gender', 'id_type', 'id_number']], ['Contact and address', ['phone', 'alt_phone', 'residential_address', 'digital_address']], ['Work and next of kin', ['occupation', 'employer', 'next_of_kin', 'next_of_kin_phone', 'status']]]
const required = ['full_name', 'phone', 'residential_address', 'digital_address', 'id_type', 'id_number']
const phoneRule = { pattern: '0[0-9]{9}', maxLength: 10, inputMode: 'numeric' as const, placeholder: '0241234567', title: '10 digits starting with 0' }
const rules: Record<string, Record<string, any>> = {
  customer_code: { pattern: '[A-Za-z0-9\\-]{3,20}', placeholder: 'Leave blank to generate', title: '3 to 20 letters, numbers or hyphens' },
  phone: phoneRule, alt_phone: phoneRule, next_of_kin_phone: phoneRule,
  residential_address: { minLength: 5, placeholder: 'House number, street, town' },
  digital_address: { pattern: '[A-Z][A-Z0-9]-[0-9]{3,5}-[0-9]{4}', placeholder: 'GA-183-8164', title: 'GhanaPost format, such as GA-183-8164' } }
const cardRule = { pattern: 'GHA-[0-9]{9}-[0-9]', maxLength: 15, placeholder: 'GHA-123456789-0', title: 'Ghana Card format: GHA-123456789-0' }
const cardFormat = (x: string) => { const d = x.replace(/\D/g, '').slice(0, 10); return d ? 'GHA-' + d.slice(0, 9) + (d.length > 9 ? '-' + d.slice(9) : '') : '' }

function CustomerForm({ initial, onSaved, onCancel }: { initial?: any; onSaved: () => void; onCancel: () => void }) {
  const [msg, setMsg] = useState(''), [busy, setBusy] = useState(false), [idType, setIdType] = useState<string>(initial?.id_type ?? 'Ghana Card')
  const info = Object.fromEntries(fields.map(f => [f[0], f]))
  return <form className="space-y-3" onSubmit={async e => {
    const v: Record<string, string | null> = Object.fromEntries(Object.entries(values(e)).map(([k, x]) => [k, x.trim() || null]))
    if (initial) delete v.customer_code
    setBusy(true); setMsg('')
    const r = initial ? await db.from('customers').update(v).eq('id', initial.id).select('id') : await db.from('customers').insert(v).select('id')
    setBusy(false)
    if (r.error) setMsg(r.error.code !== '23505' ? r.error.message : r.error.message.includes('code') ? 'That customer ID is already in use.' : 'A customer with this ID number is already registered.')
    else if (!r.data?.length) setMsg('You are not allowed to change this customer.')
    else onSaved() }}>
    <p className="text-sm text-gray-500">Fields marked <span className="text-red-700">*</span> are required.</p>
    {sections.map(([title, keys]) => <fieldset key={title} className="card space-y-3"><legend className="sr-only">{title}</legend>
      <h3 className="border-b-2 border-gold pb-2 font-bold text-forest">{title}</h3>
      {keys.filter(k => initial || k !== 'status').map(k => { const [, label, type] = info[k], req = required.includes(k), card = k === 'id_number' && idType === 'Ghana Card'
        return <label key={k} className="block text-sm font-medium text-gray-700">{label}{req && <span className="text-red-700"> *</span>}
          {choices[k] ? <select name={k} required={req} defaultValue={initial?.[k] ?? (k === 'status' ? 'active' : k === 'id_type' ? 'Ghana Card' : '')} onChange={k === 'id_type' ? e => setIdType(e.target.value) : undefined}>{k === 'gender' && <option value="">Choose</option>}{choices[k].map(o => <option key={o}>{o}</option>)}</select>
            : <input name={k} type={type ?? 'text'} required={req} defaultValue={initial?.[k] ?? ''} disabled={!!initial && k === 'customer_code'} {...(card ? cardRule : rules[k])}
              onInput={e => { const i = e.currentTarget; if (card) i.value = cardFormat(i.value); else if (k === 'digital_address' || k === 'customer_code') i.value = i.value.toUpperCase() }} />}</label> })}
    </fieldset>)}
    <p role="alert" className="text-red-700">{msg}</p>
    <button className="btn w-full" disabled={busy}>{busy ? 'Saving…' : initial ? 'Save changes' : 'Register customer'}</button>
    <button type="button" className="w-full py-2 text-forest underline" onClick={onCancel}>Cancel</button>
  </form>
}

function Loans({ c, can, me, loans, schedule, reload, n }: { c: any; can: (p: string) => boolean; me: string; loans: any[]; schedule: any[]; reload: () => void; n: number }) {
  const products = useRows('loan_products', '*', n)
  const [msg, setMsg] = useState(''), [busy, setBusy] = useState(false), [key, setKey] = useState(() => crypto.randomUUID())
  const run = async (job: () => PromiseLike<{ error: { message: string } | null }>, ok: string) => { setBusy(true); const { error } = await job(); setBusy(false); setMsg(error?.message ?? ok); if (!error) { setKey(crypto.randomUUID()); reload() } return !error }
  const active = products.rows.filter(p => p.is_active)
  return <div className="space-y-3">
    <p role="status" className="text-forest">{msg}</p>
    {loans.map(l => { const owed = owing(schedule, l.id), next = schedule.filter(r => r.loan_id === l.id && +r.paid < +r.principal + +r.interest).sort((x, y) => x.n - y.n)[0]
      return <div className="card space-y-2" key={l.id}>
        <p className="flex justify-between"><b>{money(l.approved ?? l.requested)}</b><span className="capitalize text-gray-500">{l.status}</span></p>
        {l.status === 'disbursed' && <p className="text-sm">Still owing {money(owed)}{next && `. Next payment due ${next.due_date}`}</p>}
        {l.status === 'pending' && can('loans.approve') && (l.created_by === me ? <p className="text-sm text-gray-500">Another staff member must approve this.</p>
          : <div className="flex gap-2"><button className="btn flex-1" disabled={busy} onClick={() => confirm('Approve this loan?') && run(() => db.rpc('decide_loan', { p_id: l.id, p_approve: true }), 'Loan approved')}>Approve</button>
            <button className="flex-1 text-red-700" disabled={busy} onClick={() => confirm('Reject this loan?') && run(() => db.rpc('decide_loan', { p_id: l.id, p_approve: false }), 'Loan rejected')}>Reject</button></div>)}
        {l.status === 'approved' && can('loans.disburse') && <button className="btn w-full" disabled={busy} onClick={() => confirm(`Pay out ${money(l.approved)}, less any fees?`) && run(() => db.rpc('disburse_loan', { p_id: l.id }), 'Loan paid out')}>Pay out loan</button>}
        {l.status === 'disbursed' && can('loans.repay') && <form className="flex gap-2" onChange={() => setKey(crypto.randomUUID())} onSubmit={async e => { const form = e.currentTarget, v = values(e); if (!confirm(`Record repayment of ${money(+v.amount)}?`)) return; if (await run(() => db.rpc('record_repayment', { p_loan: l.id, p_amount: v.amount, p_key: key }), 'Repayment recorded')) form.reset() }}>
          <input name="amount" type="number" step="0.01" min="0.01" placeholder="Amount (GH₵)" aria-label="Repayment amount" required /><button className="btn" disabled={busy}>Repay</button></form>}
      </div> })}
    {!loans.length && <p className="text-gray-500">No loans yet.</p>}
    {can('loans.create') && active.length > 0 && <form className="card space-y-2" onSubmit={async e => { const form = e.currentTarget, v = values(e); if (await run(() => db.rpc('apply_loan', { p_customer: c.id, p_product: v.product, p_amount: v.amount, p_periods: +v.periods }), 'Loan application saved')) form.reset() }}>
      <h3 className="font-bold text-forest">New loan</h3>
      <select name="product" aria-label="Loan type">{active.map(p => <option key={p.id} value={p.id}>{p.name}: {p.rate_percent}% per {p.frequency} period</option>)}</select>
      <input name="amount" type="number" step="0.01" min="1" placeholder="Loan amount (GH₵)" aria-label="Loan amount" required />
      <input name="periods" type="number" min="1" placeholder="Number of repayments" aria-label="Number of repayments" required />
      <button className="btn w-full" disabled={busy}>Apply for loan</button></form>}
    {!products.loading && !active.length && (can('settings.manage') ? <form className="card space-y-2" onSubmit={async e => { const v = values(e); await run(() => db.from('loan_products').insert({ name: v.name, method: v.method, rate_percent: v.rate, frequency: v.frequency, max_periods: +v.max }), 'Loan type created') }}>
      <h3 className="font-bold text-forest">Create your first loan type</h3>
      <input name="name" placeholder="Name, such as Business loan" aria-label="Name" required />
      <input name="rate" type="number" step="0.01" min="0" max="100" placeholder="Interest % per repayment period" aria-label="Interest rate" required />
      <select name="method" aria-label="Interest method"><option value="flat">Flat interest</option><option value="reducing">Reducing balance</option></select>
      <select name="frequency" aria-label="Repayment frequency">{['daily', 'weekly', 'biweekly', 'monthly'].map(f => <option key={f}>{f}</option>)}</select>
      <input name="max" type="number" min="1" max="1000" placeholder="Most repayments allowed" aria-label="Most repayments allowed" required />
      <button className="btn w-full" disabled={busy}>Create loan type</button></form> : <p className="text-gray-500">Ask your administrator to set up a loan type.</p>)}
  </div>
}
const owing = (rows: any[], id: string) => rows.filter(r => r.loan_id === id).reduce((a, r) => a + Math.round((+r.principal + +r.interest - +r.paid + +(r.penalty ?? 0) - +(r.penalty_paid ?? 0)) * 100), 0) / 100

function Profile({ c, can, me }: { c: any; can: (p: string) => boolean; me: string }) {
  const [n, setN] = useState(0), [view, setView] = useState('Savings')
  const a = useRows('account_balances', '*'), t = useRows('financial_transactions', '*'), l = useRows('loans', '*', n), sc = useRows('loan_schedule', '*', n)
  const account = a.rows.find(r => r.customer_id === c.id), history = t.rows.filter(r => r.customer_id === c.id), loans = l.rows.filter(r => r.customer_id === c.id)
  const debt = loans.filter(x => x.status === 'disbursed').reduce((sum, x) => sum + owing(sc.rows, x.id), 0)
  return <>
    <section className="grid grid-cols-2 gap-3 rounded-3xl bg-forest p-5 text-white">
      <p className="text-sm text-emerald-100">Savings<b className="block text-xl text-white">{a.loading ? '…' : account ? money(account.balance) : '—'}</b>{account?.account_number}</p>
      <p className="text-sm text-emerald-100">Loan owing<b className="block text-xl text-gold">{l.loading || sc.loading ? '…' : l.error || sc.error ? '—' : money(debt)}</b></p>
    </section>
    <div className="flex rounded-full bg-gray-200 p-1">{['Savings', 'Loans', 'Details'].map(v => <button key={v} aria-pressed={v === view} onClick={() => setView(v)} className={`min-h-11 flex-1 rounded-full ${v === view ? 'bg-forest text-white' : 'text-gray-500'}`}>{v}</button>)}</div>
    {view === 'Savings' && <section><State s={{ ...t, rows: history }} empty="No transactions yet." />
      {history.slice(0, 10).map(r => <div className="row" key={r.id}><span className="capitalize">{r.txn_type}, {r.status}<small className="block text-gray-500">{new Date(r.created_at).toLocaleString('en-GH')}</small></span><b>{money(r.amount)}</b></div>)}</section>}
    {view === 'Loans' && <Loans c={c} can={can} me={me} loans={loans} schedule={sc.rows} n={n} reload={() => setN(n + 1)} />}
    {view === 'Details' && <section className="card">{fields.filter(f => !['customer_code', 'full_name', 'status'].includes(f[0])).map(([k, label]) => <div className="row" key={k}><span className="text-gray-500">{label}</span><span>{c[k] ?? 'Not recorded'}</span></div>)}</section>}
  </>
}

function Customers({ can, me }: { can: (p: string) => boolean; me: string }) {
  const [n, setN] = useState(0), [q, setQ] = useState(''), [open, setOpen] = useState<string>(), [edit, setEdit] = useState<'new' | 'edit'>()
  const s = useRows('customers', '*', n)
  const c = s.rows.find(r => r.id === open)
  const saved = () => { setEdit(undefined); setN(n + 1) }
  if (edit) return <CustomerForm initial={edit === 'edit' ? c : undefined} onSaved={saved} onCancel={() => setEdit(undefined)} />
  if (c) return <div className="space-y-3">
    <button className="py-2 text-forest underline" onClick={() => setOpen(undefined)}>Back to customers</button>
    <div className="card flex items-center gap-3"><Avatar name={c.full_name} /><h2 className="flex-1 font-bold">{c.full_name}<small className="block font-normal text-gray-500">{c.customer_code}, {c.status}</small></h2>
      {can('customers.edit') && <button className="btn" onClick={() => setEdit('edit')}>Edit</button>}</div>
    <Profile c={c} can={can} me={me} />
  </div>
  const found = s.rows.filter(r => `${r.full_name} ${r.phone} ${r.customer_code}`.toLowerCase().includes(q.toLowerCase()))
  return <div>
    {can('customers.register') && <button className="btn mb-3 w-full" onClick={() => setEdit('new')}>Register new customer</button>}
    <input type="search" aria-label="Search customers" placeholder="Search name, phone or customer ID" value={q} onChange={e => setQ(e.target.value)} />
    <State s={s} empty="No customers yet. Register your first one." />
    {!!s.rows.length && !found.length && <p className="py-3 text-gray-500">No customer matches that search.</p>}
    {found.map(r => <button className="card mt-2 flex w-full items-center gap-3 text-left" key={r.id} onClick={() => setOpen(r.id)}><Avatar name={r.full_name} /><span className="font-semibold">{r.full_name}<small className="block font-normal text-gray-500">{r.customer_code}, {r.phone}</small></span></button>)}
  </div>
}

function Transactions({ can, start }: { can: (p: string) => boolean; start?: string }) {
  const [n, setN] = useState(0), [key, setKey] = useState(() => crypto.randomUUID()), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false)
  const c = useRows('customers', 'id,full_name,phone')
  const t = useRows('financial_transactions', '*,customers(full_name)', n)
  return <div>
    {(can('savings.deposit') || can('savings.withdraw')) && <form className="mb-4 space-y-2" onChange={() => setKey(crypto.randomUUID())} onSubmit={async e => {
      const form = e.currentTarget, v = values(e)
      if (!confirm(`Record ${v.type} of ${money(+v.amount)}?`)) return
      setBusy(true)
      const { data, error } = await db.rpc('record_transaction', { p_type: v.type, p_customer: v.customer, p_amount: v.amount, p_key: key })
      setBusy(false); setMsg(error?.message ?? `${data.reference}: ${data.status}`)
      if (!error) { form.reset(); setKey(crypto.randomUUID()); setN(n + 1) } }}>
      <select name="type" defaultValue={start}>{can('savings.deposit') && <option value="deposit">Deposit</option>}{can('savings.withdraw') && <option value="withdrawal">Withdrawal</option>}</select>
      <select name="customer" required><option value="">Choose customer</option>{c.rows.map(r => <option key={r.id} value={r.id}>{r.full_name} ({r.phone})</option>)}</select>
      <input name="amount" type="number" min="0.01" step="0.01" placeholder="Amount (GH₵)" required />
      <button className="btn" disabled={busy}>Record transaction</button><p>{msg}</p></form>}
    <State s={t} empty="No transactions yet." />
    {[...t.rows].sort((a, b) => b.created_at.localeCompare(a.created_at)).map(r => <div className="row" key={r.id}><span>{r.customers?.full_name ?? 'Customer'}<br /><small>{r.txn_type}, {r.status}, {new Date(r.created_at).toLocaleString('en-GH')}<br />{r.reference}</small></span><b>{money(r.amount)}</b></div>)}
  </div>
}

function Approvals({ me }: { me: string }) {
  const [n, setN] = useState(0), [msg, setMsg] = useState('')
  const t = useRows('financial_transactions', '*,customers(full_name),initiator:staff_profiles!financial_transactions_initiated_by_fkey(full_name)', n)
  const pending = t.rows.filter(r => r.status === 'pending')
  const decide = async (id: string, ok: boolean) => { if (!confirm(ok ? 'Approve this transaction?' : 'Reject this transaction?')) return; const { error } = await db.rpc('decide_transaction', { p_id: id, p_approve: ok }); setMsg(error?.message ?? (ok ? 'Approved' : 'Rejected')); setN(n + 1) }
  return <div><p>{msg}</p><State s={{ ...t, rows: pending }} empty="Nothing is waiting for approval." />
    {pending.map(r => <div className="row" key={r.id}><span>{r.customers?.full_name}: <b>{money(r.amount)}</b><br /><small>{r.txn_type} recorded by {r.initiator?.full_name ?? 'another staff member'}</small></span>
      {r.initiated_by === me ? <small>Someone else must approve this</small> : <span className="flex gap-2"><button className="btn" onClick={() => decide(r.id, true)}>Approve</button><button className="px-3 text-red-700" onClick={() => decide(r.id, false)}>Reject</button></span>}</div>)}
  </div>
}

function Staff() {
  const [n, setN] = useState(0), [msg, setMsg] = useState('')
  const staff = useRows('staff_profiles', 'id,full_name'), roles = useRows('roles'), links = useRows('staff_roles', '*', n)
  const toggle = async (staff_id: string, role_key: string, on: boolean) => {
    const r = on ? await db.from('staff_roles').insert({ staff_id, role_key }).select() : await db.from('staff_roles').delete().match({ staff_id, role_key }).select()
    setMsg(r.error?.message ?? (r.data?.length ? 'Roles saved' : 'You are not allowed to change that role')); setN(n + 1)
  }
  return <div><p>{msg}</p><State s={staff} empty="No staff yet." />
    {staff.rows.map(p => <fieldset key={p.id} className="border-b border-gray-200 py-3"><legend className="font-semibold">{p.full_name}</legend>
      {roles.rows.map(r => <label key={r.key} className="mr-4 inline-flex gap-2 py-2"><input type="checkbox" className="!w-auto" checked={links.rows.some(l => l.staff_id === p.id && l.role_key === r.key)} onChange={e => toggle(p.id, r.key, e.target.checked)} />{r.name}</label>)}
    </fieldset>)}</div>
}

function App() {
  const [user, setUser] = useState<string | null>(), [access, setAccess] = useState<Access>(), [tab, setTab] = useState('Home'), [err, setErr] = useState(''), [start, setStart] = useState<string>(), [last, setLast] = useState<string>()
  useEffect(() => { const { data } = db.auth.onAuthStateChange((_, s) => { setUser(s?.user.id ?? null); setLast(s?.user.last_sign_in_at) }); return () => data.subscription.unsubscribe() }, [])
  useEffect(() => { setAccess(undefined); setTab('Home'); if (user) db.rpc('my_access').then(r => { setErr(r.error?.message ?? ''); setAccess(r.data ?? undefined) }) }, [user])
  if (user === undefined) return <p className="p-6">Loading…</p>
  if (!user) return <Login />
  const out = <button className="px-3 py-2 underline" onClick={() => db.auth.signOut()}>Sign out</button>
  if (!access) return <div className="p-6">{err || 'Loading your access…'} {out}</div>
  const can = (p: string) => access.permissions.includes(p)
  if (!access.roles.length && !access.permissions.length) return <div className="p-6">Your account has no active access. Ask your administrator. {out}</div>
  const tabs = ['Home',
    (can('customers.view') || can('customers.view_assigned') || can('customers.register')) && 'Customers',
    (can('savings.deposit') || can('savings.withdraw') || can('savings.view') || can('transactions.view')) && 'Transactions',
    can('transactions.approve') && 'Approvals', can('staff.manage') && 'Staff'].filter(Boolean) as string[]
  return <div className="min-h-screen bg-stone-50 md:flex">
    {tab !== 'Home' && <header className="flex items-center gap-3 bg-forest px-4 py-4 text-white md:hidden"><img src={logo} alt="" className="h-10 rounded-md bg-white p-1" /><b className="text-lg">{tab}</b></header>}
    <nav className="fixed inset-x-0 bottom-0 z-10 flex border-t border-gray-200 bg-white pb-[env(safe-area-inset-bottom)] md:static md:w-60 md:shrink-0 md:flex-col md:gap-1 md:border-0 md:bg-forest md:p-3 md:text-white">
      <b className="hidden px-3 py-4 text-lg md:block">Samcious Susu</b>
      {tabs.map(x => <button key={x} onClick={() => { setStart(undefined); setTab(x) }} aria-current={x === tab ? 'page' : undefined} className={`flex min-h-14 flex-1 flex-col items-center justify-center gap-1 rounded-lg text-[11px] md:flex-none md:flex-row md:justify-start md:gap-3 md:px-3 md:text-base ${x === tab ? 'font-bold text-forest md:bg-gold' : 'text-gray-500 md:text-white'}`}><span className={x === 'Transactions' ? '-mt-8 grid h-14 w-14 place-items-center rounded-full border-4 border-white bg-forest text-gold shadow-lg md:m-0 md:h-6 md:w-6 md:border-0 md:bg-transparent md:text-inherit md:shadow-none' : ''}><Icon n={x} /></span>{x}</button>)}
      <span className="hidden md:block">{out}</span></nav>
    <main className="mx-auto w-full max-w-2xl pb-28 md:p-4">
      {tab === 'Home' ? <Home can={can} me={user} last={last} signOut={() => db.auth.signOut()} go={(x, type) => { setStart(type); setTab(x) }} />
        : <div className="p-4"><h1 className="mb-4 hidden text-2xl font-bold text-forest md:block">{tab}</h1>
          {tab === 'Customers' && <Customers can={can} me={user} />}{tab === 'Transactions' && <Transactions can={can} start={start} />}{tab === 'Approvals' && <Approvals me={user} />}{tab === 'Staff' && <Staff />}</div>}
    </main>
  </div>
}
createRoot(document.getElementById('root')!).render(<App />)
