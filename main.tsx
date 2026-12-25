import { useEffect, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { createClient } from '@supabase/supabase-js'
import './style.css'

const db = createClient('https://gmbvqyqdhxihudymtzxp.supabase.co', 'sb_publishable_Mqsea9tJu6ofiDyePZcahQ_G8gEdtnA')
type Access = { roles: string[]; permissions: string[] }
const money = (n: number) => 'GH₵ ' + Number(n).toLocaleString('en-GH', { minimumFractionDigits: 2 })
const values = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); return Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string> }

function useRows(table: string, select = '*', dep = 0) {
  const [s, set] = useState<{ rows: any[]; loading: boolean; error?: string }>({ rows: [], loading: true })
  useEffect(() => { db.from(table).select(select).limit(200).then(r => set({ rows: (r.data as any[]) ?? [], loading: false, error: r.error?.message })) }, [table, select, dep])
  return s
}
const State = ({ s, empty }: { s: { rows: any[]; loading: boolean; error?: string }; empty: string }) =>
  <p className="py-2 text-gray-500">{s.loading ? 'Loading…' : s.error ?? (s.rows.length ? '' : empty)}</p>

function Login() {
  const [msg, setMsg] = useState('')
  return <main className="mx-auto max-w-sm p-6 pt-20">
    <h1 className="text-3xl font-bold text-forest">Samcious Susu</h1>
    <p className="mb-6 inline-block border-b-2 border-gold pb-1 text-gray-600">Your Growth, Our Mission.</p>
    <form className="space-y-3" onSubmit={async e => { const v = values(e); const { error } = await db.auth.signInWithPassword({ email: v.email, password: v.password }); setMsg(error?.message ?? '') }}>
      <input name="email" type="email" placeholder="Email" required />
      <input name="password" type="password" placeholder="Password" required />
      <button className="btn w-full">Sign in</button>
      <p className="text-red-700">{msg}</p>
    </form>
  </main>
}

function Home({ can }: { can: (p: string) => boolean }) {
  const c = useRows('customers', 'id')
  const t = useRows('financial_transactions', 'txn_type,amount,status,created_at')
  const today = new Date().toISOString().slice(0, 10)
  const sum = (k: string) => money(t.rows.filter(r => r.txn_type === k && r.status === 'posted' && r.created_at.startsWith(today)).reduce((a, r) => a + Math.round(r.amount * 100), 0) / 100)
  const stats = [['Customers', c.rows.length], ["Today's deposits", sum('deposit')], ["Today's withdrawals", sum('withdrawal')]]
  if (can('transactions.approve')) stats.push(['Waiting for approval', t.rows.filter(r => r.status === 'pending').length])
  return <div><State s={{ ...t, rows: [1] }} empty="" />{stats.map(([k, v]) => <div className="mb-3 rounded-xl border border-gray-200 border-l-4 border-l-gold bg-mint p-4" key={k}><span className="block text-sm text-gray-600">{k}</span><b className="text-2xl text-forest">{c.loading || t.loading ? '…' : v}</b></div>)}
    <p className="pt-2 text-sm text-gray-500">Covers records you can access, up to 200.</p></div>
}

function Customers({ can }: { can: (p: string) => boolean }) {
  const [n, setN] = useState(0), [q, setQ] = useState(''), [msg, setMsg] = useState('')
  const s = useRows('customers', 'id,full_name,phone', n)
  return <div>
    {can('customers.register') && <form className="mb-4 space-y-2" onSubmit={async e => { const form = e.currentTarget; const v = values(e); const { error } = await db.from('customers').insert(v); setMsg(error?.message ?? 'Customer registered'); if (!error) { form.reset(); setN(n + 1) } }}>
      <input name="full_name" placeholder="Full name" required /><input name="phone" placeholder="Phone" pattern="0[0-9]{9}" title="10 digits starting with 0" required />
      <button className="btn">Register customer</button><p>{msg}</p></form>}
    <input placeholder="Search name or phone" value={q} onChange={e => setQ(e.target.value)} />
    <State s={s} empty="No customers yet." />
    {s.rows.filter(r => (r.full_name + r.phone).toLowerCase().includes(q.toLowerCase())).map(r => <div className="row" key={r.id}><span>{r.full_name}</span><span>{r.phone}</span></div>)}
  </div>
}

function Transactions({ can }: { can: (p: string) => boolean }) {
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
      <select name="type">{can('savings.deposit') && <option value="deposit">Deposit</option>}{can('savings.withdraw') && <option value="withdrawal">Withdrawal</option>}</select>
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
  const [user, setUser] = useState<string | null>(), [access, setAccess] = useState<Access>(), [tab, setTab] = useState('Home'), [err, setErr] = useState('')
  useEffect(() => { const { data } = db.auth.onAuthStateChange((_, s) => setUser(s?.user.id ?? null)); return () => data.subscription.unsubscribe() }, [])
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
  return <div className="min-h-screen md:flex">
    <nav className="flex gap-1 overflow-x-auto border-b-4 border-gold bg-forest p-3 text-white md:w-60 md:shrink-0 md:flex-col md:border-r-4 md:border-b-0">
      <b className="hidden px-3 py-4 text-lg md:block">Samcious Susu</b>
      {tabs.map(x => <button key={x} onClick={() => setTab(x)} className={`min-h-11 rounded-lg px-3 py-2 text-left whitespace-nowrap ${x === tab ? 'bg-gold font-semibold text-forest' : 'hover:bg-white/10'}`}>{x}</button>)}{out}</nav>
    <main className="w-full max-w-2xl p-4">
      <h1 className="text-2xl font-bold text-forest">{tab}</h1>
      <p className="mb-3 text-sm capitalize text-gray-500">{access.roles.join(', ').replaceAll('_', ' ')}</p>
      {tab === 'Home' && <Home can={can} />}{tab === 'Customers' && <Customers can={can} />}{tab === 'Transactions' && <Transactions can={can} />}{tab === 'Approvals' && <Approvals me={user} />}{tab === 'Staff' && <Staff />}
    </main>
  </div>
}
createRoot(document.getElementById('root')!).render(<App />)
