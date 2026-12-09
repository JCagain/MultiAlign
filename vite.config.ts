import preact from '@preact/preset-vite'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  base: '/MultiAlign/',
  plugins: [
    preact(),
    VitePWA({
      registerType: 'prompt',
      manifest: {
        name: 'MultiAlign · 多语对照阅读',
        short_name: 'MultiAlign',
        description: '纯静态多语对照阅读与文本对齐工具',
        start_url: '/MultiAlign/',
        scope: '/MultiAlign/',
        display: 'standalone',
        background_color: '#f8f9fa',
        theme_color: '#2563eb',
        icons: [
          {
            src: 'icons/icon-192.svg',
            sizes: '192x192',
            type: 'image/svg+xml'
          },
          {
            src: 'icons/icon-512.svg',
            sizes: '512x512',
            type: 'image/svg+xml'
          }
        ]
      },
      workbox: {
        globIgnores: ['**/pdfjs/**'],
        runtimeCaching: [
          {
            urlPattern: /\/pdfjs\/.*/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'pdfjs-assets',
              expiration: {
                maxEntries: 128
              }
            }
          }
        ]
      }
    })
  ],
  resolve: {
    dedupe: ['preact', 'preact/hooks', '@preact/signals', 'idb']
  },
  worker: {
    format: 'es'
  }
})
