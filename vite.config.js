import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'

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

export default defineConfig({
  plugins: [react(), offline()],
  server: { port: 5173 },
})
