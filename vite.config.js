import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { execSync } from 'node:child_process'

// Writes /sw.js with the list of files this build is made of (see src/sw.js).
const offline = () => ({
  name: 'tradedesk-offline', apply: 'build', enforce: 'post',
  generateBundle(_, bundle) {
    const at = p => new URL(p, import.meta.url)
    const files = ['/', ...Object.keys(bundle).filter(f => !f.endsWith('.html')).map(f => `/${f}`), ...readdirSync(at('./public')).map(f => `/${f}`)]
    const hash = createHash('sha256').update(files.join()).update(readFileSync(at('./index.html')))
    readdirSync(at('./public')).forEach(f => hash.update(readFileSync(at(`./public/${f}`))))
    const source = readFileSync(at('./src/sw.js'), 'utf8').replace('__FILES__', JSON.stringify(files)).replace('__VERSION__', hash.digest('hex').slice(0, 12))
    this.emitFile({ type: 'asset', fileName: 'sw.js', source })
  },
})

// The commit this is built from, so a failure report says which version it came from (src/lib/failures.js).
const commit = () => { try { return process.env.VERCEL_GIT_COMMIT_SHA || execSync('git rev-parse HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString() } catch { return '' } }

export default defineConfig({
  plugins: [react(), offline()],
  define: { 'import.meta.env.BUILD': JSON.stringify(commit().slice(0, 7)) },
  server: { port: 5173 },
})
