/**
 * =========================================================
 *  CashBook – ตัวเชื่อมระหว่างแอปกับ Google Sheet
 *  วิธีติดตั้ง: ดูไฟล์ SETUP.md
 * =========================================================
 */

// 🔑 เปลี่ยนรหัสนี้เป็นของคุณเอง (แล้วใส่รหัสเดียวกันในหน้า ⚙️ ตั้งค่า ของแอป)
const SECRET = 'เปลี่ยนรหัสตรงนี้';

const SHEET_NAME = 'รายการ';
const TRASH_NAME = '_ลบแล้ว';
const HEADERS = ['วันที่', 'ประเภท', 'หมวด', 'จำนวนเงิน', 'โน้ต', 'id', 'categoryId', 'createdAt', 'updatedAt'];

// ต้องตรงกับหมวดใน app.js
const CATS = {
  expense: {
    food: 'อาหาร', drink: 'เครื่องดื่ม', transport: 'เดินทาง', shopping: 'ช้อปปิ้ง', home: 'ที่พัก',
    bills: 'บิล/น้ำไฟ', phone: 'โทร/เน็ต', health: 'สุขภาพ', fun: 'บันเทิง', other_exp: 'อื่นๆ',
  },
  income: { salary: 'เงินเดือน', side: 'งานเสริม', gift: 'ได้รับ', other_inc: 'อื่นๆ' },
};
const TYPE_TH = { expense: 'รายจ่าย', income: 'รายรับ' };

/* ---------- เปิดลิงก์ใน browser เพื่อทดสอบ ---------- */
function doGet() {
  return json_({ ok: true, message: 'CashBook พร้อมใช้งาน ✅ เอาลิงก์นี้ไปวางในแอปได้เลย' });
}

/* ---------- แอปส่งข้อมูลมาที่นี่ ---------- */
function doPost(e) {
  let req;
  try { req = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: 'ข้อมูลไม่ถูกต้อง' }); }
  if (String(req.secret || '') !== SECRET) return json_({ ok: false, error: 'รหัสลับไม่ถูกต้อง' });

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return json_({ ok: false, error: 'ระบบไม่ว่าง ลองใหม่อีกครั้ง' });
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const main = getSheet_(ss, SHEET_NAME);
    const trash = getSheet_(ss, TRASH_NAME);
    if (Array.isArray(req.items) && req.items.length) upsert_(main, trash, req.items);
    return json_({ ok: true, items: readAll_(main, trash) });
  } catch (err) {
    return json_({ ok: false, error: String((err && err.message) || err) });
  } finally {
    lock.releaseLock();
  }
}

/* ---------- สร้างชีตให้อัตโนมัติถ้ายังไม่มี ---------- */
function getSheet_(ss, name) {
  let sh = ss.getSheetByName(name);
  if (sh) return sh;
  sh = ss.insertSheet(name);
  if (name === SHEET_NAME) {
    sh.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS])
      .setFontWeight('bold').setBackground('#EEF2FF');
    sh.setFrozenRows(1);
    sh.getRange('A:A').setNumberFormat('@');
    sh.getRange('D:D').setNumberFormat('#,##0.00');
    sh.setColumnWidth(1, 110); sh.setColumnWidth(3, 120); sh.setColumnWidth(5, 240);
    sh.hideColumns(6, 4);
    // dropdown ให้กรอกเองในชีตได้ง่าย
    const allNames = [...new Set([...Object.values(CATS.expense), ...Object.values(CATS.income)])];
    sh.getRange('B2:B').setDataValidation(SpreadsheetApp.newDataValidation()
      .requireValueInList(['รายจ่าย', 'รายรับ'], true).build());
    sh.getRange('C2:C').setDataValidation(SpreadsheetApp.newDataValidation()
      .requireValueInList(allNames, true).build());
    const def = ss.getSheetByName('Sheet1') || ss.getSheetByName('ชีต1');
    if (def && def.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(def);
  } else {
    sh.getRange(1, 1, 1, 2).setValues([['id', 'updatedAt']]).setFontWeight('bold');
    sh.hideSheet();
  }
  return sh;
}

/* ---------- บันทึก/แก้/ลบ ตามที่แอปส่งมา (อันที่แก้ล่าสุดชนะ) ---------- */
function upsert_(main, trash, items) {
  const last = main.getLastRow();
  const meta = last > 1 ? main.getRange(2, 6, last - 1, 4).getValues() : [];
  const rowOf = {}, upOf = {};
  meta.forEach((r, i) => { if (r[0]) { rowOf[String(r[0])] = i + 2; upOf[String(r[0])] = Number(r[3]) || 0; } });

  const tLast = trash.getLastRow();
  const tomb = {};
  (tLast > 1 ? trash.getRange(2, 1, tLast - 1, 2).getValues() : [])
    .forEach((r, i) => { tomb[String(r[0])] = { row: i + 2, up: Number(r[1]) || 0 }; });

  const toDelete = [], toAppend = [], tombAppend = [], done = {};
  items.forEach(it => {
    const id = String(it.id || '');
    if (!id || done[id]) return;
    done[id] = true;
    const up = Number(it.updatedAt) || 0;
    const row = rowOf[id];

    if (it.deleted) {
      if (row && up >= upOf[id]) toDelete.push(row);
      if (tomb[id]) { if (up > tomb[id].up) trash.getRange(tomb[id].row, 2).setValue(up); }
      else tombAppend.push([id, up]);
      return;
    }
    if (tomb[id] && tomb[id].up >= up) return; // ถูกลบไปแล้วหลังจากนั้น
    if (row) {
      if (up > upOf[id]) {
        main.getRange(row, 1).setNumberFormat('@');
        main.getRange(row, 1, 1, HEADERS.length).setValues([toRow_(it)]);
      }
    } else {
      toAppend.push(toRow_(it));
    }
  });

  toDelete.sort((a, b) => b - a).forEach(r => main.deleteRow(r));
  if (toAppend.length) {
    const start = main.getLastRow() + 1;
    main.getRange(start, 1, toAppend.length, 1).setNumberFormat('@');
    main.getRange(start, 1, toAppend.length, HEADERS.length).setValues(toAppend);
  }
  if (tombAppend.length) {
    trash.getRange(trash.getLastRow() + 1, 1, tombAppend.length, 2).setValues(tombAppend);
  }
}

function toRow_(it) {
  const type = it.type === 'income' ? 'income' : 'expense';
  return [
    String(it.date || ''), TYPE_TH[type], CATS[type][it.category] || String(it.category || ''),
    Number(it.amount) || 0, String(it.note || ''),
    String(it.id), String(it.category || ''), Number(it.createdAt) || 0, Number(it.updatedAt) || 0,
  ];
}

/* ---------- อ่านข้อมูลทั้งหมดส่งกลับให้แอป ---------- */
function readAll_(main, trash) {
  const out = [];
  const last = main.getLastRow();
  if (last > 1) {
    main.getRange(2, 1, last - 1, HEADERS.length).getValues().forEach(r => {
      if (!r[5]) return;
      out.push({
        id: String(r[5]), date: normDate_(r[0]), type: r[1] === 'รายรับ' ? 'income' : 'expense',
        category: String(r[6] || ''), amount: Number(r[3]) || 0, note: String(r[4] || ''),
        createdAt: Number(r[7]) || 0, updatedAt: Number(r[8]) || 0,
      });
    });
  }
  const tLast = trash.getLastRow();
  if (tLast > 1) {
    trash.getRange(2, 1, tLast - 1, 2).getValues().forEach(r => {
      if (r[0]) out.push({ id: String(r[0]), updatedAt: Number(r[1]) || 0, deleted: true });
    });
  }
  return out;
}

/* ---------- แก้หรือเพิ่มแถวเองในชีต → ระบบใส่ข้อมูลเบื้องหลังให้อัตโนมัติ ---------- */
function onEdit(e) {
  const sh = e.range.getSheet();
  if (sh.getName() !== SHEET_NAME || e.range.getColumn() > 5) return;
  const r0 = e.range.getRow(), n = e.range.getNumRows();
  const start = Math.max(2, r0), cnt = r0 + n - start;
  if (cnt < 1) return;
  const now = Date.now();
  const vals = sh.getRange(start, 1, cnt, HEADERS.length).getValues();
  vals.forEach(v => {
    if (!v[0] && !v[3]) return; // แถวว่าง
    if (!v[1]) v[1] = 'รายจ่าย';
    const type = v[1] === 'รายรับ' ? 'income' : 'expense';
    if (!v[5]) { v[5] = Utilities.getUuid(); v[7] = now; }
    const found = Object.keys(CATS[type]).find(k => CATS[type][k] === v[2]);
    v[6] = found || (type === 'income' ? 'other_inc' : 'other_exp');
    v[8] = now;
  });
  sh.getRange(start, 2, cnt, 1).setValues(vals.map(v => [v[1]]));
  sh.getRange(start, 6, cnt, 4).setValues(vals.map(v => v.slice(5, 9)));
}

/* ---------- ตัวช่วย ---------- */
function normDate_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return ymd_(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); // 23/12/2026 หรือ 23/12/2569
  if (m) return ymd_(+m[3], +m[2], +m[1]);
  return s;
}
function ymd_(y, mo, d) {
  if (y > 2400) y -= 543; // แปลง พ.ศ. → ค.ศ.
  return y + '-' + ('0' + mo).slice(-2) + '-' + ('0' + d).slice(-2);
}
function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
