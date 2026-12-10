import { defineConfig,loadEnv } from 'vite'
import { liveOpsRules } from './build/liveops-rules.mjs'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'path'


export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')

const BACKEND_URL = env.BACKEND_URL ?? 'http://localhost:8080'

// Federation dev mode (npm run dev:federation / VITE_FEDERATION=true): point /api
// at the Federation Service, which serves its own /api/v1 subpaths and proxies
// the rest onward to the selected instance. In normal mode /api goes straight to
// the instance backend.
const FEDERATION = env.VITE_FEDERATION === 'true'
const FS_URL = env.FS_URL ?? 'http://localhost:8090'
const API_TARGET = FEDERATION ? FS_URL : BACKEND_URL

// changeOrigin only rewrites the Host header, not Origin/Referer — pointing
// BACKEND_URL at a real nginx-fronted instance can hit its referer/origin
// check and get a bare 403. Rewrite them to the target so the proxied
// request looks same-origin. Dev-only convenience for admins of the target
// instance; do not rely on this to bypass origin checks you don't control.
type ConfigureProxy = NonNullable<import('vite').ProxyOptions['configure']>

const spoofOriginHeaders: ConfigureProxy = (proxy) => {
  proxy.on('proxyReq', (proxyReq, req) => {
    proxyReq.setHeader('Referer', API_TARGET + '/')
    if (!req.headers.origin || req.headers.origin?.startsWith('http://localhost')) return
    proxyReq.setHeader('Origin', API_TARGET)
  })
}

return {
  // Some deps (react-draggable, prop-types — pulled in by react-grid-layout)
  // reference `process.env.NODE_ENV`, which doesn't exist in the browser and
  // throws "process is not defined". Vite doesn't shim it, so define it here.
  define: {
    'process.env.NODE_ENV': JSON.stringify(mode),
  },
  plugins: [liveOpsRules(), react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    proxy: {
      // /api/* in dev → the Go backend, or the Federation Service in FS mode
      // (which proxies on to the selected instance). Avoids CORS during dev.
      '/api': {
        target: API_TARGET,
        // Keep the browser's Host. The backend resolves the tenant from it, so
        // rewriting it here would send every dev request to whichever tenant
        // owns the API_TARGET host — making the other tenants unreachable from
        // the dev server. Reach one at http://<its-domain>:5199.
        changeOrigin: false,
        secure: false, // API_TARGET may be an internal/self-signed HTTPS host
        configure: spoofOriginHeaders,
      },
      // /uploads/* serves user-uploaded files (avatars). Backend exposes them
      // statically; in dev the Vite server proxies so <img src="/uploads/...">
      // resolves transparently.
      '/uploads': {
        target: API_TARGET,
        changeOrigin: true,
        secure: false,
        configure: spoofOriginHeaders,
      },
    },
  },
}
})
