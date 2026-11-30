/**
 * Digital Timetable + Relief — Google Apps Script (Code.gs) — v25
 * v25 — Sesi Kekal: logMasuk/logMasukMaster guna SEMULA token yang masih sah
 * (dapatkanToken_) — log masuk di tab/peranti kedua tidak lagi membunuh sesi
 * pertama. Luput disegar ke kini+30 hari setiap log masuk (sliding expiry).
 * v22 — Fail format Google Sheet: tindakan restorePengguna (akaun dari tab
 * _PENGGUNA, hash/salt ditulis semula as-is, Master Admin sahaja).
 * v21 — Satu tab setiap sekolah (audit: semua tulis hanya ke tab kod sekolah);
 * tindakan baharu senaraiTab (Master Admin sahaja) untuk semak struktur Sheet.
 * v20 — Fail gabungan: tindakan seedPengguna (akaun dari tab _PENGGUNA,
 * Master Admin sahaja, kata laluan di-hash di sini).
 * v19 — URL Web App baharu ditanam di baris ke-5 index.html (WEB_APP_URL);
 * baiki mesej LOGIN_DIPERLUKAN (ada ':' di depan kerana slice salah).
 * v18 — Daftar/Log Masuk: semua pengguna mesti daftar (Nama, Emel, Kata Laluan,
 * Kod Sekolah) dan log masuk sebelum guna app; Master Admin hanya kata laluan
 * 202020. Akaun disimpan dalam tab _PENGGUNA (hash SHA-256 + salt, token 30 hari).
 * v16 — Kod contoh ABC1234 / CBA1234 kini disimpan sebagai tab sekolah dalam Google Sheet (bukan lagi terbina dalam app).
 * didaftar atau ditulis ke Google Sheet (doPost menolaknya). Contoh itu
 * hanya wujud dalam app; mana-mana guru boleh buka tanpa pendaftaran.
 * SATU Google Sheet untuk BANYAK sekolah. Setiap sekolah disimpan dalam SATU
 * tab yang dinamakan mengikut KOD SEKOLAH (cth "SKM1234"). Hanya pengguna yang
 * menggunakan kod sekolah yang sama boleh membaca/menulis data sekolah itu.
 *
 * REKA BENTUK (kenapa begini):
 * - doGet(kod) baca HANYA tab sekolah itu — bukan seluruh Sheet. Muat turun
 *   kecil (10-30 KB), pantas, dan guru sekolah lain TIDAK nampak data sekolah ini.
 * - Satu tab = satu sekolah: [Bahagian, JSON]. Bahagian = nama tab asal
 *   (Subjects, Classes, ..., "Bahasa Melayu.", Relief_Freeze, Relief_Rekod,
 *   Relief_Status, _APP_STATE#1...). JSON melebihi 40,000 aksara dipecah
 *   automatik kepada Bahagian#1, #2, ... (had sel Google Sheet 50,000 aksara).
 * - Tab _SEKOLAH (pendaftaran): Kod | Nama | Jenis | PIN | Tarikh Daftar | Guru | Kelas.
 * - Tulis perlukan kunci: kata laluan ADMIN_KEY (pemilik Sheet) ATAU PIN sekolah
 *   (ditetapkan semasa daftar). Baca hanya perlukan kod sekolah yang berdaftar.
 *
 * HAD JUJUR: Google hadkan 200 tab setiap Sheet, jadi SATU Sheet muat maksimum
 * ~198 sekolah. Apabila menghampiri 150 sekolah, pecah ikut negeri: satu Sheet
 * setiap negeri, app pilih URL ikut huruf pertama kod sekolah (J=Johor, K=Kedah...).
 * Kod app sudah menyokong pemetaan itu (tetapan sheetUrlsByState).
 *
 * v13 — Berbanding v11/v12:
 * - beginReplace / replaceTab / clear LAMA yang memadam SEMUA tab DIBUANG.
 *   Semua tulis kini berskop kod sekolah sahaja — sekolah lain tidak terjejas.
 * - Aksi baharu: register, savePart, saveRelief, saveState (berskop kod), migrate.
 * - Aksi lama 'replace' tidak lagi disokong (app v13 tidak memanggilnya).
 *
 * CARA PASANG:
 * 1. Buka Google Sheet > Sambungan (Extensions) > Apps Script.
 * 2. Padam kod sedia ada, tampal SEMUA kod ini, klik Simpan.
 * 3. Klik Deploy > New deployment > jenis "Web app".
 *      Execute as : Me (saya)
 *      Who has access : Anyone (Sesiapa sahaja)
 * 4. Klik Deploy, benarkan akses (Authorize), salin "Web app URL" (berakhir /exec).
 * 5. Dalam app > Google Sheet, tampal URL /exec itu.
 * 6. MIGRASI (sekali sahaja, jika Sheet ini sudah ada data v11/v12): dalam app,
 *    daftar sekolah dengan kod baharu, kemudian tekan "Migrasi data lama (v11/v12)".
 *    Tab lama TIDAK dipadam — ia disalin ke dalam tab sekolah.
 * Selepas ubah kod: Deploy > Manage deployments > Edit > Version: New version > Deploy.
 */

var SPREADSHEET_ID = '12JX7U3KjfqRIr3HryEejK6xWqg2k8_ZH6YNTjDFQ45s';
// Kata laluan pemilik Sheet (Naim). Guru sekolah guna PIN sekolah masing-masing.
var ADMIN_KEY = '101010';
// v16 — Kod contoh disimpan dalam Sheet (di-seed admin dengan fail contoh).
// Daftar dilarang; tulis hanya dengan kata laluan admin (seed/kemas kini).
var DEMO_KODS = { ABC1234: 1, CBA1234: 1 };
// v18 — Akaun pengguna. MASTER_PASSWORD = kata laluan log masuk Master Admin
// (202020). Akaun master juga disimpan (hash) dalam tab _PENGGUNA.
var USERS_TAB = '_PENGGUNA';
var USERS_HEADER = ['Nama', 'Emel', 'Hash', 'Salt', 'Kod Sekolah', 'Peranan', 'Tarikh Daftar', 'Token', 'Token Luput'];
var MASTER_PASSWORD = '202020';
var TOKEN_HARI = 30;
var MAX_COLS = 60;
var PART_MAX_CHARS = 40000;
var REGISTRY_TAB = '_SEKOLAH';
var REGISTRY_HEADER = ['Kod', 'Nama', 'Jenis', 'PIN', 'Tarikh Daftar', 'Guru', 'Kelas'];
// Bahagian yang diurus oleh app (bukan fail Excel) — kekal bila Excel baharu dimuat naik.
var APP_MANAGED_PARTS = ['Relief_Status'];

function normKod_(kod) {
  return String(kod || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}
/** Nama/jenis kod contoh dari bahagian Sekolah dalam tab (tanpa baris daftar). */
function demoSchoolFromParts_(parts, kod) {
  var nama = kod === 'CBA1234' ? 'SMK LEDANG' : 'SK LEDANG';
  var jenis = kod === 'CBA1234' ? 'Menengah' : 'Rendah';
  var sek = parts['Sekolah'];
  if (Array.isArray(sek)) sek.forEach(function (r) {
    if (!r) return;
    if (String(r[0]) === 'Nama Sekolah' && r[1]) nama = String(r[1]);
    if (String(r[0]) === 'Jenis' && r[1]) jenis = String(r[1]);
  });
  return { kod: kod, nama: nama, jenis: jenis, pin: '' };
}
function validKod_(kod) {
  return /^[A-Z0-9]{3,10}$/.test(normKod_(kod));
}
function registrySheet_(ss) {
  var sh = ss.getSheetByName(REGISTRY_TAB);
  if (!sh) {
    sh = ss.insertSheet(REGISTRY_TAB);
    sh.getRange(1, 1, 1, REGISTRY_HEADER.length).setValues([REGISTRY_HEADER]);
    sh.getRange(1, 1, 1, REGISTRY_HEADER.length).setFontWeight('bold');
  }
  return sh;
}
function registryRows_(ss) {
  var sh = registrySheet_(ss);
  var last = sh.getLastRow();
  if (last < 2) return [];
  var vals = sh.getRange(2, 1, last - 1, REGISTRY_HEADER.length).getDisplayValues();
  return vals.filter(function (r) { return String(r[0] || '').trim(); }).map(function (r) {
    return { kod: normKod_(r[0]), nama: String(r[1] || ''), jenis: String(r[2] || ''),
             pin: String(r[3] || ''), daftar: String(r[4] || ''),
             guru: String(r[5] || ''), kelas: String(r[6] || '') };
  });
}
function findSchool_(ss, kod) {
  var rows = registryRows_(ss);
  for (var i = 0; i < rows.length; i++) if (rows[i].kod === kod) return rows[i];
  return null;
}
/** v18 — Akaun pengguna dalam tab _PENGGUNA. Kata laluan disimpan sebagai
 *  hash SHA-256 + salt (bukan teks jelas). Sesi = token rawak, luput 30 hari. */
function sha256Hex_(s) {
  var b = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(s));
  var hex = '';
  for (var i = 0; i < b.length; i++) { var h = (b[i] & 0xFF).toString(16); hex += h.length === 1 ? '0' + h : h; }
  return hex;
}
function buatSalt_() { return Utilities.getUuid().replace(/-/g, '').slice(0, 16); }
function usersSheet_(ss) {
  var sh = ss.getSheetByName(USERS_TAB);
  if (!sh) {
    sh = ss.insertSheet(USERS_TAB);
    sh.getRange(1, 1, 1, USERS_HEADER.length).setValues([USERS_HEADER]);
    sh.getRange(1, 1, 1, USERS_HEADER.length).setFontWeight('bold');
  }
  return sh;
}
function usersRows_(ss) {
  var sh = usersSheet_(ss);
  var last = sh.getLastRow();
  if (last < 2) return [];
  var vals = sh.getRange(2, 1, last - 1, USERS_HEADER.length).getDisplayValues();
  var out = [];
  vals.forEach(function (r, i) {
    if (!String(r[1] || '').trim()) return;
    out.push({ row: i + 2, nama: String(r[0] || ''), emel: String(r[1] || '').toLowerCase(), hash: String(r[2] || ''), salt: String(r[3] || ''), kod: normKod_(r[4]), peranan: String(r[5] || 'guru'), daftar: String(r[6] || ''), token: String(r[7] || ''), luput: String(r[8] || '') });
  });
  return out;
}
function tulisPengguna_(ss, u) {
  var sh = usersSheet_(ss);
  sh.getRange(u.row, 1, 1, USERS_HEADER.length).setValues([[u.nama, u.emel, u.hash, u.salt, u.kod, u.peranan, u.daftar, u.token || '', u.luput || '']]);
}
function cariPengguna_(ss, emel) {
  var e = String(emel || '').toLowerCase().trim();
  var rows = usersRows_(ss);
  for (var i = 0; i < rows.length; i++) if (rows[i].emel === e) return rows[i];
  return null;
}
/** Pastikan akaun Master Admin wujud dalam Sheet (hash kata laluan 202020).
 *  Jika MASTER_PASSWORD ditukar dalam kod, hash dalam Sheet dikemas kini. */
function pastikanMaster_(ss) {
  var m = cariPengguna_(ss, 'master@admin');
  if (!m) {
    var sh = usersSheet_(ss);
    var salt = buatSalt_();
    sh.appendRow(['Master Admin', 'master@admin', sha256Hex_(salt + ':' + MASTER_PASSWORD), salt, '', 'master', new Date().toISOString().slice(0, 10), '', '']);
    return cariPengguna_(ss, 'master@admin');
  }
  if (sha256Hex_(m.salt + ':' + MASTER_PASSWORD) !== m.hash) {
    m.salt = buatSalt_(); m.hash = sha256Hex_(m.salt + ':' + MASTER_PASSWORD);
    tulisPengguna_(ss, m);
  }
  return m;
}
function buatToken_(ss, u) {
  u.token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 16);
  u.luput = new Date(Date.now() + TOKEN_HARI * 24 * 3600 * 1000).toISOString();
  tulisPengguna_(ss, u);
  return { token: u.token, luput: u.luput };
}
// v25 — Sesi Kekal: token masih sah? (wujud DAN luput masih di masa depan).
function tokenMasihSah_(u) {
  return !!(u && u.token && u.luput && new Date(u.luput).getTime() > Date.now());
}
// v25 — Sesi Kekal: log masuk semula (tab/peranti kedua) guna SEMULA token
// yang masih sah — sesi pertama tidak lagi terbunuh serta-merta. Luput
// disegar ke kini+30 hari (sliding expiry) supaya pengguna aktif tidak
// tamat mengejut; satu tulis sahaja. Jika token tiada/tamat, jana baharu.
function dapatkanToken_(ss, u) {
  if (tokenMasihSah_(u)) {
    u.luput = new Date(Date.now() + TOKEN_HARI * 24 * 3600 * 1000).toISOString();
    tulisPengguna_(ss, u);
    return { token: u.token, luput: u.luput };
  }
  return buatToken_(ss, u);
}
function semakToken_(ss, emel, token) {
  if (!emel || !token) return null;
  var u = cariPengguna_(ss, emel);
  if (!u || !u.token || u.token !== String(token)) return null;
  if (!u.luput || new Date(u.luput).getTime() < Date.now()) return null;
  return u;
}
function sesiOut_(u, t) { return { ok: true, nama: u.nama, emel: u.emel, kod: u.kod, peranan: u.peranan, token: t.token, luput: t.luput }; }
function daftarPengguna_(ss, body) {
  pastikanMaster_(ss);
  var nama = String(body.nama || '').trim();
  var emel = String(body.emel || '').toLowerCase().trim();
  var pass = String(body.password || '');
  var kod = normKod_(body.kod);
  if (!nama) throw new Error('Nama diperlukan.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emel)) throw new Error('Emel tidak sah.');
  if (pass.length < 6) throw new Error('Kata laluan sekurang-kurangnya 6 aksara.');
  if (!validKod_(kod)) throw new Error('Kod sekolah tidak sah (cth SKM1234).');
  var school = findSchool_(ss, kod);
  var pinBaru = '';
  if (!school && !DEMO_KODS[kod]) {
    // v24 — Daftar auto: kod belum wujud didaftarkan automatik (tanpa Master Admin).
    // Nama sekolah = kod (pemegang tempat — nama sebenar diisi di Maklumat Asas).
    // PIN dijana rawak 4 digit dan dipulangkan supaya app simpan automatik di peranti;
    // guru pertama boleh kongsi PIN itu dengan guru lain di sekolah yang sama.
    pinBaru = String(1000 + Math.floor(Math.random() * 9000));
    var sh = registrySheet_(ss);
    sh.appendRow([kod, kod, '', pinBaru, new Date().toISOString().slice(0, 10), '', '']);
    schoolSheet_(ss, kod, true);
    school = findSchool_(ss, kod);
  }
  if (cariPengguna_(ss, emel)) throw new Error('Emel sudah didaftar — sila log masuk.');
  var salt = buatSalt_();
  var sh = usersSheet_(ss);
  sh.appendRow([nama, emel, sha256Hex_(salt + ':' + pass), salt, kod, 'guru', new Date().toISOString().slice(0, 10), '', '']);
  var u = cariPengguna_(ss, emel);
  var out = sesiOut_(u, buatToken_(ss, u));
  if (pinBaru) out.pinSekolah = pinBaru;
  return out;
}
function logMasuk_(ss, body) {
  var emel = String(body.emel || '').toLowerCase().trim();
  var pass = String(body.password || '');
  var kod = normKod_(body.kod);
  var u = cariPengguna_(ss, emel);
  if (!u) throw new Error('Emel tidak dijumpai — sila daftar dahulu.');
  if (sha256Hex_(u.salt + ':' + pass) !== u.hash) throw new Error('Kata laluan salah.');
  if (u.peranan !== 'master' && normKod_(u.kod) !== kod) throw new Error('Kod sekolah tidak sepadan dengan akaun ini.');
  return sesiOut_(u, dapatkanToken_(ss, u));
}
function logMasukMaster_(ss, body) {
  var m = pastikanMaster_(ss);
  var pass = String(body.password || '');
  if (sha256Hex_(m.salt + ':' + pass) !== m.hash) throw new Error('Kata laluan Master Admin salah.');
  return sesiOut_(m, dapatkanToken_(ss, m));
}
function schoolSheet_(ss, kod, create) {
  var sh = ss.getSheetByName(kod);
  if (!sh && create) {
    sh = ss.insertSheet(kod);
    sh.getRange(1, 1, 1, 2).setValues([['Bahagian', 'Data (JSON)']]);
    sh.getRange(1, 1, 1, 2).setFontWeight('bold');
  }
  return sh;
}
/** Baca semua bahagian dalam tab sekolah: {Bahagian: rows}. Pecahan #n dicantum semula. */
function readParts_(ss, kod) {
  var sh = schoolSheet_(ss, kod, false);
  var parts = {};
  if (!sh) return parts;
  var last = sh.getLastRow();
  if (last < 2) return parts;
  var vals = sh.getRange(2, 1, last - 1, 2).getDisplayValues();
  var chunks = {};
  vals.forEach(function (r) {
    var name = String(r[0] || ''), json = String(r[1] || '');
    if (!name) return;
    var m = name.match(/^(.*)#(\d+)$/);
    if (m) {
      var base = m[1];
      chunks[base] = chunks[base] || {};
      chunks[base][parseInt(m[2], 10)] = json;
      return;
    }
    try { parts[name] = JSON.parse(json); } catch (e) { parts[name] = null; }
  });
  Object.keys(chunks).forEach(function (base) {
    var joined = Object.keys(chunks[base]).sort(function (a, b) { return a - b; })
      .map(function (k) { return chunks[base][k]; }).join('');
    try { parts[base] = JSON.parse(joined); } catch (e) { parts[base] = null; }
  });
  return parts;
}
/** Tulis semula tab sekolah dengan hanya baris yang dikekalkan (keep = fungsi uji nama bahagian). */
function rewriteSchoolTab_(ss, kod, keepFn, extraRows) {
  var sh = schoolSheet_(ss, kod, true);
  var last = sh.getLastRow();
  var keep = [];
  if (last >= 2) {
    var vals = sh.getRange(2, 1, last - 1, 2).getDisplayValues();
    vals.forEach(function (r) {
      var n = String(r[0] || '');
      if (keepFn(n)) keep.push([n, String(r[1] || '')]);
    });
  }
  (extraRows || []).forEach(function (r) { keep.push(r); });
  sh.clear();
  sh.getRange(1, 1, 1, 2).setValues([['Bahagian', 'Data (JSON)']]);
  sh.getRange(1, 1, 1, 2).setFontWeight('bold');
  if (keep.length) {
    var rg = sh.getRange(2, 1, keep.length, 2);
    rg.setNumberFormat('@');
    rg.setValues(keep);
  }
  return keep.length;
}
/** Tulis satu bahagian (pecah automatik jika JSON > 40,000 aksara). */
function writePart_(ss, kod, bahagian, rows) {
  var json = JSON.stringify(rows == null ? [] : rows);
  var pieces = [];
  for (var i = 0; i < json.length; i += PART_MAX_CHARS) pieces.push(json.slice(i, i + PART_MAX_CHARS));
  if (!pieces.length) pieces = ['[]'];
  var extra = pieces.map(function (p, i) {
    return [pieces.length === 1 ? bahagian : bahagian + '#' + (i + 1), p];
  });
  rewriteSchoolTab_(ss, kod, function (n) {
    return !(n === bahagian || n.indexOf(bahagian + '#') === 0);
  }, extra);
  return pieces.length;
}
function partsToTabs_(parts) {
  var tabs = {};
  Object.keys(parts).forEach(function (k) {
    if (/^_APP_STATE/.test(k)) return; // keadaan penuh app — bukan tab Excel
    tabs[k] = parts[k]; // termasuk 'JADUAL APP' (jadual boleh dibaca manusia)
  });
  return tabs;
}
function readAppState_(parts) {
  if (parts['_APP_STATE'] == null) return null;
  var v = parts['_APP_STATE'];
  if (typeof v === 'string') { try { return JSON.parse(v); } catch (e) { return null; } }
  return v;
}

function doGet(e) {
  var out;
  try {
    var kod = normKod_(e && e.parameter && e.parameter.kod);
    if (!validKod_(kod)) throw new Error('Kod sekolah diperlukan (cth ABC1234).');
    var ss = SpreadsheetApp.openById(SPREADSHEET_ID);
    // v18 — semua bacaan perlukan sesi log masuk yang sah.
    var user = semakToken_(ss, e.parameter && e.parameter.emel, e.parameter && e.parameter.token);
    if (!user) throw new Error('LOGIN_DIPERLUKAN: Sila daftar dan log masuk dahulu.');
    var school = findSchool_(ss, kod);
    if (!school && DEMO_KODS[kod]) {
      // v16 — Kod contoh tidak didaftar (tiada PIN). Baca terus tab sekolah
      // jika sudah di-seed oleh admin; nama/jenis dari bahagian Sekolah.
      var parts0 = readParts_(ss, kod);
      if (!Object.keys(parts0).length) {
        out = { ok: false, code: 'DEMO_TIADA', error: 'Jadual contoh ' + kod + ' belum dimuat naik ke Google Sheet ini. Muat naik fail contoh (' + kod + ') dari paparan Google Sheet dengan kata laluan admin.' };
      } else {
        school = demoSchoolFromParts_(parts0, kod);
      }
    }
    // v18 — guru hanya boleh baca sekolah sendiri (kod contoh boleh dibaca semua pengguna log masuk).
    if (school && user.peranan !== 'master' && normKod_(user.kod) !== kod && !DEMO_KODS[kod]) throw new Error('Kod sekolah tidak sepadan dengan akaun anda (' + (user.kod || '—') + ').');
    if (!school) {
      // v16 — DEMO_TIADA sudah ditetapkan di atas; jangan timpa dengan
      // NOT_REGISTERED (app membezakan mesej "belum di-seed" dari "belum daftar").
      if (!out) out = { ok: false, code: 'NOT_REGISTERED', error: 'Kod sekolah ' + kod + ' belum berdaftar dalam Google Sheet ini. Daftar dahulu (perlukan kata laluan admin).' };
    } else {
      var parts = readParts_(ss, kod);
      var state = readAppState_(parts);
      var mahuFail = !!(e && e.parameter && e.parameter.fail);
      // Jimat data: app biasa guna state penuh sahaja (tabs tidak dihantar);
      // muat turun fail Excel (fail=1) pula perlukan tabs, bukan state.
      out = { ok: true, kod: kod, nama: school.nama, jenis: school.jenis,
              name: ss.getName(),
              tabs: (mahuFail || !state) ? partsToTabs_(parts) : {},
              hasState: !!state, state: mahuFail ? null : state,
              updated: new Date().toISOString() };
    }
  } catch (err) {
    var m = String(err && err.message || err);
    if (m.indexOf('LOGIN_DIPERLUKAN:') === 0) out = { ok: false, code: 'LOGIN_DIPERLUKAN', error: m.slice(17).trim() };
    else out = { ok: false, error: m };
  }
  var json = JSON.stringify(out);
  var cb = e && e.parameter && e.parameter.callback;
  if (cb && /^[A-Za-z_$][\w$]*$/.test(cb)) {
    return ContentService.createTextOutput(cb + '(' + json + ');').setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(json).setMimeType(ContentService.MimeType.JSON);
}

/** Bersihkan baris: buang sel kosong di hujung, buang baris kosong, had 60 kolum, samakan lebar. */
function cleanRows_(rows) {
  var w = 0, cleaned = [];
  (rows || []).forEach(function (r) {
    var a = (r || []).map(function (c) { return String(c == null ? '' : c); });
    while (a.length && !a[a.length - 1].trim()) a.pop();
    if (!a.length) return;
    if (a.length > w) w = a.length;
    cleaned.push(a);
  });
  if (w > MAX_COLS) w = MAX_COLS;
  if (!cleaned.length) return [];
  return cleaned.map(function (a) { while (a.length < w) a.push(''); return a.slice(0, w); });
}

function doPost(e) {
  var out;
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var action = String(body.action || '');
    // v18 — Daftar / log masuk: tanpa token (tindakan ini yang MENCIPTA sesi).
    if (action === 'daftarPengguna' || action === 'logMasuk' || action === 'logMasukMaster') {
      var ssAuth = SpreadsheetApp.openById(SPREADSHEET_ID);
      var lockA = LockService.getScriptLock(); lockA.waitLock(30000);
      try {
        if (action === 'daftarPengguna') out = daftarPengguna_(ssAuth, body);
        else if (action === 'logMasuk') out = logMasuk_(ssAuth, body);
        else out = logMasukMaster_(ssAuth, body);
      } finally { lockA.releaseLock(); }
      return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
    }
    var kod = normKod_(body.kod);
    if (!validKod_(kod)) throw new Error('Kod sekolah tidak sah (cth ABC1234).');
    // v16 — Kod contoh kini dalam Sheet. Tulis ke kod contoh hanya dengan kata
    // laluan admin (seed / kemas kini contoh); guru biasa tanpa kata laluan
    // admin tetap ditolak. (Kata laluan admin = perlindungan yang sama seperti
    // tulis ke mana-mana sekolah lain dalam app ini.)
    var keyAwal = String(body.key || '');
    if (DEMO_KODS[kod] && keyAwal !== ADMIN_KEY) throw new Error('Kod contoh ' + kod + ' hanya boleh ditulis dengan kata laluan admin (seed contoh).');
    var ss = SpreadsheetApp.openById(SPREADSHEET_ID);
    // v18 — semua tulis perlukan sesi log masuk yang sah; guru hanya ke sekolah sendiri.
    var user = semakToken_(ss, body.emel, body.token);
    if (!user) throw new Error('LOGIN_DIPERLUKAN: Sila daftar dan log masuk dahulu.');
    if (user.peranan !== 'master' && normKod_(user.kod) !== kod) throw new Error('Kod sekolah tidak sepadan dengan akaun anda (' + (user.kod || '—') + ').');
    // v18 — tulis ke kod contoh hanya Master Admin (selain kata laluan admin).
    if (DEMO_KODS[kod] && user.peranan !== 'master') throw new Error('Kod contoh hanya boleh ditulis oleh Master Admin.');
    var school = findSchool_(ss, kod);
    var key = String(body.key || '');
    var isAdmin = key === ADMIN_KEY;
    var isSchoolPin = !!school && !!school.pin && key === school.pin;
    // Daftar sekolah baharu hanya Master Admin (log masuk master) + kata laluan admin.
    if (body.action === 'register') {
      if (user.peranan !== 'master') throw new Error('Daftar sekolah baharu hanya untuk Master Admin.');
      if (!isAdmin) throw new Error('Pendaftaran sekolah baharu perlukan kata laluan admin.');
      if (DEMO_KODS[kod]) throw new Error('Kod contoh ' + kod + ' tidak boleh didaftar — ia jadual contoh dalam Google Sheet, bukan sekolah berdaftar.');
      if (school) throw new Error('Kod sekolah ' + kod + ' sudah berdaftar.');
      var nama = String(body.nama || '').trim();
      var jenis = String(body.jenis || '').trim();
      var pin = String(body.pin || '').trim();
      if (!nama) throw new Error('Nama sekolah diperlukan.');
      if (!/^\d{4,8}$/.test(pin)) throw new Error('PIN sekolah mesti 4-8 digit.');
      var sh = registrySheet_(ss);
      sh.appendRow([kod, nama, jenis, pin, new Date().toISOString().slice(0, 10), '', '']);
      schoolSheet_(ss, kod, true);
      out = { ok: true, kod: kod, nama: nama };
      return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
    }
    if (!school && !(DEMO_KODS[kod] && isAdmin)) throw new Error('Kod sekolah ' + kod + ' belum berdaftar. Daftar dahulu.');
    if (!isAdmin && !isSchoolPin) throw new Error('Kata laluan admin atau PIN sekolah salah.');
    var lock = LockService.getScriptLock(); lock.waitLock(30000);
    try {
      if (body.action === 'beginReplace') {
        // Kosongkan tab sekolah ini SAHAJA; bahagian urusan app (Relief_Status) dikekalkan.
        rewriteSchoolTab_(ss, kod, function (n) {
          return APP_MANAGED_PARTS.some(function (k) { return n === k || n.indexOf(k + '#') === 0; });
        }, []);
        out = { ok: true };
      } else if (body.action === 'savePart') {
        if (!body.bahagian) throw new Error('Nama bahagian tiada.');
        var n = writePart_(ss, kod, String(body.bahagian).slice(0, 60), cleanRows_(body.rows || []));
        out = { ok: true, bahagian: body.bahagian, parts: n };
      } else if (body.action === 'finishReplace') {
        var parts = readParts_(ss, kod);
        out = { ok: true, bahagian: Object.keys(parts).length };
      } else if (body.action === 'saveRelief') {
        if (body.freeze) writePart_(ss, kod, 'Relief_Freeze', cleanRows_(body.freeze));
        if (body.rekod) writePart_(ss, kod, 'Relief_Rekod', cleanRows_(body.rekod));
        if (body.status) writePart_(ss, kod, 'Relief_Status', cleanRows_(body.status));
        out = { ok: true };
      } else if (body.action === 'saveState') {
        // Padam bahagian _APP_STATE lama, tulis semula (chunks dicantum dahulu).
        rewriteSchoolTab_(ss, kod, function (n) { return !/^_APP_STATE/.test(n); }, []);
        var joined = (body.chunks || []).join('');
        writePart_(ss, kod, '_APP_STATE', joined);
        if (body.readable) writePart_(ss, kod, 'JADUAL APP', body.readable);
        out = { ok: true, saved: body.at };
      } else if (body.action === 'clear') {
        rewriteSchoolTab_(ss, kod, function () { return false; }, []);
        out = { ok: true, kod: kod };
      } else if (body.action === 'migrate') {
        // Sekali sahaja: salin semua tab mentah gaya v11/v12 ke dalam tab sekolah ini.
        if (DEMO_KODS[kod]) throw new Error('Migrasi tidak boleh digunakan pada kod contoh — seed dengan fail contoh.');
        if (user.peranan !== 'master') throw new Error('Migrasi hanya untuk Master Admin.');
        if (!isAdmin) throw new Error('Migrasi perlukan kata laluan admin.');
        var names = [];
        ss.getSheets().forEach(function (sh) {
          var nm = sh.getName();
          if (nm === REGISTRY_TAB || nm === kod) return;
          if (findSchool_(ss, normKod_(nm))) return; // tab sekolah lain
          var lastRow = sh.getLastRow(), lastCol = sh.getLastColumn();
          var rows = [];
          if (lastRow >= 1 && lastCol >= 1) {
            rows = cleanRows_(sh.getRange(1, 1, lastRow, Math.min(lastCol, MAX_COLS)).getDisplayValues());
          }
          writePart_(ss, kod, nm, rows);
          names.push(nm);
        });
        out = { ok: true, bahagian: names };
      } else if (body.action === 'seedPengguna') {
        // v20 — Seed akaun pengguna daripada fail gabungan (tab _PENGGUNA).
        // Master Admin sahaja + kata laluan admin. Kata laluan ditaip sebagai
        // teks jelas dalam Excel; di-hash (SHA-256 + salt) di sini sahaja.
        if (user.peranan !== 'master') throw new Error('Seed akaun hanya untuk Master Admin.');
        if (!isAdmin) throw new Error('Seed akaun perlukan kata laluan admin.');
        var rows = body.rows || [];
        var tambah = 0, kemas = 0;
        rows.forEach(function (r) {
          var nama = String(r[0] || '').trim();
          var emel = String(r[1] || '').toLowerCase().trim();
          var pass = String(r[2] || '');
          var kodA = normKod_(r[3]);
          var peranan = String(r[4] || 'guru').trim().toLowerCase();
          // Emel master 'master@admin' tiada titik domain — benarkan khas.
        var emelOk = emel === 'master@admin' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emel);
        if (!nama || !emelOk) return; // baris tidak sah — langkau
          if (pass.length < 6) return; // kata laluan mesti >= 6 aksara
          if (peranan !== 'master' && peranan !== 'guru') peranan = 'guru';
          if (peranan !== 'master' && !findSchool_(ss, kodA) && !DEMO_KODS[kodA]) return; // kod akaun guru mesti sekolah berdaftar atau kod contoh
          var ada = cariPengguna_(ss, emel);
          var salt = buatSalt_();
          var hash = sha256Hex_(salt + ':' + pass);
          if (ada) {
            ada.nama = nama; ada.hash = hash; ada.salt = salt; ada.kod = kodA; ada.peranan = peranan;
            tulisPengguna_(ss, ada); kemas++;
          } else {
            usersSheet_(ss).appendRow([nama, emel, hash, salt, kodA, peranan, new Date().toISOString().slice(0, 10), '', '']);
            tambah++;
          }
        });
        out = { ok: true, tambah: tambah, kemasKini: kemas };
      } else if (body.action === 'senaraiTab') {
        // v21 — Senarai SEMUA tab dalam Sheet (Master Admin sahaja) untuk sahkan
        // setiap sekolah hanya SATU tab (dinamakan kod sekolah). Semua data
        // sekolah (subjek, jadual, Relief, keadaan app) ialah BARIS dalam tab
        // itu — bukan tab berasingan. 'lain' = tab bukan sekolah (cth tab lama
        // v11/v12) yang boleh dipadam manual selepas data disahkan.
        if (user.peranan !== 'master') throw new Error('Senarai tab hanya untuk Master Admin.');
        var semua = ss.getSheets().map(function (sh) {
          var nm = sh.getName();
          var jenis = nm === REGISTRY_TAB ? 'daftar' : nm === USERS_TAB ? 'pengguna' : (findSchool_(ss, nm) || DEMO_KODS[nm]) ? 'sekolah' : 'lain';
          return { nama: nm, baris: sh.getLastRow(), jenis: jenis };
        });
        out = { ok: true, tab: semua };
      } else if (body.action === 'restorePengguna') {
        // v22 — Pulihkan akaun dari fail format Google Sheet (tab _PENGGUNA).
        // Hash/salt ditulis semula AS-IS (bukan di-hash semula) — kata laluan
        // asal kekal berfungsi. Token lama TIDAK dipulihkan (log masuk baharu
        // akan jana token baharu). Master Admin sahaja + kata laluan admin.
        if (user.peranan !== 'master') throw new Error('Pulihkan akaun hanya untuk Master Admin.');
        if (!isAdmin) throw new Error('Pulihkan akaun perlukan kata laluan admin.');
        var rows = body.rows || [];
        var tambah = 0, kemas = 0;
        rows.forEach(function (r) {
          var nama = String(r[0] || '').trim();
          var emel = String(r[1] || '').toLowerCase().trim();
          var hash = String(r[2] || '').trim();
          var salt = String(r[3] || '').trim();
          var kodA = normKod_(r[4]);
          var peranan = String(r[5] || 'guru').trim().toLowerCase();
          var emelOk = emel === 'master@admin' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emel);
          if (!nama || !emelOk) return; // baris tidak sah — langkau
          if (!/^[0-9a-f]{64}$/.test(hash) || !salt) return; // hash mesti SHA-256 hex
          if (peranan !== 'master' && peranan !== 'guru') peranan = 'guru';
          if (peranan !== 'master' && !findSchool_(ss, kodA) && !DEMO_KODS[kodA]) return;
          var ada = cariPengguna_(ss, emel);
          if (ada) {
            ada.nama = nama; ada.hash = hash; ada.salt = salt; ada.kod = kodA; ada.peranan = peranan;
            tulisPengguna_(ss, ada); kemas++;
          } else {
            usersSheet_(ss).appendRow([nama, emel, hash, salt, kodA, peranan, String(r[6] || new Date().toISOString().slice(0, 10)), '', '']);
            tambah++;
          }
        });
        out = { ok: true, tambah: tambah, kemasKini: kemas };
      } else throw new Error('Arahan tidak dikenali: ' + body.action);
    } finally { lock.releaseLock(); }
  } catch (err) {
    var m = String(err && err.message || err);
    if (m.indexOf('LOGIN_DIPERLUKAN:') === 0) out = { ok: false, code: 'LOGIN_DIPERLUKAN', error: m.slice(17).trim() };
    else out = { ok: false, error: m };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

/** Jalankan sekali dari editor untuk uji & beri kebenaran. Lihat hasil di Execution log. */
function testRead() {
  var ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  Logger.log('Sekolah berdaftar: ' + registryRows_(ss).map(function (s) { return s.kod + ' (' + s.nama + ')'; }).join(', '));
  ss.getSheets().forEach(function (sh) { Logger.log(sh.getName() + ': ' + sh.getLastRow() + ' baris'); });
}
