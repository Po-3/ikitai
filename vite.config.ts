import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { readFileSync } from 'node:fs'

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }

export default defineConfig({
  // GitHub Pages は https://<ユーザー名>.github.io/<リポジトリ名>/ の下に置かれる。
  // 相対パスにしておくと、リポジトリ名が何であっても同じビルドで動く。
  base: './',
  // 設定画面に出す版（package.json の version）
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ['react', 'react-dom', 'react-router-dom', 'dexie'],
        },
      },
    },
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      manifest: {
        id: './',
        start_url: './',
        scope: './',
        name: '行きたいところ',
        short_name: '行きたい',
        description: '行きたいところを地図とメモで管理する',
        lang: 'ja',
        theme_color: '#f2f2f7',
        background_color: '#f2f2f7',
        categories: ['travel', 'lifestyle'],
        display: 'standalone',
        orientation: 'portrait',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        clientsClaim: true,
        // 地図（Googleマップ）は通信が要る。アプリ本体・リスト・メモは圏外でも開けるように端末へ残す
        globPatterns: ['**/*.{js,mjs,css,html,svg,ico,png,json}'],
        maximumFileSizeToCacheInBytes: 6_000_000,
      },
    }),
  ],
})
