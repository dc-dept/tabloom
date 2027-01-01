// 系統架構總圖：把 data.json 畫成可以點的圖。換系統只改 data.json，不改這個檔。
// 分四段：排版與走線、檢查、畫面零件、換頁。
{
const COLORS = ['gray', 'blue', 'teal', 'purple', 'amber'];
const STATES = { done: '已經有', doing: '正在做', todo: '還沒開始', unknown: '沒有查證' };
const KINDS = { op: '操作', data: '資料' };
const $ = (s, p = document) => p.querySelector(s), $$ = (s, p = document) => [...p.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const wide = (s, size = 13) => [...String(s)].reduce((n, c) => n + (c.charCodeAt(0) < 256 ? .57 : 1), 0) * size;

/** 折行：英文字不拆，標點不放行首。 */
function wrap(text, max, size) {
  const out = [''];
  for (const w of String(text || '').match(/[A-Za-z0-9/_.@-]+|./gu) || []) {
    const last = out[out.length - 1];
    if (wide(last + w, size) > max && last && !'，、：。？」）'.includes(w)) out.push('');
    out[out.length - 1] += w;
  }
  if (out.length > 1 && out[out.length - 1].trim().length === 1 && out[out.length - 2].length > 3) {
    const p = out[out.length - 2]; out[out.length - 2] = p.slice(0, -1); out[out.length - 1] = p.slice(-1) + out[out.length - 1];
  }
  return out.map(x => x.trim()).filter(Boolean);
}

// ───────── 排版與走線 ─────────
// 圖由上到下是一串 items：row（一排方塊）、top／bot（外框的上下緣）、band（它們之間的空白，線和字都走這裡）。
const LEFT = -9, RIGHT = 369;
function sizeBox(c) {
  c.names = wrap(c.name, c.w - 8, 15); c.subs = (c.subs || [c.sub]).filter(Boolean).flatMap(s => wrap(s, c.w - 6, 13));
  return 18 + 20 * c.names.length + 17 * c.subs.length;
}
function place(items, frames, arrows) {
  const at = {}, box = {};
  items.forEach((it, i) => { if (it.t === 'row') for (const c of it.cells) { at[c.id] = [i, i]; box[c.id] = c; } if (it.t === 'top') at[it.id] = [i]; if (it.t === 'bot') at[it.id][1] = i; });
  const span = id => frames[id] ? [frames[id].x + 16, frames[id].x + frames[id].w - 16] : [box[id].x + 10, box[id].x + box[id].w - 10];
  const jobs = arrows.map((a, n) => {
    let down = at[a.from][0] < at[a.to][0]; const same = at[a.from][0] === at[a.to][0];
    if (same) down = true;
    const u = down ? a.from : a.to, l = down ? a.to : a.from, iu = at[u][1], il = at[l][0];
    const bands = []; let free = [[LEFT, RIGHT]], blocked = false;
    const cut = (x1, x2) => { free = free.flatMap(([a1, b1]) => x2 <= a1 || x1 >= b1 ? [[a1, b1]] : [[a1, x1], [x2, b1]].filter(r => r[1] - r[0] >= 0)); };
    if (same) bands.push(iu + 1);
    else for (let i = iu + 1; i < il; i++) {
      const it = items[i];
      if (it.t === 'band') bands.push(i);
      if (it.t === 'row') { blocked = true; for (const c of it.cells) cut(c.x - 5, c.x + c.w + 5); if (it.frame) { const f = frames[it.frame]; cut(f.x - 3, f.x + 3); cut(f.x + f.w - 3, f.x + f.w + 3); } }
      if (it.t === 'top' && at[it.id][1] < il) { blocked = true; cut(frames[it.id].x - 3, frames[it.id].x + frames[it.id].w + 3); }
    }
    return { n, a, down, same, bands, free, blocked, U: span(u), L: frames[l] ? span(l) : [span(l)[0], span(l)[1] - (box[l].badge ? 14 : 0)], fu: !frames[u], fl: !frames[l], tw: wide(a.label || '') + 2 };
  });
  const pts = (r, step) => { const out = [(r[0] + r[1]) / 2]; for (let d = step; out[0] - d >= r[0]; d += step) out.push(out[0] - d, out[0] + d); return out; };
  const clamp = (x, r) => Math.max(r[0], Math.min(r[1], x)), inside = (x, r) => x >= r[0] && x <= r[1];
  /** 一條線所有的走法。v 直線 [band, x, 起層, 迄層]，h 橫線 [band, x1, x2, 層]，lab 字 [band, x1, x2, 層]。 */
  function ways(j) {
    const out = [], add = (path, v, h, where, base) => {
      if (!j.a.label) return out.push({ path, v, h, lab: null, base });
      for (const [b, x, lo, hi] of where) for (let k = lo; k <= hi; k++) for (const s of [1, -1]) out.push({ path, v, h, lab: [b, s > 0 ? x + 5 : x - 5 - j.tw, s > 0 ? x + 5 + j.tw : x - 5, k, s], base: base + k * 3 + (items[b].frame ? 6 : 0) });
    };
    const near = (x, r) => inside(x, r) ? [x] : [clamp(x, r), clamp(x, [r[0] + 14, r[1] - 14]), (r[0] + r[1]) / 2];
    const full = (x, bs) => bs.map(b => [b, x, -1, 99]), mid = r => (r[0] + r[1]) / 2;
    if (j.same) { const b = j.bands[0]; for (const x1 of pts(j.U, 16)) for (const x2 of pts(j.L, 16)) for (let k = 0; k < 4; k++) add([[x1, 0], [x1, b, k], [x2, b, k], [x2, 0]], [[b, x1, -1, k], [b, x2, -1, k]], [[b, x1, x2, k]], [[b, Math.min(x1, x2), k, k]], 10 + k * 3 + Math.abs(x1 - x2) * .05); return out; }
    for (const r of j.free) for (const x of pts(r, r[1] - r[0] > 40 ? 7 : 5)) {
      const su = inside(x, j.U), sl = inside(x, j.L), B = j.bands;
      if (su && sl) { add([[x, 0], [x, 1]], full(x, B), [], B.map(b => [b, x, 0, 2]), (j.fu && Math.abs(x - mid(j.U)) * .06) + (j.fl && Math.abs(x - mid(j.L)) * .06)); continue; }
      if (!j.blocked) continue;
      const f = B[0], g = B[B.length - 1];
      for (const xu of su ? [x] : near(x, j.U)) for (const xl of sl ? [x] : near(x, j.L)) for (let k1 = 0; k1 < (su ? 1 : 3); k1++) for (let k2 = 0; k2 < (sl ? 1 : 3); k2++) {
        const path = [[xu, 0]], v = [], h = [], w = [];
        if (su) { v.push([f, x, -1, 99]); w.push([f, x, 0, 1]); } else { path.push([xu, f, k1], [x, f, k1]); v.push([f, xu, -1, k1], [f, x, k1, 99]); h.push([f, xu, x, k1]); w.push([f, xu, 0, k1]); }
        for (const b of B.slice(1, -1)) v.push([b, x, -1, 99]);
        if (sl) { v.push([g, x, -1, 99]); w.push([g, x, 0, 1]); } else { path.push([x, g, k2], [xl, g, k2]); v.push([g, x, -1, k2], [g, xl, k2, 99]); h.push([g, x, xl, k2]); w.push([g, x, 0, k2], [g, xl, k2 + 1, k2 + 1]); }
        path.push([xl, 1]);
        add(path, v, h, w, 12 + (k1 + k2) * 2 + (Math.abs(x - xu) + Math.abs(x - xl)) * .05);
      }
    }
    if (!j.blocked) for (const xu of pts(j.U, 14)) for (const xl of pts(j.L, 14)) if (Math.abs(xu - xl) > 12) for (const b of j.bands) for (let k = 0; k < 3; k++)
      add([[xu, 0], [xu, b, k], [xl, b, k], [xl, 1]], [...j.bands.map(q => q < b ? [q, xu, -1, 99] : q > b ? [q, xl, -1, 99] : null).filter(Boolean), [b, xu, -1, k], [b, xl, k, 99]], [[b, xu, xl, k]], [[b, xu, 0, k], [b, xl, k + 1, k + 1]], 8 + k * 3 + Math.abs(xu - xl) * .04 + (j.fu && Math.abs(xu - mid(j.U)) * .05) + (j.fl && Math.abs(xl - mid(j.L)) * .05));
    return out;
  }
  const titles = []; items.forEach((it, i) => { if (it.t === 'top') titles.push({ v: [], h: [], lab: [i + 1, frames[it.id].x + 6, frames[it.id].x + 16 + wide(frames[it.id].name, 15), 0] }); });
  let hard = 0; // 真的疊到幾次；其他只是不好看
  const hits = (a1, a2, b1, b2, pad) => Math.min(a1, a2) < Math.max(b1, b2) + pad && Math.min(b1, b2) < Math.max(a1, a2) + pad;
  const labLine = (p, q) => { let c = 0; const [b, x1, x2, k] = p.lab; for (const v of q.v) if (v[0] === b && v[1] > x1 - 3 && v[1] < x2 + 3 && v[2] < k + .5 && v[3] > k - .9) { c += 60; hard++; } for (const h of q.h) if (h[0] === b && h[3] === k && hits(h[1], h[2], x1, x2, 2)) c += 14; return c; };
  function clash(p, q) {
    let c = 0;
    if (p.lab && q.lab && p.lab[0] === q.lab[0] && p.lab[3] === q.lab[3] && hits(p.lab[1], p.lab[2], q.lab[1], q.lab[2], 5)) { c += 100; hard++; }
    if (p.lab) c += labLine(p, q); if (q.lab) c += labLine(q, p);
    for (const a of p.v) for (const b of q.v) if (a[0] === b[0] && a[2] < b[3] && b[2] < a[3]) { const d = Math.abs(a[1] - b[1]); if (d < 5) hard++; c += d < 5 ? 100 : d < 10 ? 45 : d < 16 ? 12 : 0; }
    for (const a of p.h) for (const b of q.h) if (a[0] === b[0] && a[3] === b[3] && hits(a[1], a[2], b[1], b[2], 4)) { c += 100; hard++; }
    const cross = (vs, hs) => { for (const v of vs) for (const h of hs) if (v[0] === h[0] && v[2] < h[3] && v[3] > h[3] && v[1] > Math.min(h[1], h[2]) - 2 && v[1] < Math.max(h[1], h[2]) + 2) c += 22; };
    cross(p.v, q.h); cross(q.v, p.h); return c;
  }
  // 字壓到外框的左右邊線
  const onEdge = o => { const f = o.lab && frames[items[o.lab[0]].frame]; return !!f && [f.x, f.x + f.w].some(x => x > o.lab[1] - 2 && x < o.lab[2] + 2); };
  const self = o => { let c = o.base; if (onEdge(o)) c += 70; if (o.lab) { c += labLine({ lab: o.lab }, { v: o.v.filter(v => v[1] !== (o.lab[4] > 0 ? o.lab[1] - 5 : o.lab[2] + 5)), h: [] }); if (o.lab[1] < LEFT - 1 || o.lab[2] > RIGHT + 1) c += 200; } return c; };
  const all = jobs.map(j => ways(j).map(o => (o.cost = self(o), o)).sort((a, b) => a.cost - b.cost).slice(0, 420));
  let best = null, seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const order = jobs.map(j => j.n).sort((a, b) => all[a].length - all[b].length);
  for (let t = 0; t < (jobs.length > 1 ? 16 : 1); t++) {
    let got = []; const pickOne = (n, rest) => { let w = null, wc = 1e9; for (const o of all[n]) { if (o.cost >= wc) break; let c = o.cost; for (const q of rest) { c += clash(o, q); if (c >= wc) break; } if (c < wc) { w = o; wc = c; } } return w && { ...w, n }; };
    for (const n of order) { const w = pickOne(n, [...titles, ...got]); if (w) got.push(w); }
    for (let k = 0; k < 2; k++) for (const n of order) { const rest = got.filter(o => o.n !== n), w = pickOne(n, [...titles, ...rest]); if (w) got = [...rest, w]; } // 其他線都定了，再各換一次更好的走法
    const sum = got.reduce((m, o, i) => m + o.cost + [...titles, ...got.slice(i + 1)].reduce((z, q) => z + clash(o, q), 0), 0);
    if (!best || sum < best.sum) best = { sum, got: got.map(o => ({ ...o })) };
    for (let i = order.length - 1; i > 0; i--) { const k = Math.floor(rnd() * (i + 1)); [order[i], order[k]] = [order[k], order[i]]; }
  }
  // 高度：每條空白有幾層字就多高
  const lv = {}; for (const o of [...titles, ...best.got]) { for (const h of o.h) lv[h[0]] = Math.max(lv[h[0]] || 0, h[3] + 1); if (o.lab) lv[o.lab[0]] = Math.max(lv[o.lab[0]] || 0, o.lab[3] + 1); }
  let y = 2; for (const [i, it] of items.entries()) { it.y = y; if (it.t === 'row') y += it.h; if (it.t === 'band') y += it.min != null && !lv[i] ? it.min : 14 + 20 * (lv[i] || 0) + (it.pad ?? 8); }
  const lineY = (b, k) => items[b].y + 24 + 20 * k, H = y + 2;
  const draw = best.got.map(o => {
    const j = jobs[o.n], up = items[at[j.down ? j.a.from : j.a.to][1]], lo = items[at[j.down ? j.a.to : j.a.from][0]];
    const y0 = up.y + (up.h || 0) + 2, y1 = j.same ? y0 : lo.y - 2;
    let p = o.path.map(q => q.length === 3 ? [q[0], lineY(q[1], q[2])] : [q[0], q[1] ? y1 : y0]); if (!j.down) p.reverse();
    return { a: j.a, d: 'M' + p.map(q => q.map(z => +z.toFixed(1)).join(' ')).join('L'), lab: o.lab && { x: o.lab[1], w: j.tw, y: lineY(o.lab[0], o.lab[3]) - 5 } };
  });
  let bad = 0; best.got.forEach((p, i) => [...titles, ...best.got.slice(i + 1)].forEach(q => { hard = 0; clash(p, q); if (hard) bad++; })); bad += best.got.filter(onEdge).length;
  return { items, frames, draw, H, bad: bad + jobs.length - best.got.length, box };
}
const svgText = (x, y, t, c, a = 'middle') => `<text class="${c}" x="${+x.toFixed(1)}" y="${+y.toFixed(1)}" text-anchor="${a}">${esc(t)}</text>`;
const arrow = d => `<path class="ar ${d.a.kind}${d.a.live === false ? ' off' : ''}" d="${d.d}" marker-end="url(#m-${d.a.kind})"${d.a.both ? ` marker-start="url(#m-${d.a.kind})"` : ''}/>`;
const words = d => d.lab ? svgText(d.lab.x, d.lab.y, d.a.label, 'lb ' + d.a.kind, 'start') : '';
const mark = (s, x = 0, y = 0) => !s ? '' : `<g class="badge" transform="translate(${x} ${y})"><circle r="6.5"${s === 'done' ? ' class="full"' : ''}/>${s === 'doing' ? '<path d="M0 -6.5A6.5 6.5 0 0 0 0 6.5z"/>' : s === 'unknown' ? '<text y="3.6" text-anchor="middle">?</text>' : ''}</g>`;
const icon = s => `<svg class="ic" viewBox="-8 -8 16 16" aria-hidden="true">${mark(s)}</svg>`;
const inner = (c, y, h) => { const t = y + (h - 20 * c.names.length - 17 * c.subs.length) / 2 + 15; return `<rect x="${c.x}" y="${y}" width="${c.w}" height="${h}" rx="8"${c.plan ? ' stroke-dasharray="4 3"' : ''}/>` + c.names.map((n, i) => svgText(c.x + c.w / 2, t + 20 * i, n, 'nm')).join('') + c.subs.map((n, i) => svgText(c.x + c.w / 2, t + 20 * c.names.length - 2 + 17 * i, n, 'sub')).join(''); };
const sheet = (r, body, label, cls = '') => `<svg class="dia ${cls}" viewBox="${LEFT - 3} 0 ${RIGHT - LEFT + 6} ${r.H}" role="group" aria-label="${esc(label)}">${body}</svg>`;

let D, B, LINKS, PARENT, MAP; const problems = [];
const cells = (ids, x, w) => { const g = 12, one = ids.length === 1, cw = one ? Math.min(w, 200) : (w - g * (ids.length - 1)) / ids.length; if (one) x += (w - cw) / 2; return ids.map((id, i) => id && { id, x: x + i * (cw + g), w: cw, badge: true, name: B[id].name, subs: [B[id].short, tally(id)] }).filter(Boolean); };
const tally = id => { const f = B[id].features || []; return f.length ? `完成 ${f.filter(x => x.state === 'done').length}／${f.length}` : ''; };
const rowOf = (ids, x, w, frame) => { const c = cells(ids, x, w); return { t: 'row', cells: c, h: Math.max(...c.map(sizeBox)), frame }; };
function mapLayout(layout, links) {
  const items = [], frames = {};
  layout.forEach((r, i) => {
    if (i) items.push({ t: 'band', min: 22 });
    if (Array.isArray(r)) return items.push(rowOf(r, 2, 356));
    frames[r.frame] = { x: 2, w: 356, name: B[r.frame].name }; items.push({ t: 'top', id: r.frame });
    r.rows.forEach((q, k) => { items.push({ t: 'band', frame: r.frame, min: 20, pad: k ? 8 : 0 }, rowOf(q, 14, 332, r.frame)); });
    items.push({ t: 'band', frame: r.frame, min: 12 }, { t: 'bot', id: r.frame });
  });
  const last = items[items.length - 1]; if (last.t === 'row') items.push({ t: 'band', min: 2 });
  return place(items, frames, links);
}
const frameRect = (r, id) => { const a = r.items.find(i => i.t === 'top' && i.id === id).y, b = r.items.find(i => i.t === 'bot' && i.id === id).y; return [r.frames[id].x, a, r.frames[id].w, b - a]; };
function mapSvg(r, label, self) {
  let o = '';
  for (const id in r.frames) { const [x, y, w, h] = frameRect(r, id); o += `<rect class="frame" x="${x}" y="${y}" width="${w}" height="${h}" rx="12"/>`; }
  o += r.draw.map(arrow).join('');
  for (const id in r.frames) { const [x, y] = frameRect(r, id), w = wide(B[id].name, 15) + 12; o += `<a href="#b-${id}" aria-label="${esc(B[id].name)}，放大看"><rect class="hit" x="${x + 6}" y="${y + 4}" width="${w}" height="26" rx="5"/>${svgText(x + 12, y + 22, B[id].name, 'nm ttl', 'start')}</a>`; }
  for (const it of r.items) if (it.t === 'row') for (const c of it.cells) { const b = B[c.id], on = c.id === self; o += `<a class="box ${b.color}${on ? ' self' : ''}" href="#b-${c.id}" aria-label="${esc(b.name)}，${esc(b.short)}${b.state ? '，' + STATES[b.state] : ''}。放大看">${inner(c, it.y, it.h)}${mark(b.state, c.x + c.w - 9, it.y)}</a>`; }
  o += r.draw.filter(d => d.lab).map(d => `<a class="ln" href="#l-${d.a.id}" aria-label="${esc(B[d.a.from].name)} 到 ${esc(B[d.a.to].name)}：${esc(d.a.label)}。看說明"><rect class="hit" x="${d.lab.x - 3}" y="${d.lab.y - 17}" width="${d.lab.w + 6}" height="25" rx="5"/>${words(d)}</a>`).join('');
  return sheet(r, o, label, 'map');
}
function mini(here, near) {
  let o = ''; for (const id in MAP.frames) { const [x, y, w, h] = frameRect(MAP, id); o += `<rect class="${B[id].color}${id === here ? ' here' : ''}" x="${x}" y="${y}" width="${w}" height="${h}" rx="12"/>`; }
  for (const it of MAP.items) if (it.t === 'row') for (const c of it.cells) o += `<rect class="${B[c.id].color} ${c.id === here ? 'here' : near.has(c.id) ? 'near' : ''}" x="${c.x}" y="${it.y}" width="${c.w}" height="${it.h}" rx="12"/>`;
  return `<svg class="mini" viewBox="-4 -2 368 ${MAP.H + 4}" aria-hidden="true">${o}</svg>`;
}
/** 一塊裡面的流程：欄是誰做，由上往下走。排數自己算，也可以用 row 指定。 */
function flowSvg(b) {
  const lanes = D.lanes, n = lanes.length, lw = (356 - 4 * (n - 1)) / n, row = {}, used = new Set(), idx = Object.fromEntries(b.steps.map((s, i) => [s.id, i]));
  for (const s of b.steps) { let r = s.row ?? Math.max(0, ...b.flow.filter(f => f[1] === s.id && idx[f[0]] < idx[s.id]).map(f => row[f[0]] + 1)); while (used.has(r + '/' + s.lane)) r++; used.add(r + '/' + s.lane); row[s.id] = r; }
  const items = [{ t: 'band', min: 32 }]; [...new Set(Object.values(row))].sort((a, c) => a - c).forEach((r, i) => {
    if (i) items.push({ t: 'band', min: 24 });
    const cs = b.steps.filter(s => row[s.id] === r).map(s => ({ id: s.id, x: 2 + s.lane * (lw + 4) + 4, w: lw - 8, name: s.name, sub: s.sub, plan: s.plan })); items.push({ t: 'row', cells: cs, h: Math.max(...cs.map(sizeBox)) });
  }); items.push({ t: 'band', min: 10 });
  const r = place(items, {}, b.flow.map(f => ({ from: f[0], to: f[1], label: f[2], kind: f[3] || "op", live: !f[4] })));
  const by = Object.fromEntries(b.steps.map(s => [s.id, s]));
  let o = lanes.map((l, i) => `<g class="${l.color}"><rect class="lane" x="${2 + i * (lw + 4)}" y="2" width="${lw}" height="${r.H - 4}" rx="10"/>${svgText(2 + i * (lw + 4) + lw / 2, 22, l.name, 'lt')}</g>`).join('') + r.draw.map(arrow).join('');
  for (const it of r.items) if (it.t === 'row') for (const c of it.cells) { const s = by[c.id]; o += `<g class="box ${s.store ? 'amber' : lanes[s.lane].color}" role="button" tabindex="0" data-s="${esc(s.id)}" aria-pressed="false" aria-label="${esc(s.name)}，${esc(s.store ? '存資料的地方' : lanes[s.lane].name)}。看細節">${inner(c, it.y, it.h)}</g>`; }
  return { svg: sheet(r, o + r.draw.map(words).join(''), b.name + '：' + (b.one || ''), 'flow'), bad: r.bad };
}
/** 外框：只留它、裡面的塊，和跟它們相接的塊。 */
function insideSvg(id) {
  const mine = x => x === id || PARENT[x] === id, ls = LINKS.filter(l => mine(l.from) || mine(l.to)), keep = new Set(ls.flatMap(l => [l.from, l.to]));
  const rows = D.layout.map(r => Array.isArray(r) ? r.filter(x => keep.has(x)) : r.frame === id ? r : r.rows.flat().filter(x => keep.has(x))).filter(r => !Array.isArray(r) || r.length).flatMap(r => Array.isArray(r) && r.length > 3 ? [r.slice(0, 3), r.slice(3)] : [r]);
  const shown = new Set(rows.flatMap(r => Array.isArray(r) ? r : [r.frame, ...r.rows.flat()])), r = mapLayout(rows, ls.filter(l => shown.has(l.from) && shown.has(l.to))); return { svg: mapSvg(r, B[id].name + '裡面', id), bad: r.bad };
}
const figure = id => B[id].steps ? flowSvg(B[id]) : MAP.frames[id] ? insideSvg(id) : around(id).length ? aroundSvg(id) : null;
/** 沒有內部流程的塊（例如別人的系統）：畫它和誰相接。 */
function aroundSvg(id) {
  const ls = LINKS.filter(l => l.from === id || l.to === id), top = [...new Set(ls.filter(l => l.to === id).map(l => l.from))], low = [...new Set(ls.filter(l => l.from === id).map(l => l.to))].filter(x => !top.includes(x));
  const cut = a => a.length === 4 ? [a.slice(0, 2), a.slice(2)] : Array.from({ length: Math.ceil(a.length / 3) }, (_, i) => a.slice(i * 3, i * 3 + 3));
  const r = mapLayout([...cut(top), [id], ...cut(low)], ls); return { svg: mapSvg(r, B[id].name + '和誰相接', id), bad: r.bad };
}

// ───────── 檢查：對不起來就寫在頁面最上面，改到沒有為止 ─────────
function checkData() {
  const no = (ok, t) => { if (!ok) problems.push(t); return ok; };
  const placed = []; for (const r of D.layout) if (Array.isArray(r)) placed.push(...r.filter(Boolean)); else { placed.push(r.frame, ...r.rows.flat().filter(Boolean)); for (const id of r.rows.flat()) if (id) PARENT[id] = r.frame; }
  for (const id of placed) no(B[id], `layout 裡的「${id}」不在 blocks`); for (const id in B) no(placed.includes(id), `「${B[id].name}」沒有放進 layout`);
  for (const r of D.layout.flatMap(r => Array.isArray(r) ? [r] : r.rows)) no(r.length <= 3, `一排最多三塊：${r.join('、')}`);
  no(D.blocks.length <= 18, `有 ${D.blocks.length} 塊，太多了，合併到十四塊左右`);
  no(new Set(placed).size === placed.length, 'layout 裡有重複的塊');
  no(D.lanes.length >= 2 && D.lanes.length <= 3, 'lanes 要有兩到三欄');
  for (const l of LINKS) { no(B[l.from] && B[l.to], `線「${l.label}」的兩端找不到：${l.from}、${l.to}`); no(l.label, `線 ${l.from} → ${l.to} 沒有寫代表什麼`); no(KINDS[l.kind], `線「${l.label}」的 kind 要是 op 或 data`); no(wide(l.label) <= 104, `線上的字太長，八個字以內：「${l.label}」`); no(l.text, `線「${l.label}」沒有說明 text`); no(PARENT[l.from] !== l.to && PARENT[l.to] !== l.from, `線「${l.label}」不能接自己的外框`); }
  for (const id in B) {
    const b = B[id], q = `「${b.name}」`; no(/^[a-z][a-z0-9-]*$/.test(id), `id 只用小寫英文、數字、減號：${id}`);
    no(COLORS.includes(b.color), q + `的 color 要是 ${COLORS.join('、')}`); no(D.kinds[b.color], q + '的顏色沒有寫在 kinds，圖例會少一項'); no(STATES[b.state] || b.outside && !b.state, q + `的 state 要是 ${Object.keys(STATES).join('、')}`); no(b.does, q + '沒有一句說明 does'); no(wide(b.name, 1) <= 10, q + '的名稱太長，十個字以內'); no(wide(b.short || '', 1) <= 12, q + '的 short 太長，十二個字以內');
    if (!b.steps) { no(b.outside || D.layout.some(r => r.frame === id), q + '沒有細部圖：補 steps，或是別人的系統就寫 outside: true'); continue; }
    no(b.steps.length >= 3 && b.steps.length <= 9, q + `有 ${b.steps.length} 步：留三到九步，太多就只畫最常走的那條路`); no((b.why || []).length, q + '沒有寫為什麼這樣設計 why'); const ids = b.steps.map(s => s.id); no(new Set(ids).size === ids.length, q + '的步驟 id 重複');
    for (const s of b.steps) { no(D.lanes[s.lane], q + `步驟「${s.name}」的 lane 不對`); no(s.note, q + `步驟「${s.name}」沒有說明 note`); }
    for (const f of b.flow || []) { no(ids.includes(f[0]) && ids.includes(f[1]), q + `的箭頭兩端找不到：${f[0]} → ${f[1]}`); no(f[2], q + `的箭頭 ${f[0]} → ${f[1]} 沒有寫代表什麼`); no(wide(f[2] || '') <= 104, q + `箭頭上的字太長：「${f[2]}」`); no(!f[3] || KINDS[f[3]], q + `箭頭「${f[2]}」的種類要是 op 或 data`); }
    for (const s of ids) no((b.flow || []).some(f => f[0] === s || f[1] === s), q + `步驟 ${s} 沒有接到別的步驟`);
    for (const f of b.features || []) { no(STATES[f.state], q + `功能「${f.name}」的 state 不對`); for (const s of f.steps || []) no(ids.includes(s), q + `功能「${f.name}」指到不存在的步驟 ${s}`); }
  }
  for (const w of D.ways || []) w.path.forEach((x, i) => { if (i % 2 === 0) no(B[x], `「${w.name}」的路線找不到「${x}」`); });
}

// ───────── 畫面零件 ─────────
const chip = (id, t) => `<a class="chip" href="#b-${id}"><i class="${B[id].color}"></i><span>${esc(B[id].name)}${t ? `<small>${esc(t)}</small>` : ''}</span></a>`;
/** 同一塊有好幾條線，合成一格。 */
const once = l => [...l.reduce((m, [id, t]) => m.set(id, m.has(id) ? m.get(id) + '、' + t : t), new Map())];
const chips = (h, l) => l.length ? `<div class="nb"><h4>${h}</h4>${once(l).map(x => chip(...x)).join('')}</div>` : '';
const state = s => !s ? '' : `<span class="st">${icon(s)}${STATES[s]}</span>`;
const line = (k, off) => `<svg class="lnk" viewBox="0 0 30 16" aria-hidden="true"><path class="ar ${k}${off ? ' off' : ''}" d="M1 8H26" marker-end="url(#m-${k})"/></svg>`;
const legend = l => `<ul class="leg" aria-label="圖例">${l.map(x => `<li>${x}</li>`).join('')}</ul>`;
const lineLegend = (ls, kinds) => [...Object.keys(KINDS).filter(k => ls.some(l => l.kind === k)).map(k => line(k) + kinds[k]), ...(ls.some(l => l.live === false) ? [line('op', true) + '虛線：還沒通'] : [])];
const mapLegend = (ids, ls) => legend([...COLORS.filter(c => ids.some(i => B[i].color === c)).map(c => `<i class="${c}"></i>${esc(D.kinds[c])}`), ...Object.keys(STATES).filter(s => ids.some(i => B[i].state === s)).map(s => icon(s) + STATES[s]), ...lineLegend(ls, KINDS)]);
const list = a => `<ul>${a.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`;
const files = f => (f || []).map(x => typeof x === 'string' ? esc(x) : /^https?:/.test(x.url || '') ? `<a href="${esc(x.url)}">${esc(x.name)}</a>` : esc(x.name)).join('、');
function linkCard(l) { return `<h3 tabindex="-1">${esc(l.label)}</h3><p><b>${esc(B[l.from].name)} ${l.both ? '和' : '到'} ${esc(B[l.to].name)}</b>${l.live === false ? '（還沒通）' : ''}</p><p>${esc(l.text)}</p>${l.back ? `<p>回來的是：${esc(l.back)}</p>` : ''}${chips('放大看兩邊', [[l.from], [l.to]])}`; }
function home() {
  const all = Object.values(B).flatMap(b => (b.features || []).map(f => ({ ...f, b }))), n = s => all.filter(f => f.state === s).length;
  const ids = Object.keys(B).filter(id => !MAP.frames[id]);
  return `<h1>${esc(D.title)}</h1><p class="goal">目的：${esc(D.goal)}</p><p class="soft">點一塊，放大看裡面。點線上的字，看它在做什麼。</p><div class="two"><div>${mapLegend(ids, LINKS)}${mapSvg(MAP, D.title)}</div><div class="side"><aside aria-label="這條線的說明" hidden></aside>`
    + (all.length ? `<h3>做到哪裡</h3><p>${all.length} 項功能，完成 ${n('done')}。點一種，看是哪些。</p><div class="tabs" style="margin-top:8px">${Object.keys(STATES).filter(n).map(s => `<button data-f="${s}" aria-pressed="false">${icon(s)}${STATES[s]} <b>${n(s)}</b></button>`).join('')}</div><div id="found"></div>` : '')
    + (D.ways?.length ? `<h3>從頭走到尾</h3><div class="tabs">${D.ways.map((w, i) => `<button data-w="${i}" aria-pressed="${!i}">${esc(w.name)}</button>`).join('')}</div>${D.ways.map((w, i) => `<ol class="way"${i ? ' hidden' : ''}>${w.path.map((x, k) => k % 2 ? `<li class="go">${esc(x)}</li>` : B[x] ? `<li><a class="${B[x].color}" href="#b-${x}">${esc(B[x].name)}</a></li>` : '').join('')}</ol>`).join('')}` : '')
    + `</div></div><div class="end"><p class="soft">第 ${esc(D.version)} 版，${esc(D.date)} 更新。${esc(D.source)}</p><details><summary>改了什麼</summary><div>${(D.log || []).map(x => `<p>${esc(x)}</p>`).join('')}</div></details></div>`;
}
const around = id => LINKS.filter(l => l.from === id || l.to === id);
function section(id) {
  const b = B[id], mine = x => x === id || PARENT[x] === id, ls = LINKS.filter(l => mine(l.from) !== mine(l.to)), fr = [], to = [];
  for (const l of ls) { const out = mine(l.from), other = out ? l.to : l.from; (out ? to : fr).push([other, l.label]); if (l.both) (out ? fr : to).push([other, l.back || l.label]); }
  const kids = Object.keys(PARENT).filter(k => PARENT[k] === id), near = new Set([...fr, ...to].map(x => x[0])), fig = figure(id);
  if (fig?.bad) console.warn(b.name, '的圖有線或字疊到');
  const used = s => (b.features || []).filter(f => (f.steps || []).includes(s));
  const leg = b.steps ? legend([...D.lanes.filter((l, i) => b.steps.some(s => s.lane === i && !s.store)).map(l => `<i class="${l.color}"></i>${esc(l.name)}`), ...(b.steps.some(s => s.store) ? ['<i class="amber"></i>存資料的地方'] : []), ...lineLegend(b.flow.map(f => ({ kind: f[3] || "op", live: !f[4] })), { op: '接著做下一步', data: '把資料送過去' }), ...(b.steps.some(s => s.plan) ? ['虛線框：還沒做好'] : [])]) : ls.length ? mapLegend([id, ...near, ...kids].filter(x => !MAP.frames[x]), ls) : '';
  const el = document.createElement('section'); // 不給 id：不然瀏覽器會自己捲到它，就不是停在最上方
  el.innerHTML = `<div class="loc"><a class="mm" href="#home">${mini(id, near)}<span>回架構圖</span></a><div><h2 tabindex="-1">${esc(b.name)}${state(b.state)}</h2><p>${esc(b.does)}</p>${chips('在這裡面', PARENT[id] ? [[PARENT[id]]] : [])}${chips('從這裡來', fr)}${chips('往這裡去', to)}</div></div>`
    + (b.one ? `<h3>${esc(b.one)}</h3>` : '') + `<div class="two"><div>${leg}${fig ? fig.svg : ''}</div><div class="side">${b.steps ? '<p class="soft hint">點圖上的一步，看細節。</p><div class="step" aria-live="polite" hidden></div>' : ''}${b.why?.length ? `<h3>為什麼這樣設計</h3>${list(b.why)}` : ''}${b.now ? `<h3>現在</h3><p>${esc(b.now)}</p>` : ''}${b.next ? `<h3>接下來</h3><p>${esc(b.next)}</p>` : ''}</div></div>`
    + (b.features?.length ? `<h3>有哪些功能，做到哪裡（${tally(id)}）</h3>${legend(Object.keys(STATES).filter(s => b.features.some(f => f.state === s)).map(s => icon(s) + STATES[s]))}<div>${b.features.map(f => `<details><summary>${icon(f.state)}${esc(f.name)}</summary><div><p>${esc(f.note || STATES[f.state])}</p></div></details>`).join('')}</div>` : '')
    + '<a class="back" href="#home">回架構圖</a>';
  const pick = k => {
    const on = k.getAttribute('aria-pressed') !== 'true', p = $('.step', el), s = b.steps.find(x => x.id === k.dataset.s), u = used(s.id);
    $$('[data-s]', el).forEach(x => { x.setAttribute('aria-pressed', x === k && on); x.classList.toggle('on', x === k && on); }); p.hidden = !on; $('.hint', el).hidden = on; if (!on) return;
    p.className = 'step ' + (s.store ? 'amber' : D.lanes[s.lane].color); p.innerHTML = `<button class="x" aria-label="關閉">×</button><b>${esc(s.name)}</b> <small>${esc(s.store ? '存資料的地方' : D.lanes[s.lane].name)}</small><p>${esc(s.note)}</p>${s.files?.length ? `<p><small>在哪裡：${files(s.files)}</small></p>` : ''}${u.length ? `<p><small>用到這一步的功能：${u.map(f => esc(f.name)).join('、')}</small></p>` : ''}`;
    $('.x', p).onclick = () => { pick(k); k.focus({ preventScroll: true }); };
    const fixed = getComputedStyle(p).position === 'fixed', o = fixed ? k.getBoundingClientRect().bottom - p.getBoundingClientRect().top + 12 : p.getBoundingClientRect().bottom - innerHeight + 16; // 手機：說明在下方，點到的那一步要露出來
    if (o > 0) scrollBy({ top: o, behavior: calm ? 'auto' : 'smooth' });
  };
  $$('[data-s]', el).forEach(k => { k.onclick = () => pick(k); k.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(k); } }; });
  return el;
}

// ───────── 換頁：點了一律停在最上方，往下滑時「回架構圖」固定在上面 ─────────
const calm = matchMedia('(prefers-reduced-motion:reduce)').matches; let now = '', kept = 0;
const grow = (el, f, o) => calm || !el.animate ? null : (el.style.transformOrigin = o, el.animate(f, { duration: 220, easing: 'ease-in' }));
const spot = a => { if (!a) return '50% 50%'; const r = a.getBoundingClientRect(), m = $('#home').getBoundingClientRect(); return `${r.left + r.width / 2 - m.left}px ${r.top + r.height / 2 - m.top}px`; };
function pin() { const m = now && $('#one .mm'), p = $('.pin'); p.hidden = !m || m.getBoundingClientRect().bottom > 0; }
function show() {
  const h = decodeURIComponent(location.hash.slice(1)), b = h.startsWith('b-') && B[h.slice(2)] ? h.slice(2) : '', l = h.startsWith('l-') && LINKS.find(x => x.id === h.slice(2)), from = now, y = kept;
  now = b; $('#home').hidden = !!b; $('#one').hidden = !b; document.title = (b ? B[b].name + '｜' : '') + D.title;
  const side = $('aside'); side.hidden = true; $$('#home .ln.on').forEach(x => x.classList.remove('on'));
  if (b) {
    if (from !== b) { $('#one').replaceChildren(section(b)); $('.pin').innerHTML = `${mini(b, new Set())}<span><small>回架構圖</small>${esc(B[b].name)}</span>`; grow($('#one'), [{ transform: 'scale(.92)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], '50% 120px'); }
    scrollTo(0, 0); $('#one h2').focus({ preventScroll: true }); pin(); return;
  }
  pin(); if (from) { scrollTo(0, y); grow($('#home'), [{ transform: 'scale(1.8)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], spot($(`#home a[href="#b-${from}"]`))); }
  if (l) {
    const a = $(`#home .ln[href="#l-${l.id}"]`); side.innerHTML = `<button class="x" aria-label="關閉">×</button>${linkCard(l)}`; side.hidden = false; a?.classList.add('on'); $('.x', side).onclick = () => { location.hash = 'home'; }; $('h3', side).focus({ preventScroll: true });
    if (a && getComputedStyle(side).position === 'fixed') { const o = a.getBoundingClientRect().bottom - side.getBoundingClientRect().top + 12; if (o > 0) scrollBy({ top: o }); }
  }
}
function start(data) {
  D = data; B = Object.fromEntries(D.blocks.map(b => [b.id, b])); PARENT = {}; const seen = {};
  LINKS = D.links.map(l => { const k = `${l.from}-${l.to}`; seen[k] = (seen[k] || 0) + 1; return { kind: 'op', ...l, id: seen[k] > 1 ? `${k}-${seen[k]}` : k }; });
  checkData(); let broke = '';
  try {
    MAP = mapLayout(D.layout, LINKS); if (MAP.bad) problems.push(`架構圖有 ${MAP.bad} 處線或字疊到：換 layout 的左右順序，或把字縮短`);
    for (const id in B) { const f = figure(id); if (f?.bad) problems.push(`「${B[id].name}」的圖有 ${f.bad} 處線或字疊到：換步驟順序、指定 row，或把字縮短`); }
  } catch (e) { broke = String(e); problems.push('畫不出來：' + broke); }
  const warn = problems.length ? `<div class="warn"><b>資料有 ${problems.length} 處要改，改完這塊會消失</b>${list(problems)}</div>` : '';
  document.body.insertAdjacentHTML('afterbegin', `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>${Object.keys(KINDS).map(k => `<marker id="m-${k}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path class="ar ${k}" d="M1 1L8 5L1 9"/></marker>`).join('')}</defs></svg>`);
  $('main').innerHTML = warn + (broke ? '' : `<div id="home">${home()}</div><a class="pin" href="#home" hidden></a><div id="one" hidden></div>`);
  window.mapCheck = problems; if (broke) return;
  $$('#home a[href^="#b-"]').forEach(a => a.onclick = e => { if (!a.closest('.map')) return; e.preventDefault(); const go = () => { location.hash = a.getAttribute('href'); }, w = grow($('#home'), [{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(2.6)', opacity: 0 }], spot(a)); if (w) w.onfinish = go; else go(); });
  $$('[data-w]').forEach(x => x.onclick = () => { $$('[data-w]').forEach(y => y.setAttribute('aria-pressed', y === x)); $$('.way').forEach((w, i) => { w.hidden = i != x.dataset.w; }); });
  $$('[data-f]').forEach(x => x.onclick = () => { const on = x.getAttribute('aria-pressed') !== 'true', s = x.dataset.f; $$('[data-f]').forEach(y => y.setAttribute('aria-pressed', y === x && on)); $('#found').innerHTML = on ? `<ul class="list" style="padding:0;margin-top:8px">${D.blocks.flatMap(b => (b.features || []).filter(f => f.state === s).map(f => `<li><a href="#b-${b.id}">${icon(s)}<span>${esc(f.name)} <span class="soft">${esc(b.name)}</span></span></a></li>`)).join('')}</ul>` : ''; });
  addEventListener('scroll', () => { if (!now) kept = scrollY; pin(); }, { passive: true }); addEventListener('hashchange', show);
  addEventListener('keydown', e => { if (e.key === 'Escape' && !$('aside').hidden) $('.x').click(); });
  document.addEventListener('click', e => { const a = e.target.closest?.('a[href^="#"]'); if (a && a.getAttribute('href') === location.hash) { e.preventDefault(); show(); } });
  show();
}
// 合成一個檔時（build.mjs），資料在頁面裡；分開放時讀 data.json
const inPage = $('#data');
(inPage ? Promise.resolve().then(() => JSON.parse(inPage.textContent)) : fetch('data.json').then(r => r.json())).then(start).catch(e => { $('main').innerHTML = '<p>讀不到 data.json，或它不是正確的 JSON。</p>'; window.mapCheck = [String(e)]; });
}
