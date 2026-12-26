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

const fields: [string, string, string?][] = [['full_name', 'Full name'], ['phone', 'Phone', 'tel'], ['alt_phone', 'Alternative phone', 'tel'], ['date_of_birth', 'Date of birth', 'date'], ['gender', 'Gender'], ['residential_address', 'Residential address'], ['digital_address', 'Digital address'], ['occupation', 'Occupation'], ['employer', 'Employer or business'], ['next_of_kin', 'Next of kin'], ['next_of_kin_phone', 'Next of kin phone', 'tel'], ['id_type', 'ID type'], ['id_number', 'ID number'], ['status', 'Status']]
const choices: Record<string, string[]> = { gender: ['Female', 'Male'], id_type: ['Ghana Card', 'Passport', 'Voter ID', "Driver's licence"], status: ['active', 'inactive'] }
const custNo = (n: number) => 'SS-' + String(n).padStart(5, '0')

function CustomerForm({ initial, onSaved, onCancel }: { initial?: any; onSaved: () => void; onCancel: () => void }) {
  const [msg, setMsg] = useState(''), [busy, setBusy] = useState(false)
  return <form className="card space-y-3" onSubmit={async e => {
    const v = Object.fromEntries(Object.entries(values(e)).map(([k, x]) => [k, x.trim() || null]))
    setBusy(true)
    const r = initial ? await db.from('customers').update(v).eq('id', initial.id).select('id') : await db.from('customers').insert(v).select('id')
    setBusy(false)
    if (r.error) setMsg(r.error.code === '23505' ? 'A customer with this ID number is already registered.' : r.error.message)
    else if (!r.data?.length) setMsg('You are not allowed to change this customer.')
    else onSaved() }}>
    {fields.filter(f => initial || f[0] !== 'status').map(([k, label, type]) => <label key={k} className="block text-sm text-gray-600">{label}
      {choices[k] ? <select name={k} defaultValue={initial?.[k] ?? (k === 'status' ? 'active' : '')}>{k !== 'status' && <option value="">Choose</option>}{choices[k].map(o => <option key={o}>{o}</option>)}</select>
        : <input name={k} type={type ?? 'text'} defaultValue={initial?.[k] ?? ''} required={k === 'full_name' || k === 'phone'} pattern={k === 'phone' ? '0[0-9]{9}' : undefined} title={k === 'phone' ? '10 digits starting with 0' : undefined} />}</label>)}
    <p role="alert" className="text-red-700">{msg}</p>
    <button className="btn w-full" disabled={busy}>{busy ? 'Saving…' : initial ? 'Save changes' : 'Register customer'}</button>
    <button type="button" className="w-full py-2 text-forest underline" onClick={onCancel}>Cancel</button>
  </form>
}

function Profile({ c }: { c: any }) {
  const a = useRows('account_balances', '*'), t = useRows('financial_transactions', '*')
  const accounts = a.rows.filter(r => r.customer_id === c.id), history = t.rows.filter(r => r.customer_id === c.id)
  return <>
    <section className="card"><h3 className="font-bold text-forest">Savings account</h3><State s={{ ...a, rows: accounts }} empty="No account you can view." />
      {accounts.map(r => <div className="row" key={r.account_id}><span>{r.account_number}</span><b>{money(r.balance)}</b></div>)}</section>
    <section className="card"><h3 className="font-bold text-forest">Recent transactions</h3><State s={{ ...t, rows: history }} empty="No transactions yet." />
      {history.slice(0, 10).map(r => <div className="row" key={r.id}><span className="capitalize">{r.txn_type}, {r.status}<small className="block text-gray-500">{new Date(r.created_at).toLocaleString('en-GH')}</small></span><b>{money(r.amount)}</b></div>)}</section>
    <section className="card"><h3 className="font-bold text-forest">Personal details</h3>
      {fields.slice(1).map(([k, label]) => <div className="row" key={k}><span className="text-gray-500">{label}</span><span>{c[k] ?? 'Not recorded'}</span></div>)}</section>
  </>
}

function Customers({ can }: { can: (p: string) => boolean }) {
  const [n, setN] = useState(0), [q, setQ] = useState(''), [open, setOpen] = useState<string>(), [edit, setEdit] = useState<'new' | 'edit'>()
  const s = useRows('customers', '*', n)
  const c = s.rows.find(r => r.id === open)
  const saved = () => { setEdit(undefined); setN(n + 1) }
  if (edit) return <CustomerForm initial={edit === 'edit' ? c : undefined} onSaved={saved} onCancel={() => setEdit(undefined)} />
  if (c) return <div className="space-y-3">
    <button className="py-2 text-forest underline" onClick={() => setOpen(undefined)}>Back to customers</button>
    <div className="card flex items-center gap-3"><Avatar name={c.full_name} /><h2 className="flex-1 font-bold">{c.full_name}<small className="block font-normal text-gray-500">{custNo(c.customer_no)}, {c.status}</small></h2>
      {can('customers.edit') && <button className="btn" onClick={() => setEdit('edit')}>Edit</button>}</div>
    <Profile c={c} />
  </div>
  const found = s.rows.filter(r => `${r.full_name} ${r.phone} ${custNo(r.customer_no)}`.toLowerCase().includes(q.toLowerCase()))
  return <div>
    {can('customers.register') && <button className="btn mb-3 w-full" onClick={() => setEdit('new')}>Register new customer</button>}
    <input type="search" aria-label="Search customers" placeholder="Search name, phone or customer ID" value={q} onChange={e => setQ(e.target.value)} />
    <State s={s} empty="No customers yet. Register your first one." />
    {!!s.rows.length && !found.length && <p className="py-3 text-gray-500">No customer matches that search.</p>}
    {found.map(r => <button className="card mt-2 flex w-full items-center gap-3 text-left" key={r.id} onClick={() => setOpen(r.id)}><Avatar name={r.full_name} /><span className="font-semibold">{r.full_name}<small className="block font-normal text-gray-500">{custNo(r.customer_no)}, {r.phone}</small></span></button>)}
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
          {tab === 'Customers' && <Customers can={can} />}{tab === 'Transactions' && <Transactions can={can} start={start} />}{tab === 'Approvals' && <Approvals me={user} />}{tab === 'Staff' && <Staff />}</div>}
    </main>
  </div>
}
createRoot(document.getElementById('root')!).render(<App />)
