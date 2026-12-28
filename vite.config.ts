import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

// makes the app installable and able to open without internet
function offline(): Plugin {
  return {
    name: 'offline', apply: 'build',
    transformIndexHtml: () => [{ tag: 'link', attrs: { rel: 'manifest', href: '/manifest.webmanifest' }, injectTo: 'head' }],
    generateBundle(_, bundle) {
      const logo = readFileSync('logo.png')
      this.emitFile({ type: 'asset', fileName: 'logo.png', source: logo })
      this.emitFile({ type: 'asset', fileName: 'icon.svg', source: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 640" width="512" height="512"><rect width="640" height="640" fill="#fff"/><image y="102" width="640" height="435" href="data:image/png;base64,${logo.toString('base64')}"/></svg>` })
      this.emitFile({ type: 'asset', fileName: 'manifest.webmanifest', source: JSON.stringify({ name: 'Samcious Susu staff', short_name: 'Samcious Susu', start_url: '/', display: 'standalone', background_color: '#ffffff', theme_color: '#0f3d2e', icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' }] }) })
      // security headers, applied by Cloudflare to every file
      const api = 'gmbvqyqdhxihudymtzxp.supabase.co'
      this.emitFile({ type: 'asset', fileName: '_headers', source: `/*
  Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://${api}; font-src 'self' data:; connect-src 'self' blob: data: https://${api} wss://${api}; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'
  Strict-Transport-Security: max-age=31536000
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: no-referrer
  Permissions-Policy: camera=(self), microphone=(), geolocation=(), payment=()
` })
      const files = ['/', '/logo.png', '/icon.svg', '/manifest.webmanifest', ...Object.keys(bundle).filter(f => f.startsWith('assets/')).map(f => '/' + f)]
      const name = 'susu-' + createHash('sha256').update(files.join()).digest('hex').slice(0, 10)
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: `const NAME=${JSON.stringify(name)},FILES=${JSON.stringify([...new Set(files)])}
self.addEventListener('install',e=>e.waitUntil(caches.open(NAME).then(c=>c.addAll(FILES)).then(()=>self.skipWaiting())))
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==NAME).map(x=>caches.delete(x)))).then(()=>self.clients.claim())))
self.addEventListener('fetch',e=>{const r=e.request;if(r.method!=='GET'||new URL(r.url).origin!==location.origin)return
e.respondWith(r.mode==='navigate'?Promise.race([fetch(r),new Promise((_,no)=>setTimeout(no,3000))]).catch(()=>caches.match('/').then(hit=>hit||fetch(r))):caches.match(r,{ignoreVary:true}).then(hit=>hit||fetch(r)))})
` })
    },
  }
}

export default defineConfig({ plugins: [react(), tailwind(), offline()] })
