import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv } from 'vite'
import { voiceProxy } from './dev/voiceProxy.ts'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // Server-side only: reads the repo-root .env for the dev voice bridge.
  // Nothing here is exposed to the browser (only VITE_* vars in frontend/ would be).
  const repoRoot = fileURLToPath(new URL('..', import.meta.url))
  const env = loadEnv(mode, repoRoot, '')
  return {
    plugins: [react(), voiceProxy(env)],
  }
})
