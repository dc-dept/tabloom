// 檢查：node check.mjs <資料夾> [截圖資料夾]。每個能點的地方在手機和電腦各點一次。
import { createServer } from 'node:http'; import { readFile, mkdir } from 'node:fs/promises'; import { join, extname, normalize } from 'node:path'; import { createRequire } from 'node:module'; import { execSync } from 'node:child_process';
const need = createRequire(import.meta.url); let pw; try { pw = need('playwright'); } catch { pw = need(execSync('npm root -g').toString().trim() + '/playwright'); }
const dir = process.argv[2] || '.', shots = process.argv[3], type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const web = createServer(async (q, r) => { const p = normalize(new URL(q.url, 'http://x').pathname); try { const f = await readFile(join(dir, p === '/' ? 'index.html' : p)); r.setHeader('content-type', type[extname(p)] || 'text/html'); r.end(f); } catch { r.statusCode = 404; r.end(); } }).listen(0, '127.0.0.1');
await new Promise(r => web.once('listening', r)); const url = `http://127.0.0.1:${web.address().port}/`, bad = []; let clicks = 0;
const br = await pw.chromium.launch();
await Promise.all([['手機', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }], ['電腦', { viewport: { width: 1280, height: 900 } }]].map(async ([name, o]) => {
  const c = await br.newContext({ ...o, reducedMotion: 'reduce' }); await c.route(u => !u.href.startsWith(url), r => r.abort());
  const p = await c.newPage(), no = t => bad.push(name + '：' + t); p.on('pageerror', e => no('程式錯誤 ' + e.message));
  await p.goto(url); await p.waitForFunction(() => window.mapCheck); for (const t of await p.evaluate(() => window.mapCheck)) no(t);
  const look = async w => { const t = await p.evaluate(() => { const out = []; if (document.documentElement.scrollWidth > innerWidth + 1) out.push('頁面比螢幕寬'); for (const g of document.querySelectorAll('.box')) { const r = g.querySelector('rect').getBoundingClientRect(); if (!r.width) continue; for (const t of g.querySelectorAll('.nm,.sub')) { const q = t.getBoundingClientRect(); if (q.left < r.left - 1 || q.right > r.right + 1 || q.bottom > r.bottom + 1) out.push('字超出方塊：' + t.textContent); } } return out; }); t.forEach(x => no(w + ' ' + x)); };
  const shot = async f => { if (shots) { await mkdir(shots, { recursive: true }); await p.screenshot({ path: join(shots, `${name}-${f}.png`), fullPage: true }); } };
  await look('架構圖'); await shot('架構圖');
  const spots = await p.$$eval('#home .map a', l => l.map(a => a.getAttribute('href')));
  for (const h of spots) {
    await p.evaluate(() => { location.hash = 'home'; }); await p.waitForTimeout(40); const a = p.locator(`#home .map a[href="${h}"]`); await a.scrollIntoViewIfNeeded(); await a.click(); clicks++; await p.waitForTimeout(60);
    if (h.startsWith('#l-')) { if (!await p.locator('aside h3').isVisible()) no(h + ' 點了沒有說明'); continue; }
    if (await p.evaluate(() => scrollY) !== 0 || !await p.locator('#one .mm').isVisible()) no(h + ' 點了沒有停在最上方');
    await look(h); await shot(h.slice(3));
    for (const s of await p.$$('#one [data-s]')) { await s.click(); clicks++; if (!await p.locator('#one .step').isVisible()) no(h + ' 步驟點了沒有說明'); else { if (await p.evaluate(() => { const a = document.querySelector('#one .on').getBoundingClientRect(), b = document.querySelector('#one .step').getBoundingClientRect(); return a.top < 0 || a.bottom > b.top && a.right > b.left && a.top < b.bottom; })) no(h + ' 步驟點了被說明蓋住'); await p.locator('#one .step .x').click(); } }
    await p.evaluate(() => scrollTo(0, 1e6)); await p.waitForTimeout(40); const y = await p.evaluate(() => document.querySelector('#one .mm').getBoundingClientRect().bottom); if (y < 0 && !await p.locator('.pin').isVisible()) no(h + ' 往下滑看不到「回架構圖」');
    await p.locator(y < 0 ? '.pin' : '#one .back').click(); await p.waitForTimeout(40); if (!await p.locator('#home').isVisible()) no(h + ' 回不去架構圖');
  }
  const first = spots.find(h => h.startsWith('#b-')); await p.goto('about:blank'); await p.goto(url + first); await p.waitForFunction(() => window.mapCheck); await p.waitForTimeout(300); if (await p.evaluate(() => scrollY) !== 0) no('直接打開 ' + first + ' 沒有停在最上方');
  await c.close();
}));
await br.close(); web.close(); console.log(bad.length ? [...new Set(bad)].join('\n') : `全部通過，點了 ${clicks} 次`); process.exit(bad.length ? 1 : 0);
