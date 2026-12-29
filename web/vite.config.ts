import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react()],
  // 放在別的網站的某個路徑底下時，也找得到檔案。
  base: './',
  // 保留原本的 Host，後端才不會當成不明的主機名稱拒絕。
  server: { proxy: { '/api': { target: `http://127.0.0.1:${process.env.PORT ?? 3000}`, changeOrigin: false } } },
})
