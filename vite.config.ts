import { defineConfig } from 'vite'
import { resolve } from 'node:path'

const pages = [
  'index', 'home', 'landingpage', 'shop', 'product', 'cart', 'checkout', 'order-success', 'myorders', 'order',
  'auth', 'sign-in', 'register', 'forgot-password', 'password-reset', 'account', 'notifications', 'products',
  'product-edit', 'quick-add', 'categories', 'pricing', 'orders', 'order-detail', 'deliveries', 'customers',
  'reports', 'staff', 'settings', 'my-deliveries', 'distributor', 'admin',
]

// https://vite.dev/config/
export default defineConfig({
  build: {
    rollupOptions: {
      input: Object.fromEntries(pages.map((page) => [page, resolve(import.meta.dirname, `frontend/${page}.html`)])),
    },
  },
})
