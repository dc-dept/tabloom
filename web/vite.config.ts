import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/** 樣式表照樣寫 px，字的大小由這裡乘上每個人選的倍數（--fs），新加的樣式不必記得。 */
const scaleFonts: Plugin = {
  name: 'scale-fonts', enforce: 'pre',
  transform: (code, id) => (id.endsWith('.css') ? code.replace(/(font-size:\s*|font:\s*)([\d.]+)px/g, '$1calc($2px * var(--fs))') : undefined),
}

export default defineConfig({
  root: import.meta.dirname,
  plugins: [scaleFonts, react()],
  // 放在別的網站的某個路徑底下時，也找得到檔案。
  base: './',
  // 保留原本的 Host，後端才不會當成不明的主機名稱拒絕。
  server: { proxy: { '/api': { target: `http://127.0.0.1:${process.env.PORT ?? 3000}`, changeOrigin: false } } },
})
