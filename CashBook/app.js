'use strict';
/* =========================================================
   CashBook – จดรายรับรายจ่าย (เก็บในเครื่อง + ซิงก์ Google Sheet)
   ========================================================= */

/* ---------- 🧱 หมวดหมู่ (แก้ตรงนี้ถ้าอยากเพิ่ม/ลด และแก้ใน Code.gs ให้ตรงกัน) ---------- */
const CATS = {
  expense: [
    { id: 'food',      name: 'อาหาร',      icon: '🍜', color: '#F97316' },
    { id: 'drink',     name: 'เครื่องดื่ม', icon: '☕', color: '#B45309' },
    { id: 'transport', name: 'เดินทาง',    icon: '🚗', color: '#3B82F6' },
    { id: 'shopping',  name: 'ช้อปปิ้ง',    icon: '🛒', color: '#EC4899' },
    { id: 'home',      name: 'ที่พัก',      icon: '🏠', color: '#8B5CF6' },
    { id: 'bills',     name: 'บิล/น้ำไฟ',  icon: '💡', color: '#EAB308' },
    { id: 'phone',     name: 'โทร/เน็ต',   icon: '📱', color: '#06B6D4' },
    { id: 'health',    name: 'สุขภาพ',     icon: '💊', color: '#EF4444' },
    { id: 'fun',       name: 'บันเทิง',     icon: '🎮', color: '#6366F1' },
    { id: 'other_exp', name: 'อื่นๆ',       icon: '📦', color: '#64748B' },
  ],
  income: [
    { id: 'salary',    name: 'เงินเดือน',  icon: '💰', color: '#10B981' },
    { id: 'side',      name: 'งานเสริม',   icon: '💼', color: '#14B8A6' },
    { id: 'gift',      name: 'ได้รับ',      icon: '🎁', color: '#F59E0B' },
    { id: 'other_inc', name: 'อื่นๆ',       icon: '📈', color: '#64748B' },
  ],
};
const ALL_CATS = Object.fromEntries([...CATS.expense, ...CATS.income].map(c => [c.id, c]));
const catOf = id => ALL_CATS[id] || { id, name: 'ไม่ระบุ', icon: '❔', color: '#94A3B8' };

/* ---------- ตัวช่วยเล็กๆ ---------- */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => (window.crypto && crypto.randomUUID) ? crypto.randomUUID()
  : Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayStr = () => ymd(new Date());
const monthOf = s => String(s).slice(0, 7);
const parseYmd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const vibrate = ms => { try { navigator.vibrate && navigator.vibrate(ms); } catch (_) {} };

function money(n, sign = false) {
  const abs = Math.abs(n);
  const str = abs.toLocaleString('th-TH', { minimumFractionDigits: abs % 1 ? 2 : 0, maximumFractionDigits: 2 });
  const pre = n < 0 ? '-' : (sign && n > 0 ? '+' : '');
  return `${pre}฿${str}`;
}
function monthLabel(ym) {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('th-TH', { month: 'long', year: 'numeric' });
}
function shiftMonth(ym, n) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}
function dayLabel(s) {
  const y = new Date(); y.setDate(y.getDate() - 1);
  if (s === todayStr()) return 'วันนี้';
  if (s === ymd(y)) return 'เมื่อวาน';
  return parseYmd(s).toLocaleDateString('th-TH', { weekday: 'short', day: 'numeric', month: 'short' });
}

/* ---------- 📦 กล่องเก็บข้อมูล (State) ---------- */
const TX_KEY = 'cashbook.tx.v1';
const SET_KEY = 'cashbook.settings.v1';
function loadJSON(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (_) { return d; } }

let txs = loadJSON(TX_KEY, []);
const settings = Object.assign({ url: '', secret: '', lastSync: 0 }, loadJSON(SET_KEY, {}));
const saveTx = () => localStorage.setItem(TX_KEY, JSON.stringify(txs));
const saveSettings = () => localStorage.setItem(SET_KEY, JSON.stringify(settings));
const live = () => txs.filter(t => !t.deleted);

const state = { tab: 'add', month: monthOf(todayStr()), chartType: 'expense' };
const form = { type: 'expense', amount: '0', cat: null, date: todayStr(), note: '', editingId: null };

/* =========================================================
   หน้าจด
   ========================================================= */
function renderForm() {
  document.body.classList.toggle('income', form.type === 'income');
  $$('.type-toggle button').forEach(b => b.classList.toggle('active', b.dataset.type === form.type));
  renderCats();
  $('#dateInput').value = form.date;
  $('#noteInput').value = form.note;
  const editing = !!form.editingId;
  $('#editBadge').hidden = !editing;
  $('#cancelEditBtn').hidden = !editing;
  $('#deleteBtn').hidden = !editing;
  $('#saveBtn').textContent = editing ? 'บันทึกการแก้ไข' : 'บันทึก';
  renderAmount();
}
function renderCats() {
  $('#catGrid').innerHTML = CATS[form.type].map(c => `
    <button class="cat ${form.cat === c.id ? 'active' : ''}" data-cat="${c.id}" style="--c:${c.color}">
      <span class="ic">${c.icon}</span>${esc(c.name)}
    </button>`).join('');
}
function renderAmount() {
  const [i, d] = form.amount.split('.');
  const intPart = Number(i).toLocaleString('th-TH');
  $('#amountDisplay').textContent = d !== undefined ? `${intPart}.${d}` : intPart;
  $('#saveBtn').disabled = !(parseFloat(form.amount) > 0 && form.cat);
}
function pressKey(k) {
  let a = form.amount;
  if (k === 'back') a = a.length > 1 ? a.slice(0, -1) : '0';
  else if (k === '.') { if (!a.includes('.')) a += '.'; }
  else {
    if (a.includes('.') && a.split('.')[1].length >= 2) return;
    if (a.replace('.', '').length >= 9) return;
    a = a === '0' ? k : a + k;
  }
  form.amount = a;
  vibrate(8);
  renderAmount();
}
function resetForm() {
  Object.assign(form, { amount: '0', cat: null, note: '', date: todayStr(), editingId: null });
  renderForm();
}
function startEdit(id) {
  const t = txs.find(x => x.id === id);
  if (!t) return;
  Object.assign(form, {
    type: t.type, amount: String(t.amount), cat: t.category, date: t.date, note: t.note || '', editingId: t.id,
  });
  renderForm();
  switchTab('add');
}
function saveForm() {
  const amount = Math.round(parseFloat(form.amount) * 100) / 100;
  if (!(amount > 0)) return toast('ใส่จำนวนเงินก่อนนะ');
  if (!form.cat) return toast('เลือกหมวดก่อนนะ');
  const now = Date.now();
  const data = { type: form.type, amount, category: form.cat, date: form.date || todayStr(), note: form.note.trim() };
  const c = catOf(form.cat);

  if (form.editingId) {
    const t = txs.find(x => x.id === form.editingId);
    if (t) Object.assign(t, data, { updatedAt: now, dirty: true });
    resetForm();
    toast('แก้ไขเรียบร้อย ✓');
    switchTab('list');
  } else {
    const t = { id: uid(), ...data, createdAt: now, updatedAt: now, dirty: true };
    txs.push(t);
    resetForm();
    toast(`บันทึกแล้ว ${c.icon} ${money(amount)}`, { label: 'เลิกทำ', fn: () => deleteTx(t.id, true) });
  }
  vibrate(20);
  persistAndSync();
}
function deleteTx(id, isUndo = false) {
  const t = txs.find(x => x.id === id);
  if (!t) return;
  Object.assign(t, { deleted: true, updatedAt: Date.now(), dirty: true });
  persistAndSync();
  toast(isUndo ? 'ยกเลิกรายการแล้ว' : 'ลบรายการแล้ว');
}
function persistAndSync() {
  saveTx();
  renderAll();
  if (settings.url) { setSync('pending'); scheduleSync(); }
}

/* =========================================================
   หน้าสรุป
   ========================================================= */
function renderSummary() {
  const m = state.month;
  const items = live().filter(t => monthOf(t.date) === m);
  const inc = items.filter(t => t.type === 'income').reduce((s, t) => s + t.amount, 0);
  const exp = items.filter(t => t.type === 'expense').reduce((s, t) => s + t.amount, 0);
  $('#sumIncome').textContent = money(inc);
  $('#sumExpense').textContent = money(exp);
  $('#sumBalance').textContent = money(inc - exp);

  const isNow = m === monthOf(todayStr());
  const [y, mo] = m.split('-').map(Number);
  const days = isNow ? new Date().getDate() : new Date(y, mo, 0).getDate();
  if (isNow) {
    const today = items.filter(t => t.type === 'expense' && t.date === todayStr()).reduce((s, t) => s + t.amount, 0);
    $('#mini1Label').textContent = 'วันนี้ใช้ไป';
    $('#mini1Val').textContent = money(today);
  } else {
    $('#mini1Label').textContent = 'จำนวนรายการ';
    $('#mini1Val').textContent = `${items.length} รายการ`;
  }
  $('#mini2Label').textContent = 'ใช้เฉลี่ยต่อวัน';
  $('#mini2Val').textContent = money(Math.round(exp / Math.max(days, 1)));

  // กราฟวงกลม
  $$('.mini-toggle button').forEach(b => b.classList.toggle('active', b.dataset.chart === state.chartType));
  const list = items.filter(t => t.type === state.chartType);
  const total = list.reduce((s, t) => s + t.amount, 0);
  const groups = Object.values(list.reduce((acc, t) => {
    (acc[t.category] ||= { cat: catOf(t.category), total: 0, count: 0 });
    acc[t.category].total += t.amount; acc[t.category].count++;
    return acc;
  }, {})).sort((a, b) => b.total - a.total);

  $('#chartArea').hidden = !total;
  $('#chartEmpty').hidden = !!total;
  if (!total) return;

  let off = 25;
  let svg = '<circle class="donut-bg" cx="21" cy="21" r="15.9155" fill="none" stroke-width="5"></circle>';
  groups.forEach(g => {
    const p = g.total / total * 100;
    svg += `<circle cx="21" cy="21" r="15.9155" fill="none" stroke="${g.cat.color}" stroke-width="5"
      stroke-dasharray="${p} ${100 - p}" stroke-dashoffset="${off}"></circle>`;
    off -= p;
  });
  $('#donut').innerHTML = svg;
  $('#donutTotal').textContent = money(total);
  $('#legend').innerHTML = groups.map(g => {
    const p = g.total / total * 100;
    return `<li style="--c:${g.cat.color}">
      <span class="ic">${g.cat.icon}</span>
      <div><div class="name">${esc(g.cat.name)} <small>${p.toFixed(0)}% · ${g.count} ครั้ง</small></div>
      <div class="bar"><i style="width:${p}%"></i></div></div>
      <span class="amt">${money(g.total)}</span></li>`;
  }).join('');
}

/* =========================================================
   หน้ารายการ
   ========================================================= */
function renderList() {
  const items = live().filter(t => monthOf(t.date) === state.month)
    .sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0));
  if (!items.length) {
    $('#txList').innerHTML = `<div class="empty"><span class="big-emoji">🗒️</span>ยังไม่มีรายการในเดือนนี้<br>ไปที่แท็บ "จด" เพื่อเริ่มบันทึกกันเลย</div>`;
    return;
  }
  const byDay = {};
  items.forEach(t => (byDay[t.date] ||= []).push(t));
  $('#txList').innerHTML = Object.entries(byDay).map(([date, list]) => {
    const net = list.reduce((s, t) => s + (t.type === 'income' ? t.amount : -t.amount), 0);
    return `<div class="day-group">
      <div class="day-head"><b>${esc(dayLabel(date))}</b><span class="${net >= 0 ? 'inc' : 'exp'}">${money(net, true)}</span></div>
      <div class="day-items">${list.map(t => {
        const c = catOf(t.category);
        const isInc = t.type === 'income';
        return `<button class="tx" data-id="${esc(t.id)}" style="--c:${c.color}">
          <span class="ic">${c.icon}</span>
          <span class="info"><div class="t">${esc(c.name)}</div>${t.note ? `<div class="n">${esc(t.note)}</div>` : ''}</span>
          <span class="a ${isInc ? 'inc' : 'exp'}">${isInc ? '+' : '-'}${money(t.amount)}
            ${t.dirty && settings.url ? '<span class="pend">รอซิงก์</span>' : ''}</span>
        </button>`;
      }).join('')}</div></div>`;
  }).join('');
}

/* =========================================================
   หน้าตั้งค่า
   ========================================================= */
function renderSettings() {
  $('#urlInput').value = settings.url;
  $('#secretInput').value = settings.secret;
  $('#lastSyncText').textContent = settings.lastSync
    ? `ซิงก์ล่าสุด: ${new Date(settings.lastSync).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' })}`
    : (settings.url ? 'ยังไม่เคยซิงก์สำเร็จ' : 'ยังไม่ได้เชื่อม – ตอนนี้ข้อมูลเก็บในเครื่องนี้อย่างเดียว');
  const n = live().length;
  const pending = txs.filter(t => t.dirty).length;
  $('#statsText').textContent = `มีทั้งหมด ${n.toLocaleString('th-TH')} รายการ` + (settings.url && pending ? ` · รอซิงก์ ${pending}` : '');
}
function exportCSV() {
  const rows = [['วันที่', 'ประเภท', 'หมวด', 'จำนวนเงิน', 'โน้ต']];
  live().sort((a, b) => a.date.localeCompare(b.date) || (a.createdAt || 0) - (b.createdAt || 0)).forEach(t => {
    rows.push([t.date, t.type === 'income' ? 'รายรับ' : 'รายจ่าย', catOf(t.category).name, t.amount, t.note || '']);
  });
  const csv = rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `cashbook-${todayStr()}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast('ดาวน์โหลดไฟล์แล้ว ✓');
}

/* =========================================================
   🔄 ซิงก์กับ Google Sheet
   ========================================================= */
let syncing = false, syncTimer = null, syncState = 'off';
const SYNC_TEXT = { off: 'ยังไม่เชื่อม', ok: 'ซิงก์แล้ว', pending: 'รอซิงก์', syncing: 'กำลังซิงก์…', offline: 'ออฟไลน์', error: 'ซิงก์ไม่ได้' };
function setSync(s) {
  syncState = s;
  $('#syncBtn').dataset.s = s;
  $('#syncText').textContent = SYNC_TEXT[s];
}
function scheduleSync(delay = 1500) {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => sync(), delay);
}
async function sync({ silent = true } = {}) {
  if (!settings.url) { setSync('off'); return false; }
  if (!navigator.onLine) { setSync('offline'); if (!silent) toast('ไม่มีอินเทอร์เน็ต เดี๋ยวซิงก์ให้เองเมื่อออนไลน์'); return false; }
  if (syncing) { scheduleSync(); return false; }
  syncing = true;
  setSync('syncing');
  const dirty = txs.filter(t => t.dirty);
  const sent = new Map(dirty.map(t => [t.id, t.updatedAt]));
  try {
    const res = await fetch(settings.url, {
      method: 'POST',
      body: JSON.stringify({ secret: settings.secret, items: dirty.map(({ dirty, ...rest }) => rest) }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'เซิร์ฟเวอร์ตอบกลับผิดพลาด');
    txs.forEach(t => { if (t.dirty && sent.get(t.id) === t.updatedAt) delete t.dirty; });
    merge(data.items || []);
    settings.lastSync = Date.now();
    saveSettings(); saveTx(); renderAll();
    setSync(txs.some(t => t.dirty) ? 'pending' : 'ok');
    if (txs.some(t => t.dirty)) scheduleSync();
    if (!silent) toast('ซิงก์เรียบร้อย ✓');
    return true;
  } catch (e) {
    console.error('sync error', e);
    setSync('error');
    if (!silent) toast('ซิงก์ไม่สำเร็จ: ' + (e.message === 'Failed to fetch' ? 'เชื่อมต่อไม่ได้ ตรวจลิงก์อีกครั้ง' : e.message));
    return false;
  } finally {
    syncing = false;
  }
}
/* รวมข้อมูลจาก Sheet เข้ากับในเครื่อง: อันไหนแก้ล่าสุดชนะ */
function merge(serverItems) {
  const map = new Map(txs.map(t => [t.id, t]));
  const seen = new Set();
  serverItems.forEach(s => {
    seen.add(s.id);
    const l = map.get(s.id);
    if (!l || s.updatedAt > l.updatedAt || (s.deleted && !l.deleted && s.updatedAt >= l.updatedAt)) {
      map.set(s.id, { ...s, amount: Number(s.amount) || 0 });
    }
  });
  // รายการที่ซิงก์ไปแล้วแต่ไม่อยู่ใน Sheet = ถูกลบใน Sheet → ลบในเครื่องด้วย
  for (const [id, t] of map) if (!t.dirty && !seen.has(id)) map.delete(id);
  txs = [...map.values()];
}

/* =========================================================
   แท็บ / ปุ่มย้อนกลับของ Android
   ========================================================= */
function switchTab(tab, push = true) {
  if (tab === state.tab) return;
  if (push) {
    if (tab === 'add' && history.state && history.state.tab) { history.back(); return; }
    if (state.tab === 'add') history.pushState({ tab }, '');
    else history.replaceState({ tab }, '');
  }
  state.tab = tab;
  $$('.view').forEach(v => v.classList.toggle('active', v.id === `view-${tab}`));
  $$('.tabbar button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  if (tab === 'settings') renderSettings();
  window.scrollTo(0, 0);
}
window.addEventListener('popstate', () => switchTab('add', false));

function renderAll() {
  $$('.month-label').forEach(h => { h.textContent = monthLabel(state.month); });
  renderSummary();
  renderList();
  if (state.tab === 'settings') renderSettings();
}

/* ---------- Toast ---------- */
let toastTimer;
function toast(msg, action) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(msg)}</span>`;
  if (action) {
    const b = document.createElement('button');
    b.textContent = action.label;
    b.onclick = () => { el.classList.remove('show'); action.fn(); };
    el.appendChild(b);
  }
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), action ? 4500 : 2200);
}

/* =========================================================
   ผูกปุ่มต่างๆ
   ========================================================= */
function bind() {
  $$('.type-toggle button').forEach(b => b.onclick = () => {
    if (form.type === b.dataset.type) return;
    form.type = b.dataset.type; form.cat = null; renderForm();
  });
  $('#catGrid').onclick = e => {
    const b = e.target.closest('.cat'); if (!b) return;
    form.cat = b.dataset.cat; vibrate(8);
    $$('.cat').forEach(x => x.classList.toggle('active', x === b));
    renderAmount();
  };
  $('#keypad').onclick = e => { const b = e.target.closest('.key'); if (b) pressKey(b.dataset.k); };
  $('#dateInput').onchange = e => { form.date = e.target.value || todayStr(); };
  $('#noteInput').oninput = e => { form.note = e.target.value; };
  $('#noteInput').onkeydown = e => { if (e.key === 'Enter') e.target.blur(); };
  $('#saveBtn').onclick = saveForm;
  $('#cancelEditBtn').onclick = () => { resetForm(); switchTab('list'); };
  $('#deleteBtn').onclick = () => {
    if (!confirm('ลบรายการนี้ใช่ไหม?')) return;
    const id = form.editingId; resetForm(); deleteTx(id); switchTab('list');
  };

  $$('.tabbar button').forEach(b => b.onclick = () => switchTab(b.dataset.tab));
  $$('.month-nav button').forEach(b => b.onclick = () => { state.month = shiftMonth(state.month, Number(b.dataset.step)); renderAll(); });
  $$('.mini-toggle button').forEach(b => b.onclick = () => { state.chartType = b.dataset.chart; renderSummary(); });
  $('#txList').onclick = e => { const b = e.target.closest('.tx'); if (b) startEdit(b.dataset.id); };

  $('#settingsBtn').onclick = () => switchTab('settings');
  $('#backBtn').onclick = () => switchTab('add');
  $('#syncBtn').onclick = () => settings.url ? sync({ silent: false }) : switchTab('settings');
  $('#syncNowBtn').onclick = () => sync({ silent: false }).then(renderSettings);
  $('#exportBtn').onclick = exportCSV;
  $('#saveSettingsBtn').onclick = async () => {
    const url = $('#urlInput').value.trim();
    if (url && !/^https:\/\/script\.google(usercontent)?\.com\/.+/.test(url)) return toast('ลิงก์ต้องขึ้นต้นด้วย https://script.google.com/');
    settings.url = url;
    settings.secret = $('#secretInput').value.trim();
    saveSettings();
    if (!url) { setSync('off'); renderSettings(); return toast('ยกเลิกการเชื่อมแล้ว'); }
    // ข้อมูลเดิมในเครื่องทั้งหมดต้องขึ้น Sheet ด้วย
    txs.forEach(t => { if (!settings.lastSync) t.dirty = true; });
    saveTx();
    await sync({ silent: false });
    renderSettings();
  };

  // คีย์บอร์ด (ใช้บนคอม)
  document.addEventListener('keydown', e => {
    if (state.tab !== 'add' || e.target.tagName === 'INPUT' || e.ctrlKey || e.metaKey || e.altKey) return;
    if (/^[0-9]$/.test(e.key)) pressKey(e.key);
    else if (e.key === '.' || e.key === ',') pressKey('.');
    else if (e.key === 'Backspace') pressKey('back');
    else if (e.key === 'Enter' && !$('#saveBtn').disabled) saveForm();
    else return;
    e.preventDefault();
  });

  // ซิงก์อัตโนมัติ
  window.addEventListener('online', () => sync());
  window.addEventListener('offline', () => settings.url && setSync('offline'));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - settings.lastSync > 30000) sync();
  });
  setInterval(() => { if (document.visibilityState === 'visible') sync(); }, 5 * 60 * 1000);
}

/* ---------- เริ่มต้น ---------- */
bind();
renderForm();
renderAll();
setSync(settings.url ? (txs.some(t => t.dirty) ? 'pending' : 'ok') : 'off');
sync();
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
