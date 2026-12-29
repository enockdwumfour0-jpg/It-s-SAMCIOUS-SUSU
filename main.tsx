import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { createClient } from '@supabase/supabase-js'
import './style.css'
import logo from './logo.png'

// read before the client clears the address: true when opened from a password reset email
const fromReset = location.hash.includes('type=recovery')
// a phone that slept or has the wrong time can send an old login token: renew it and try once more
const freshFetch: typeof fetch = async (input, init) => {
  const res = await fetch(input, init)
  if (res.status !== 401 || String(input).includes('/auth/v1/') || !/jwt expired/i.test(await res.clone().text())) return res
  const { data } = await db.auth.refreshSession()
  if (!data.session) return res
  const headers = new Headers(init?.headers); headers.set('Authorization', 'Bearer ' + data.session.access_token)
  return fetch(input, { ...init, headers })
}
const db = createClient('https://gmbvqyqdhxihudymtzxp.supabase.co', 'sb_publishable_Mqsea9tJu6ofiDyePZcahQ_G8gEdtnA', { global: { fetch: freshFetch } })
type Access = { roles: string[]; permissions: string[] }
const money = (n: number) => 'GH₵ ' + Number(n).toLocaleString('en-GH', { minimumFractionDigits: 2 })
const values = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); return Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string> }

// read every record, one page at a time, so lists and totals stay complete
// offline store: a saved copy of customers, and the queue of collections not yet sent
const idb = new Promise<IDBDatabase>((ok, no) => { const r = indexedDB.open('susu', 1)
  r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('queue', { keyPath: 'id' }) }
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error) })
async function store<T>(name: 'kv' | 'queue', mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const tx = (await idb).transaction(name, mode), req = run(tx.objectStore(name))
  return new Promise((ok, no) => { tx.oncomplete = () => ok(req.result as T); tx.onerror = tx.onabort = () => no(tx.error) })
}
type Item = { id: string; staff: string; customer: string; name: string; code: string; account: string; accountNo: string; amount: number; time: string; status: 'waiting' | 'sent' | 'review'; error?: string; loan?: string }
const queued = async (staff: string) => (await store<Item[]>('queue', 'readonly', q => q.getAll())).filter(i => i.staff === staff).sort((a, b) => b.time.localeCompare(a.time))
const put = async (i: Item) => { await store('queue', 'readwrite', q => q.put(i)); dispatchEvent(new Event('queue')) }
const device = () => { let d = localStorage.getItem('device'); if (!d) localStorage.setItem('device', d = crypto.randomUUID()); return d }
let syncing = false
async function syncNow(staff: string, retry = false) {
  if (syncing || !navigator.onLine) return
  syncing = true
  try {
    const { data } = await db.auth.getSession()
    if (data.session?.user.id !== staff) return
    for (const i of (await queued(staff)).reverse()) {
      if (i.status === 'sent' || (i.status === 'review' && !retry)) continue
      const { data: r, error } = await db.rpc('sync_offline', { p_id: i.id, p_kind: i.loan ? 'repayment' : 'deposit', p_target: i.loan ?? i.customer, p_amount: i.amount, p_device_time: i.time, p_account: i.loan ? null : i.account, p_device: device() })
      if (error && (!error.code || error.code.startsWith('PGRST3'))) return // no connection or login expired: keep waiting
      await put({ ...i, status: !error && r.status === 'synced' ? 'sent' : 'review', error: error?.message ?? (r.resolved_at ? 'Sorted by the office: ' + r.resolution : r.error ?? undefined) })
    }
    localStorage.setItem('synced:' + staff, new Date().toISOString()); dispatchEvent(new Event('queue'))
  } finally { syncing = false }
}
async function saveCopy(staff: string) {
  const [c, a, l, sc] = await Promise.all([
    fetchAll(() => db.from('customers').select('id,full_name,phone,customer_code').eq('approval', 'approved').order('full_name').order('id')),
    fetchAll(() => db.from('account_balances').select('account_id,account_number,customer_id,balance').order('account_id')),
    fetchAll(() => db.from('loans').select('id,loan_no,customer_id').eq('status', 'disbursed').order('id')),
    fetchAll(() => db.from('loan_schedule').select('*').order('loan_id').order('n'))])
  if (!c.error && !a.error && !l.error && !sc.error) await store('kv', 'readwrite', k => k.put({ at: new Date().toISOString(), customers: c.data, accounts: a.data, loans: l.data.map((x: any) => ({ ...x, owing: owing(sc.data, x.id) })) }, staff))
}
function useQueue(staff: string) {
  const [items, set] = useState<Item[]>([])
  useEffect(() => { const load = () => { queued(staff).then(set) }; load(); addEventListener('queue', load); return () => removeEventListener('queue', load) }, [staff])
  return items
}
function useOnline() {
  const [on, set] = useState(navigator.onLine)
  useEffect(() => { const f = () => set(navigator.onLine); addEventListener('online', f); addEventListener('offline', f); return () => { removeEventListener('online', f); removeEventListener('offline', f) } }, [])
  return on
}

async function fetchAll(query: () => any) {
  const all: any[] = []
  for (let from = 0; ; from += 500) {
    const { data, error } = await query().range(from, from + 499)
    if (error) return { data: all, error }
    all.push(...data)
    if (data.length < 500) return { data: all, error: null }
  }
}
const order: Record<string, string[]> = { account_balances: ['account_id'], approval_rules: ['txn_type'], customer_assignments: ['customer_id'], loan_product_charges: ['product_id'], loan_schedule: ['loan_id', 'n'], roles: ['key'], staff_roles: ['staff_id', 'role_key'], staff_area_assignments: ['staff_id', 'area_id'], customers: ['full_name', 'id'], staff_profiles: ['full_name', 'id'] }
function useRows(table: string, select = '*', dep = 0) {
  const [s, set] = useState<{ rows: any[]; loading: boolean; error?: string }>({ rows: [], loading: true })
  useEffect(() => {
    let live = true
    fetchAll(() => table === 'financial_transactions' ? db.from(table).select(select).order('created_at', { ascending: false }).order('id')
      : (order[table] ?? ['id']).reduce<any>((q, col) => q.order(col), db.from(table).select(select)))
      .then(r => { if (live) set({ rows: r.data, loading: false, error: r.error?.message }) })
    return () => { live = false }
  }, [table, select, dep])
  return s
}
const State = ({ s, empty }: { s: { rows: any[]; loading: boolean; error?: string }; empty: string }) =>
  <p className="py-2 text-gray-500">{s.loading ? 'Loading…' : s.error ?? (s.rows.length ? '' : empty)}</p>

function Login() {
  const [msg, setMsg] = useState(''), [see, setSee] = useState(false), [busy, setBusy] = useState(false), [forgot, setForgot] = useState(false)
  return <main className="login flex min-h-screen flex-col bg-forest">
    <div className="px-6 pt-12 pb-8 text-white"><p className="text-xl font-light">Welcome to</p><p className="text-2xl font-bold">Samcious Susu</p></div>
    <div className="flex-1 rounded-t-[3rem] bg-white px-6 pt-8 pb-10">
      <div className="mx-auto max-w-sm">
        <img src={logo} alt="Samcious Susu Savings and Loan" className="mx-auto mb-8 w-64" />
        {forgot ? <form className="space-y-4" onSubmit={async e => { const v = values(e); setBusy(true); const { error } = await db.auth.resetPasswordForEmail(v.email, { redirectTo: location.origin }); setBusy(false); setMsg(error?.message ?? 'If that email belongs to a staff account, a reset link is on its way.') }}>
          <p className="text-sm text-gray-600">Enter your work email to get a link for a new password.</p>
          <input name="email" type="email" aria-label="Email" placeholder="Email" required />
          <button className="btn w-full !rounded-full" disabled={busy}>{busy ? 'Sending…' : 'Send reset link'}</button>
          <p role="status" className="text-center text-forest">{msg}</p></form>
        : <form className="space-y-4" onSubmit={async e => { const v = values(e); setBusy(true); const { error } = await db.auth.signInWithPassword({ email: v.email, password: v.password }); setBusy(false); setMsg(error?.message ?? '') }}>
          <input name="email" type="email" aria-label="Email" placeholder="Email" autoComplete="username" required />
          <div className="relative"><input name="password" type={see ? 'text' : 'password'} aria-label="Password" placeholder="Password" autoComplete="current-password" required />
            <button type="button" className="absolute inset-y-0 right-0 px-4 text-sm font-semibold text-forest" onClick={() => setSee(!see)}>{see ? 'Hide' : 'Show'}</button></div>
          <button className="btn w-full !rounded-full" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
          <p role="alert" className="text-center text-red-700">{msg}</p>
        </form>}
        <button className="mt-3 w-full py-2 text-forest underline" onClick={() => { setForgot(!forgot); setMsg('') }}>{forgot ? 'Back to sign in' : 'Forgot password?'}</button>
        <p className="mt-6 text-center text-sm text-gray-500">Staff access only</p><Credit />
      </div>
    </div>
  </main>
}

const icons: Record<string, string> = {
  Home: 'M3 11l9-8 9 8M5 10v10h14V10', Savings: 'M4 7h15a1 1 0 011 1v11H5a1 1 0 01-1-1zM4 7l11-3v3M16 13h.01', Loans: 'M3 6h18v12H3zM12 15a3 3 0 100-6 3 3 0 000 6M6 9v.01M18 15v.01', Customers: 'M16 20v-2a4 4 0 00-8 0v2M12 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7',
  Transactions: 'M7 7h13l-4-4M17 17H4l4 4', Approvals: 'M5 12l4 4L19 6', Staff: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  Deposit: 'M12 4v12M7 11l5 5 5-5M5 20h14', Withdraw: 'M12 16V4M7 9l5-5 5 5M5 20h14', Out: 'M12 3v9M7 6a8 8 0 1010 0', Eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 100-6 3 3 0 000 6', Teller: 'M3 7h18v12H3zM3 11h18M7 15h4', Accounting: 'M5 3h14v18H5zM9 7h6M9 12h6M9 17h3', Field: 'M12 21s7-6 7-11a7 7 0 10-14 0c0 5 7 11 7 11zM12 12a2 2 0 100-4 2 2 0 000 4', More: 'M5 5h5v5H5zM14 5h5v5h-5zM5 14h5v5H5zM14 14h5v5h-5z', Search: 'M11 18a7 7 0 100-14 7 7 0 000 14zM20 20l-4-4', Bell: 'M6 17v-6a6 6 0 0112 0v6l2 2H4zM10 22h4' }
const Round = ({ n, label, onClick }: { n: string; label: string; onClick: () => void }) => <button onClick={onClick} className="flex flex-col items-center gap-2 text-center text-sm leading-tight text-gray-700"><span className="grid h-14 w-14 place-items-center rounded-full bg-forest text-gold shadow"><Icon n={n} /></span>{label}</button>
const Icon = ({ n }: { n: string }) => <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={icons[n]} /></svg>
const Avatar = ({ name }: { name: string }) => <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-mint font-bold text-forest">{name.split(' ').map(w => w[0]).slice(0, 2).join('').toUpperCase()}</span>

const fields: [string, string, string?][] = [['customer_code', 'Customer ID'], ['full_name', 'Full name'], ['date_of_birth', 'Date of birth', 'date'], ['gender', 'Gender'], ['id_type', 'ID type'], ['id_number', 'ID number'], ['phone', 'Phone', 'tel'], ['alt_phone', 'Alternative phone', 'tel'], ['residential_address', 'Residential address'], ['digital_address', 'Digital address (optional)'], ['occupation', 'Occupation'], ['employer', 'Employer or business'], ['next_of_kin', 'Next of kin'], ['next_of_kin_phone', 'Next of kin phone', 'tel'], ['status', 'Status']]
const choices: Record<string, string[]> = { gender: ['Female', 'Male'], id_type: ['Ghana Card', 'Passport', 'Voter ID', "Driver's licence"], status: ['active', 'inactive'] }
const sections: [string, string[]][] = [['Identity', ['customer_code', 'full_name', 'date_of_birth', 'gender', 'id_type', 'id_number']], ['Contact and address', ['phone', 'alt_phone', 'residential_address', 'digital_address']], ['Work and next of kin', ['occupation', 'employer', 'next_of_kin', 'next_of_kin_phone', 'status']]]
const required = ['full_name', 'phone', 'residential_address']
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
    if (!v.id_number) v.id_type = null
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

const loanNo = (n: number) => 'LN-' + String(n).padStart(5, '0')
const loanStatus: Record<string, string> = { pending: 'Submitted', under_review: 'Under review', approved: 'Approved', rejected: 'Rejected', disbursed: 'Active', closed: 'Completed' }
const detailFields: [string, string, boolean][] = [['purpose', 'Loan purpose', true], ['guarantor_name', 'Guarantor full name', true], ['guarantor_phone', 'Guarantor phone', true], ['guarantor_relationship', 'Relationship to customer', false], ['guarantor_id_number', 'Guarantor ID number', false], ['guarantor_address', 'Guarantor address', false]]
const LoanFields = ({ loan }: { loan?: any }) => <>{detailFields.map(([k, label, req]) => <label key={k} className="block text-sm font-medium text-gray-700">{label}{req && <span className="text-red-700"> *</span>}<input name={k} required={req} defaultValue={loan?.[k] ?? ''} {...(k === 'guarantor_phone' ? phoneRule : {})} /></label>)}</>
const loanDetails = (v: Record<string, string>) => Object.fromEntries(detailFields.map(([k]) => [k, v[k] ?? '']))
const loanDocs = ['application form', 'guarantor ID', 'proof of income', 'other document']

// shrink phone photos so they upload quickly and stay under the 5 MB limit
async function shrink(file: File) {
  const img = await createImageBitmap(file), k = Math.min(1, 1200 / Math.max(img.width, img.height))
  const box = document.createElement('canvas'); box.width = img.width * k; box.height = img.height * k
  box.getContext('2d')!.drawImage(img, 0, 0, box.width, box.height)
  return new Promise<Blob>((ok, no) => box.toBlob(b => b ? ok(b) : no(new Error('Could not read that photo')), 'image/jpeg', 0.85))
}

function Identity({ c, loan, editable }: { c: any; loan: string; editable: boolean }) {
  const [urls, setUrls] = useState<Record<string, string>>({}), [msg, setMsg] = useState(''), [busy, setBusy] = useState(''), [n, setN] = useState(0)
  const bucket = db.storage.from('customer-documents')
  const shots: [string, string, 'user' | 'environment' | undefined][] = [['Customer photo', 'At registration', undefined], [`${loan} borrower face`, 'Face today', 'user'], [`${loan} thumbprint`, 'Thumbprint', 'environment']]
  useEffect(() => { bucket.list(c.id, { limit: 100, sortBy: { column: 'created_at', order: 'desc' } }).then(async ({ data, error }) => {
    if (error) return setMsg(error.message)
    const found: Record<string, string> = {}
    for (const [key] of shots) { const f = data?.find(x => x.name.startsWith(key + '__')); if (f) found[key] = (await bucket.createSignedUrl(`${c.id}/${f.name}`, 600)).data?.signedUrl ?? '' }
    setUrls(found) }) }, [c.id, loan, n])
  const take = async (key: string, file?: File) => {
    if (!file) return
    setBusy(key); setMsg('')
    try { const { error } = await bucket.upload(`${c.id}/${key}__${Date.now()}.jpg`, await shrink(file), { contentType: 'image/jpeg' }); setMsg(error?.message ?? 'Saved'); setN(x => x + 1) }
    catch { setMsg('Could not read that photo. Try again.') }
    setBusy('') }
  return <div className="card"><h3 className="font-semibold text-forest">Identity check</h3>
    <div className="mt-2 grid grid-cols-3 gap-2 text-center text-xs">{shots.map(([key, label, camera]) => <div key={key}>
      {urls[key] ? <a href={urls[key]} target="_blank" rel="noreferrer"><img src={urls[key]} alt={`${label}, ${c.full_name}`} className="h-24 w-full rounded-lg object-cover" /></a> : <span className="grid h-24 place-items-center rounded-lg border border-dashed border-gray-300 text-gray-400">None</span>}
      <span className="mt-1 block">{label}</span>
      {camera && editable && <label className="mt-1 block cursor-pointer rounded-lg border border-forest bg-white py-2 font-semibold text-forest">{busy === key ? 'Saving…' : urls[key] ? 'Retake' : 'Take photo'}<input type="file" accept="image/*" capture={camera} className="sr-only" disabled={!!busy} onChange={e => { take(key, e.target.files?.[0]); e.target.value = '' }} /></label>}</div>)}</div>
    <p role="status" className="text-sm text-forest">{msg}</p></div>
}

function Repayments({ loan, rows, reversals, can, run, busy }: { loan: any; rows: any[]; reversals: any[]; can: (p: string) => boolean; run: (job: () => PromiseLike<{ error: { message: string } | null }>, ok: string) => Promise<boolean>; busy: boolean }) {
  const mine = rows.filter(r => r.loan_id === loan.id).sort((a, b) => b.created_at.localeCompare(a.created_at))
  const newest = mine.find(r => !r.reversed_at), waiting = reversals.find(v => v.status === 'pending' && mine.some(r => r.id === v.repayment_id))
  if (!mine.length) return null
  return <details><summary className="min-h-11 py-2 font-semibold text-forest">Repayments ({mine.length})</summary>
    {mine.map(r => <div className="row text-sm last:border-0" key={r.id}><span>{new Date(r.created_at).toLocaleString('en-GH', { dateStyle: 'medium', timeStyle: 'short' })}<small className="block text-gray-500">{r.reference}{r.reversed_at && ', reversed'}{waiting?.repayment_id === r.id && ', reversal waiting for approval'}</small></span><b className={r.reversed_at ? 'text-gray-400 line-through' : ''}>{money(r.amount)}</b>
      {r === newest && !waiting && can('transactions.reverse') && <button className="w-full py-2 text-red-700 underline" disabled={busy} onClick={() => { const reason = prompt(`Why should ${money(r.amount)} be reversed?`); if (reason !== null) run(() => db.rpc('request_repayment_reversal', { p_id: r.id, p_reason: reason }), 'Reversal sent for approval') }}>Reverse this repayment</button>}</div>)}
  </details>
}

function Loans({ c, can, me, loans, schedule, reload, n, mode, onApplied }: { onApplied?: (id: string) => void; mode?: 'apply' | 'detail'; c: any; can: (p: string) => boolean; me: string; loans: any[]; schedule: any[]; reload: () => void; n: number }) {
  const [adding, setAdding] = useState(false)
  const products = useRows('loan_products', '*', n), reps = useRows('loan_repayments', '*', n), reversals = useRows('loan_repayment_reversals', '*', n)
  const [draft, setDraft] = useState({ product: '', amount: '', periods: '' }), [editing, setEditing] = useState(''), [files, setFiles] = useState('')
  const [msg, setMsg] = useState(''), [busy, setBusy] = useState(false), [key, setKey] = useState(() => crypto.randomUUID())
  const run = async (job: () => PromiseLike<{ error: { message: string } | null }>, ok: string) => { setBusy(true); const { error } = await job(); setBusy(false); setMsg(error?.message ?? ok); if (!error) { setKey(crypto.randomUUID()); reload() } return !error }
  const active = products.rows.filter(p => p.is_active)
  const plan = active.find(p => p.id === draft.product) ?? active[0]
  // same arithmetic as disburse_loan, so staff see the cost before applying
  const cost = () => { const a = +draft.amount, k = +draft.periods, r = plan ? plan.rate_percent / 100 : 0
    if (!plan || !(a > 0) || !(k > 0)) return null
    const total = plan.method === 'flat' || !r ? a * (1 + r * k) : a * r / (1 - Math.pow(1 + r, -k)) * k
    return { total, interest: total - a } }
  const estimate = cost()
  return <div className="space-y-3">
    <p role="status" className="text-forest">{msg}</p>
    {loans.filter(l => l.status !== 'cancelled').map(l => { const owed = owing(schedule, l.id), next = schedule.filter(r => r.loan_id === l.id && +r.paid < +r.principal + +r.interest).sort((x, y) => x.n - y.n)[0]
      const rows = schedule.filter(r => r.loan_id === l.id), due = sumOf(rows.map(r => +r.principal + +r.interest)), repaid = sumOf(rows.map(r => +r.paid)), done = rows.filter(r => +r.paid >= +r.principal + +r.interest).length
      const live = l.status === 'disbursed', late = live && next && next.due_date < new Date().toISOString().slice(0, 10), pct = due ? Math.min(100, Math.round(repaid / due * 100)) : 0
      const date = (d: string) => new Date(d).toLocaleDateString('en-GH', { dateStyle: 'medium' })
      return <article className="space-y-3" key={l.id}>
        <header className="rounded-3xl bg-forest p-5 text-white shadow-sm">
          <div className="flex items-center justify-between gap-3"><span className="text-sm text-emerald-100">Loan {loanNo(l.loan_no)}</span><span className={`rounded-full px-3 py-1 text-xs font-semibold ${late ? 'bg-red-100 text-red-800' : 'bg-white/15'}`}>{late ? 'Overdue' : loanStatus[l.status] ?? l.status}</span></div>
          <p className="mt-4 text-sm text-emerald-100">{live ? 'Outstanding balance' : l.approved ? 'Approved amount' : 'Requested amount'}</p>
          <b className="block text-4xl tracking-tight text-gold tabular-nums">{money(live ? owed : l.approved ?? l.requested)}</b>
          {rows.length > 0 && <><div className="mt-4 h-2 overflow-hidden rounded-full bg-white/20" role="progressbar" aria-label="Repaid" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><div className="h-full rounded-full bg-gold" style={{ width: pct + '%' }} /></div>
            <p className="mt-2 flex justify-between gap-2 text-xs text-emerald-100"><span>{money(repaid)} repaid</span><span>{pct}% of {money(due)}</span></p></>}
        </header>
        {live && can('loans.repay') && <form className="card space-y-3 !border-gold" onChange={() => setKey(crypto.randomUUID())} onSubmit={async e => { const form = e.currentTarget, v = values(e); if (!confirm(`Record repayment of ${money(+v.amount)}?`)) return; if (await run(() => db.rpc('record_repayment', { p_loan: l.id, p_amount: v.amount, p_key: key }), 'Repayment recorded')) form.reset() }}>
          <h3 className="font-bold text-forest">Record a repayment</h3>
          {next && <p className={`text-sm ${late ? 'text-red-700' : 'text-gray-500'}`}>{late ? 'Was due' : 'Next due'} {date(next.due_date)}: <b>{money(sumOf([+next.principal, +next.interest, -next.paid]))}</b></p>}
          <label className="block text-sm font-medium text-gray-700">Amount (GH₵)<input className="!py-4 !text-2xl font-bold tabular-nums" name="amount" type="number" inputMode="decimal" step="0.01" min="0.01" placeholder="0.00" required /></label>
          <button className="btn w-full !py-4 !text-lg" disabled={busy}>Record repayment</button></form>}
        {((l.status === 'approved' && can('loans.disburse')) || (['pending', 'under_review'].includes(l.status) && can('loans.approve'))) && <section className="card space-y-2 !border-gold"><h3 className="font-bold text-forest">Next step</h3>
        {['pending', 'under_review'].includes(l.status) && can('loans.approve') && (l.created_by === me && !can('loans.self_approve') ? <p className="text-sm text-gray-500">Another staff member must review and approve this.</p>
          : l.status === 'pending' ? <form className="space-y-2" onSubmit={async e => { const v = values(e); await run(() => db.rpc('review_loan', { p_id: l.id, p_note: v.note }), 'Reviewed. It can now be approved.') }}>
              <input name="note" placeholder="Review comment" aria-label="Review comment" minLength={5} required />
              <div className="flex gap-2"><button className="btn flex-1" disabled={busy}>Mark as reviewed</button><button type="button" className="flex-1 text-red-700" disabled={busy} onClick={() => confirm('Reject this loan?') && run(() => db.rpc('decide_loan', { p_id: l.id, p_approve: false }), 'Loan rejected')}>Reject</button></div></form>
          : <div className="flex gap-2"><button className="btn flex-1" disabled={busy} onClick={() => confirm('Approve this loan?') && run(() => db.rpc('decide_loan', { p_id: l.id, p_approve: true }), 'Loan approved')}>Approve</button>
              <button className="flex-1 text-red-700" disabled={busy} onClick={() => confirm('Reject this loan?') && run(() => db.rpc('decide_loan', { p_id: l.id, p_approve: false }), 'Loan rejected')}>Reject</button></div>)}
        {l.status === 'approved' && can('loans.disburse') && <button className="btn w-full" disabled={busy} onClick={() => confirm(`Pay out ${money(l.approved)}, less any fees?`) && run(() => db.rpc('disburse_loan', { p_id: l.id }), 'Loan paid out')}>Pay out loan</button>}
        </section>}
        <section className="card"><h3 className="font-bold text-forest">Loan information</h3>
          <dl className="mt-3 grid grid-cols-2 gap-4 text-sm">{([['Amount', money(l.approved ?? l.requested)], ['Interest', `${l.rate_percent}% per period, ${l.method === 'flat' ? 'flat' : 'reducing'}`], ['Repayments', `${l.periods}, ${l.frequency}`], ['Applied', date(l.created_at)], ['Purpose', l.purpose || 'Not given'], ...(l.review_note ? [['Review comment', l.review_note]] : [])] as [string, string][]).map(([k, v]) => <div key={k} className={k === 'Purpose' || k === 'Review comment' ? 'col-span-2' : ''}><dt className="text-xs text-gray-500">{k}</dt><dd className="font-semibold break-words">{v}</dd></div>)}</dl></section>
        {rows.length > 0 && <section className="card space-y-2"><h3 className="font-bold text-forest">Repayment status</h3>
          <p className="text-sm text-gray-600">{done} of {rows.length} instalments paid{live && next && `, next on ${date(next.due_date)}`}</p>
          <Repayments loan={l} rows={reps.rows} reversals={reversals.rows} can={can} run={run} busy={busy} /></section>}
        <section className="card"><h3 className="font-bold text-forest">Guarantor</h3>
          {l.guarantor_name ? <><p className="mt-2 font-semibold">{l.guarantor_name}{l.guarantor_relationship && <span className="font-normal text-gray-500">, {l.guarantor_relationship}</span>}</p>
            <a className="block py-1 text-forest underline" href={`tel:${l.guarantor_phone}`}>{l.guarantor_phone}</a>
            {l.guarantor_id_number && <p className="text-sm text-gray-600">ID: {l.guarantor_id_number}</p>}{l.guarantor_address && <p className="text-sm text-gray-600">{l.guarantor_address}</p>}</> : <p className="mt-2 text-sm text-gray-500">No guarantor recorded.</p>}
        {l.status === 'pending' && (l.created_by === me && can('loans.create') || can('loans.self_approve')) && (editing === l.id
          ? <form className="space-y-2" onSubmit={async e => { const v = values(e); if (await run(() => db.rpc('update_loan_details', { p_id: l.id, p_details: loanDetails(v) }), 'Details saved')) setEditing('') }}><LoanFields loan={l} /><button className="btn w-full" disabled={busy}>Save details</button></form>
          : <button className="w-full py-2 text-forest underline" onClick={() => setEditing(l.id)}>Edit purpose and guarantor</button>)}
        </section>
        <Identity c={c} loan={loanNo(l.loan_no)} editable={l.status === 'pending' && (can('customers.register') || can('customers.edit'))} />
        <section className="card"><h3 className="font-bold text-forest">Loan documents</h3>
          <button className="mt-2 w-full rounded-xl border border-forest py-3 font-semibold text-forest" aria-expanded={files === l.id} onClick={() => setFiles(files === l.id ? '' : l.id)}>{files === l.id ? 'Hide documents' : 'View and upload documents'}</button>
          {files === l.id && <Documents c={c} can={can} loan={loanNo(l.loan_no)} />}</section>
        {['pending', 'under_review', 'approved'].includes(l.status) && (l.created_by === me || can('loans.self_approve')) && <button className="w-full py-2 text-red-700 underline" disabled={busy} onClick={() => confirm('Cancel this loan application?') && run(() => db.rpc('cancel_loan', { p_id: l.id }), 'Loan application cancelled')}>Cancel application</button>}
      </article> })}
    {!mode && !loans.length && <p className="text-gray-500">No loans yet.</p>}
    {!mode && can('loans.create') && active.length > 0 && !adding && <button className="btn w-full" onClick={() => setAdding(true)}>New loan application</button>}
    {(mode === 'apply' || !mode && adding) && can('loans.create') && active.length > 0 && <form className="card space-y-2" onSubmit={async e => { const form = e.currentTarget, v = values(e); if (await run(() => db.rpc('apply_loan', { p_customer: c.id, p_product: v.product, p_amount: v.amount, p_periods: +v.periods, p_details: loanDetails(v) }).then(r => { if (r.data) onApplied?.(r.data.id); return r }), 'Application saved. Now take the face photo and thumbprint.')) { form.reset(); setDraft({ product: '', amount: '', periods: '' }); setAdding(false) } }}
      onChange={e => { const f = new FormData(e.currentTarget); setDraft({ product: String(f.get('product')), amount: String(f.get('amount')), periods: String(f.get('periods')) }) }}>
      <h3 className="font-bold text-forest">New loan</h3>
      <select name="product" aria-label="Loan type">{active.map(p => <option key={p.id} value={p.id}>{p.name}: {p.rate_percent}% per {p.frequency} period</option>)}</select>
      <input name="amount" type="number" step="0.01" min="1" placeholder="Loan amount (GH₵)" aria-label="Loan amount" required />
      <input name="periods" type="number" min="1" placeholder="Number of repayments" aria-label="Number of repayments" required />
      {estimate && <p className={`rounded-lg p-3 text-sm ${estimate.interest > +draft.amount / 2 ? 'bg-amber-100 text-amber-900' : 'bg-mint'}`}>Customer will repay <b>{money(estimate.total)}</b>, of which interest is <b>{money(estimate.interest)}</b>.</p>}
      <LoanFields />
      <button className="btn w-full" disabled={busy}>Submit application</button></form>}
    {mode !== 'detail' && !products.loading && !active.length && (can('settings.manage') ? <form className="card space-y-2" onSubmit={async e => { const v = values(e); await run(() => db.from('loan_products').insert({ name: v.name, method: v.method, rate_percent: v.rate, frequency: v.frequency, max_periods: +v.max }), 'Loan type created') }}>
      <h3 className="font-bold text-forest">Create your first loan type</h3>
      <input name="name" placeholder="Name, such as Business loan" aria-label="Name" required />
      <input name="rate" type="number" step="0.01" min="0" max="100" placeholder="Interest % per repayment period" aria-label="Interest rate" required />
      <select name="method" aria-label="Interest method"><option value="flat">Flat interest</option><option value="reducing">Reducing balance</option></select>
      <select name="frequency" aria-label="Repayment frequency">{['daily', 'weekly', 'biweekly', 'monthly'].map(f => <option key={f}>{f}</option>)}</select>
      <input name="max" type="number" min="1" max="1000" placeholder="Most repayments allowed" aria-label="Most repayments allowed" required />
      <button className="btn w-full" disabled={busy}>Create loan type</button></form> : <p className="text-gray-500">Ask your administrator to set up a loan type.</p>)}
  </div>
}
function LoansPage({ can, me, start }: { can: (p: string) => boolean; me: string; start?: string }) {
  const [n, setN] = useState(0), [stage, setStage] = useState(''), [q, setQ] = useState(''), [open, setOpen] = useState(start ?? ''), [adding, setAdding] = useState(false), [pick, setPick] = useState<any>()
  const l = useRows('loans', '*,customers(*)', n), sc = useRows('loan_schedule', '*', n), customers = useRows('customers', '*', n)
  const today = new Date().toISOString().slice(0, 10), reload = () => setN(x => x + 1)
  const late = (x: any) => x.status === 'disbursed' && sc.rows.some(r => r.loan_id === x.id && r.due_date < today && +r.paid < +r.principal + +r.interest)
  const stages: [string, string, (x: any) => boolean][] = [['pending', 'To review', x => x.status === 'pending'], ['under_review', 'To approve', x => x.status === 'under_review'], ['approved', 'To pay out', x => x.status === 'approved'], ['disbursed', 'Active', x => x.status === 'disbursed'], ['overdue', 'Overdue', late], ['closed', 'Completed', x => x.status === 'closed'], ['rejected', 'Rejected', x => x.status === 'rejected']]
  const current = stages.find(s => s[0] === stage) ?? stages.find(s => l.rows.some(s[2])) ?? stages[0]
  const match = (text: string) => text.toLowerCase().includes(q.trim().toLowerCase())
  const list = l.rows.filter(x => q.trim() ? x.status !== 'cancelled' && match(`${x.customers?.full_name} ${x.customers?.customer_code} ${loanNo(x.loan_no)}`) : current[2](x)).sort((a, b) => b.created_at.localeCompare(a.created_at))
  const chosen = l.rows.find(x => x.id === open)
  const back = () => { setOpen(''); setAdding(false); setPick(undefined); setQ(''); reload() }
  const Back = () => <button className="py-2 text-forest underline" onClick={back}>Back to all loans</button>
  const Who = ({ c }: { c: any }) => <div className="card flex items-center gap-3"><Avatar name={c.full_name} /><p><b className="block">{c.full_name}</b><small className="text-gray-500">{c.customer_code}, {c.phone}</small></p></div>
  if (chosen) return <div className="space-y-3"><Back /><Who c={chosen.customers} /><Loans mode="detail" c={chosen.customers} can={can} me={me} loans={[chosen]} schedule={sc.rows} n={n} reload={reload} /></div>
  if (adding) {
    const found = customers.rows.filter(c => c.approval === 'approved' && c.status === 'active' && match(`${c.full_name} ${c.phone} ${c.customer_code}`))
    return <div className="space-y-3"><Back />
      <h2 className="text-lg font-bold text-forest">New loan application</h2>
      {pick ? <><Who c={pick} /><button className="py-2 text-forest underline" onClick={() => setPick(undefined)}>Choose a different customer</button>
        <Loans mode="apply" c={pick} can={can} me={me} loans={[]} schedule={[]} n={n} reload={reload} onApplied={id => { setStage('pending'); back(); setOpen(id) }} /></>
        : <section className="card"><input placeholder="Search name, phone or customer ID" aria-label="Search customers" value={q} onChange={e => setQ(e.target.value)} />
          <State s={{ ...customers, rows: found }} empty="No approved customer matches." />
          {found.slice(0, 30).map(c => <button key={c.id} className="row w-full text-left last:border-0" onClick={() => { setPick(c); setQ('') }}><span>{c.full_name}<small className="block text-gray-500">{c.customer_code}, {c.phone}</small></span><span aria-hidden="true" className="text-gray-400">›</span></button>)}</section>}
    </div>
  }
  return <div className="space-y-3">
    {can('loans.create') && <button className="btn w-full" onClick={() => { setQ(''); setAdding(true) }}>New loan application</button>}
    <div className="grid grid-cols-4 gap-2">{stages.map(([key, label, test]) => <button key={key} aria-pressed={!q && key === current[0]} onClick={() => { setStage(key); setQ('') }} className={`rounded-xl border p-2 text-center ${!q && key === current[0] ? 'border-forest bg-forest text-white' : 'border-gray-200 bg-white'}`}><b className={`block text-lg ${key === 'overdue' && l.rows.some(test) ? 'text-red-600' : ''}`}>{l.loading || sc.loading ? '…' : l.rows.filter(test).length}</b><span className="text-xs">{label}</span></button>)}</div>
    <input placeholder="Search all loans by name or LN number" aria-label="Search loans" value={q} onChange={e => setQ(e.target.value)} />
    <section className="card"><h2 className="font-bold text-forest">{q.trim() ? 'Search results' : current[1]}</h2>
      <State s={{ loading: l.loading || sc.loading, error: l.error ?? sc.error, rows: list }} empty="No loans here." />
      {list.map(x => <button key={x.id} className="row w-full text-left last:border-0" onClick={() => setOpen(x.id)}><span className="min-w-0 flex-1">{x.customers?.full_name}<small className="block text-gray-500">{loanNo(x.loan_no)}, {loanStatus[x.status] ?? x.status}{late(x) && <b className="text-red-700">, overdue</b>}</small></span>
        <span className="text-right"><b>{money(x.approved ?? x.requested)}</b>{x.status === 'disbursed' && <small className="block text-gray-500">Owing {money(owing(sc.rows, x.id))}</small>}</span></button>)}</section>
  </div>
}
const owing = (rows: any[], id: string) => rows.filter(r => r.loan_id === id).reduce((a, r) => a + Math.round((+r.principal + +r.interest - +r.paid + +(r.penalty ?? 0) - +(r.penalty_paid ?? 0)) * 100), 0) / 100

function SavingsPage({ can, me, start }: { can: (p: string) => boolean; me: string; start?: string }) {
  const [n, setN] = useState(0), [q, setQ] = useState(''), [open, setOpen] = useState(start ?? ''), [type, setType] = useState(''), [adding, setAdding] = useState(false), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false)
  const a = useRows('savings_accounts', '*,savings_products(name),customers(*)', n), b = useRows('account_balances', '*', n), t = useRows('financial_transactions', '*', n)
  const customers = useRows('customers', 'id,full_name,phone,approval'), types = useRows('savings_products', '*')
  const balance = (id: string) => +(b.rows.find(r => r.account_id === id)?.balance ?? 0)
  const chosen = a.rows.find(r => r.id === open)
  if (chosen) {
    const history = t.rows.filter(r => r.account_id === chosen.id)
    return <div className="space-y-3"><button className="py-2 text-forest underline" onClick={() => { setOpen(''); setType(''); setMsg(''); setN(n + 1) }}>Back to all accounts</button>
      <section className="rounded-3xl bg-forest p-5 text-white"><b className="block text-lg">{chosen.customers?.full_name}</b><small className="text-emerald-100">{chosen.savings_products?.name}, {chosen.account_number}</small><b className="mt-2 block text-3xl text-gold">{b.loading ? '…' : money(balance(chosen.id))}</b></section>
      <div className="grid grid-cols-2 gap-3">{([['deposit', 'Deposit', can('savings.deposit')], ['withdrawal', 'Withdraw', can('savings.withdraw')]] as [string, string, boolean][]).filter(x => x[2]).map(([k, label]) => <button key={k} aria-pressed={k === type} className={k === type ? 'btn' : 'rounded-xl border border-forest bg-white py-3 font-semibold text-forest'} onClick={() => setType(k === type ? '' : k)}>{label}</button>)}</div>
      {type && <Transactions key={type + chosen.id} can={can} start={type} only={chosen.customer_id} account={chosen.id} onDone={() => setN(x => x + 1)} />}
      <section className="card"><h2 className="font-bold text-forest">Recent activity</h2><State s={{ ...t, rows: history }} empty="No transactions yet." />
        {history.slice(0, 10).map(r => <div className="row last:border-0" key={r.id}><span className="capitalize">{r.reversal_of ? 'Reversal' : r.txn_type}{r.status !== 'posted' && `, ${r.status}`}<small className="block text-gray-500">{new Date(r.created_at).toLocaleDateString('en-GH', { dateStyle: 'medium' })}</small></span><b>{money(r.amount)}</b></div>)}</section>
    </div>
  }
  const list = a.rows.filter(r => `${r.customers?.full_name} ${r.customers?.phone} ${r.account_number}`.toLowerCase().includes(q.trim().toLowerCase())).sort((x, y) => String(x.customers?.full_name).localeCompare(String(y.customers?.full_name)))
  return <div className="space-y-3">
    <section className="rounded-3xl bg-forest p-5 text-white"><p className="text-sm text-emerald-100">Total savings</p><b className="block text-3xl text-gold">{a.loading || b.loading ? '…' : money(a.rows.reduce((sum, r) => sum + Math.round(balance(r.id) * 100), 0) / 100)}</b><small className="text-emerald-100">{a.rows.length} account{a.rows.length === 1 ? '' : 's'}</small></section>
    {(can('customers.register') || can('savings.withdraw')) && (adding
      ? <form className="card space-y-2" onSubmit={async e => { const v = values(e); setBusy(true); const { data, error } = await db.rpc('open_savings_account', { p_customer: v.customer, p_product: v.product }); setBusy(false); setMsg(error?.message ?? ''); if (!error) { setAdding(false); setN(n + 1); setOpen(data.id) } }}>
          <select name="customer" aria-label="Customer" required defaultValue=""><option value="">Choose a customer</option>{customers.rows.filter(c => c.approval === 'approved').map(c => <option key={c.id} value={c.id}>{c.full_name} ({c.phone})</option>)}</select>
          <select name="product" aria-label="Account type" required>{types.rows.filter(p => p.is_active).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
          <button className="btn w-full" disabled={busy}>Open account</button><button type="button" className="w-full py-2 text-gray-500" onClick={() => setAdding(false)}>Cancel</button></form>
      : <button className="btn w-full" onClick={() => setAdding(true)}>New savings account</button>)}
    <p role="alert" className="text-red-700">{msg}</p>
    <input placeholder="Search name, phone or account number" aria-label="Search savings accounts" value={q} onChange={e => setQ(e.target.value)} />
    <section className="card"><State s={{ ...a, rows: list }} empty="No savings accounts found." />
      {list.map(r => <button key={r.id} className="row w-full text-left last:border-0" onClick={() => { setOpen(r.id); scrollTo(0, 0) }}><span className="min-w-0 flex-1">{r.customers?.full_name}<small className="block text-gray-500">{r.savings_products?.name}, {r.account_number}</small></span><b>{b.loading ? '…' : money(balance(r.id))}</b></button>)}</section>
  </div>
}

function Profile({ c, can, me }: { c: any; can: (p: string) => boolean; me: string }) {
  const [n, setN] = useState(0), [view, setView] = useState('History'), [picked, setPicked] = useState(''), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false)
  const kinds = useRows('savings_accounts', 'id,savings_products(name)', n), types = useRows('savings_products', '*')
  const a = useRows('account_balances', '*', n), t = useRows('financial_transactions', '*'), l = useRows('loans', '*', n), sc = useRows('loan_schedule', '*', n)
  const accounts = a.rows.filter(r => r.customer_id === c.id).sort((x, y) => String(x.account_number).localeCompare(String(y.account_number)))
  const chosen = accounts.find(r => r.account_id === picked) ?? accounts[0], history = t.rows.filter(r => r.account_id === chosen?.account_id)
  const saved = accounts.reduce((sum, r) => sum + Math.round(r.balance * 100), 0) / 100, loans = l.rows.filter(r => r.customer_id === c.id)
  const debt = loans.filter(x => x.status === 'disbursed').reduce((sum, x) => sum + owing(sc.rows, x.id), 0)
  return <>
    <section className="grid grid-cols-2 gap-3 rounded-3xl bg-forest p-5 text-white">
      <p className="text-sm text-emerald-100">Savings<b className="block text-xl text-white">{a.loading ? '…' : a.error ? '—' : money(saved)}</b>{accounts.length} account{accounts.length === 1 ? '' : 's'}</p>
      <p className="text-sm text-emerald-100">Loan owing<b className="block text-xl text-gold">{l.loading || sc.loading ? '…' : l.error || sc.error ? '—' : money(debt)}</b></p>
    </section>
    <div className="flex rounded-full bg-gray-200 p-1">{['History', 'Savings', 'Loans', 'Details', 'Files'].map(v => <button key={v} aria-pressed={v === view} onClick={() => setView(v)} className={`min-h-11 flex-1 rounded-full ${v === view ? 'bg-forest text-white' : 'text-gray-500'}`}>{v}</button>)}</div>
    {view === 'Files' && <Documents c={c} can={can} />}
    {view === 'History' && <CashHistory c={c} accounts={accounts} />}
    {view === 'Savings' && <section>
      {accounts.map(r => <button key={r.account_id} aria-pressed={r === chosen} onClick={() => setPicked(r.account_id)} className={`card mb-2 flex w-full justify-between text-left ${r === chosen ? '!border-forest !bg-mint' : ''}`}><span className="font-semibold">{kindOf(kinds.rows, r.account_id)}<small className="block font-normal text-gray-500">{r.account_number}</small></span><b>{money(r.balance)}</b></button>)}
      {(can('customers.register') || can('savings.withdraw')) && <form className="my-3 flex gap-2" onSubmit={async e => { const v = values(e); if (!confirm('Open a new savings account?')) return; setBusy(true); const { data, error } = await db.rpc('open_savings_account', { p_customer: c.id, p_product: v.product }); setBusy(false); setMsg(error?.message ?? `Account ${data.account_number} opened`); if (!error) { setPicked(data.id); setN(n + 1) } }}>
        <select name="product" aria-label="New account type">{types.rows.filter(p => p.is_active).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select><button className="btn whitespace-nowrap" disabled={busy}>Open account</button></form>}
      <p role="status" className="text-forest">{msg}</p>
      {chosen && accounts.length > 1 && !t.loading && !history.length && can('customers.edit') && <button className="py-2 text-red-700 underline" disabled={busy} onClick={async () => { if (!confirm(`Delete empty account ${chosen.account_number}?`)) return; setBusy(true); const { error } = await db.rpc('delete_savings_account', { p_id: chosen.account_id }); setBusy(false); setMsg(error?.message ?? 'Account deleted'); if (!error) { setPicked(''); setN(n + 1) } }}>Delete this empty account</button>}
      <h3 className="mt-4 font-bold text-forest">Transactions for {chosen?.account_number}</h3>
      <State s={{ ...t, rows: history }} empty="No transactions yet." />
      {history.slice(0, 10).map(r => <div className="row" key={r.id}><span className="capitalize">{r.txn_type}, {r.status}<small className="block text-gray-500">{new Date(r.created_at).toLocaleString('en-GH')}</small></span><b>{money(r.amount)}</b></div>)}</section>}
    {view === 'Loans' && <Loans c={c} can={can} me={me} loans={loans} schedule={sc.rows} n={n} reload={() => setN(n + 1)} />}
    {view === 'Details' && <section className="card">{fields.filter(f => !['customer_code', 'full_name', 'status'].includes(f[0])).map(([k, label]) => <div className="row" key={k}><span className="text-gray-500">{label}</span><span>{c[k] ?? 'Not recorded'}</span></div>)}</section>}
  </>
}

function StaffHome({ can, roles, go, me, signOut, tools }: { tools: ReactNode; can: (p: string) => boolean; roles: string[]; go: (t: string, type?: string) => void; me: string; signOut: () => void }) {
  const staff = useRows('staff_profiles', 'id,full_name,deleted_at'), s = useRows('teller_sessions', '*')
  const [period, setPeriod] = useState('All time'), [d, setD] = useState<any>(), [rows, setRows] = useState<any[]>(), [err, setErr] = useState('')
  useEffect(() => {
    const day = new Date().toISOString().slice(0, 10)
    const since = period === 'Today' ? day : period === '7 days' ? new Date(Date.now() - 6 * 864e5).toISOString().slice(0, 10) : period === 'This month' ? day.slice(0, 8) + '01' : null
    let q = db.from('financial_transactions').select('id,txn_type,amount,status,created_at,customers(full_name)').eq('initiated_by', me)
    if (since) q = q.gte('created_at', since)
    let live = true
    setD(undefined); setRows(undefined)
    Promise.all([db.rpc('my_summary', { p_since: since }), q.order('created_at', { ascending: false }).limit(20)]).then(([x, y]) => { if (!live) return; setD(x.data); setRows(y.data ?? []); setErr(x.error?.message ?? y.error?.message ?? '') })
    return () => { live = false }
  }, [period, me])
  const cash = can('savings.deposit') || can('loans.repay')
  const name = staff.rows.find(r => r.id === me)?.full_name ?? 'Colleague'
  const open = s.rows.find(r => r.staff_id === me && !r.closed_at)
  const m = (v: unknown) => d ? money(Number(v)) : err ? '—' : '…'
  const time = (d: string) => new Date(d).toLocaleString('en-GH', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
  const actions = ([['Deposit', 'Deposit', can('savings.deposit'), () => go('Transactions', 'deposit')], ['Withdraw', 'Withdraw', can('savings.withdraw'), () => go('Transactions', 'withdrawal')]] as [string, string, boolean, () => void][]).filter(x => x[2])
  return <div>
    <header className="dash-head flex items-center gap-3 border-b-4 border-gold bg-forest px-4 py-4 text-white md:rounded-t-2xl"><Avatar name={name} />
      <p className="flex-1 leading-tight"><b className="block">{name}</b><small className="text-emerald-100 capitalize">{roles.join(', ').replaceAll('_', ' ')}</small></p>
      {tools}
      <button className="p-2 text-gold" aria-label="Sign out" onClick={signOut}><Icon n="Out" /></button></header>
    <div className="dash space-y-4 p-4">
      {cash && <section className={`rounded-2xl border-2 p-4 ${open ? 'border-forest bg-mint' : 'border-gold bg-amber-50'}`}>
        <h2 className="text-lg font-bold text-forest">{s.loading ? 'Checking your cash session…' : s.error ? 'Could not check your cash session' : open ? 'Cash session open' : 'Cash session not open'}</h2>
        {!s.loading && !s.error && <><p className="mt-1 text-sm">{open ? `Since ${time(open.opened_at)}${open.declared_cash != null ? `, ${money(open.declared_cash)} declared` : ''}.` : 'Open today’s session before you record money.'}</p>
          <button className="btn mt-3 w-full" onClick={() => go('Teller')}>{open ? 'Record and close' : 'Open session'}</button></>}
      </section>}
      {actions.length > 0 && <div className="grid grid-cols-2 gap-3">{actions.map(([icon, label, , act]) => <button key={label} onClick={act} className="flex min-h-24 flex-col items-center justify-center gap-2 rounded-2xl bg-forest p-3 font-bold text-white"><span className="text-gold"><Icon n={icon} /></span>{label}</button>)}</div>}
      {(can('sessions.open') || can('audit.view') || can('accounting.manage')) && <Shortcuts can={can} go={go} />}
      <section className="grid grid-cols-2 gap-2"><div className="card !p-3"><p className="text-xs text-gray-500">My customers</p><b className="text-lg text-forest">{d ? d.customers : '…'}</b></div><div className="card !p-3"><p className="text-xs text-gray-500">Their savings</p><b className="text-lg text-forest tabular-nums">{m(d?.savings)}</b></div></section>
      <div className="flex rounded-full bg-gray-200 p-1 text-sm">{['Today', '7 days', 'This month', 'All time'].map(v => <button key={v} aria-pressed={v === period} onClick={() => setPeriod(v)} className={`min-h-11 flex-1 rounded-full ${v === period ? 'bg-forest font-semibold text-white' : 'text-gray-600'}`}>{v}</button>)}</div>
      {err && <p role="alert" className="text-red-700">{err}</p>}
      <section className="card"><h2 className="font-bold text-forest">My work, {period.toLowerCase()}</h2>
        {[['Deposits', m(d?.deposits)], ['Withdrawals', m(d?.withdrawals)], ['Loan repayments', m(d?.repayments)], ['Waiting for approval now', d ? String(d.pending) : '…']].map(([k, v]) => <div className="row last:border-0" key={k}><span className="text-gray-600">{k}</span><b className="tabular-nums">{v}</b></div>)}</section>
      <section className="card"><h2 className="font-bold text-forest">My latest transactions</h2><State s={{ rows: rows ?? [], loading: !rows }} empty="Nothing recorded in this period." />
        {rows?.map(r => <div className="row last:border-0" key={r.id}><span>{r.customers?.full_name ?? 'Customer'}<small className="block text-gray-500 capitalize">{r.txn_type}, {r.status}, {time(r.created_at)}</small></span><b>{money(r.amount)}</b></div>)}</section>
    </div>
  </div>
}

function Shortcuts({ can, go }: { can: (p: string) => boolean; go: (t: string, type?: string) => void }) {
  const items = ([['Approvals', 'Approvals', 'Approvals', can('transactions.approve') || can('customers.approve')], ['Teller', 'Teller', 'Cash sessions', can('sessions.open')], ['Customers', 'Customers', 'Add customer', can('customers.register'), 'new'], ['Withdraw', 'Transactions', 'Withdraw', can('savings.withdraw'), 'withdrawal'], ['Staff', 'Staff', 'Staff', can('staff.manage')], ['Field', 'Field', 'Areas', can('areas.manage') || can('workers.assign')], ['Accounting', 'Accounting', 'Accounts and reports', can('accounting.manage') || can('expenses.manage') || can('reports.generate')], ['Eye', 'Activity', 'Activity log', can('audit.view')], ['More', 'Settings', 'Settings', can('settings.manage')]] as [string, string, string, boolean, string?][]).filter(x => x[3])
  return <section className="card"><h2 className="mb-3 font-bold text-forest">Shortcuts</h2><div className="grid grid-cols-4 gap-x-2 gap-y-4">{items.map(([icon, tab, label, , type]) => <Round key={label} n={icon} label={label} onClick={() => go(tab, type)} />)}</div></section>
}

function Dashboard({ can, go, me, signOut, tools }: { tools: ReactNode; can: (p: string) => boolean; go: (t: string, type?: string) => void; me: string; signOut: () => void }) {
  const [d, setD] = useState<any>(), [err, setErr] = useState(''), [n, setN] = useState(0), [period, setPeriod] = useState('today'), [at, setAt] = useState('')
  useEffect(() => { setAt(''); db.rpc('dashboard_summary').then(({ data, error }) => { if (data) setD(data); setErr(error?.message ?? ''); setAt(new Date().toLocaleTimeString('en-GH')) }) }, [n])
  const staff = useRows('staff_profiles', 'id,full_name,deleted_at'), t = useRows('financial_transactions', '*,customers(full_name)', n)
  const name = staff.rows.find(r => r.id === me)?.full_name ?? ''
  const m = (v: unknown) => d ? money(Number(v)) : '…', num = (v: unknown) => d ? String(v) : '…'
  const p = d?.periods[period], max = Math.max(1, ...(d?.days ?? []).flatMap((x: any) => [+x.deposits, +x.withdrawals]))
  const Stat = ({ label, value }: { label: string; value: string }) => <div className="card !p-3"><p className="text-xs text-gray-500">{label}</p><p className="mt-1 text-lg font-bold text-forest tabular-nums">{value}</p></div>
  const tasks: [string, number, string][] = [['Transactions awaiting approval', d?.pending_txns, 'Approvals'], ['Loan applications pending', d?.pending_loans, 'Loans'], ['Overdue instalments', d?.overdue, 'Loans']]
  return <div>
    <header className="dash-head flex items-center gap-3 border-b-4 border-gold bg-forest px-4 py-3 text-white">
      <img src={logo} alt="Samcious Susu" className="h-11 rounded-md bg-white p-1" />
      <p className="flex-1 leading-tight"><b className="block">Management dashboard</b><small className="text-emerald-100">{name}</small></p>
      {tools}
      <button className="p-2 text-gold" aria-label="Sign out" onClick={signOut}><Icon n="Out" /></button></header>
    <div className="dash space-y-4 p-4">
      <div className="flex items-center justify-between text-sm text-gray-500"><span>{new Date().toLocaleDateString('en-GH', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</span><button className="py-2 font-semibold text-forest underline" disabled={!at} onClick={() => setN(n + 1)}>{!at ? 'Refreshing…' : 'Refresh'}</button></div>
      {err && <p role="alert" className="text-red-700">{err}</p>}
      <p role="status" className="text-xs text-gray-500">{at && !err ? `Updated at ${at}` : ''}</p>
      <section className="rounded-2xl bg-forest p-4 text-white shadow-md"><p className="text-sm text-emerald-100">Total customer savings</p><p className="text-3xl font-bold tabular-nums">{m(d?.savings)}</p></section>
      <div className="grid grid-cols-2 gap-3">
        <section className="card !p-4"><p className="text-sm text-gray-500">Loans outstanding</p><p className="text-xl font-bold tabular-nums text-forest">{m(d?.outstanding)}</p></section>
        <button className="card !p-4 text-left" onClick={() => go('Customers')}><span className="block text-sm text-gray-500">Customers</span><span className="block text-xl font-bold text-forest">{num(d?.customers)}</span></button>
      </div>
      <Shortcuts can={can} go={go} />
      <section className="card space-y-3"><h2 className="font-bold text-forest">Money movement</h2>
        <div className="flex rounded-full bg-gray-100 p-1 text-sm">{[['today', 'Today'], ['week', '7 days'], ['month', 'This month']].map(([k, label]) => <button key={k} aria-pressed={k === period} onClick={() => setPeriod(k)} className={`min-h-10 flex-1 rounded-full ${k === period ? 'bg-forest font-semibold text-white' : 'text-gray-600'}`}>{label}</button>)}</div>
        {[['Deposits', p?.deposits], ['Withdrawals', p?.withdrawals], ['Loan repayments', p?.repayments]].map(([label, v]) => <div className="row last:border-0" key={label as string}><span className="text-gray-600">{label}</span><b className="text-lg tabular-nums">{m(v)}</b></div>)}
      </section>
      <div className="grid grid-cols-2 gap-2"><Stat label="Loans disbursed, all time" value={m(d?.disbursed)} /><Stat label="Repaid, all time" value={m(d?.repaid)} /></div>
      <section className="card"><h2 className="font-bold text-forest">Needs attention</h2>
        {tasks.map(([label, count, tab]) => <button key={label} className="row w-full text-left last:border-0" onClick={() => go(tab)}><span>{label}</span><b className={`rounded-full px-3 py-1 text-sm ${count ? 'bg-amber-100 text-amber-800' : 'bg-gray-100 text-gray-500'}`}>{d ? count : '…'}</b></button>)}</section>
      <section className="card"><h2 className="font-bold text-forest">Cash movement, last 7 days</h2>
        <p className="mt-1 text-xs text-gray-500"><span className="mr-1 inline-block h-2 w-2 bg-emerald-700" />Deposits <span className="mr-1 ml-3 inline-block h-2 w-2 bg-gold" />Withdrawals</p>
        <div className="mt-3 flex h-32 items-end gap-2">{d?.days.map((x: any) => <div key={x.day} className="flex h-full flex-1 flex-col justify-end text-center text-xs text-gray-500" title={`Deposits ${money(x.deposits)}, withdrawals ${money(x.withdrawals)}`}>
          <div className="flex flex-1 items-end justify-center gap-0.5 border-b border-gray-300"><div className="w-1/2 bg-emerald-700" style={{ height: `${x.deposits / max * 100}%` }} /><div className="w-1/2 bg-gold" style={{ height: `${x.withdrawals / max * 100}%` }} /></div>{new Date(x.day).toLocaleDateString('en-GH', { weekday: 'short' })}</div>)}</div></section>
      <section className="card"><h2 className="font-bold text-forest">Recent transactions</h2><State s={t} empty="No transactions yet." />
        {t.rows.slice(0, 6).map(r => <div className="row last:border-0" key={r.id}><span>{r.customers?.full_name ?? 'Customer'}<small className="block text-gray-500 capitalize">{r.txn_type}, {r.status}</small></span><b>{money(r.amount)}</b></div>)}</section>
    </div>
  </div>
}

function Receipt({ c, r, by, onClose }: { c: any; r: any; by: string; onClose: () => void }) {
  const final = r.status === 'posted'
  const lines: [string, string][] = [['Receipt number', r.reference], ['Customer', c.full_name], ['Customer ID', c.customer_code], ['Account', r.account ?? 'Not available'], ['Transaction type', r.label], ['Date and time', new Date(r.created_at).toLocaleString('en-GH', { dateStyle: 'medium', timeStyle: 'short' })], ['Staff member', by], ['Status', final ? 'Confirmed' : r.status]]
  if (+r.penalty > 0) lines.push(['Includes late penalty', money(r.penalty)])
  return <div>
    <button className="mb-2 py-2 text-forest underline print:hidden" onClick={onClose}>Back</button>
    <section id="receipt" className="card">
      <div className="border-b-2 border-gold pb-3 text-center"><img src={logo} alt="" className="mx-auto h-20" /><h3 className="font-bold text-forest">Samcious Susu Savings and Loan</h3><p className="text-sm">{final ? 'Official receipt' : 'Not a final receipt'}</p></div>
      <p className="py-3 text-center text-3xl font-bold">{money(r.amount)}</p>
      {!final && <p className="rounded-lg bg-amber-100 p-3 text-center font-semibold text-amber-900">{r.status === 'pending' ? 'Waiting for approval. This money has not been confirmed.' : `This transaction is ${r.status}.`}</p>}
      {lines.map(([k, v]) => <div className="row last:border-0" key={k}><span className="text-gray-500">{k}</span><span className={`text-right ${k === 'Transaction type' || k === 'Status' ? 'capitalize' : ''}`}>{v}</span></div>)}
    </section>
    <button className="btn mt-3 w-full print:hidden" onClick={() => window.print()}>Print or save as PDF</button>
  </div>
}

function CashHistory({ c, accounts }: { c: any; accounts: any[] }) {
  const [rows, setRows] = useState<any[]>([]), [loading, setLoading] = useState(true), [error, setError] = useState('')
  const staff = useRows('staff_profiles', 'id,full_name,deleted_at'), [open, setOpen] = useState<any>()
  const who = (id: string) => staff.rows.find(p => p.id === id)?.full_name ?? 'Staff'
  useEffect(() => { Promise.all([
    fetchAll(() => db.from('financial_transactions').select('*').eq('customer_id', c.id).order('created_at', { ascending: false }).order('id')),
    fetchAll(() => db.from('loan_repayments').select('*, loans!inner(customer_id, loan_no)').eq('loans.customer_id', c.id).order('created_at', { ascending: false }).order('id')),
  ]).then(([x, y]) => {
    setRows([...(x.data ?? []).map((r: any) => ({ ...r, label: r.txn_type, account: accounts.find(a => a.account_id === r.account_id)?.account_number, by: r.initiated_by })),
      ...(y.data ?? []).map((r: any) => ({ ...r, label: 'loan repayment', status: r.reversed_at ? 'reversed' : 'posted', account: 'LN-' + String(r.loans.loan_no).padStart(5, '0'), by: r.received_by }))].sort((a, b) => b.created_at.localeCompare(a.created_at)))
    setError(x.error?.message ?? y.error?.message ?? ''); setLoading(false) }) }, [c.id, accounts.length])
  if (open) return <Receipt c={c} r={open} by={who(open.by)} onClose={() => setOpen(undefined)} />
  return <section className="card"><h3 className="font-bold text-forest">Transaction history</h3><State s={{ rows, loading, error }} empty="No transactions yet." />
    {rows.map(r => <button className="row w-full text-left last:border-0" key={r.id} onClick={() => setOpen(r)}><span className="min-w-0 flex-1"><span className="capitalize">{r.label}</span><small className="block text-gray-500">{new Date(r.created_at).toLocaleString('en-GH', { dateStyle: 'medium', timeStyle: 'short' })}<br />{r.account}, by {who(r.by)}<br />{r.reference}</small></span>
      <span className="text-right"><b className={r.label === 'withdrawal' ? 'text-red-700' : 'text-emerald-700'}>{r.label === 'withdrawal' ? '−' : '+'}{money(r.amount)}</b><small className="block text-gray-500 capitalize">{r.status}</small></span></button>)}</section>
}

const docKinds = ['Customer photo', 'Ghana Card front', 'Ghana Card back', 'Other document']
function Documents({ c, can, loan }: { c: any; can: (p: string) => boolean; loan?: string }) {
  const kinds = loan ? loanDocs.map(k => `${loan} ${k}`) : docKinds
  const [files, setFiles] = useState<any[]>(), [photo, setPhoto] = useState(''), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false), [n, setN] = useState(0)
  const bucket = db.storage.from('customer-documents')
  useEffect(() => { bucket.list(c.id, { limit: 100, sortBy: { column: 'created_at', order: 'desc' } }).then(async ({ data, error }) => {
    setFiles((data ?? []).filter(f => !loan || f.name.startsWith(loan + ' '))); if (error) setMsg(error.message)
    const p = !loan && data?.find(f => f.name.startsWith('Customer photo'))
    if (p) setPhoto((await bucket.createSignedUrl(`${c.id}/${p.name}`, 300)).data?.signedUrl ?? '') }) }, [c.id, n])
  const open = async (name: string) => { const { data, error } = await bucket.createSignedUrl(`${c.id}/${name}`, 60, { download: true }); if (error) setMsg(error.message); else location.assign(data.signedUrl) }
  return <section className="card space-y-3">
    {photo && <img src={photo} alt={`Photo of ${c.full_name}`} className="mx-auto h-40 w-40 rounded-full object-cover" />}
    {(can('customers.register') || can('customers.edit')) && <form className="space-y-2" onSubmit={async e => {
      e.preventDefault(); const form = e.currentTarget, data = new FormData(form), file = data.get('file') as File
      if (file.size > 5 * 1024 * 1024) return setMsg('That file is over 5 MB. Choose a smaller one.')
      setBusy(true); setMsg('')
      const { error } = await bucket.upload(`${c.id}/${data.get('kind')}__${Date.now()}.${file.name.split('.').pop()?.toLowerCase()}`, file, { contentType: file.type })
      setBusy(false); setMsg(error?.message ?? 'Uploaded'); if (!error) { form.reset(); setN(n + 1) } }}>
      <select name="kind" aria-label="Document type">{kinds.map(k => <option key={k}>{k}</option>)}</select>
      <input name="file" type="file" aria-label="Choose file" accept="image/jpeg,image/png,image/webp,application/pdf" required />
      <button className="btn w-full" disabled={busy}>{busy ? 'Uploading…' : 'Upload'}</button></form>}
    <p role="status" className="text-forest">{msg}</p>
    {!files ? <p>Loading…</p> : !files.length ? <p className="text-gray-500">No documents yet.</p> : files.map(f => <button key={f.name} className="row w-full text-left last:border-0" onClick={() => open(f.name)}><span>{f.name.split('__')[0]}<small className="block text-gray-500">{new Date(f.created_at).toLocaleDateString('en-GH', { dateStyle: 'medium' })}</small></span><span className="text-forest underline">Download</span></button>)}
  </section>
}

async function readTable(file: File): Promise<string[][]> {
  const ext = file.name.split('.').pop()?.toLowerCase()
  const cell = (x: unknown) => x instanceof Date ? x.toISOString().slice(0, 10) : x == null ? '' : String(x)
  if (ext === 'xlsx') return (await (await import('read-excel-file')).default(file)).map(r => r.map(cell))
  const text = await file.text()
  if (ext === 'json') {
    const list = JSON.parse(text)
    if (!Array.isArray(list) || !list.length) throw new Error('The JSON file must be a list of customers.')
    const head = [...new Set<string>(list.flatMap(x => Object.keys(x ?? {})))]
    return [head, ...list.map(x => head.map(k => cell(x?.[k])))]
  }
  const first = text.split('\n')[0]
  return parseCsv(text, first.includes('\t') ? '\t' : first.split(';').length > first.split(',').length ? ';' : ',')
}
function parseCsv(text: string, sep = ',') {
  const rows: string[][] = []; let row: string[] = [], cell = '', quoted = false
  const src = text.replace(/^\ufeff/, '') + '\n'
  for (let i = 0; i < src.length; i++) { const ch = src[i]
    if (quoted) { if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++ } else if (ch === '"') quoted = false; else cell += ch }
    else if (ch === '"') quoted = true
    else if (ch === sep) { row.push(cell); cell = '' }
    else if (ch === '\n') { row.push(cell.replace(/\r$/, '')); if (row.some(x => x.trim())) rows.push(row); row = []; cell = '' }
    else cell += ch }
  return rows
}
function Import({ onDone }: { onDone: () => void }) {
  const [rows, setRows] = useState<Record<string, string | null>[]>([]), [log, setLog] = useState<string[]>([]), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false)
  const keys = fields.map(f => f[0]).filter(k => k !== 'status')
  const template = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([keys.join(',') + '\n'], { type: 'text/csv' })); a.download = 'customers-template.csv'; a.click(); URL.revokeObjectURL(a.href) }
  const read = async (file?: File) => { setLog([]); setRows([]); if (!file) return
    let table: string[][]
    try { table = await readTable(file) } catch (e) { return setMsg(`Could not read that file. ${(e as Error).message}`) }
    const [head, ...body] = table, names = (head ?? []).map(h => { const x = h.trim().toLowerCase(); return fields.find(f => f[1].toLowerCase() === x)?.[0] ?? x.replaceAll(' ', '_') })
    const missing = required.filter(k => !names.includes(k))
    if (missing.length) return setMsg(`Missing columns: ${missing.join(', ')}`)
    if (body.length > 500) return setMsg('Import at most 500 customers at a time.')
    setRows(body.map(r => { const v: Record<string, string | null> = Object.fromEntries(keys.map(k => [k, r[names.indexOf(k)]?.trim() || null]))
      for (const k of ['phone', 'alt_phone', 'next_of_kin_phone']) if (/^[1-9]\d{8}$/.test(v[k] ?? '')) v[k] = '0' + v[k]
      if (!v.id_number) v.id_type = null; else v.id_type ||= 'Ghana Card'
      return v })); setMsg(`${body.length} customers found in the file.`) }
  const run = async () => { if (!confirm(`Import ${rows.length} customers?`)) return
    setBusy(true); const bad: string[] = []
    for (const [i, v] of rows.entries()) {
      setMsg(`Importing ${i + 1} of ${rows.length}…`)
      const error = v.date_of_birth && !/^\d{4}-\d{2}-\d{2}$/.test(v.date_of_birth) ? { code: '', message: 'date of birth must be YYYY-MM-DD' } : (await db.from('customers').insert(v)).error
      if (error) bad.push(`Row ${i + 2}, ${v.full_name ?? 'no name'}: ${error.code === '23505' ? 'ID number or customer ID already registered' : error.code === '23514' ? 'check the phone, address, ID or customer ID format' : error.message}`) }
    setBusy(false); setLog(bad); setRows([]); setMsg(`${rows.length - bad.length} imported, ${bad.length} not imported.`) }
  return <div className="card space-y-3">
    <h3 className="font-bold text-forest">Import customers</h3>
    <p className="text-sm text-gray-500">Upload Excel (.xlsx), CSV, text or JSON. The first row must hold the column names shown in the template. Balances are not imported.</p>
    <button className="py-2 text-forest underline" onClick={template}>Download template</button>
    <input type="file" accept=".xlsx,.csv,.tsv,.txt,.json" aria-label="Customer file" disabled={busy} onChange={e => read(e.target.files?.[0])} />
    <p role="status">{msg}</p>
    {rows.length > 0 && <button className="btn w-full" disabled={busy} onClick={run}>Import {rows.length} customers</button>}
    {log.map(x => <p key={x} className="text-sm text-red-700">{x}</p>)}
    <button className="w-full py-2 text-forest underline" disabled={busy} onClick={onDone}>Back to customers</button>
  </div>
}

function Customers({ can, me, start }: { can: (p: string) => boolean; me: string; start?: string }) {
  const [importing, setImporting] = useState(false), [n, setN] = useState(0), [q, setQ] = useState(''), [open, setOpen] = useState<string | undefined>(start === 'new' ? undefined : start), [edit, setEdit] = useState<'new' | 'edit' | undefined>(start === 'new' ? 'new' : undefined)
  const [cash, setMoney] = useState(''), [done, setDone] = useState(0), [warn, setWarn] = useState('')
  const s = useRows('customers', '*', n)
  const c = s.rows.find(r => r.id === open)
  const saved = () => { setEdit(undefined); setN(n + 1) }
  if (importing) return <Import onDone={() => { setImporting(false); setN(n + 1) }} />
  if (edit) return <CustomerForm initial={edit === 'edit' ? c : undefined} onSaved={saved} onCancel={() => setEdit(undefined)} />
  if (c) return <div className="space-y-3">
    <button className="py-2 text-forest underline" onClick={() => { setOpen(undefined); setMoney('') }}>Back to customers</button>
    <div className="card flex items-center gap-3"><Avatar name={c.full_name} /><h2 className="flex-1 font-bold">{c.full_name}<small className="block font-normal text-gray-500">{c.customer_code}, {c.status}</small></h2>
      {can('customers.edit') && <button className="btn" onClick={() => setEdit('edit')}>Edit</button>}</div>
    {c.approval !== 'approved' && <p className="rounded-lg bg-amber-100 p-3 text-amber-900">{c.approval === 'pending' ? 'Waiting for approval. No money can be recorded for this customer yet.' : 'This customer was rejected. No money can be recorded.'}</p>}
    {c.approval === 'approved' && (can('savings.deposit') || can('savings.withdraw')) && <>
      <div className="flex gap-3">{([['deposit', 'Deposit', 'savings.deposit'], ['withdrawal', 'Withdraw', 'savings.withdraw']] as const).filter(x => can(x[2])).map(([k, label]) => <button key={k} aria-pressed={cash === k} className={`min-h-12 flex-1 rounded-xl border-2 border-forest font-bold ${cash === k ? 'bg-forest text-white' : 'bg-white text-forest'}`} onClick={() => setMoney(cash === k ? '' : k)}>{label}</button>)}</div>
      {cash && <Transactions key={c.id + cash} can={can} start={cash} only={c.id} onDone={() => setDone(x => x + 1)} />}</>}
    <Profile key={c.id + done} c={c} can={can} me={me} />
    {can('customers.edit') && <><button className="w-full py-3 font-semibold text-red-700 underline" onClick={async () => { if (!confirm(`Delete ${c.full_name}? This cannot be undone.`)) return; const { error } = await db.rpc('delete_customer', { p_id: c.id }); if (error) return setWarn(error.message); setWarn(''); setOpen(undefined); setN(n + 1) }}>Delete this customer</button>
      <p role="alert" className="text-red-700">{warn}</p></>}
  </div>
  const found = s.rows.filter(r => `${r.full_name} ${r.phone} ${r.customer_code}`.toLowerCase().includes(q.toLowerCase()))
  return <div>
    {can('customers.register') && <button className="btn mb-3 w-full" onClick={() => setEdit('new')}>Register new customer</button>}
    {can('customers.register') && <button className="mb-3 w-full py-2 font-semibold text-forest underline" onClick={() => setImporting(true)}>Import from a file</button>}
    <input type="search" aria-label="Search customers" placeholder="Search name, phone or customer ID" value={q} onChange={e => setQ(e.target.value)} />
    <State s={s} empty="No customers yet. Register your first one." />
    {!!s.rows.length && !found.length && <p className="py-3 text-gray-500">No customer matches that search.</p>}
    {found.map(r => <button className="card mt-2 flex w-full items-center gap-3 text-left" key={r.id} onClick={() => { setWarn(''); setOpen(r.id) }}><Avatar name={r.full_name} /><span className="font-semibold">{r.full_name}<small className="block font-normal text-gray-500">{r.customer_code}, {r.phone}</small>{r.approval !== 'approved' && <small className="inline-block rounded-full bg-amber-100 px-2 font-normal text-amber-900">{r.approval === 'pending' ? 'Waiting for approval' : 'Rejected'}</small>}</span></button>)}
  </div>
}

const kindOf = (rows: any[], id: string) => rows.find(r => r.id === id)?.savings_products?.name ?? 'Savings'

function Transactions({ can, start, only, onDone, account }: { can: (p: string) => boolean; start?: string; only?: string; onDone?: () => void; account?: string }) {
  const [n, setN] = useState(0), [key, setKey] = useState(() => crypto.randomUUID()), [msg, setMsg] = useState<{ text: string; bad?: boolean }>(), [busy, setBusy] = useState(false), [who, setWho] = useState(only ?? '')
  const [limit, setLimit] = useState(50), [reverseError, setReverseError] = useState('')
  const [type, setType] = useState(start === 'withdrawal' || !can('savings.deposit') ? 'withdrawal' : 'deposit'), [filter, setFilter] = useState('All'), [shown, setShown] = useState<any>()
  const accts = useRows('account_balances', '*', n), kinds = useRows('savings_accounts', 'id,savings_products(name)', n)
  const c = useRows('customers', 'id,full_name,phone,approval'), staff = useRows('staff_profiles', 'id,full_name,deleted_at')
  const t = useRows('financial_transactions', '*,customers(full_name,customer_code)', n)
  const word = type === 'deposit' ? 'deposit' : 'withdrawal'
  if (shown) return <div className="space-y-3">
    <Receipt c={shown.customers ?? { full_name: 'Customer', customer_code: 'Not available' }} r={{ ...shown, label: shown.txn_type, account: accts.rows.find(a => a.account_id === shown.account_id)?.account_number }} by={staff.rows.find(p => p.id === shown.initiated_by)?.full_name ?? 'Staff'} onClose={() => { setShown(undefined); setReverseError('') }} />
    {can('transactions.reverse') && shown.status === 'posted' && !shown.reversal_of && !t.rows.some(x => x.reversal_of === shown.id && x.status !== 'rejected') && <form className="card space-y-2" onSubmit={async e => {
      const v = values(e)
      if (!confirm(`Reverse this ${shown.txn_type} of ${money(shown.amount)}? Another person must approve it.`)) return
      setBusy(true); setReverseError('')
      const { error } = await db.rpc('request_reversal', { p_id: shown.id, p_reason: v.reason })
      setBusy(false)
      if (error) return setReverseError(error.message)
      setShown(undefined); setMsg({ text: 'Reversal sent for approval.' }); setN(n + 1) }}>
      <h3 className="font-bold text-forest">Reverse this transaction</h3>
      <p className="text-sm text-gray-500">Use this when it was recorded wrongly. The original stays on record.</p>
      <input name="reason" placeholder="Reason for the reversal" aria-label="Reason" required minLength={5} />
      <button className="btn w-full" disabled={busy}>Request reversal</button>
      {reverseError && <p role="alert" className="text-red-700">{reverseError}</p>}</form>}
  </div>
  const list = t.rows.filter(r => filter === 'All' || (filter === 'Pending' ? r.status === 'pending' : r.txn_type === (filter === 'Deposits' ? 'deposit' : 'withdrawal')))
  const day = (d: string) => new Date(d).toLocaleDateString('en-GH', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  const badge: Record<string, string> = { posted: 'bg-mint text-forest', pending: 'bg-amber-100 text-amber-900', rejected: 'bg-red-100 text-red-800' }
  return <div className="space-y-4">
    {(can('savings.deposit') || can('savings.withdraw')) && <form className="card space-y-3" onChange={() => setKey(crypto.randomUUID())} onSubmit={async e => {
      const form = e.currentTarget, v = values(e)
      if (!confirm(`Record ${word} of ${money(+v.amount)} for ${c.rows.find(r => r.id === v.customer)?.full_name}?`)) return
      setBusy(true); setMsg(undefined)
      const { data, error } = await db.rpc('record_transaction', { p_type: type, p_customer: v.customer, p_amount: v.amount, p_key: key, p_account: v.account })
      setBusy(false); setMsg(error ? { text: error.message, bad: true } : { text: data.status === 'pending' ? `Withdrawal sent for approval. Do not pay out yet.` : `${type === 'deposit' ? 'Deposit' : 'Withdrawal'} recorded.` })
      if (!error) { form.reset(); setWho(only ?? ''); setKey(crypto.randomUUID()); setN(n + 1); onDone?.() } }}>
      {!only && can('savings.deposit') && can('savings.withdraw') && <div className="flex rounded-full bg-gray-100 p-1">{['deposit', 'withdrawal'].map(k => <button type="button" key={k} aria-pressed={k === type} onClick={() => { setType(k); setKey(crypto.randomUUID()); setMsg(undefined) }} className={`min-h-11 flex-1 rounded-full capitalize ${k === type ? 'bg-forest font-semibold text-white' : 'text-gray-600'}`}>{k}</button>)}</div>}
      {only ? <input type="hidden" name="customer" value={only} /> : <label className="block text-sm font-medium text-gray-700">Customer<select name="customer" required value={who} onChange={e => setWho(e.target.value)}><option value="">Choose a customer</option>{c.rows.filter(r => r.approval === 'approved').map(r => <option key={r.id} value={r.id}>{r.full_name} ({r.phone})</option>)}</select></label>}
      <label className="block text-sm font-medium text-gray-700">Savings account<select name="account" key={who + accts.rows.length} defaultValue={account} required disabled={!who}>{accts.rows.filter(r => r.customer_id === who).map(r => <option key={r.account_id} value={r.account_id}>{kindOf(kinds.rows, r.account_id)} {r.account_number}: {money(r.balance)}</option>)}</select></label>
      <label className="block text-sm font-medium text-gray-700">Amount (GH₵)<input name="amount" type="number" inputMode="decimal" min="0.01" step="0.01" placeholder="0.00" className="text-2xl font-bold tabular-nums" required /></label>
      <button className="btn w-full" disabled={busy}>{busy ? 'Recording…' : `Record ${word}`}</button>
      {msg && <p role="status" className={`rounded-lg p-3 ${msg.bad ? 'bg-red-50 text-red-800' : 'bg-mint text-forest'}`}>{msg.text}</p>}</form>}
    {!only && <section>
      <h2 className="mb-2 font-bold text-forest">Transaction history</h2>
      <div className="mb-2 flex gap-2">{['All', 'Deposits', 'Withdrawals', 'Pending'].map(f => <button key={f} aria-pressed={f === filter} onClick={() => setFilter(f)} className={`min-h-10 flex-1 rounded-full border text-sm ${f === filter ? 'border-forest bg-forest font-semibold text-white' : 'border-gray-300 bg-white text-gray-600'}`}>{f}</button>)}</div>
      <State s={{ ...t, rows: list }} empty="No transactions to show." />
      {list.slice(0, limit).map((r, i) => <div key={r.id}>
        {(!i || day(list[i - 1].created_at) !== day(r.created_at)) && <h3 className="pt-3 pb-1 text-sm font-semibold text-gray-500">{day(r.created_at)}</h3>}
        <button className="card mb-2 flex w-full items-center gap-3 !p-3 text-left" onClick={() => { setShown(r); scrollTo(0, 0) }}>
          <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-full ${r.txn_type === 'deposit' ? 'bg-mint text-forest' : 'bg-amber-50 text-amber-800'}`}><Icon n={r.txn_type === 'deposit' ? 'Deposit' : 'Withdraw'} /></span>
          <span className="min-w-0 flex-1"><b className="block truncate">{r.customers?.full_name ?? 'Customer'}</b><small className="block text-gray-500"><span className="capitalize">{r.reversal_of ? 'Reversal' : r.txn_type}</span>, {new Date(r.created_at).toLocaleTimeString('en-GH', { hour: 'numeric', minute: '2-digit' })}</small></span>
          <span className="text-right"><b className={`block tabular-nums ${r.txn_type === 'deposit' ? 'text-emerald-700' : 'text-gray-900'}`}>{r.txn_type === 'deposit' ? '+' : '−'}{money(r.amount)}</b><small className={`inline-block rounded-full px-2 py-0.5 capitalize ${badge[r.status] ?? ''}`}>{r.status === 'posted' ? 'Confirmed' : r.status}</small></span>
        </button></div>)}
      {list.length > limit && <button className="min-h-11 w-full font-semibold text-forest underline" onClick={() => setLimit(limit + 50)}>Show more</button>}
    </section>}
  </div>
}

function OfflineReview({ me, isSuper }: { me: string; isSuper: boolean }) {
  const [n, setN] = useState(0), [msg, setMsg] = useState('')
  const o = useRows('offline_submissions', '*', n), customers = useRows('customers', 'id,full_name'), loans = useRows('loans', 'id,loan_no,customers(full_name)'), staff = useRows('staff_profiles', 'id,full_name,deleted_at')
  const waiting = o.rows.filter(r => r.status === 'failed' && !r.resolved_at)
  const what = (r: any) => { if (r.kind !== 'repayment') return `${r.kind} for ${customers.rows.find(c => c.id === r.target_id)?.full_name ?? 'a customer'}`
    const l = loans.rows.find(x => x.id === r.target_id); return `loan repayment for ${l?.customers?.full_name ?? 'a customer'}${l ? ` (${loanNo(l.loan_no)})` : ''}` }
  const solve = async (id: string) => { const note = prompt('What was done with the money? For example: returned to customer, or recorded again as a deposit.'); if (note === null) return
    const { error } = await db.rpc('resolve_offline', { p_id: id, p_note: note }); setMsg(error?.message ?? 'Marked as sorted'); setN(n + 1) }
  return <section className="card"><h2 className="font-bold text-forest">Rejected offline collections</h2><p role="status" className="text-forest">{msg}</p>
    <State s={{ ...o, rows: waiting }} empty="No rejected collections." />
    {waiting.map(r => <div className="border-b border-gray-100 py-3 last:border-0" key={r.id}><p className="flex justify-between gap-3"><span>{what(r)}</span><b>{money(r.amount)}</b></p>
      <small className="block text-gray-500">Collected by {staff.rows.find(p => p.id === r.staff_id)?.full_name ?? 'staff'}, {new Date(r.device_time).toLocaleString('en-GH', { dateStyle: 'medium', timeStyle: 'short' })}</small>
      <small className="block text-red-700">Why it was rejected: {r.error}</small>
      {r.staff_id === me && !isSuper ? <small className="block">Someone else must review this</small> : <button className="btn mt-2 w-full" onClick={() => solve(r.id)}>Mark as sorted</button>}</div>)}
  </section>
}

type Alert = { text: string; count: number; tab: string }
async function loadAlerts(me: string, can: (p: string) => boolean): Promise<Alert[]> {
  const today = new Date().toISOString().slice(0, 10), week = new Date(Date.now() - 7 * 864e5).toISOString()
  const head = (table: string) => db.from(table).select('*', { count: 'exact', head: true })
  const jobs: [boolean, string, string, () => PromiseLike<number>][] = [
    [can('transactions.approve'), 'Transactions waiting for approval', 'Approvals', () => head('financial_transactions').eq('status', 'pending').then(r => r.count ?? 0)],
    [can('transactions.approve'), 'Repayment reversals waiting for approval', 'Approvals', () => head('loan_repayment_reversals').eq('status', 'pending').then(r => r.count ?? 0)],
    [can('transactions.approve'), 'Rejected offline collections to sort out', 'Approvals', () => head('offline_submissions').eq('status', 'failed').is('resolved_at', null).then(r => r.count ?? 0)],
    [can('customers.approve'), 'New customers waiting for approval', 'Approvals', () => head('customers').eq('approval', 'pending').then(r => r.count ?? 0)],
    [can('loans.approve'), 'Loan applications to review', 'Loans', () => head('loans').eq('status', 'pending').then(r => r.count ?? 0)],
    [can('loans.approve'), 'Reviewed loans to approve', 'Loans', () => head('loans').eq('status', 'under_review').then(r => r.count ?? 0)],
    [can('loans.disburse'), 'Approved loans to pay out', 'Loans', () => head('loans').eq('status', 'approved').then(r => r.count ?? 0)],
    ...([['Overdue loan instalments', false], ['Loan instalments due today', true]] as const).map(([text, now]): [boolean, string, string, () => PromiseLike<number>] => [can('loans.repay') || can('loans.approve'), text, 'Loans', () => {
      const q = db.from('loan_schedule').select('paid,principal,interest,loans!inner(status)').eq('loans.status', 'disbursed')
      return (now ? q.eq('due_date', today) : q.lt('due_date', today)).then(r => (r.data ?? []).filter(x => +x.paid < +x.principal + +x.interest).length) }]),
    [can('sessions.open'), 'Cash sessions with a difference in the last 7 days', 'Teller', () => head('teller_sessions').gte('closed_at', week).neq('difference', 0).then(r => r.count ?? 0)],
    [true, 'Your transactions rejected in the last 7 days', 'Transactions', () => head('financial_transactions').eq('initiated_by', me).eq('status', 'rejected').gte('created_at', week).then(r => r.count ?? 0)],
    [true, 'Collections on this phone not yet accepted', 'Offline', () => queued(me).then(x => x.filter(i => i.status !== 'sent').length)]]
  const found = await Promise.all(jobs.filter(j => j[0]).map(async ([, text, tab, count]) => ({ text, tab, count: await count() })))
  return found.filter(a => a.count > 0)
}

function Alerts({ items, go }: { items?: Alert[]; go: (tab: string) => void }) {
  return <section className="card"><State s={{ rows: items ?? [], loading: !items }} empty="You are all caught up." />
    {items?.map(a => <button key={a.text} className="row w-full text-left last:border-0" onClick={() => go(a.tab)}><span className="flex-1">{a.text}</span><b className="rounded-full bg-amber-100 px-3 py-1 text-amber-900">{a.count}</b></button>)}</section>
}

function Search({ can, open }: { can: (p: string) => boolean; open: (tab: string, id: string) => void }) {
  const [q, setQ] = useState('')
  const c = useRows('customers', 'id,full_name,phone,customer_code'), a = useRows('savings_accounts', 'id,account_number,customer_id'), l = useRows('loans', 'id,loan_no,customer_id'), t = useRows('financial_transactions', 'id,reference,customer_id,txn_type,amount'), r = useRows('loan_repayments', 'id,reference,loan_id,amount')
  const term = q.trim().toLowerCase(), has = (text: unknown) => String(text ?? '').toLowerCase().includes(term)
  const who = (id?: string) => c.rows.find(x => x.id === id)?.full_name ?? 'Customer'
  const savings = ['savings.deposit', 'savings.withdraw', 'savings.view', 'transactions.view'].some(can), loans = ['loans.create', 'loans.approve', 'loans.disburse', 'loans.repay', 'transactions.view'].some(can)
  type Hit = [string, string, string, string]
  const hits: Hit[] = term.length < 2 ? [] : [
    ...c.rows.filter(x => has(x.full_name) || has(x.phone) || has(x.customer_code)).map((x): Hit => ['Customers', x.id, x.full_name, `Customer ${x.customer_code}, ${x.phone}`]),
    ...(savings ? a.rows.filter(x => has(x.account_number)) : []).map((x): Hit => ['Savings', x.id, String(x.account_number), `Savings account of ${who(x.customer_id)}`]),
    ...(loans ? l.rows.filter(x => has(loanNo(x.loan_no))) : []).map((x): Hit => ['Loans', x.id, loanNo(x.loan_no), `Loan of ${who(x.customer_id)}`]),
    ...t.rows.filter(x => has(x.reference)).map((x): Hit => ['Customers', x.customer_id, String(x.reference), `${x.txn_type} of ${money(x.amount)}, ${who(x.customer_id)}`]),
    ...r.rows.filter(x => has(x.reference)).map((x): Hit => ['Loans', x.loan_id, String(x.reference), `Loan repayment of ${money(x.amount)}`])]
  return <div className="space-y-3"><input type="search" autoFocus placeholder="Name, phone, account, loan or receipt number" aria-label="Search everything" value={q} onChange={e => setQ(e.target.value)} />
    {term.length < 2 ? <p className="text-gray-500">Type at least 2 characters.</p> : <section className="card"><State s={{ rows: hits, loading: [c, a, l, t, r].some(x => x.loading) }} empty="Nothing found." />
      {hits.slice(0, 30).map(([tab, id, title, sub]) => <button key={tab + id + title} className="row w-full text-left last:border-0" onClick={() => open(tab, id)}><span className="flex-1">{title}<small className="block text-gray-500">{sub}</small></span><span aria-hidden="true" className="text-gray-400">›</span></button>)}
      {hits.length > 30 && <p className="py-2 text-gray-500">Type more to narrow {hits.length} results.</p>}</section>}
  </div>
}

function NewPassword({ done }: { done: () => void }) {
  const [msg, setMsg] = useState(''), [busy, setBusy] = useState(false)
  return <main className="mx-auto max-w-sm p-6"><h1 className="mb-4 text-xl font-bold text-forest">Choose a new password</h1>
    <form className="space-y-3" onSubmit={async e => { const v = values(e); if (v.password !== v.again) return setMsg('The two passwords do not match.'); setBusy(true); const { error } = await db.auth.updateUser({ password: v.password }); setBusy(false); if (error) setMsg(error.message); else { alert('Password changed.'); done() } }}>
      <input name="password" type="password" minLength={10} required autoComplete="new-password" aria-label="New password" placeholder="New password (10 characters or more)" />
      <input name="again" type="password" minLength={10} required autoComplete="new-password" aria-label="Repeat new password" placeholder="Repeat new password" />
      <button className="btn w-full" disabled={busy}>Save password</button><p role="alert" className="text-red-700">{msg}</p></form></main>
}

function CustomerApprovals({ me }: { me: string }) {
  const [n, setN] = useState(0), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false)
  const c = useRows('customers', '*', n), staff = useRows('staff_profiles', 'id,full_name,deleted_at')
  const waiting = c.rows.filter(r => r.approval === 'pending')
  const decide = async (ids: string[], ok: boolean) => { if (!confirm(`${ok ? 'Approve' : 'Reject'} ${ids.length} customer${ids.length === 1 ? '' : 's'}?`)) return; setBusy(true); let text = ok ? 'Approved' : 'Rejected'; for (const id of ids) { const { error } = await db.rpc('decide_customer', { p_id: id, p_approve: ok }); if (error) text = error.message } setBusy(false); setMsg(text); setN(x => x + 1) }
  return <section className="card"><h2 className="font-bold text-forest">New customers</h2><p role="status">{msg}</p><State s={{ ...c, rows: waiting }} empty="No customers waiting." />
    {waiting.length > 1 && <button className="btn my-2 w-full" disabled={busy} onClick={() => decide(waiting.map(r => r.id), true)}>Approve all {waiting.length}</button>}
    {waiting.map(r => <div className="row last:border-0" key={r.id}><span>{r.full_name}<small className="block text-gray-500">{r.phone}, {r.id_number ? `${r.id_type} ${r.id_number}` : 'no ID given'}<br />Added by {staff.rows.find(p => p.id === r.registered_by)?.full_name ?? 'staff'}</small></span>
      <span className="flex gap-2"><button className="btn" disabled={busy} onClick={() => decide([r.id], true)}>Approve</button><button className="px-3 text-red-700" disabled={busy} onClick={() => decide([r.id], false)}>Reject</button></span></div>)}
  </section>
}

function Approvals({ me }: { me: string }) {
  const [n, setN] = useState(0), [msg, setMsg] = useState('')
  const t = useRows('financial_transactions', '*,customers(full_name),initiator:staff_profiles!financial_transactions_initiated_by_fkey(full_name)', n)
  const v = useRows('loan_repayment_reversals', '*,loan_repayments(amount,reference,loans(loan_no,customers(full_name))),requester:staff_profiles!loan_repayment_reversals_requested_by_fkey(full_name)', n)
  const reversals = v.rows.filter(r => r.status === 'pending')
  const decideReversal = async (id: string, ok: boolean) => { if (!confirm(ok ? 'Approve this repayment reversal?' : 'Reject this repayment reversal?')) return; const { error } = await db.rpc('decide_repayment_reversal', { p_id: id, p_approve: ok }); setMsg(error?.message ?? (ok ? 'Approved' : 'Rejected')); setN(n + 1) }
  const pending = t.rows.filter(r => r.status === 'pending')
  const decide = async (id: string, ok: boolean) => { if (!confirm(ok ? 'Approve this transaction?' : 'Reject this transaction?')) return; const { error } = await db.rpc('decide_transaction', { p_id: id, p_approve: ok }); setMsg(error?.message ?? (ok ? 'Approved' : 'Rejected')); setN(n + 1) }
  return <div><p>{msg}</p><State s={{ ...t, loading: t.loading || v.loading, error: t.error ?? v.error, rows: [...pending, ...reversals] }} empty="Nothing is waiting for approval." />
    {reversals.map(r => <div className="row last:border-0" key={r.id}><span>{r.loan_repayments?.loans?.customers?.full_name ?? 'Customer'}: <b>{money(r.loan_repayments?.amount)}</b><br /><small>Loan repayment reversal ({r.loan_repayments?.loans && loanNo(r.loan_repayments.loans.loan_no)}, {r.loan_repayments?.reference}) requested by {r.requester?.full_name ?? 'another staff member'}<br />Reason: {r.reason}</small></span>
      {r.requested_by === me ? <small>Someone else must approve this</small> : <span className="flex gap-2"><button className="btn" onClick={() => decideReversal(r.id, true)}>Approve</button><button className="px-3 text-red-700" onClick={() => decideReversal(r.id, false)}>Reject</button></span>}</div>)}
    {pending.map(r => <div className="row last:border-0" key={r.id}><span>{r.customers?.full_name}: <b>{money(r.amount)}</b><br /><small>{r.reversal_of ? `Reversal (${r.txn_type}) requested by` : `${r.txn_type} recorded by`} {r.initiator?.full_name ?? 'another staff member'}{r.reason && <><br />Reason: {r.reason}</>}</small></span>
      {r.initiated_by === me ? <small>Someone else must approve this</small> : <span className="flex gap-2"><button className="btn" onClick={() => decide(r.id, true)}>Approve</button><button className="px-3 text-red-700" onClick={() => decide(r.id, false)}>Reject</button></span>}</div>)}
  </div>
}

const permGroups: [string, [string, string][]][] = [
  ['Customers', [['customers.view', 'See all customers'], ['customers.view_assigned', 'See only their own customers'], ['customers.register', 'Register customers'], ['customers.edit', 'Edit customers'], ['customers.approve', 'Approve new customers']]],
  ['Savings and transactions', [['savings.view', 'See savings accounts'], ['savings.deposit', 'Take deposits'], ['savings.withdraw', 'Make withdrawals'], ['transactions.view', 'See all transactions'], ['transactions.approve', 'Approve transactions'], ['transactions.reverse', 'Request reversals']]],
  ['Loans', [['loans.create', 'Apply for loans'], ['loans.approve', 'Review and approve loans'], ['loans.disburse', 'Pay out loans'], ['loans.repay', 'Record repayments']]],
  ['Money and reports', [['sessions.open', 'Open cash sessions'], ['accounting.manage', 'Manage accounting'], ['expenses.manage', 'Record expenses'], ['reports.generate', 'See reports']]],
  ['Administration', [['staff.manage', 'Manage staff'], ['areas.manage', 'Manage areas'], ['workers.assign', 'Assign field workers'], ['settings.manage', 'Change settings'], ['audit.view', 'See the activity log']]]]

function Roles({ back }: { back: () => void }) {
  const [n, setN] = useState(0), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false), [open, setOpen] = useState<any>(), [picked, setPicked] = useState<string[]>([])
  const roles = useRows('roles', '*', n), links = useRows('role_permissions', '*', n)
  const edit = (r: any) => { setMsg(''); setOpen(r); setPicked(links.rows.filter(l => l.role_key === r.key).map(l => l.permission_key)); scrollTo(0, 0) }
  const run = async (name: string, args: Record<string, unknown>, ok: string) => { setBusy(true); const { error } = await db.rpc(name, args); setBusy(false); setMsg(error?.message ?? ok); if (!error) { setOpen(undefined); setN(n + 1) } }
  if (open) return <form className="space-y-3" onSubmit={e => { const v = values(e); if (confirm('Save this role? It changes what everyone with this role can do.')) run('save_role', { p_key: open.key ?? null, p_name: v.name ?? open.name, p_permissions: picked }, 'Role saved') }}>
    <button type="button" className="py-2 text-forest underline" onClick={() => { setMsg(''); setOpen(undefined) }}>Back to roles</button>
    {open.key && !open.is_custom ? <h2 className="text-lg font-bold text-forest">{open.name}</h2>
      : <input name="name" defaultValue={open.name} placeholder="Role name" aria-label="Role name" required minLength={3} />}
    {permGroups.map(([title, list]) => <section className="card" key={title}><h3 className="font-bold text-forest">{title}</h3>
      {list.map(([key, label]) => <label key={key} className="flex min-h-11 items-center gap-3"><input type="checkbox" className="!w-auto" checked={picked.includes(key)} onChange={e => setPicked(e.target.checked ? [...picked, key] : picked.filter(x => x !== key))} />{label}</label>)}</section>)}
    <button className="btn w-full" disabled={busy}>Save role</button>
    {open.is_custom && <button type="button" className="w-full py-3 font-semibold text-red-700" disabled={busy} onClick={() => confirm(`Delete the ${open.name} role?`) && run('delete_role', { p_key: open.key }, 'Role deleted')}>Delete role</button>}
    <p role="alert" className="text-red-700">{msg}</p></form>
  return <div className="space-y-3">
    <button className="py-2 text-forest underline" onClick={back}>Back to staff list</button>
    <button className="btn w-full" disabled={links.loading} onClick={() => edit({ name: '', is_custom: false })}>New role</button>
    <p role="status" className="text-forest">{msg}</p>
    <section className="card"><State s={roles} empty="No roles." />
      {roles.rows.filter(r => r.key !== 'super_admin').map(r => <button key={r.key} disabled={links.loading} className="row w-full text-left last:border-0" onClick={() => edit(r)}><span className="flex-1">{r.name}<small className="block text-gray-500">{r.is_custom ? 'Custom' : 'Built in'}, {links.rows.filter(l => l.role_key === r.key).length} permissions</small></span><span aria-hidden="true" className="text-gray-400">›</span></button>)}</section>
    <p className="text-sm text-gray-500">The Super Admin role always has every permission.</p>
  </div>
}

// one person's exceptions on top of what their roles allow
function Exceptions({ person, roleKeys, me, isSuper, can }: { person: any; roleKeys: string[]; me: string; isSuper: boolean; can: (p: string) => boolean }) {
  const [n, setN] = useState(0), [msg, setMsg] = useState('')
  const links = useRows('role_permissions'), own = useRows('staff_permissions', '*', n)
  const mine = own.rows.filter(r => r.staff_id === person.id)
  const locked = person.id === me || roleKeys.includes('super_admin')
  const set = async (key: string, value: string) => {
    if (!confirm(`Change this permission for ${person.full_name}?`)) return
    const r = value === '' ? await db.from('staff_permissions').delete().match({ staff_id: person.id, permission_key: key }).select()
      : await db.from('staff_permissions').upsert({ staff_id: person.id, permission_key: key, granted: value === 'allow' }).select()
    setMsg(r.error?.message ?? (r.data?.length ? 'Permission saved. It applies when they next open the app.' : 'You are not allowed to change that')); setN(n + 1) }
  return <details className="card"><summary className="min-h-11 py-2 font-bold text-forest">Individual permissions ({mine.length} changed)</summary>
    {locked ? <p className="text-sm text-gray-500">{person.id === me ? 'You cannot change your own permissions.' : 'A super admin always has every permission.'}</p> : <>
      <p className="text-sm text-gray-500">These override their roles, for this person only.</p><p role="status" className="text-sm text-forest">{msg}</p>
      {permGroups.map(([title, list]) => <div key={title}><h4 className="mt-3 text-sm font-semibold text-gray-500">{title}</h4>
        {list.map(([key, label]) => { const o = mine.find(r => r.permission_key === key), fromRole = links.rows.some(l => l.permission_key === key && roleKeys.includes(l.role_key))
          return <label key={key} className="block border-b border-gray-100 py-2 text-sm">{label}
            <select value={o ? (o.granted ? 'allow' : 'block') : ''} disabled={own.loading || links.loading || !isSuper && !can(key)} onChange={e => set(key, e.target.value)}>
              <option value="">As their roles ({fromRole ? 'allowed' : 'not allowed'})</option><option value="allow">Always allow</option><option value="block">Never allow</option></select></label> })}</div>)}</>}
  </details>
}

function Staff({ me, isSuper, can }: { me: string; isSuper: boolean; can: (p: string) => boolean }) {
  const [managing, setManaging] = useState(false)
  const [n, setN] = useState(0), [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const staff = useRows('staff_profiles', '*', n), roles = useRows('roles', '*', managing ? 1 : 0), links = useRows('staff_roles', '*', n), areas = useRows('collection_areas', '*')
  const [open, setOpen] = useState<string>()
  const posts = useRows('staff_area_assignments', '*', n), tx = useRows('financial_transactions', '*,customers(full_name)')
  const customers = useRows('customers', 'id,full_name,phone'), owned = useRows('customer_assignments', '*', n)
  const move = async (customer: string, to?: string) => {
    let { error } = await db.from('customer_assignments').delete().eq('customer_id', customer)
    if (!error && to) error = (await db.from('customer_assignments').insert({ customer_id: customer, staff_id: to })).error
    setMsg(error?.message ?? (to ? 'Customer assigned' : 'Customer removed')); setN(x => x + 1)
  }
  const rolesOf = (id: string) => links.rows.filter(l => l.staff_id === id).map(l => roles.rows.find(r => r.key === l.role_key)?.name ?? l.role_key).join(', ') || 'No roles'
  const toggle = async (staff_id: string, role_key: string, on: boolean) => {
    const r = on ? await db.from('staff_roles').insert({ staff_id, role_key }).select() : await db.from('staff_roles').delete().match({ staff_id, role_key }).select()
    setMsg(r.error?.message ?? (r.data?.length ? 'Roles saved' : 'You are not allowed to change that role')); setN(n + 1)
  }
  const p = staff.rows.find(r => r.id === open)
  if (managing) return <Roles back={() => setManaging(false)} />
  if (p) {
    const facts: [string, string][] = [['Status', p.is_active ? 'Active' : 'Deactivated'], ['Email', p.email], ['Phone', p.phone], ['Ghana Card', p.national_id], ['Collection areas', posts.rows.filter(a => a.staff_id === p.id).map(a => areas.rows.find(x => x.id === a.area_id)?.name).join(', ') || 'None assigned'], ['Added', new Date(p.created_at).toLocaleDateString('en-GH', { dateStyle: 'medium' })]]
    const done = tx.rows.filter(r => r.initiated_by === p.id)
    return <div className="space-y-3">
      <button className="py-2 text-forest underline" onClick={() => { setMsg(''); setOpen(undefined) }}>Back to staff list</button>
      <section className="flex flex-col items-center gap-2 rounded-3xl bg-forest p-6 text-center text-white"><Avatar name={p.full_name} /><h2 className="text-xl font-bold">{p.full_name}</h2><p className="text-sm text-gold">{rolesOf(p.id)}</p></section>
      <p role="status" className="text-forest">{msg}</p>
      <section className="card">{facts.map(([k, v]) => <div className="row last:border-0" key={k}><span className="text-gray-500">{k}</span><span className="break-all text-right">{v}</span></div>)}</section>
      <section className="card"><h3 className="font-bold text-forest">Roles</h3>
        {roles.rows.map(r => <label key={r.key} className="flex min-h-11 items-center gap-3"><input type="checkbox" className="!w-auto" checked={links.rows.some(l => l.staff_id === p.id && l.role_key === r.key)} onChange={e => { if (confirm(`${e.target.checked ? 'Give' : 'Remove'} the ${r.name} role ${e.target.checked ? 'to' : 'from'} ${p.full_name}?`)) toggle(p.id, r.key, e.target.checked) }} />{r.name}</label>)}</section>
      <Exceptions person={p} roleKeys={links.rows.filter(l => l.staff_id === p.id).map(l => l.role_key)} me={me} isSuper={isSuper} can={can} />
      <section className="card"><h3 className="font-bold text-forest">Their customers</h3>
        <select aria-label="Add a customer" value="" onChange={e => { const id = e.target.value, c = customers.rows.find(x => x.id === id), from = owned.rows.find(a => a.customer_id === id); if (id && confirm(`Assign ${c.full_name} to ${p.full_name}?${from ? ` This removes them from ${staff.rows.find(x => x.id === from.staff_id)?.full_name ?? 'another staff member'}.` : ''}`)) move(id, p.id) }}>
          <option value="">Add a customer…</option>{customers.rows.filter(c => !owned.rows.some(a => a.customer_id === c.id && a.staff_id === p.id)).map(c => <option key={c.id} value={c.id}>{c.full_name} ({c.phone})</option>)}</select>
        <State s={{ ...owned, rows: owned.rows.filter(a => a.staff_id === p.id) }} empty="No customers assigned." />
        {owned.rows.filter(a => a.staff_id === p.id).map(a => <div className="row last:border-0" key={a.customer_id}><span>{customers.rows.find(c => c.id === a.customer_id)?.full_name ?? 'Customer'}</span><button className="py-2 text-red-700 underline" onClick={() => { if (confirm('Remove this customer from this staff member?')) move(a.customer_id) }}>Remove</button></div>)}</section>
      <section className="card"><h3 className="font-bold text-forest">Recent transactions</h3><State s={{ ...tx, rows: done }} empty="No transactions recorded yet." />
        {done.slice(0, 10).map(r => <div className="row last:border-0" key={r.id}><span>{r.customers?.full_name ?? 'Customer'}<small className="block text-gray-500 capitalize">{r.txn_type}, {r.status}, {new Date(r.created_at).toLocaleDateString('en-GH', { dateStyle: 'medium' })}</small></span><b>{money(r.amount)}</b></div>)}</section>
      <button className="w-full py-3 font-semibold text-red-700" onClick={async () => { if (!confirm(`${p.is_active ? 'Deactivate' : 'Activate'} ${p.full_name}?`)) return; const r = await db.from('staff_profiles').update({ is_active: !p.is_active }).eq('id', p.id).select('id'); setMsg(r.error?.message ?? (r.data?.length ? 'Staff updated' : 'You are not allowed to change this account')); setN(n + 1) }}>{p.is_active ? 'Deactivate account' : 'Activate account'}</button>
      {isSuper && p.id !== me && <button disabled={busy} className="w-full rounded-xl border-2 border-red-700 py-3 font-bold text-red-700" onClick={async () => { if (!confirm(`Delete ${p.full_name} and their login? This cannot be undone. Their customers will be left unassigned. Their name stays on old records.`)) return
        setBusy(true); const { error } = await db.rpc('delete_staff', { p_id: p.id }); setBusy(false)
        if (error) return alert(error.message)
        setOpen(undefined); setMsg(`${p.full_name} deleted.`); setN(n + 1) }}>Delete this staff member</button>}
    </div>
  }
  return <div className="space-y-3">
    {msg.endsWith(' deleted.') && <p role="status" className="text-forest">{msg}</p>}
    {isSuper && <button className="w-full rounded-xl border border-forest bg-white py-3 font-semibold text-forest" onClick={() => setManaging(true)}>Roles and permissions</button>}
    <form className="card space-y-2" onSubmit={async e => {
      const form = e.currentTarget, v = values(e), picks = new FormData(form), chosen = picks.getAll('role').map(String), chosenAreas = picks.getAll('area').map(String)
      if (!chosen.length) return setMsg('Tick at least one role.')
      if (chosen.includes('super_admin') && !confirm(`Give ${v.full_name} full super admin control?`)) return
      setBusy(true); setMsg('')
      const { data, error } = await db.functions.invoke('create-staff', { body: v })
      const detail = error ? (await (error as any).context?.json?.().catch(() => null))?.error ?? error.message : ''
      if (error) { setBusy(false); return setMsg(detail) }
      const failed: string[] = []
      if ((await db.from('staff_roles').insert(chosen.map(role_key => ({ staff_id: data.id, role_key })))).error) failed.push('roles')
      if (chosenAreas.length && (await db.from('staff_area_assignments').insert(chosenAreas.map(area_id => ({ staff_id: data.id, area_id })))).error) failed.push('areas')
      setBusy(false); setMsg(failed.length ? `Staff member added, but their ${failed.join(' and ')} did not save. Do not add them again.` : 'Staff member added.')
      form.reset(); setN(n + 1) }}>
      <h3 className="font-bold text-forest">Add staff member</h3>
      <input name="full_name" aria-label="Full name" placeholder="Full name" required minLength={3} />
      <input name="email" type="email" aria-label="Email" placeholder="Email" required autoComplete="off" />
      <input name="phone" type="tel" aria-label="Phone" placeholder="Phone, 0241234567" required pattern="0[0-9]{9}" />
      <input name="national_id" aria-label="Ghana Card number (optional)" placeholder="Ghana Card (optional)" title="Ghana Card format: GHA-123456789-0" pattern="GHA-[0-9]{9}-[0-9]" onInput={e => { e.currentTarget.value = cardFormat(e.currentTarget.value) }} />
      <input name="password" type="password" aria-label="Temporary password" placeholder="Temporary password (10+ characters)" required minLength={10} autoComplete="new-password" />
      <fieldset><legend className="font-semibold">Roles <span className="text-red-700">*</span></legend>
        {roles.rows.map(r => <label key={r.key} className="mr-4 inline-flex gap-2 py-2"><input type="checkbox" className="!w-auto" name="role" value={r.key} />{r.name}</label>)}</fieldset>
      {areas.rows.some(a => a.is_active) && <fieldset><legend className="font-semibold">Collection areas</legend>
        {areas.rows.filter(a => a.is_active).map(a => <label key={a.id} className="mr-4 inline-flex gap-2 py-2"><input type="checkbox" className="!w-auto" name="area" value={a.id} />{a.name}</label>)}</fieldset>}
      <button className="btn w-full" disabled={busy}>{busy ? 'Adding…' : 'Add staff member'}</button>
    </form>
    <p role="status" className="text-forest">{msg}</p><State s={staff} empty="No staff yet." />
    {staff.rows.filter(p => !p.deleted_at).map(p => <button key={p.id} className="card flex w-full items-center gap-3 text-left" onClick={() => { setMsg(''); setOpen(p.id); scrollTo(0, 0) }}><Avatar name={p.full_name} />
      <span className="flex-1 font-semibold">{p.full_name}<small className="block font-normal text-gray-500">{rolesOf(p.id)}{!p.is_active && ', deactivated'}</small></span><span aria-hidden="true" className="text-gray-400">›</span></button>)}
  </div>
}

// important notes: pops up once a day on each phone, and can be opened again from the link
function Notes({ id, title, notes }: { id: string; title: string; notes: string[] }) {
  const key = 'notes:' + id, today = () => new Date().toISOString().slice(0, 10)
  const [open, setOpen] = useState(() => localStorage.getItem(key) !== today())
  return <>
    <button type="button" className="block w-full text-right text-sm text-forest underline" onClick={() => setOpen(true)}>Important notes</button>
    {open && <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-black/60 p-4">
      <div className="w-full max-w-sm rounded-2xl border-t-4 border-gold bg-white p-5 text-left">
        <h2 className="text-lg font-bold text-forest">{title}</h2>
        <ul className="my-3 list-disc space-y-2 pl-5 text-gray-700">{notes.map(x => <li key={x}>{x}</li>)}</ul>
        <button type="button" autoFocus className="btn w-full" onClick={() => { localStorage.setItem(key, today()); setOpen(false) }}>I understand</button>
      </div></div>}
  </>
}

function Collect({ me, name, savings, repay }: { me: string; name: string; savings: boolean; repay: boolean }) {
  const online = useOnline(), items = useQueue(me)
  const [copy, setCopy] = useState<any>(), [who, setWho] = useState(''), [msg, setMsg] = useState(''), [shown, setShown] = useState<Item>(), [picked, setKind] = useState('savings'), [q, setQ] = useState('')
  const kind = !savings ? 'loan' : !repay ? 'savings' : picked, isLoan = kind === 'loan'
  const load = () => store<any>('kv', 'readonly', k => k.get(me)).then(setCopy)
  const refresh = () => syncNow(me).then(() => saveCopy(me)).then(load).catch(() => {})
  useEffect(() => { load(); if (navigator.onLine) refresh() }, [me, online])
  const label = { waiting: 'Saved on this phone, not sent', sent: 'Sent to the office', review: 'Needs attention' }
  if (shown) { const i = items.find(x => x.id === shown.id) ?? shown
    return <Receipt c={{ full_name: i.name, customer_code: i.code }} r={{ reference: 'OFF-' + i.id.slice(0, 8).toUpperCase(), account: i.accountNo, label: i.loan ? 'loan repayment' : 'deposit', created_at: i.time, status: label[i.status], amount: i.amount }} by={name} onClose={() => setShown(undefined)} /> }
  const waiting = items.filter(i => i.status !== 'sent')
  // what is still owed, less money already taken on this phone that the saved copy does not include
  const left = (l: any) => Math.round((l.owing - items.filter(i => i.loan === l.id && (i.status !== 'sent' || i.time > copy.at)).reduce((sum, i) => sum + i.amount, 0)) * 100) / 100
  const loans = (copy?.loans ?? []).filter((l: any) => left(l) > 0)
  const people = !copy ? [] : isLoan ? copy.customers.filter((c: any) => loans.some((l: any) => l.customer_id === c.id)) : copy.customers
  const today = new Date().toDateString(), mine = items.filter(i => new Date(i.time).toDateString() === today)
  const total = (list: Item[]) => list.reduce((sum, i) => sum + Math.round(i.amount * 100), 0) / 100
  const chosen = people.find((c: any) => c.id === who), term = q.trim().toLowerCase()
  const found = term ? people.filter((c: any) => `${c.full_name} ${c.customer_code} ${c.phone}`.toLowerCase().includes(term)) : []
  const failed = items.filter(i => i.status === 'review').length, last = localStorage.getItem('synced:' + me)
  return <div className="space-y-3">
    <Notes id="offline-2" title="Before you collect offline" notes={['Open the app where there is good signal before going out, so the customer list updates.', 'Record savings and repayments under More, Field collections, not My day. It saves on the phone first.', 'Return to good signal, tap to send, and only then close the session.', 'Check that the date on this phone is correct. It decides which day the money counts for.', 'Do not record a saved collection again in your cash session.', 'If a collection needs attention, keep the money and tell your manager.']} />
    <p className={`rounded-lg p-3 ${online ? 'bg-mint text-forest' : 'bg-amber-100 text-amber-900'}`}>{online ? 'Online.' : 'Offline. Collections are saved on this phone and sent when the connection returns.'} {waiting.length > 0 && `${waiting.length} not yet accepted by the office.`}</p>
    <form className="card space-y-3" onSubmit={async e => {
      const form = e.currentTarget, v = values(e)
      if (!who) return setMsg('Search for the customer and tap their name first.')
      const c = copy.customers.find((x: any) => x.id === who), a = copy.accounts.find((x: any) => x.account_id === v.account), l = loans.find((x: any) => x.id === v.loan), amount = Math.round(+v.amount * 100) / 100
      if (l && amount > left(l)) return setMsg(`That is more than the ${money(left(l))} still owed.`)
      if (!(amount > 0) || !confirm(`Collect ${money(amount)} ${l ? 'loan repayment ' : ''}from ${c.full_name}?`)) return
      const item: Item = { id: crypto.randomUUID(), staff: me, customer: c.id, name: c.full_name, code: c.customer_code, account: l ? '' : a.account_id, accountNo: l ? loanNo(l.loan_no) : a.account_number, loan: l?.id, amount, time: new Date().toISOString(), status: 'waiting' }
      try { await put(item) } catch { return setMsg('This phone could not save the collection. Do not treat it as recorded.') }
      form.reset(); setWho(''); setQ(''); setMsg(''); setShown(item); scrollTo(0, 0); refresh() }}>
      <h2 className="font-bold text-forest">Collect money</h2>
      {savings && repay && <div className="flex rounded-full bg-gray-100 p-1">{[['savings', 'Savings'], ['loan', 'Loan repayment']].map(([k, text]) => <button type="button" key={k} aria-pressed={k === kind} onClick={() => { setKind(k); setWho(''); setQ(''); setMsg('') }} className={`min-h-11 flex-1 rounded-full ${k === kind ? 'bg-forest font-semibold text-white' : 'text-gray-600'}`}>{text}</button>)}</div>}
      {!copy ? <p className="text-gray-500">No customers saved on this phone yet. Open this page once while online.</p> : <>
        {chosen ? <div className="flex items-center gap-3 rounded-lg bg-mint p-3"><span className="flex-1 font-semibold text-forest">{chosen.full_name}<small className="block font-normal text-gray-600">{chosen.customer_code}, {chosen.phone}</small></span><button type="button" className="py-2 text-forest underline" onClick={() => { setWho(''); setMsg('') }}>Change</button></div>
        : <div><label className="block text-sm font-medium text-gray-700">Customer<input type="search" value={q} placeholder="Search by name, ID or phone" autoComplete="off" onChange={e => { setQ(e.target.value); setMsg('') }} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }} /></label>
          {found.slice(0, 20).map((c: any) => <button type="button" key={c.id} className="row w-full text-left last:border-0" onClick={() => { setWho(c.id); setQ(''); setMsg('') }}><span>{c.full_name}<small className="block text-gray-500">{c.customer_code}, {c.phone}</small></span><span aria-hidden="true" className="text-gray-400">›</span></button>)}
          {term && !found.length && <p className="py-2 text-gray-500">No customer found on this phone.</p>}
          {found.length > 20 && <p className="py-2 text-sm text-gray-500">{found.length - 20} more. Type more to narrow the list.</p>}</div>}
        {isLoan ? <label className="block text-sm font-medium text-gray-700">Loan<select name="loan" key={who} required disabled={!who}>{loans.filter((l: any) => l.customer_id === who).map((l: any) => <option key={l.id} value={l.id}>{loanNo(l.loan_no)}: {money(left(l))} owed</option>)}</select></label>
        : <label className="block text-sm font-medium text-gray-700">Savings account<select name="account" key={who} required disabled={!who}>{copy.accounts.filter((a: any) => a.customer_id === who).map((a: any) => <option key={a.account_id} value={a.account_id}>{a.account_number}: {money(a.balance)}</option>)}</select></label>}
        <label className="block text-sm font-medium text-gray-700">Amount (GH₵)<input name="amount" type="number" inputMode="decimal" min="0.01" step="0.01" placeholder="0.00" className="text-2xl font-bold" required /></label>
        <button className="btn w-full">Save collection</button>
        <small className="block text-gray-500">{isLoan && !loans.length ? 'No active loans saved on this phone. ' : ''}Balances as of {new Date(copy.at).toLocaleString('en-GH', { dateStyle: 'medium', timeStyle: 'short' })}.</small></>}
      {msg && <p role="alert" className="text-red-700">{msg}</p>}</form>
    <section className="card"><h2 className="font-bold text-forest">Collected today on this phone</h2>
      {([['Savings', mine.filter(i => !i.loan)], ['Loan repayments', mine.filter(i => i.loan)]] as [string, Item[]][]).map(([label, list]) => <div className="row" key={label}><span className="text-gray-600">{label} ({list.length})</span><b>{money(total(list))}</b></div>)}
      <div className="row"><b>Total cash</b><b className="text-lg text-forest">{money(total(mine))}</b></div>
      <div className="row last:border-0"><span className="text-gray-600">Of which not accepted yet</span><b>{money(total(mine.filter(i => i.status !== 'sent')))}</b></div></section>
    <section className="card"><h2 className="font-bold text-forest">Sync status</h2>
      <div className="row"><span className="text-gray-600">Last sync</span><b>{last ? new Date(last).toLocaleString('en-GH', { dateStyle: 'medium', timeStyle: 'short' }) : 'Not yet'}</b></div>
      <div className="row"><span className="text-gray-600">Waiting to send</span><b>{items.filter(i => i.status === 'waiting').length}</b></div>
      <div className="row last:border-0"><span className="text-gray-600">Needs attention</span><b className={failed ? 'text-red-700' : ''}>{failed}</b></div></section>
    <section className="card"><h2 className="font-bold text-forest">Collections from this phone</h2>
      {waiting.length > 0 && <button className="btn my-2 w-full" disabled={!online} onClick={() => syncNow(me, true)}>Sync now</button>}
      {!items.length && <p className="py-2 text-gray-500">None yet.</p>}
      {items.slice(0, Math.max(30, waiting.length)).map(i => <div className="border-b border-gray-100 py-2 last:border-0" key={i.id}><button className="flex w-full justify-between gap-3 text-left" onClick={() => { setShown(i); scrollTo(0, 0) }}><span>{i.name}<small className={`block ${i.status === 'sent' ? 'text-emerald-700' : i.status === 'review' ? 'text-red-700' : 'text-amber-800'}`}>{label[i.status]}{i.error && `: ${i.error}`}</small></span><b>{money(i.amount)}</b></button>
        {i.status === 'review' && <button className="py-1 text-sm text-red-700 underline" onClick={async () => { if (confirm('Remove this from the phone? Only do this after your manager has sorted out the money.')) { await store('queue', 'readwrite', q => q.delete(i.id)); dispatchEvent(new Event('queue')) } }}>Remove</button>}</div>)}
    </section>
  </div>
}

const cents = (n: number) => Math.round(n * 100) / 100
// declared cash against what was recorded customer by customer
function Gap({ declared, recorded, open }: { declared: number; recorded: number; open?: boolean }) {
  const d = cents(declared - recorded)
  return <p role="status" className={`rounded-lg p-3 font-bold ${!d ? 'bg-mint text-forest' : d < 0 ? 'bg-red-100 text-red-800' : 'bg-amber-100 text-amber-900'}`}>{!d ? 'Balanced' : d < 0 ? `Shortage of ${money(-d)}` : `Excess of ${money(d)}${open ? ', not yet recorded to customers' : ''}`}</p>
}
const Line = ({ label, value }: { label: string; value: string }) => <div className="row last:border-0"><span className="text-gray-600">{label}</span><b>{value}</b></div>

function SessionHistory({ session: x, dep = 0 }: { session: any; dep?: number }) {
  const [rows, setRows] = useState<any[]>(), [err, setErr] = useState('')
  useEffect(() => { db.rpc('session_lines', { p_session: x.id }).then(({ data, error }) => { setRows(data ?? []); setErr(error?.message ?? '') }) }, [x.id, x.closed_at, dep])
  if (!rows) return <p className="py-2 text-gray-500">Loading…</p>
  if (err) return <p className="py-2 text-red-700">{err}</p>
  return <div>
    {!rows.length && <p className="py-2 text-gray-500">Nothing recorded yet.</p>}
    {rows.map((l, i) => <div className="row last:border-0" key={i}><span>{l.customer}<small className="block text-gray-500">{l.kind}, {new Date(l.at).toLocaleString('en-GH', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</small></span><b className={+l.money_out ? 'text-red-700' : ''}>{+l.money_out ? '-' + money(+l.money_out) : money(+l.money_in)}</b></div>)}
  </div>
}

// one customer's contribution, saved as a real savings deposit
function Contribution({ onSaved }: { onSaved: () => void }) {
  const [n, setN] = useState(0), [who, setWho] = useState(''), [key, setKey] = useState(() => crypto.randomUUID()), [msg, setMsg] = useState<{ text: string; bad?: boolean }>(), [busy, setBusy] = useState(false)
  const c = useRows('customers', 'id,full_name,phone,approval,status'), a = useRows('account_balances', '*', n), t = useRows('financial_transactions', '*', n)
  const recent = t.rows.filter(r => r.customer_id === who).sort((x, y) => y.created_at.localeCompare(x.created_at)).slice(0, 5)
  return <form className="card space-y-3" onChange={() => setKey(crypto.randomUUID())} onSubmit={async e => {
    const form = e.currentTarget, v = values(e), name = c.rows.find(r => r.id === v.customer)?.full_name
    if (!confirm(`Record ${money(+v.amount)} savings for ${name}?`)) return
    setBusy(true); setMsg(undefined)
    const { data, error } = await db.rpc('record_transaction', { p_type: 'deposit', p_customer: v.customer, p_amount: v.amount, p_key: key, p_account: v.account })
    setBusy(false)
    if (error) return setMsg({ text: error.message, bad: true })
    setMsg({ text: data.status === 'pending' ? `${name}: sent for approval.` : `${name}: ${money(+v.amount)} recorded.` })
    form.reset(); setWho(''); setKey(crypto.randomUUID()); setN(n + 1); onSaved() }}>
    <h3 className="font-bold text-forest">Record a customer’s savings</h3>
    <select name="customer" aria-label="Customer" required value={who} onChange={e => setWho(e.target.value)}><option value="">Choose a customer</option>{c.rows.filter(r => r.approval === 'approved' && r.status === 'active').map(r => <option key={r.id} value={r.id}>{r.full_name} ({r.phone})</option>)}</select>
    <select name="account" aria-label="Savings account" key={who + a.rows.length} required disabled={!who}>{a.rows.filter(r => r.customer_id === who).map(r => <option key={r.account_id} value={r.account_id}>{r.account_number}: {money(r.balance)}</option>)}</select>
    <input name="amount" type="number" inputMode="decimal" step="0.01" min="0.01" placeholder="Amount (GH₵)" aria-label="Amount" required />
    <button className="btn w-full" disabled={busy}>Save contribution</button>
    {msg && <p role="status" className={msg.bad ? 'text-red-700' : 'text-forest'}>{msg.text}</p>}
    {who && <div><p className="text-sm font-semibold text-gray-600">Last transactions</p>{!recent.length && <p className="text-sm text-gray-500">None yet.</p>}
      {recent.map(r => <div className="row last:border-0" key={r.id}><span className="capitalize">{r.txn_type}, {r.status}<small className="block text-gray-500">{new Date(r.created_at).toLocaleString('en-GH', { dateStyle: 'medium', timeStyle: 'short' })}</small></span><b>{money(r.amount)}</b></div>)}</div>}
  </form>
}

function Teller({ me, can, field }: { me: string; can: (p: string) => boolean; field: boolean }) {
  const today = new Date().toISOString().slice(0, 10)
  const handles = can('savings.deposit') || can('loans.repay') || can('loans.disburse'), manager = can('sessions.open')
  const tabs = [handles && 'My day', manager && 'Team', 'History'].filter(Boolean) as string[]
  const [tab, setTab] = useState(tabs[0]), [n, setN] = useState(0), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false), [shown, setShown] = useState(''), [closing, setClosing] = useState(false), [day, setDay] = useState(today), [totals, setTotals] = useState<Record<string, any>>()
  const s = useRows('teller_sessions', '*', n), staff = useRows('staff_profiles', 'id,full_name,deleted_at')
  const items = useQueue(me), online = useOnline()
  const unsent = items.filter(i => i.status === 'waiting'), rejected = items.filter(i => i.status === 'review'), arrived = items.length - unsent.length - rejected.length
  useEffect(() => { syncNow(me).catch(() => {}) }, [me, online])
  useEffect(() => { db.rpc('session_totals', { p_from: day, p_to: day }).then(({ data, error }) => { if (error) return setMsg(error.message); setTotals(Object.fromEntries((data ?? []).map((r: any) => [r.session_id, r]))) }) }, [day, n, arrived])
  const open = s.rows.find(r => r.staff_id === me && !r.closed_at)
  const newest = (a: any, b: any) => b.opened_at.localeCompare(a.opened_at)
  const onDay = s.rows.filter(r => r.opened_at.slice(0, 10) === day).sort(newest)
  const waiting = s.rows.filter(r => r.closed_at && !r.handover_at).sort(newest)
  const running = s.rows.filter(r => !r.closed_at && r.staff_id !== me).sort(newest)
  const who = (id: string) => staff.rows.find(p => p.id === id)?.full_name ?? 'Staff'
  const date = (d: string) => new Date(d).toLocaleDateString('en-GH', { day: 'numeric', month: 'short', year: 'numeric' })
  const got = (r: any) => Number(totals?.[r.id]?.collected ?? 0)
  const sumOf = (list: any[], get: (r: any) => unknown) => cents(list.reduce((t, r) => t + Number(get(r) ?? 0), 0))
  const gaps = totals ? onDay.filter(r => r.declared_cash != null).map(r => cents(Number(r.declared_cash) - got(r))) : []
  const run = async (name: string, args: Record<string, unknown>, ok: string) => { setBusy(true); setMsg(''); const { error } = await db.rpc(name, args); setBusy(false)
    setMsg(error ? (error.code === '23505' ? 'That staff member already has an open session.' : error.message) : ok); if (!error) setN(n + 1); return !error }
  const amount = (name: string, label: string) => <input name={name} type="number" inputMode="decimal" step="0.01" min="0" placeholder={`${label} (GH₵)`} aria-label={label} required />
  const declareText = (x: string) => `You have collected ${money(+x)} from customers? This cannot be changed.`
  // one line per session; everything else opens on tap
  const card = (r: any) => { const gap = r.declared_cash != null ? cents(Number(r.declared_cash) - got(r)) : 0, off = Number(r.difference ?? 0)
    const flag = !totals ? '' : gap < 0 ? `Shortage ${money(-gap)}` : gap > 0 ? `Excess ${money(gap)}` : off ? `${off > 0 ? 'Excess' : 'Shortage'} ${money(Math.abs(off))}` : 'Balanced'
    return <div className="card" key={r.id}>
      <button type="button" aria-expanded={shown === r.id} className="flex w-full items-center justify-between gap-3 text-left" onClick={() => setShown(shown === r.id ? '' : r.id)}>
        <span><b>{who(r.staff_id)}</b><small className="block text-gray-500">{date(r.opened_at)} · {!r.closed_at ? 'Open' : r.handover_at ? 'Verified' : 'Awaiting handover'}</small></span>
        <span className="text-right"><b>{totals ? money(got(r)) : '…'}</b><small className={`block ${flag === 'Balanced' ? 'text-emerald-700' : 'text-red-700'}`}>{flag}</small></span></button>
      {shown === r.id && <div className="mt-2 border-t border-gray-100 pt-2">
        <SessionHistory session={r} dep={n} />
        <div className="mt-2 rounded-lg bg-gray-50 px-3">
          {r.declared_cash != null && <Line label="Declared" value={money(+r.declared_cash)} />}
          {+r.opening_cash > 0 && <Line label="Opening cash" value={money(+r.opening_cash)} />}
          {r.closed_at && <><Line label="Should be in hand" value={money(+r.expected_cash)} /><Line label="Counted" value={money(+r.counted_cash)} /></>}
          {r.handover_at && <Line label={`Received by ${who(r.handover_by)}`} value={money(+r.handed_cash)} />}</div>
        {r.note && <p className="mt-2 text-sm text-gray-600">Officer’s note: {r.note}</p>}
        {r.handover_note && <p className="text-sm text-gray-600">Manager’s note: {r.handover_note}</p>}
      </div>}
      {manager && r.closed_at && !r.handover_at && (r.staff_id === me ? <p className="mt-2 text-sm text-amber-900">This is your own session. Another manager or super admin must confirm it.</p>
      : <form className="mt-3 space-y-2 border-t border-gray-100 pt-3" onSubmit={async e => { const v = values(e); if (confirm(`Confirm you received ${money(+v.amount)} from ${who(r.staff_id)}? This cannot be changed.`)) run('confirm_handover', { p_session: r.id, p_amount: v.amount, p_note: v.note || null }, 'Handover confirmed.') }}>
        <p className="text-sm text-gray-600">Counted by staff: <b>{money(+r.counted_cash)}</b></p>
        {amount('amount', 'Cash you received')}<input name="note" placeholder="Note or reason" aria-label="Note or reason" />
        <button className="btn w-full" disabled={busy}>Confirm</button>
        <button type="button" disabled={busy} className="w-full rounded-xl border-2 border-red-700 py-3 font-bold text-red-700" onClick={e => { const reason = String(new FormData(e.currentTarget.form!).get('note') ?? '').trim()
          if (reason.length < 5) return alert('Write the reason in the note box, then tap Send back.')
          if (confirm(`Send this session back to ${who(r.staff_id)}?`)) run('reject_handover', { p_session: r.id, p_note: reason }, 'Sent back to the staff member.') }}>Send back</button></form>)}
    </div> }
  const head = (text: string) => <h3 className="pt-1 font-bold text-forest">{text}</h3>
  return <div className="space-y-3">
    <State s={{ ...s, rows: [1] }} empty="" />
    {tabs.length > 1 && <div className="flex rounded-full bg-gray-200 p-1">{tabs.map(t => <button key={t} aria-pressed={t === tab} onClick={() => { setTab(t); setShown(''); setMsg(''); if (t !== 'History' && day !== today) { setTotals(undefined); setDay(today) } }} className={`min-h-11 flex-1 rounded-full ${t === tab ? 'bg-forest font-semibold text-white' : 'text-gray-600'}`}>{t}{t === 'Team' && waiting.length > 0 && ` (${waiting.length})`}</button>)}</div>}
    <p role="status" className="text-forest">{msg}</p>

    {tab === 'My day' && !s.loading && !s.error && <>
      <Notes id="cash-2" title="Before you start" notes={['Open the app where there is good signal before going out, so the customer list updates.', 'Record savings and repayments under More, Field collections, not My day. It saves on the phone first.', 'Return to good signal, tap to send, and only then close the session.', field ? 'Count all your cash first. The total collected cannot be changed after you save it.' : 'Count your cash first. The opening amount cannot be changed after you save it.', 'Record each customer once only.', 'Check that the date on this phone is correct.', 'Close your session, then hand the cash to your manager.']} />
      {unsent.length > 0 && <div className="rounded-lg bg-amber-100 p-3 text-amber-900"><b>{money(sumOf(unsent, i => i.amount))} waiting to send</b> ({unsent.length} offline). It is added once sent. Do not record it again.
        <button className="btn mt-2 w-full" disabled={!online} onClick={() => syncNow(me)}>{online ? 'Send now' : 'No internet'}</button></div>}
      {rejected.length > 0 && <p className="rounded-lg bg-red-100 p-3 text-red-800"><b>{money(sumOf(rejected, i => i.amount))} was not accepted</b> ({rejected.length} offline). Check Field collections and tell your manager.</p>}
      {!open && <form className="card space-y-3" onSubmit={async e => { const v = values(e); if (confirm(field ? declareText(v.cash) : `Open your cash for today with ${money(+v.cash)}?`)) run('open_my_session', { p_cash: v.cash }, 'Session opened.') }}>
        {head(field ? 'How much did you collect today?' : 'How much cash are you starting with?')}
        {amount('cash', field ? 'Total cash collected' : 'Opening cash')}
        <button className="btn w-full" disabled={busy}>Start</button></form>}
      {open && field && open.declared_cash == null && <form className="card space-y-3" onSubmit={async e => { const v = values(e); if (confirm(declareText(v.cash))) run('declare_collection', { p_cash: v.cash }, 'Total saved.') }}>
        {head('How much did you collect today?')}{amount('cash', 'Total cash collected')}
        <button className="btn w-full" disabled={busy}>Save total</button></form>}
      {open?.handover_note && <p role="alert" className="rounded-lg bg-red-100 p-3 text-red-800">{open.handover_note}. Check and close again.</p>}
      {open && <>
        <section className="rounded-3xl bg-forest p-5 text-white">
          <p className="text-sm text-emerald-100">Recorded from customers</p>
          <b className="block text-3xl">{totals ? money(got(open)) : '…'}</b>
          <p className="text-sm text-emerald-100">{open.declared_cash != null ? `of ${money(+open.declared_cash)} declared` : `Opening cash ${money(+open.opening_cash)}`}</p>
        </section>
        {totals && open.declared_cash != null && <Gap declared={+open.declared_cash} recorded={got(open)} open />}
        {can('savings.deposit') && <Contribution onSaved={() => setN(x => x + 1)} />}
        <details className="card"><summary className="font-bold text-forest">Today’s entries</summary><SessionHistory key={open.id} session={open} dep={n + arrived} /></details>
        {!closing ? <button className="w-full rounded-xl border-2 border-forest py-3 font-bold text-forest" onClick={() => setClosing(true)}>Close my day</button>
        : <form className="card space-y-3" onSubmit={async e => { const v = values(e); if ((await queued(me)).some(i => i.status !== 'sent')) return setMsg('Send or sort out your offline collections before closing.'); if (confirm(`Close with ${money(+v.cash)} counted? This cannot be changed.`) && await run('close_teller_session', { p_counted: v.cash, p_note: v.note || null }, 'Closed. Hand the cash to your manager.')) setClosing(false) }}>
          {head('Count your cash')}{amount('cash', 'Cash counted')}
          <input name="note" placeholder="Note, if anything does not match" aria-label="Note" />
          <button className="btn w-full" disabled={busy}>Close session</button>
          <button type="button" className="w-full py-2 text-forest underline" onClick={() => setClosing(false)}>Not yet</button></form>}
      </>}
    </>}

    {tab === 'Team' && <>
      {head('To confirm')}{waiting.length ? waiting.map(card) : <p className="text-gray-500">Nothing to confirm.</p>}
      {head('Open now')}{running.length ? running.map(card) : <p className="text-gray-500">No open sessions.</p>}
      <details className="card"><summary className="font-bold text-forest">Open a session for staff</summary>
        <form className="mt-3 space-y-2" onSubmit={async e => { const form = e.currentTarget, v = values(e); if (confirm(`Open a ${kind[v.period].toLowerCase()} session for ${who(v.staff)} with ${money(+v.cash)}?`) && await run('open_session_for', { p_staff: v.staff, p_cash: v.cash, p_period: v.period }, 'Session opened.')) form.reset() }}>
          <select name="staff" aria-label="Staff member" required><option value="">Choose staff member</option>{staff.rows.filter(p => !p.deleted_at).map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select>
          <select name="period" aria-label="Session length">{Object.entries(kind).map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select>
          {amount('cash', 'Cash given to them')}
          <button className="btn w-full" disabled={busy}>Open session</button></form></details>
    </>}

    {tab === 'History' && <>
      <input type="date" aria-label="Date" value={day} max={today} onChange={e => { if (e.target.value) { setTotals(undefined); setDay(e.target.value) } }} />
      {totals && onDay.length > 0 && <div className="grid grid-cols-2 gap-2">{([['Recorded', sumOf(onDay, r => got(r))], ['Handed over', sumOf(onDay, r => r.handed_cash)], ['Shortage', cents(-gaps.filter(g => g < 0).reduce((t, g) => t + g, 0))], ['Excess', cents(gaps.filter(g => g > 0).reduce((t, g) => t + g, 0))]] as [string, number][]).map(([label, v]) => <p className="card text-sm text-gray-500" key={label}>{label}<b className="block text-lg text-forest">{money(v)}</b></p>)}</div>}
      {onDay.length ? onDay.map(card) : <p className="text-gray-500">No sessions on this date.</p>}
    </>}
  </div>
}
const kind: Record<string, string> = { day: 'Daily', week: 'Weekly', month: 'Monthly' }

function Activity() {
  const [s, set] = useState<{ rows: any[]; loading: boolean; error?: string }>({ rows: [], loading: true })
  const staff = useRows('staff_profiles', 'id,full_name,deleted_at')
  useEffect(() => { db.from('audit_logs').select('id,actor,table_name,action,at').order('at', { ascending: false }).limit(100).then(r => set({ rows: r.data ?? [], loading: false, error: r.error?.message })) }, [])
  const verb: Record<string, string> = { INSERT: 'Added', UPDATE: 'Changed', DELETE: 'Removed' }
  return <section className="card"><h3 className="font-bold text-forest">Latest 100 changes</h3><State s={s} empty="No activity yet." />
    {s.rows.map(r => <div className="row last:border-0" key={r.id}><span>{verb[r.action] ?? r.action} {String(r.table_name).replaceAll('_', ' ')}<small className="block text-gray-500">{staff.rows.find(p => p.id === r.actor)?.full_name ?? 'System'}, {new Date(r.at).toLocaleString('en-GH', { dateStyle: 'medium', timeStyle: 'short' })}</small></span></div>)}</section>
}

// report tables: numbers are money, strings are printed as they are
type Cell = string | number
const shownCell = (x: Cell) => typeof x === 'number' ? money(x) : x
const sumOf = (list: number[]) => list.reduce((a, b) => a + Math.round(b * 100), 0) / 100
function saveFile(blob: Blob, name: string) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000) }

async function exportReport(format: 'PDF' | 'Excel' | 'CSV', title: string, sub: string, head: string[], rows: Cell[][]) {
  const file = `${title} ${new Date().toISOString().slice(0, 10)}`
  if (format === 'Excel') {
    const { default: write } = await import('write-excel-file/browser')
    const cell = (x: Cell) => typeof x === 'number' ? { value: x, type: Number, format: '#,##0.00' } : { value: x, type: String }
    const data = [[{ value: title, fontWeight: 'bold' as const }], [{ value: sub }], head.map(h => ({ value: h, fontWeight: 'bold' as const })), ...rows.map(r => r.map(cell))]
    await write(data, { columns: head.map(() => ({ width: 20 })) }).toFile(file + '.xlsx')
  } else if (format === 'PDF') {
    const [{ jsPDF }, { default: table }] = await Promise.all([import('jspdf'), import('jspdf-autotable')])
    const doc = new jsPDF({ orientation: head.length > 4 ? 'landscape' : 'portrait' })
    // the built-in PDF fonts have no cedi sign
    const text = (x: Cell) => shownCell(x).replaceAll('GH₵', 'GHS')
    doc.setFontSize(14); doc.text('Samcious Susu: ' + title, 14, 15); doc.setFontSize(10); doc.text(sub, 14, 22)
    table(doc, { startY: 27, head: [head], body: rows.map(r => r.map(text)), headStyles: { fillColor: [15, 61, 46] }, styles: { fontSize: 8 } })
    doc.save(file + '.pdf')
  } else {
    // a leading = + - @ would run as a formula when the file is opened in a spreadsheet
    const safe = (x: Cell) => `"${(typeof x === 'number' ? x.toFixed(2) : /^[=+\-@]/.test(x) ? "'" + x : x).replaceAll('"', '""')}"`
    saveFile(new Blob(['\ufeff' + [head, ...rows].map(r => r.map(safe).join(',')).join('\n')], { type: 'text/csv' }), file + '.csv')
  }
}

function ReportTable({ title, sub, head, rows }: { title: string; sub: string; head: string[]; rows: Cell[][] }) {
  const [busy, setBusy] = useState(''), [msg, setMsg] = useState('')
  const get = async (f: 'PDF' | 'Excel' | 'CSV') => { setBusy(f); setMsg(''); try { await exportReport(f, title, sub, head, rows) } catch { setMsg('Could not make the file. Check your connection and try again.') } setBusy('') }
  return <>
    <div className="grid grid-cols-3 gap-2">{(['PDF', 'Excel', 'CSV'] as const).map(f => <button key={f} className="btn" disabled={!!busy || !rows.length} onClick={() => get(f)}>{busy === f ? '…' : f}</button>)}</div>
    {msg && <p role="alert" className="text-red-700">{msg}</p>}
    <section className="card overflow-x-auto"><h3 className="font-bold text-forest">{title}</h3><p className="text-sm text-gray-500">{sub}</p>
      <table className="mt-2 w-full text-sm"><thead><tr>{head.map((h, i) => <th key={h} className={`border-b px-1 py-2 ${i && typeof rows[0]?.[i] === 'number' ? 'text-right' : 'text-left'}`}>{h}</th>)}</tr></thead>
        <tbody>{rows.slice(0, 200).map((r, i) => <tr key={i} className={/^(Total|Net)/.test(String(r[0])) ? 'font-bold' : ''}>{r.map((x, j) => <td key={j} className={`border-b border-gray-100 px-1 py-2 ${typeof x === 'number' ? 'whitespace-nowrap text-right tabular-nums' : ''}`}>{shownCell(x)}</td>)}</tr>)}</tbody></table>
      {!rows.length && <p className="py-2 text-gray-500">Nothing to report.</p>}{rows.length > 200 && <p className="py-2 text-gray-500">Showing 200 of {rows.length} rows. The downloaded file has all of them.</p>}</section>
  </>
}

const periodReports = ['New customers', 'Deposits and withdrawals', 'Loan applications', 'Repayments', 'Collections by staff', 'Collections by area']
const reportNames = ['Deposits and withdrawals', 'Savings balances', 'All customers', 'New customers', 'Loan applications', 'Outstanding loans', 'Overdue instalments', 'Repayments', 'Collections by staff', 'Collections by area']

function Reports() {
  const today = new Date().toISOString().slice(0, 10)
  const [view, setView] = useState(reportNames[0]), [from, setFrom] = useState(today.slice(0, 8) + '01'), [to, setTo] = useState(today), [worker, setWorker] = useState(''), [area, setArea] = useState('')
  const c = useRows('customers', '*'), areas = useRows('collection_areas', '*'), staff = useRows('staff_profiles', 'id,full_name,deleted_at'), own = useRows('customer_assignments', '*')
  const acc = useRows('savings_accounts', '*,savings_products(name)'), bal = useRows('account_balances', '*'), tx = useRows('financial_transactions', '*'), l = useRows('loans', '*'), sc = useRows('loan_schedule', '*'), reps = useRows('loan_repayments', '*')
  const all = [c, areas, staff, own, acc, bal, tx, l, sc, reps], loading = all.some(x => x.loading), error = all.find(x => x.error)?.error
  const person = (id?: string) => staff.rows.find(p => p.id === id)?.full_name ?? (id ? 'Staff' : 'None')
  const cust = (id: string) => c.rows.find(x => x.id === id), who = (id: string) => cust(id)?.full_name ?? 'Customer'
  const areaName = (id?: string) => areas.rows.find(a => a.id === id)?.name ?? 'No area'
  const workerOf = (id: string) => own.rows.find(a => a.customer_id === id)?.staff_id
  const day = (d: string) => d.slice(0, 10), inPeriod = (d: string) => day(d) >= from && day(d) <= to
  // for standing lists the staff filter means the assigned field worker; for money and applications, who did it
  const pass = (customer: string, by: string | undefined = workerOf(customer)) => (!area || cust(customer)?.area_id === area) && (!worker || by === worker)
  const reversed = new Set(tx.rows.filter(t => t.reversal_of && t.status === 'posted').map(t => t.reversal_of))
  const counts = (t: any) => t.status === 'posted' && !t.reversal_of && !reversed.has(t.id)
  const loanOf = (id: string) => l.rows.find(x => x.id === id)
  const txs = tx.rows.filter(t => inPeriod(t.created_at) && pass(t.customer_id, t.initiated_by)).sort((a, b) => b.created_at.localeCompare(a.created_at))
  const paid = reps.rows.filter(r => !r.reversed_at && inPeriod(r.created_at) && pass(loanOf(r.loan_id)?.customer_id, r.received_by)).sort((a, b) => b.created_at.localeCompare(a.created_at))
  const group = (key: (customer: string, by: string) => string): Cell[][] => {
    const o: Record<string, [number[], number[], number[]]> = {}, at = (k: string) => o[k] ??= [[], [], []]
    txs.filter(counts).forEach(t => at(key(t.customer_id, t.initiated_by))[t.txn_type === 'deposit' ? 0 : 1].push(+t.amount))
    paid.forEach(r => at(key(loanOf(r.loan_id)?.customer_id, r.received_by))[2].push(+r.amount))
    const rows = Object.entries(o).map(([k, v]): Cell[] => [k, ...v.map(sumOf)]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))
    return rows.length ? [...rows, ['Total', ...[1, 2, 3].map(i => sumOf(rows.map(r => r[i] as number)))]] : [] }
  const total = (rows: Cell[][], cols: number[]): Cell[][] => rows.length ? [...rows, rows[0].map((_, i) => !i ? 'Total' : cols.includes(i) ? sumOf(rows.map(r => r[i] as number)) : '')] : []
  const customerRows = (list: any[]): Cell[][] => list.filter(x => pass(x.id)).sort((a, b) => a.full_name.localeCompare(b.full_name)).map(x => [x.customer_code, x.full_name, x.phone ?? '', areaName(x.area_id), person(workerOf(x.id)), x.approval === 'approved' ? x.status : x.approval, day(x.created_at)])
  const customerHead = ['Customer ID', 'Name', 'Phone', 'Area', 'Field worker', 'Status', 'Registered']
  const build: Record<string, () => [string[], Cell[][]]> = {
    'Deposits and withdrawals': () => { const rows: Cell[][] = txs.map(t => [day(t.created_at), t.reference ?? '', who(t.customer_id), t.reversal_of ? 'reversal' : t.txn_type, +t.amount, reversed.has(t.id) ? 'reversed' : t.status, person(t.initiated_by)])
      const sum = (type: string) => sumOf(txs.filter(t => counts(t) && t.txn_type === type).map(t => +t.amount))
      return [['Date', 'Reference', 'Customer', 'Type', 'Amount', 'Status', 'Staff'], rows.length ? [...rows, ['Total deposits', '', '', '', sum('deposit'), '', ''], ['Total withdrawals', '', '', '', sum('withdrawal'), '', '']] : []] },
    'Savings balances': () => [['Account', 'Customer', 'Type', 'Balance'], total(acc.rows.filter(a => pass(a.customer_id)).map(a => [a.account_number, who(a.customer_id), a.savings_products?.name ?? '', +(bal.rows.find(b => b.account_id === a.id)?.balance ?? 0)]), [3])],
    'All customers': () => [customerHead, customerRows(c.rows)],
    'New customers': () => [customerHead, customerRows(c.rows.filter(x => inPeriod(x.created_at)))],
    'Loan applications': () => [['Loan', 'Customer', 'Applied', 'Status', 'Requested', 'Approved', 'Officer'], total(l.rows.filter(x => inPeriod(x.created_at) && pass(x.customer_id, x.created_by)).map(x => [loanNo(x.loan_no), who(x.customer_id), day(x.created_at), loanStatus[x.status] ?? x.status, +x.requested, +(x.approved ?? 0), person(x.created_by)]), [4, 5])],
    'Outstanding loans': () => [['Loan', 'Customer', 'Paid out', 'Amount', 'Still owing', 'Field worker'], total(l.rows.filter(x => x.status === 'disbursed' && pass(x.customer_id)).map(x => [loanNo(x.loan_no), who(x.customer_id), x.disbursed_at ? day(x.disbursed_at) : '', +x.approved, owing(sc.rows, x.id), person(workerOf(x.customer_id))]), [3, 4])],
    'Overdue instalments': () => [['Loan', 'Customer', 'Phone', 'Due date', 'Overdue', 'Field worker'], total(sc.rows.filter(r => { const x = loanOf(r.loan_id); return x?.status === 'disbursed' && r.due_date < today && +r.paid < +r.principal + +r.interest && pass(x.customer_id) }).sort((a, b) => a.due_date.localeCompare(b.due_date)).map(r => { const x = loanOf(r.loan_id)!; return [loanNo(x.loan_no), who(x.customer_id), cust(x.customer_id)?.phone ?? '', r.due_date, sumOf([+r.principal, +r.interest, -r.paid]), person(workerOf(x.customer_id))] }), [4])],
    Repayments: () => [['Date', 'Reference', 'Customer', 'Loan', 'Amount', 'Of which penalty', 'Staff'], total(paid.map(r => [day(r.created_at), r.reference ?? '', who(loanOf(r.loan_id)?.customer_id), loanOf(r.loan_id) ? loanNo(loanOf(r.loan_id)!.loan_no) : '', +r.amount, +(r.penalty ?? 0), person(r.received_by)]), [4, 5])],
    'Collections by staff': () => [['Staff', 'Deposits', 'Withdrawals', 'Loan repayments'], group((_, by) => person(by))],
    'Collections by area': () => [['Area', 'Deposits', 'Withdrawals', 'Loan repayments'], group(customer => areaName(cust(customer)?.area_id))] }
  const [head, rows] = build[view](), dated = periodReports.includes(view)
  const range = (days: number) => { setFrom(new Date(Date.now() - (days - 1) * 864e5).toISOString().slice(0, 10)); setTo(today) }
  return <div className="space-y-3">
    <select aria-label="Report" value={view} onChange={e => setView(e.target.value)}>{reportNames.map(k => <option key={k}>{k}</option>)}</select>
    {dated && <><div className="grid grid-cols-3 gap-2">{([['Today', () => range(1)], ['7 days', () => range(7)], ['This month', () => { setFrom(today.slice(0, 8) + '01'); setTo(today) }]] as [string, () => void][]).map(([label, go]) => <button key={label} className="rounded-full border border-gray-300 bg-white py-2 text-sm" onClick={go}>{label}</button>)}</div>
      <div className="grid grid-cols-2 gap-2"><label className="text-sm">From<input type="date" value={from} max={to} onChange={e => setFrom(e.target.value)} /></label><label className="text-sm">To<input type="date" value={to} min={from} onChange={e => setTo(e.target.value)} /></label></div></>}
    <div className="grid grid-cols-2 gap-2"><select aria-label="Staff" value={worker} onChange={e => setWorker(e.target.value)}><option value="">All staff</option>{staff.rows.filter(p => !p.deleted_at).map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select>
      <select aria-label="Area" value={area} onChange={e => setArea(e.target.value)}><option value="">All areas</option>{areas.rows.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
    {error ? <p role="alert" className="text-red-700">{String((error as any).message ?? error)}</p> : loading ? <p>Loading…</p>
      : <ReportTable title={view} sub={[dated ? `${from} to ${to}` : `As at ${today}`, worker && person(worker), area && areaName(area)].filter(Boolean).join(', ')} head={head} rows={rows} />}
  </div>
}

function Accounting({ can }: { can: (p: string) => boolean }) {
  const today = new Date().toISOString().slice(0, 10)
  const [from, setFrom] = useState(today.slice(0, 8) + '01'), [to, setTo] = useState(today), [view, setView] = useState('Profit and loss')
  const [d, setD] = useState<any>(), [err, setErr] = useState(''), [msg, setMsg] = useState(''), [n, setN] = useState(0), [key, setKey] = useState(() => crypto.randomUUID()), [busy, setBusy] = useState(false)
  const reader = can('accounting.manage') || can('reports.generate')
  useEffect(() => { if (!reader) return; setD(undefined); db.rpc('accounting_report', { p_from: from, p_to: to }).then(({ data, error }) => { setD(data); setErr(error?.message ?? '') }) }, [from, to, n])
  const kinds = [...(can('accounting.manage') ? ['income', 'capital'] : []), ...(can('expenses.manage') ? ['expense'] : [])]
  const acc: any[] = d?.accounts ?? [], name = (code: string) => acc.find(a => a.code === code)?.name ?? code
  const sum = (x: number[]) => x.reduce((a, b) => a + Math.round(b * 100), 0) / 100
  const income = acc.filter(a => a.type === 'income'), expense = acc.filter(a => a.type === 'expense')
  const profit = -sum([...income, ...expense].map(a => +a.movement)), retained = -sum([...income, ...expense].map(a => +a.balance))
  const side = (type: string, sign: number): Cell[][] => acc.filter(a => a.type === type).map(a => [a.name, sign * a.balance])
  const lines = (cashOnly: boolean): Cell[][] => (d?.lines ?? []).filter((l: any) => !cashOnly || l.account_code === '1000').map((l: any) => [`${l.posted_at.slice(0, 10)} ${cashOnly ? '' : name(l.account_code) + ', '}${l.source.replaceAll('_', ' ')}`, +l.debit ? +l.debit : '', +l.credit ? +l.credit : ''])
  const tables: Record<string, [string[], Cell[][]]> = {
    'Profit and loss': [['Item', 'Amount'], [...income.map(a => [a.name, (-a.movement)]), ...expense.map(a => [a.name, (-a.movement)]), ['Net profit', (profit)]]],
    'Balance sheet': [['Item', 'Amount'], [...side('asset', 1), ['Total assets', (sum(acc.filter(a => a.type === 'asset').map(a => +a.balance)))], ...side('liability', -1), ...side('equity', -1), ['Retained earnings', (retained)], ['Total liabilities and equity', (-sum(acc.filter(a => a.type === 'liability' || a.type === 'equity').map(a => +a.balance)) + retained)]]],
    'Trial balance': [['Account', 'Debit', 'Credit'], [...acc.map(a => [`${a.code} ${a.name}`, a.balance > 0 ? +a.balance : '', a.balance < 0 ? -a.balance : '']), ['Total', (sum(acc.map(a => Math.max(+a.balance, 0)))), (sum(acc.map(a => Math.max(-a.balance, 0))))]]],
    Cashbook: [['Entry', 'Money in', 'Money out'], lines(true)],
    'General ledger': [['Entry', 'Debit', 'Credit'], lines(false)] }
  const [head, rows] = tables[view]
  return <div className="space-y-3">
    {kinds.length > 0 && <form className="card space-y-2" onChange={() => setKey(crypto.randomUUID())} onSubmit={async e => { const form = e.currentTarget, v = values(e); if (!confirm(`Record ${v.kind} of ${money(+v.amount)}? This cannot be edited.`)) return; setBusy(true); const { error } = await db.rpc('record_cash_entry', { p_kind: v.kind, p_amount: v.amount, p_description: v.description, p_key: key }); setBusy(false); setMsg(error?.message ?? 'Saved'); if (!error) { form.reset(); setKey(crypto.randomUUID()); setN(n + 1) } }}>
      <h3 className="font-bold text-forest">Record money</h3>
      <select name="kind" aria-label="Type" className="capitalize">{kinds.map(k => <option key={k}>{k}</option>)}</select>
      <input name="amount" type="number" step="0.01" min="0.01" placeholder="Amount (GH₵)" aria-label="Amount" required />
      <input name="description" placeholder="Description, such as office rent" aria-label="Description" required minLength={3} />
      <button className="btn w-full" disabled={busy}>Save</button><p role="status">{msg}</p></form>}
    {reader && <>
      <div className="grid grid-cols-2 gap-2"><label className="text-sm">From<input type="date" value={from} max={to} onChange={e => setFrom(e.target.value)} /></label><label className="text-sm">To<input type="date" value={to} min={from} onChange={e => setTo(e.target.value)} /></label></div>
      <select aria-label="Report" value={view} onChange={e => setView(e.target.value)}>{Object.keys(tables).map(k => <option key={k}>{k}</option>)}</select>
      {err ? <p role="alert" className="text-red-700">{err}</p> : !d ? <p>Loading…</p> : <>
        <ReportTable title={view} sub={view === 'Balance sheet' || view === 'Trial balance' ? `As at ${to}` : `${from} to ${to}`} head={head} rows={rows} />
      </>}
    </>}
  </div>
}

function Field({ me, can }: { me: string; can: (p: string) => boolean }) {
  const [n, setN] = useState(0), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false), [q, setQ] = useState(''), [pick, setPick] = useState(''), [key, setKey] = useState(() => crypto.randomUUID()), [days, setDays] = useState(1)
  const areas = useRows('collection_areas', '*', n), customers = useRows('customers', '*', n), assigned = useRows('customer_assignments', '*', n), workerAreas = useRows('staff_area_assignments', '*', n)
  const staff = useRows('staff_profiles', 'id,full_name,deleted_at'), accounts = useRows('account_balances', '*', n), tx = useRows('financial_transactions', '*', n), reps = useRows('loan_repayments', '*', n)
  const manager = can('workers.assign'), who = (id: string) => staff.rows.find(p => p.id === id)?.full_name ?? 'Staff', area = (id: string) => areas.rows.find(a => a.id === id)?.name ?? 'No area'
  const mine = customers.rows.filter(c => assigned.rows.some(a => a.customer_id === c.id && a.staff_id === me))
  const myAreas = workerAreas.rows.filter(a => a.staff_id === me).map(a => area(a.area_id))
  const since = new Date(Date.now() - (days - 1) * 864e5).toISOString().slice(0, 10)
  const collected = [...tx.rows.filter(t => t.txn_type === 'deposit' && t.status === 'posted').map(t => ({ by: t.initiated_by, customer: t.customer_id, amount: +t.amount, at: t.created_at })), ...reps.rows.filter(r => !r.reversed_at).map(r => ({ by: r.received_by, customer: undefined, amount: +r.amount, at: r.created_at }))].filter(x => x.at.slice(0, 10) >= since)
  const group = (label: (x: typeof collected[number]) => string | undefined) => Object.entries(collected.reduce<Record<string, number>>((o, x) => { const k = label(x); if (k) o[k] = (o[k] ?? 0) + Math.round(x.amount * 100); return o }, {})).sort((a, b) => b[1] - a[1])
  const done = (error: { message: string; code?: string } | null, ok: string) => { setMsg(error ? (error.code === '23514' ? 'Complete that customer’s profile first (ID and addresses).' : error.message) : ok); setN(x => x + 1) }
  const found = mine.filter(c => `${c.full_name} ${c.phone} ${c.customer_code}`.toLowerCase().includes(q.toLowerCase()))
  const Table = ({ title, rows }: { title: string; rows: [string, number][] }) => <section className="card"><h3 className="font-bold text-forest">{title}</h3>{!rows.length && <p className="py-2 text-gray-500">No collections in this period.</p>}{rows.map(([k, v]) => <div className="row last:border-0" key={k}><span>{k}</span><b>{money(v / 100)}</b></div>)}</section>
  return <div className="space-y-3">
    <p role="status" className="font-semibold text-forest">{msg}</p>
    <section className="card"><h3 className="font-bold text-forest">My customers</h3>
      <p className="text-sm text-gray-500">{myAreas.length ? `Areas: ${myAreas.join(', ')}` : 'No area assigned to you.'} Collected today by you: {money(tx.rows.filter(t => t.initiated_by === me && t.txn_type === 'deposit' && t.status === 'posted' && t.created_at.startsWith(new Date().toISOString().slice(0, 10))).reduce((a, t) => a + Math.round(t.amount * 100), 0) / 100)}</p>
      <input type="search" aria-label="Search my customers" placeholder="Search name, phone or ID" value={q} onChange={e => setQ(e.target.value)} />
      {!found.length && <p className="py-2 text-gray-500">No assigned customers.</p>}
      {found.map(c => <div key={c.id} className="border-b border-gray-100 py-2"><button className="flex min-h-11 w-full justify-between text-left" onClick={() => { setPick(pick === c.id ? '' : c.id); setKey(crypto.randomUUID()); setMsg('') }}><span>{c.full_name}<small className="block text-gray-500">{c.phone}, {area(c.area_id)}</small></span><span className="text-forest underline">Collect</span></button>
        {pick === c.id && can('savings.deposit') && <form className="space-y-2" onChange={() => setKey(crypto.randomUUID())} onSubmit={async e => { const v = values(e); if (!confirm(`Collect ${money(+v.amount)} from ${c.full_name}?`)) return; setBusy(true); const { data, error } = await db.rpc('record_transaction', { p_type: 'deposit', p_customer: c.id, p_amount: v.amount, p_key: key, p_account: v.account }); setBusy(false); done(error, `Collected. Reference ${data?.reference}. Open the customer’s history for the receipt.`); if (!error) setPick('') }}>
          <select name="account" aria-label="Account">{accounts.rows.filter(a => a.customer_id === c.id).map(a => <option key={a.account_id} value={a.account_id}>{a.account_number}: {money(a.balance)}</option>)}</select>
          <input name="amount" type="number" step="0.01" min="0.01" placeholder="Amount (GH₵)" aria-label="Amount" required /><button className="btn w-full" disabled={busy}>Confirm collection</button></form>}</div>)}
    </section>
    {(manager || can('reports.generate')) && <>
      <select aria-label="Report period" value={days} onChange={e => setDays(+e.target.value)}><option value={1}>Today</option><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option></select>
      <Table title="Collections by worker" rows={group(x => who(x.by))} />
      <Table title="Savings collected by area" rows={group(x => x.customer && area(customers.rows.find(c => c.id === x.customer)?.area_id))} /></>}
    {can('areas.manage') && <section className="card space-y-2"><h3 className="font-bold text-forest">Areas</h3>
      <form className="flex gap-2" onSubmit={async e => { const form = e.currentTarget, v = values(e); const { error } = await db.from('collection_areas').insert({ name: v.name.trim() }); done(error, 'Area created'); if (!error) form.reset() }}><input name="name" placeholder="New area name" aria-label="New area name" required minLength={2} /><button className="btn">Add</button></form>
      {areas.rows.map(a => <div className="row last:border-0" key={a.id}><span>{a.name}{!a.is_active && ' (inactive)'}<small className="block text-gray-500">{workerAreas.rows.filter(w => w.area_id === a.id).map(w => who(w.staff_id)).join(', ') || 'No worker'}</small></span>
        <button className="py-2 text-forest underline" onClick={async () => { const name = prompt('Area name', a.name); if (name?.trim()) done((await db.from('collection_areas').update({ name: name.trim() }).eq('id', a.id)).error, 'Area renamed') }}>Rename</button>
        <button className="py-2 text-forest underline" onClick={async () => done((await db.from('collection_areas').update({ is_active: !a.is_active }).eq('id', a.id)).error, 'Area updated')}>{a.is_active ? 'Deactivate' : 'Activate'}</button></div>)}</section>}
    {manager && <form className="card space-y-2" onSubmit={async e => {
      e.preventDefault(); const form = e.currentTarget, data = new FormData(form), worker = String(data.get('worker')), areaId = String(data.get('area')), ids = data.getAll('customer').map(String)
      if (!confirm(`Assign ${who(worker)} to ${area(areaId)}${ids.length ? ` with ${ids.length} customers` : ''}?`)) return
      setBusy(true)
      let { error } = await db.from('staff_area_assignments').upsert({ staff_id: worker, area_id: areaId }, { onConflict: 'staff_id,area_id', ignoreDuplicates: true })
      if (!error && ids.length && can('customers.edit')) error = (await db.from('customers').update({ area_id: areaId }).in('id', ids)).error
      if (!error && ids.length) error = (await db.from('customer_assignments').delete().in('customer_id', ids)).error ?? (await db.from('customer_assignments').insert(ids.map(customer_id => ({ customer_id, staff_id: worker })))).error
      setBusy(false); done(error, 'Assignment saved'); if (!error) form.reset() }}>
      <h3 className="font-bold text-forest">Assign worker and customers</h3>
      <select name="worker" aria-label="Field worker" required>{staff.rows.filter(p => !p.deleted_at).map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select>
      <select name="area" aria-label="Area" required>{areas.rows.filter(a => a.is_active).map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
      <div className="max-h-56 overflow-y-auto">{customers.rows.map(c => <label key={c.id} className="flex gap-2 py-2"><input type="checkbox" className="!w-auto" name="customer" value={c.id} /><span>{c.full_name}<small className="block text-gray-500">{area(c.area_id)}{assigned.rows.filter(a => a.customer_id === c.id).map(a => `, ${who(a.staff_id)}`)}</small></span></label>)}</div>
      <button className="btn w-full" disabled={busy}>Save assignment</button></form>}
  </div>
}

function Profile_({ me, roles, last, can }: { me: string; roles: string[]; last?: string; can: (p: string) => boolean }) {
  const staff = useRows('staff_profiles', '*'), areas = useRows('collection_areas', '*'), mine = useRows('staff_area_assignments', '*')
  const [msg, setMsg] = useState(''), [busy, setBusy] = useState(false)
  const p = staff.rows.find(r => r.id === me)
  const facts: [string, string][] = [['Email', p?.email], ['Phone', p?.phone], ['Ghana Card', p?.national_id], ['Collection areas', mine.rows.filter(m => m.staff_id === me).map(m => areas.rows.find(a => a.id === m.area_id)?.name).join(', ') || 'None assigned'], ['Last sign in', last ? new Date(last).toLocaleString('en-GH', { dateStyle: 'medium', timeStyle: 'short' }) : 'Not available']]
  return <div className="space-y-3">
    <State s={staff} empty="Profile not found." />
    {p && <><section className="flex flex-col items-center gap-2 rounded-3xl bg-forest p-6 text-center text-white"><Avatar name={p.full_name} /><h2 className="text-xl font-bold">{p.full_name}</h2><p className="text-sm capitalize text-gold">{roles.join(', ').replaceAll('_', ' ')}</p></section>
      <section className="card">{facts.map(([k, v]) => <div className="row last:border-0" key={k}><span className="text-gray-500">{k}</span><span className="break-all text-right">{v}</span></div>)}</section></>}
    <form className="card space-y-2" onSubmit={async e => {
      const form = e.currentTarget, v = values(e)
      if (v.password !== v.again) return setMsg('The new passwords do not match.')
      setBusy(true); setMsg('')
      const check = await db.auth.signInWithPassword({ email: p.email, password: v.current })
      const error = check.error ? { message: 'Your current password is not correct.' } : (await db.auth.updateUser({ password: v.password })).error
      setBusy(false); setMsg(error?.message ?? 'Password changed'); if (!error) form.reset() }}>
      <h3 className="font-bold text-forest">Change password</h3>
      <input name="current" type="password" aria-label="Current password" placeholder="Current password" required autoComplete="current-password" />
      <input name="password" type="password" aria-label="New password" placeholder="New password (10+ characters)" minLength={10} required autoComplete="new-password" />
      <input name="again" type="password" aria-label="Repeat new password" placeholder="Repeat new password" minLength={10} required autoComplete="new-password" />
      <button className="btn w-full" disabled={busy || !p}>Save new password</button><p role="status">{msg}</p></form>
  </div>
}

const example = (amount: number, rate: number, periods: number, method: string) => {
  const r = rate / 100
  const each = method === 'flat' || !r ? (amount + amount * r * periods) / periods : amount * r / (1 - Math.pow(1 + r, -periods))
  return { each, interest: each * periods - amount }
}

function LoanType({ p, charges, canFees, save, busy }: { p?: any; charges?: any; canFees: boolean; save: (product: any, fees: any, id?: string) => Promise<boolean>; busy: boolean }) {
  const [v, setV] = useState<Record<string, string>>(() => ({ name: p?.name ?? '', rate_percent: String(p?.rate_percent ?? ''), method: p?.method ?? 'flat', frequency: p?.frequency ?? 'daily', max_periods: String(p?.max_periods ?? ''), fee_percent: String(charges?.fee_percent ?? 0), fee_flat: String(charges?.fee_flat ?? 0), penalty_percent: String(charges?.penalty_percent ?? 0), grace_days: String(charges?.grace_days ?? 0) }))
  const [active, setActive] = useState<boolean>(p?.is_active ?? true)
  const field = (k: string, label: string, extra: Record<string, any>) => <label className="block text-sm font-medium text-gray-700">{label}<input value={v[k]} onChange={e => setV({ ...v, [k]: e.target.value })} required {...extra} /></label>
  const pick = (k: string, label: string, options: [string, string][]) => <label className="block text-sm font-medium text-gray-700">{label}<select value={v[k]} onChange={e => setV({ ...v, [k]: e.target.value })}>{options.map(([o, t]) => <option key={o} value={o}>{t}</option>)}</select></label>
  const n = +v.max_periods, unit: Record<string, string> = { daily: 'day', weekly: 'week', biweekly: 'two weeks', monthly: 'month' }
  const ex = n >= 1 && v.rate_percent !== '' ? example(1000, +v.rate_percent, n, v.method) : undefined
  const money2 = (x: number) => ({ type: 'number', step: '0.01', min: '0', max: x || undefined })
  return <form className="space-y-2 pt-2" onSubmit={async e => {
    e.preventDefault()
    if (!confirm(`Save loan type ${v.name}? ${v.rate_percent}% per ${unit[v.frequency]}.`)) return
    const ok = await save({ name: v.name.trim(), rate_percent: v.rate_percent, method: v.method, frequency: v.frequency, max_periods: +v.max_periods, is_active: active }, canFees ? { fee_percent: v.fee_percent, fee_flat: v.fee_flat, penalty_percent: v.penalty_percent, grace_days: +v.grace_days } : null, p?.id)
    if (ok && !p) setV({ ...v, name: '', rate_percent: '', max_periods: '' }) }}>
    {field('name', 'Name', { minLength: 3 })}
    {pick('frequency', 'Repaid', [['daily', 'Daily'], ['weekly', 'Weekly'], ['biweekly', 'Every two weeks'], ['monthly', 'Monthly']])}
    {field('rate_percent', `Interest % for each ${unit[v.frequency]}`, money2(100))}
    {pick('method', 'Interest method', [['flat', 'Flat'], ['reducing', 'Reducing balance']])}
    {field('max_periods', 'Most repayments allowed', { type: 'number', min: 1, max: 1000 })}
    {ex && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Example: {money(1000)} over {n} repayments costs {money(Math.round(ex.interest * 100) / 100)} interest, about {money(Math.round(ex.each * 100) / 100)} each time.</p>}
    {canFees && <>{field('fee_percent', 'Processing fee, % of loan', money2(100))}{field('fee_flat', 'Processing fee, fixed GH₵', money2(0))}{field('penalty_percent', 'Late penalty, % of the late instalment', money2(100))}{field('grace_days', 'Days allowed before penalty', { type: 'number', min: 0, max: 365 })}</>}
    {p && <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="!w-auto" checked={active} onChange={e => setActive(e.target.checked)} />Available for new loans</label>}
    <button className="btn w-full" disabled={busy}>{p ? 'Save changes' : 'Add loan type'}</button>
  </form>
}

function Settings({ isSuper }: { isSuper: boolean }) {
  const [n, setN] = useState(0), [msg, setMsg] = useState<{ text: string; bad?: boolean }>(), [busy, setBusy] = useState(false), [open, setOpen] = useState('')
  const loans = useRows('loan_products', '*', n), charges = useRows('loan_product_charges', '*', n), savings = useRows('savings_products', '*', n), rules = useRows('approval_rules', '*', n)
  const done = (error: { message: string; code?: string } | null, ok: string) => { setBusy(false); setMsg({ text: error ? (error.code === '23505' ? 'That name is already in use.' : error.message) : ok, bad: !!error }); setN(x => x + 1); return !error }
  const saveLoan = async (product: any, fees: any, id?: string) => {
    setBusy(true); setMsg(undefined)
    const r = id ? await db.from('loan_products').update(product).eq('id', id).select('id') : await db.from('loan_products').insert(product).select('id')
    let error: { message: string; code?: string } | null = r.error ?? (r.data?.length ? null : { message: 'You are not allowed to change this.' })
    if (!error && fees) error = (await db.from('loan_product_charges').upsert({ product_id: r.data![0].id, ...fees }, { onConflict: 'product_id' })).error
    return done(error, 'Loan type saved. It applies to new applications only.')
  }
  const deposit = rules.rows.find(r => r.txn_type === 'deposit')
  return <div className="space-y-4">
    {msg && <p role="status" className={`sticky top-0 z-10 rounded-lg p-3 ${msg.bad ? 'bg-red-50 text-red-800' : 'bg-mint text-forest'}`}>{msg.text}</p>}
    <section className="card"><h2 className="font-bold text-forest">Loan types and fees</h2><p className="text-sm text-gray-500">Changes do not affect loans already applied for.</p>
      {loans.loading || charges.loading ? <p className="py-2 text-gray-500">Loading…</p> : <>
        {loans.rows.map(p => <div key={p.id} className="border-b border-gray-200"><button className="flex min-h-14 w-full items-center justify-between text-left" aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? '' : p.id)}><span className="font-semibold">{p.name}<small className="block font-normal text-gray-500">{p.rate_percent}% {p.method}, {p.frequency}{!p.is_active && ', switched off'}</small></span><span className="text-forest underline">{open === p.id ? 'Close' : 'Edit'}</span></button>
          {open === p.id && <div className="pb-3"><LoanType p={p} charges={charges.rows.find(c => c.product_id === p.id)} canFees={isSuper} save={saveLoan} busy={busy} /></div>}</div>)}
        <button className="min-h-11 font-semibold text-forest underline" onClick={() => setOpen(open === 'new' ? '' : 'new')}>{open === 'new' ? 'Cancel' : 'Add a loan type'}</button>
        {open === 'new' && <LoanType canFees={isSuper} save={saveLoan} busy={busy} />}</>}
    </section>
    <section className="card"><h2 className="font-bold text-forest">Savings account types</h2>
      {savings.rows.map(p => <div className="row" key={p.id}><span>{p.name}{!p.is_active && ' (switched off)'}</span>{p.name === 'Daily Susu' ? <small className="text-gray-500">Default for new customers</small>
        : <span className="flex gap-3"><button className="py-2 text-forest underline" disabled={busy} onClick={async () => { const name = prompt('Account type name', p.name)?.trim(); if (name && name !== p.name) done((await db.from('savings_products').update({ name }).eq('id', p.id)).error, 'Renamed') }}>Rename</button>
          <button className="py-2 text-forest underline" disabled={busy} onClick={async () => done((await db.from('savings_products').update({ is_active: !p.is_active }).eq('id', p.id)).error, 'Updated')}>{p.is_active ? 'Switch off' : 'Switch on'}</button></span>}</div>)}
      <form className="mt-3 flex gap-2" onSubmit={async e => { const form = e.currentTarget, v = values(e); if (done((await db.from('savings_products').insert({ name: v.name.trim() })).error, 'Account type added')) form.reset() }}><input name="name" placeholder="New account type" aria-label="New account type" required minLength={3} /><button className="btn" disabled={busy}>Add</button></form>
    </section>
    <section className="card"><h2 className="font-bold text-forest">Approval rules</h2>
      <p className="py-2 text-sm text-gray-500">Withdrawals always need a second person to approve.</p>
      {deposit && <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="!w-auto" checked={deposit.requires_approval} onChange={async e => { const on = e.target.checked; if (confirm(on ? 'Require approval for every deposit?' : 'Stop requiring approval for deposits?')) done((await db.from('approval_rules').update({ requires_approval: on }).eq('txn_type', 'deposit')).error, 'Rule saved') }} />Deposits also need approval</label>}
    </section>
  </div>
}

const helpTopics: [string, string[]][] = [
  ['Signing in', ['Enter your email and password, then tap Sign in.', 'Forgot your password? Tap “Forgot password?” or ask your administrator.', 'Sign out when you finish, especially on a shared phone.']],
  ['Add a customer', ['Open Customers and register the customer.', 'Fill in the name, phone, addresses, ID type and ID number.', 'A new customer may need approval before you can record money.']],
  ['Deposit or withdraw', ['Open Savings, or tap Deposit or Withdraw on your home screen.', 'Choose the customer and account, enter the amount and confirm. Check both first.', 'A withdrawal waits until another staff member approves it.']],
  ['Approvals', ['Open Approvals to see new customers and transactions that are waiting.', 'Check the details, then Approve or Reject. You cannot approve your own transaction.']],
  ['Loans', ['Submit the application with the purpose and guarantor.', 'Take the borrower’s face photo and thumbprint.', 'An approver reviews it, then approves or rejects it.', 'After approval the loan is paid out, and repayments are recorded on the loan.']],
  ['Cash sessions', ['Open today’s session in More, Teller. Field officers enter the total cash collected from customers.', 'Record each customer’s savings. Any shortage or excess is shown at once.', 'Count your cash, close the session and hand the cash to a manager.', 'A manager or super admin confirms the amount received.']],
  ['Working without internet', ['Sign in and open the app once while online.', 'Offline, you can collect deposits and loan repayments only.', 'Reconnect and open the app so they are sent. Never record the same money twice.', 'If a collection is rejected, tell your office.']],
  ['Mistakes', ['A posted transaction cannot be edited. Ask a manager or accountant to request a reversal.', 'Someone else must approve the reversal.']],
]
const Credit = () => <p className="py-4 text-center text-[10px] text-gray-500">Developed by Crestonic Solutions</p>
const Help = () => <div className="space-y-3">
  <p className="text-gray-600">Tap a topic. You only see the buttons your role allows.</p>
  {helpTopics.map(([title, steps]) => <details key={title} className="card"><summary className="cursor-pointer font-bold text-forest">{title}</summary><ol className="mt-2 list-decimal space-y-2 pl-5">{steps.map(x => <li key={x}>{x}</li>)}</ol></details>)}
  <section className="card"><h2 className="font-bold text-forest">Need more help?</h2><p>Contact your office administrator. Say what you were doing and send a screenshot of any error. Never share your password.</p></section>
  <Credit /></div>

function More({ can, go }: { can: (p: string) => boolean; go: (t: string) => void }) {
  const groups: [string, [string, string, string, boolean][]][] = [
    ['My account', [['Profile', 'Customers', 'My profile and password', true], ['Help', 'Eye', 'Help and support', true]]],
    ['Operations', [['Transactions', 'Transactions', 'Transactions and receipts', ['savings.deposit', 'savings.withdraw', 'savings.view', 'transactions.view'].some(can)], ['Teller', 'Teller', 'Cash sessions', can('savings.deposit') || can('savings.withdraw') || can('loans.repay') || can('sessions.open')], ['Field', 'Field', 'Areas and field collections', can('savings.deposit') || can('workers.assign') || can('areas.manage')]]],
    ['Finance', [['Reports', 'Accounting', 'Reports and downloads', can('reports.generate')], ['Accounting', 'Accounting', 'Accounting', can('accounting.manage') || can('expenses.manage') || can('reports.generate')]]],
    ['Administration', [['Staff', 'Staff', 'Staff management', can('staff.manage')], ['Activity', 'Eye', 'Activity log', can('audit.view')], ['Offline', 'Deposit', 'Offline collections', can('savings.deposit') || can('loans.repay')], ['Settings', 'More', 'Settings: loan types and fees', can('settings.manage')]]]]
  return <div className="more space-y-4">{groups.map(([title, items]) => items.some(i => i[3]) && <section key={title}><h2 className="mb-1 px-1 text-sm font-semibold text-gray-500">{title}</h2>
    <div className="card !py-1">{items.filter(i => i[3]).map(([tab, icon, label]) => <button key={tab} className="row w-full !justify-start text-left last:border-0" onClick={() => go(tab)}><span className="rounded-xl bg-mint p-2 text-forest"><Icon n={icon} /></span><span className="flex-1 font-semibold">{label}</span><span aria-hidden="true" className="text-gray-400">›</span></button>)}</div></section>)}
    <button className="w-full py-3 font-semibold text-red-700" onClick={() => db.auth.signOut()}>Sign out</button><Credit /></div>
}

function App() {
  const [user, setUser] = useState<string | null>(), [access, setAccess] = useState<Access>(), [tab, setTab] = useState('Home'), [err, setErr] = useState(''), [start, setStart] = useState<string>(), [last, setLast] = useState<string>()
  const [alerts, setAlerts] = useState<Alert[]>(), [recovering, setRecovering] = useState(fromReset)
  const online = useOnline(), [saved, setSaved] = useState<{ id: string; name: string; deposit: boolean; repay?: boolean } | null>()
  useEffect(() => { store<any>('kv', 'readonly', k => k.get('me')).then(x => setSaved(x ?? null), () => setSaved(null)) }, [])
  useEffect(() => { const { data } = db.auth.onAuthStateChange((event, s) => { if (event === 'PASSWORD_RECOVERY') setRecovering(true); setUser(s?.user.id ?? null); setLast(s?.user.last_sign_in_at)
    if (event === 'SIGNED_OUT') { setSaved(null); store('kv', 'readwrite', k => k.clear()) } }); return () => data.subscription.unsubscribe() }, [])
  useEffect(() => { if (online && !user) db.auth.getSession().then(r => { if (r.data.session) setUser(r.data.session.user.id) }) }, [online])
  useEffect(() => { if (!user || !access || !online || !['savings.deposit', 'loans.repay'].some(p => access.permissions.includes(p))) return
    db.from('staff_profiles').select('full_name').eq('id', user).single().then(r => { const x = { id: user, name: r.data?.full_name ?? 'Staff', deposit: access.permissions.includes('savings.deposit'), repay: access.permissions.includes('loans.repay') }; store('kv', 'readwrite', k => k.put(x, 'me')); setSaved(x) })
    syncNow(user).then(() => saveCopy(user)) }, [user, access, online])
  useEffect(() => { setAccess(undefined); setTab('Home') }, [user])
  // open at once with the access saved on this phone, then update it when the network answers
  useEffect(() => { if (!user) return
    const key = 'access:' + user, kept = localStorage.getItem(key)
    if (kept) setAccess(JSON.parse(kept))
    if (online) db.rpc('my_access').then(r => { if (r.data) { localStorage.setItem(key, JSON.stringify(r.data)); setAccess(r.data); setErr('') } else if (!kept) setErr(r.error?.message ?? '') }) }, [user, online])
  // weak signal does not always report a change, so keep trying to send saved collections
  useEffect(() => { if (!user) return; const t = setInterval(() => syncNow(user).catch(() => {}), 45000); return () => clearInterval(t) }, [user])
  useEffect(() => { if (!user || !access || !online) return
    let live = true
    loadAlerts(user, p => access.permissions.includes(p)).then(x => { if (live) setAlerts(x) }, () => {})
    return () => { live = false } }, [user, access, tab, online])
  // without internet, a signed-in collector goes straight to the collection screen
  if (!online && saved && (saved.deposit || saved.repay) && (!user || user === saved.id) && localStorage.getItem('sb-gmbvqyqdhxihudymtzxp-auth-token'))
    return <div className="min-h-screen bg-stone-50"><header className="bg-forest px-4 py-4 text-white"><b className="text-lg">Samcious Susu</b><p className="text-sm text-emerald-100">{saved.name}</p></header><main className="mx-auto max-w-2xl p-4"><Collect me={saved.id} name={saved.name} savings={saved.deposit} repay={!!saved.repay} /></main></div>
  if (user === undefined) return <p className="p-6">Loading…</p>
  if (!user) return <Login />
  if (recovering) return <NewPassword done={() => { history.replaceState(null, '', '/'); setRecovering(false) }} />
  const out = <button className="px-3 py-2 underline" onClick={() => db.auth.signOut()}>Sign out</button>
  if (!access) return <div className="p-6">{err || 'Loading your access…'} {out}</div>
  const can = (p: string) => p === 'loans.self_approve' ? access.roles.includes('super_admin') : access.permissions.includes(p)
  if (!access.roles.length && !access.permissions.length) return <div className="p-6">Your account has no active access. Ask your administrator. {out}</div>
  const tabs = ['Home',
    (can('customers.view') || can('customers.view_assigned') || can('customers.register')) && 'Customers',
    ['savings.deposit', 'savings.withdraw', 'savings.view', 'transactions.view'].some(can) && 'Savings',
    ['loans.create', 'loans.approve', 'loans.disburse', 'loans.repay', 'transactions.view'].some(can) && 'Loans',
    (can('transactions.approve') || can('customers.approve')) && 'Approvals', 'More'].filter(Boolean) as string[]
  const total = alerts?.reduce((sum, a) => sum + a.count, 0) ?? 0
  const show = (x: string, id?: string) => { setStart(id); setTab(x) }
  const tools = <span className="flex text-gold"><button className="p-2" aria-label="Search" onClick={() => show('Search')}><Icon n="Search" /></button>
    <button className="relative p-2" aria-label={`Notifications: ${total}`} onClick={() => show('Notifications')}><Icon n="Bell" />{total > 0 && <b className="absolute top-0 right-0 rounded-full bg-red-600 px-1.5 text-[10px] text-white">{total > 99 ? '99+' : total}</b>}</button></span>
  return <div className="min-h-screen bg-stone-50 md:flex">
    {tab !== 'Home' && <header className="flex items-center gap-3 bg-forest px-4 py-4 text-white md:hidden"><img src={logo} alt="" className="h-10 rounded-md bg-white p-1" /><b className="flex-1 text-lg">{tab}</b>{tools}</header>}
    <nav className="app-nav fixed inset-x-0 bottom-0 z-10 flex border-t border-gray-200 bg-white pb-[env(safe-area-inset-bottom)] md:static md:w-60 md:shrink-0 md:flex-col md:gap-1 md:border-0 md:bg-forest md:p-3 md:text-white">
      <b className="hidden px-3 py-4 text-lg md:block">Samcious Susu</b><span className="hidden md:block">{tools}</span>
      {tabs.map(x => <button key={x} onClick={() => { setStart(undefined); setTab(x) }} aria-current={x === tab ? 'page' : undefined} className={`flex min-h-14 flex-1 flex-col items-center justify-center gap-1 rounded-lg text-[11px] md:flex-none md:flex-row md:justify-start md:gap-3 md:px-3 md:text-base ${x === tab ? 'font-bold text-forest md:bg-gold' : 'text-gray-500 md:text-white'}`}><span><Icon n={x} /></span>{x}</button>)}
      <span className="hidden md:block">{out}</span></nav>
    <main className="app-main mx-auto w-full max-w-2xl pb-28 md:p-4">
      {tab === 'Home' && (can('reports.generate') || access.roles.includes('super_admin')) ? <Dashboard tools={tools} can={can} me={user} signOut={() => db.auth.signOut()} go={(x, type) => { setStart(type); setTab(x) }} />
        : tab === 'Home' ? <StaffHome tools={tools} can={can} roles={access.roles} me={user} signOut={() => db.auth.signOut()} go={(x, type) => { setStart(type); setTab(x) }} />
        : <div className="p-4">{['Reports', 'Transactions', 'Profile', 'Teller', 'Field', 'Accounting', 'Staff', 'Activity', 'Settings', 'Offline', 'Help'].includes(tab) && <button className="mb-2 py-2 text-forest underline" onClick={() => setTab('More')}>Back to More</button>}<h1 className="mb-4 hidden text-2xl font-bold text-forest md:block">{tab}</h1>
          {tab === 'Search' && <Search can={can} open={show} />}{tab === 'Notifications' && <Alerts items={alerts} go={show} />}{tab === 'Customers' && <Customers can={can} me={user} start={start} />}{tab === 'Loans' && <LoansPage can={can} me={user} start={start} />}{tab === 'Savings' && <SavingsPage can={can} me={user} start={start} />}{tab === 'Reports' && can('reports.generate') && <Reports />}{tab === 'Transactions' && <Transactions can={can} start={start} />}{tab === 'Approvals' && <div className="space-y-4">{can('customers.approve') && <CustomerApprovals me={user} />}{can('transactions.approve') && <section className="card"><h2 className="font-bold text-forest">Transactions</h2><Approvals me={user} /></section>}{can('transactions.approve') && <OfflineReview me={user} isSuper={access.roles.includes('super_admin')} />}</div>}{tab === 'Staff' && <Staff me={user} isSuper={access.roles.includes('super_admin')} can={can} />}{tab === 'Help' && <Help />}{tab === 'More' && <More can={can} go={setTab} />}{tab === 'Profile' && <Profile_ me={user} roles={access.roles} last={last} can={can} />}{tab === 'Field' && <Field me={user} can={can} />}{tab === 'Teller' && <Teller me={user} can={can} field={access.roles.includes('field_worker')} />}{tab === 'Activity' && <Activity />}{tab === 'Offline' && <Collect me={user} name={saved?.name ?? 'Staff'} savings={can('savings.deposit')} repay={can('loans.repay')} />}{tab === 'Settings' && <Settings isSuper={access.roles.includes('super_admin')} />}{tab === 'Accounting' && <Accounting can={can} />}</div>}
    </main>
  </div>
}
if ('serviceWorker' in navigator && location.hostname !== 'localhost') navigator.serviceWorker.register('/sw.js')
createRoot(document.getElementById('root')!).render(<App />)
