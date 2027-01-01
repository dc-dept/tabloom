// 合成一個檔：node build.mjs <資料夾> <輸出.html>。不用網站，點兩下就能打開，也能直接寄給人。
import { readFile, writeFile } from 'node:fs/promises'; import { join } from 'node:path';
const dir = process.argv[2] || '.', out = process.argv[3] || join(dir, 'system-map.html'), read = f => readFile(join(dir, f), 'utf8');
let page = await read('index.html'); const data = JSON.stringify(JSON.parse(await read('data.json'))).replaceAll('<', '\\u003c');
for (const [from, to] of [['<link rel="stylesheet" href="map.css">', `<style>\n${await read('map.css')}</style>`], ['<script src="map.js"></script>', `<script type="application/json" id="data">${data}</script>\n<script>\n${await read('map.js')}</script>`]]) {
  if (!page.includes(from)) throw new Error(`index.html 裡找不到 ${from}，請用範本的寫法`);
  page = page.replace(from, () => to);
}
await writeFile(out, page); console.log(`寫好了：${out}`);
