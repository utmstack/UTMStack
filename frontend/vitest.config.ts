/// <reference types="vitest" />
import { defineConfig } from 'vitest/config'
import { liveOpsRules } from './build/liveops-rules.mjs'
import react from '@vitejs/plugin-react'
import path from 'path'

export default defineConfig({
  plugins: [liveOpsRules(), react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    css: false,
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
  },
})
