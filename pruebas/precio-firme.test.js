// Pruebas del precio firme con servicios de Google simulados. Ejecutar: node --test pruebas/precio-firme.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path'), vm = require('vm');
const leer = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

// ---------- Google simulado ----------
class Rango {
  constructor(sh, f, c, nf = 1, nc = 1) { Object.assign(this, { sh, f, c, nf, nc }); }
  getValues() { return Array.from({ length: this.nf }, (_, i) => Array.from({ length: this.nc }, (_, j) => (this.sh.d[this.f - 1 + i] || [])[this.c - 1 + j] ?? '')); }
  getValue() { return this.getValues()[0][0]; }
  setValues(v) {
    assert.equal(v.length, this.nf); v.forEach((r) => assert.equal(r.length, this.nc));
    v.forEach((r, i) => r.forEach((x, j) => { const k = this.f - 1 + i; (this.sh.d[k] = this.sh.d[k] || [])[this.c - 1 + j] = x; })); return this;
  }
  setValue(v) { return this.setValues([[v]]); }
  getBackground() { return '#ffffff'; }
  createTextFinder(t) { return { matchEntireCell: () => ({ findNext: () => { const i = this.sh.d.findIndex((r) => r && r[0] === t); return i < 0 ? null : { getRow: () => i + 1 }; } }) }; }
}
for (const m of ['setFontWeight', 'setBackground', 'setFontColor', 'setNumberFormat', 'insertCheckboxes', 'setDataValidation']) Rango.prototype[m] = function () { return this; };
class Hoja {
  constructor(n) { this.n = n; this.d = []; }
  getRange(a, b, c, d) {
    if (typeof a === 'number') return new Rango(this, a, b, c, d);
    if (a === 'A:A') return new Rango(this, 1, 1);
    const m = a.match(/([A-Z])(\d+)(?::([A-Z])(\d+))?/), col = (x) => x.charCodeAt(0) - 64;
    return new Rango(this, +m[2], col(m[1]), m[3] ? m[4] - m[2] + 1 : 1, m[3] ? col(m[3]) - col(m[1]) + 1 : 1);
  }
  getLastColumn() { return Math.max(0, ...this.d.map((r) => (r || []).length)); }
  getLastRow() { return this.d.length; }
  getMaxColumns() { return 26; }
  getDataRange() { return new Rango(this, 1, 1, Math.max(1, this.d.length), Math.max(1, this.getLastColumn())); }
  appendRow(r) { this.d.push([...r]); }
  setName(n) { this.n = n; return this; }
  insertColumnsAfter(c, n) { this.d.forEach((r) => { while (r.length < c) r.push(''); r.splice(c, 0, ...Array(n).fill('')); }); }
}
for (const m of ['setFrozenRows', 'hideColumns', 'showColumns', 'setColumnWidth', 'hideSheet']) Hoja.prototype[m] = function () {};
class Libro {
  constructor(id) { this.id = id; this.h = [new Hoja('Hoja 1')]; }
  getId() { return this.id; } getUrl() { return 'url/' + this.id; } getSheets() { return this.h; }
  getSheetByName(n) { return this.h.find((x) => x.n === n) || null; }
  insertSheet(n) { const x = new Hoja(n); this.h.push(x); return x; }
}
function servidor() {
  const P = {}, cache = {}, libros = {}, carpetas = {}, correos = [];
  let seq = 0;
  const reloj = { ms: Date.UTC(2026, 11, 28, 18) };
  class Fecha extends Date { constructor(...a) { a.length ? super(...a) : super(reloj.ms); } static now() { return reloj.ms; } }
  const carpeta = () => {
    const id = 'c' + ++seq, fs_ = [];
    return (carpetas[id] = { getId: () => id, getUrl: () => 'https://drive/folders/' + id, createFolder: carpeta, archivos: fs_,
      createFile: (b, t) => { const f = typeof b === 'string' ? { nombre: b, n: t.length } : b; const x = { getName: () => f.nombre, getSize: () => f.n, getBlob: () => f, getUrl: () => 'u', texto: t }; fs_.push(x); return x; },
      getFiles: () => { let i = 0; return { hasNext: () => i < fs_.length, next: () => fs_[i++] }; } });
  };
  const val = new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => '' : val), apply: () => val });
  const pad = (n) => String(n).padStart(2, '0');
  const g = {
    console, Date: Fecha, Logger: { log() {} }, MimeType: {},
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => P[k] ?? null, setProperty: (k, v) => { P[k] = v; } }) },
    CacheService: { getScriptCache: () => ({ get: (k) => cache[k] ?? null, put: (k, v) => { cache[k] = v; }, remove: (k) => { delete cache[k]; } }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    SpreadsheetApp: { create: () => { const l = new Libro('l' + ++seq); return (libros[l.id] = l); }, openById: (id) => libros[id], newDataValidation: () => val, flush() {} },
    DriveApp: { createFolder: carpeta, getFolderById: (id) => carpetas[id], getFileById: () => ({ moveTo() {} }) },
    ScriptApp: { getProjectTriggers: () => [], newTrigger: () => val },
    Session: { getScriptTimeZone: () => 'UTC', getEffectiveUser: () => ({ getEmail: () => 'yo' }) },
    MailApp: { sendEmail: (m) => correos.push(m) },
    ContentService: { MimeType: {}, createTextOutput: (t) => ({ setMimeType: () => JSON.parse(t) }) },
    Utilities: {
      getUuid: () => 'uuid' + ++seq,
      formatDate: (d, _, f) => { const D = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`, h = [d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()].map(pad); return f === 'yyyyMMdd-HHmmss' ? D.replace(/-/g, '') + '-' + h.join('') : f === 'yyyy-MM-dd' ? D : D + ' ' + h[0] + ':' + h[1]; },
      parseDate: (s) => new Date(Date.UTC(+s.slice(0, 4), s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(9, 11), +s.slice(11, 13), +s.slice(13, 15))),
      base64Decode: (s) => Array.from(new Int8Array(Buffer.from(s, 'base64'))),   // Apps Script entrega bytes con signo
      newBlob: (b, _, nombre) => ({ nombre, n: b.length, getDataAsString: () => Buffer.from(Uint8Array.from(b)).toString('utf8') })
    }
  };
  const ctx = vm.createContext(g);
  vm.runInContext(leer('motor.js') + '\n;' + leer('apps-script/Codigo.gs'), ctx);
  ctx.configurar(); ctx.configurarTarifas();
  const s = {
    ctx, reloj, correos, carpetas, P,
    post: (o) => ctx.doPost({ postData: { contents: JSON.stringify(o) } }),
    tarifas: () => ctx.doGet({ parameter: { accion: 'tarifas' } }).tarifas,
    libroTarifas: () => libros[P.TARIFAS_HOJA_ID], registro: () => libros[P.HOJA_ID].getSheets()[0],
    publicar: () => { reloj.ms += 1000; const r = ctx.publicarTarifasSilencioso(); return Array.from(r.errores); },
    celda: (hoja, etq, v) => { s.libroTarifas().getSheetByName(hoja).d.find((r) => r[0] === etq)[1] = v; }
  };
  return s;
}
function conFirme() { const s = servidor(); s.ctx.configurarPrecioFirme(); assert.deepEqual(s.publicar(), []); return s; }

// ---------- Cliente simulado (lo que hace index.html) ----------
const M = vm.createContext({ TextDecoder });
vm.runInContext(leer('motor.js'), M);
function caja(a, b, c, omitir = 0, o = 0) {
  const v = [[0, 0, 0], [a, 0, 0], [a, b, 0], [0, b, 0], [0, 0, c], [a, 0, c], [a, b, c], [0, b, c]].map((p) => p.map((x) => x + o));
  const t = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]].slice(omitir);
  const buf = Buffer.alloc(84 + t.length * 50); buf.writeUInt32LE(t.length, 80);
  t.forEach((f, i) => f.forEach((k, j) => v[k].forEach((x, d) => buf.writeFloatLE(x, 84 + i * 50 + 12 + j * 12 + d * 4))));
  return buf;
}
function ascii(buf) {
  let s = 'solid x\n';
  for (let i = 0; i < buf.readUInt32LE(80); i++) { s += 'facet normal 0 0 0\nouter loop\n'; for (let j = 0; j < 3; j++) s += 'vertex ' + [0, 1, 2].map((d) => buf.readFloatLE(84 + i * 50 + 12 + j * 12 + d * 4)).join(' ') + '\n'; s += 'endloop\nendfacet\n'; }
  return Buffer.from(s + 'endsolid x');
}
const IDENT = [1, 0, 0, 0, 1, 0, 0, 0, 1];
function pieza(buf, extra = {}) {
  const tris = M.parseSTL(Uint8Array.from(buf).buffer), st = M.meshStats(tris);
  const R = extra.R || IDENT, o = M.statsOrientacion(tris, R, [0, 1, 2].map((i) => (st.min[i] + st.max[i]) / 2));
  return { buf, nombre: 'a.stl', tec: 'fdm', material: 'pla', color: 'negro', calidad: 'estandar', relleno: 20, acabado: 'estandar-retiro-de-soportes', unidad: 1, escala: 100, cant: 1, ...extra,
    geo: { volume: st.volume, area: st.area, abierta: st.abierta }, ori: { R, size: o.size, ovFdm: o.ovFdm, ovSla: o.ovSla, contacto: o.contacto } };
}
function cotizar(ps, cfg) {
  const t = M.calcularPedidoCon(ps, 'estandar', cfg), r2 = (v) => Math.round(v * 100) / 100;
  return { tarifas: cfg.version, piezas: t.piezas, subtotal: r2(t.subtotal), iva: r2(t.iva), total: r2(t.total), entregaId: 'estandar', entrega: 'x',
    lineas: ps.map(({ buf, nombre, ...param }) => ({ archivo: nombre, material: 'lo que diga la página', orientacion: 'sugerida', param })) };
}
const CLI = { nombre: 'Ana <b>', correo: 'a@b.mx', acepta: true };
function enviar(s, ps, { cot = cotizar(ps, s.tarifas()), cli = CLI, subir = ps, previo = {} } = {}) {
  const c = s.post({ accion: 'crear', ...previo, cliente: cli, cotizacion: cot }); assert.ok(c.ok, c.error);
  subir.forEach((p, i) => { const r = s.post({ accion: 'archivo', folio: c.folio, token: c.token, nombre: p.nombre, indice: i, b64: p.buf.toString('base64') }); assert.ok(r.ok, r.error); });
  const f = s.post({ accion: 'finalizar', folio: c.folio, token: c.token }); assert.ok(f.ok, f.error);
  return { ...f, crear: c };
}

// ---------- Pruebas ----------
test('sin la pestaña "Precio firme" todo sigue por confirmar', () => {
  const s = servidor(), r = enviar(s, [pieza(caja(40, 30, 20))]);
  assert.equal(r.dictamen.firme, false); assert.equal(r.dictamen.activo, false);
  assert.match(s.correos.at(-1).subject, /Recibimos/);
});
test('pedido rutinario: firme de principio a fin (STL binario y ASCII, rotado, lejos del origen)', () => {
  const s = conFirme();
  const ps = [pieza(caja(40, 30, 20)), pieza(ascii(caja(40, 30, 20)), { cant: 10 }), pieza(caja(40, 30, 20, 0, 1000), { R: [0, 0, 1, 0, 1, 0, -1, 0, 0] })];
  const r = enviar(s, ps);
  assert.deepEqual(r.dictamen.motivos, []); assert.equal(r.dictamen.firme, true); assert.equal(r.dictamen.vigencia, '2027-01-12');
  const [equipo, cliente] = s.correos;
  assert.match(equipo.subject, /^\[Precio firme\]/); assert.match(cliente.subject, /Precio confirmado/);
  assert.match(equipo.htmlBody, /PLA/); assert.doesNotMatch(equipo.htmlBody, /lo que diga la página/);
  const fila = s.registro().d[1]; assert.equal(fila[15], 'Firme'); assert.ok(fila[17] > 0 && fila[18] > 0);
});
test('un total alterado nunca es firme', () => {
  const s = conFirme(), ps = [pieza(caja(40, 30, 20))], cot = cotizar(ps, s.tarifas()); cot.total = 1;
  const r = enviar(s, ps, { cot });
  assert.equal(r.dictamen.firme, false); assert.match(s.correos[0].htmlBody, /recalculado con tarifas vigentes/);
});
test('geometría declarada distinta del archivo: pasa a revisión', () => {
  const s = conFirme(), r = enviar(s, [pieza(caja(20, 15, 10))], { subir: [{ nombre: 'a.stl', buf: caja(80, 60, 40) }] });
  assert.equal(r.crear.dictamen.firme, true); assert.equal(r.dictamen.firme, false); assert.match(r.dictamen.motivos[0], /no coincide/);
  assert.equal(s.registro().d[1][15], 'Por confirmar');
});
test('archivo faltante: pasa a revisión', () => {
  const r = enviar(conFirme(), [pieza(caja(40, 30, 20))], { subir: [] });
  assert.match(r.dictamen.motivos[0], /no recibimos/);
});
test('malla abierta: pasa a revisión', () => {
  const r = enviar(conFirme(), [pieza(caja(40, 30, 20, 1))]);
  assert.match(r.dictamen.motivos.join(), /sólido cerrado/);
});
test('STEP se acepta; un falso STEP no', () => {
  const p = pieza(caja(40, 30, 20), { nombre: 'a.step' });
  assert.equal(enviar(conFirme(), [p], { subir: [{ nombre: 'a.step', buf: Buffer.from('ISO-10303-21;\nHEADER;') }] }).dictamen.firme, true);
  assert.equal(enviar(conFirme(), [p], { subir: [{ nombre: 'a.step', buf: Buffer.from('hola') }] }).dictamen.firme, false);
});
test('requisitos especiales, falta de aceptación, límites, material y acabado', () => {
  const chica = () => pieza(caja(40, 30, 20)), m = (ps, cli) => enviar(conFirme(), ps, { cli }).dictamen.motivos.join();
  assert.match(m([chica()], { ...CLI, especial: true, acepta: false }), /especiales/);
  assert.match(m([chica()], { ...CLI, acepta: false }), /aceptación/);
  assert.match(m([{ ...chica(), cant: 51 }]), /muchas piezas/);
  assert.match(m([pieza(caja(290, 290, 290))]), /supera el monto/);
  assert.match(m([pieza(caja(5, 5, 100))]), /muy alta/);
  assert.match(m([pieza(caja(60, 60, 1))]), /paredes muy delgadas/);
  assert.match(m([pieza(caja(400, 30, 20))]), /no cabe/);
  assert.match(m([{ ...chica(), material: 'nylon-con-fibra-de-carbono-pa-cf' }]), /se confirma con el equipo/);
  assert.match(m([{ ...chica(), acabado: 'lijado-primer-para-pintar' }]), /manual/);
});
test('página antigua (sin parámetros) y parámetros maliciosos: por confirmar, sin fallar', () => {
  const s = conFirme(), ps = [pieza(caja(40, 30, 20))];
  const con = (f) => { const c = cotizar(ps, s.tarifas()); f(c.lineas[0]); return enviar(s, ps, { cot: c }).dictamen.firme; };
  assert.equal(con((l) => { delete l.param; }), false);
  assert.equal(con((l) => { l.param.tec = 'constructor'; }), false);
  assert.equal(con((l) => { l.param.ori.R = Array(9).fill(0); }), false);
  assert.equal(con((l) => { l.param.color = 'azul-inexistente'; }), false);
});
test('cambio de tarifas: respeta la página abierta 24 h y el PDF firme durante su vigencia', () => {
  const s = conFirme(), ps = [pieza(caja(90, 90, 60))], cot = () => cotizar(ps, vieja), vieja = s.tarifas();
  const pdf = s.post({ accion: 'registrar', cotizacion: cot() }); assert.equal(pdf.dictamen.firme, true);
  const pdf2 = s.post({ accion: 'registrar', cotizacion: cot() });
  s.libroTarifas().getSheetByName('Materiales').d[1][4] = 900; assert.deepEqual(s.publicar(), []);
  assert.notEqual(cotizar(ps, s.tarifas()).total, cot().total);
  assert.equal(enviar(s, ps, { cot: cot() }).dictamen.firme, true, 'menos de 24 h');
  s.reloj.ms += 5 * 864e5;
  assert.equal(enviar(s, ps, { cot: cot() }).dictamen.firme, false, 'sin PDF, tras 5 días');
  const r = enviar(s, ps, { cot: cot(), previo: { folio: pdf.folio, token: pdf.token } });
  assert.equal(r.dictamen.firme, true, 'con PDF vigente'); assert.equal(r.folio, pdf.folio);
  s.reloj.ms += 20 * 864e5;
  assert.equal(enviar(s, ps, { cot: cot(), previo: { folio: pdf2.folio, token: pdf2.token } }).dictamen.firme, false, 'PDF vencido');
});
test('hoja de reglas: valida nombres y rangos; "No" lo apaga', () => {
  const s = conFirme();
  s.celda('Precio firme', 'Acabados que siempre se revisan', 'Lijadoo'); assert.match(s.publicar().join(), /Lijadoo/);
  s.celda('Precio firme', 'Acabados que siempre se revisan', ''); s.celda('Precio firme', 'Horas máximas de una impresión', ''); assert.match(s.publicar().join(), /Horas máximas/);
  s.celda('Precio firme', 'Horas máximas de una impresión', 24); s.celda('Precio firme', 'Activo (Sí / No)', 'No'); assert.deepEqual(s.publicar(), []);
  assert.equal(enviar(s, [pieza(caja(40, 30, 20))]).dictamen.activo, false);
});
test('registro anterior: inserta columnas sin pisar las que añadió el equipo', () => {
  const s = conFirme(), sh = s.registro();
  sh.d = [[...sh.d[0].slice(0, 15), 'Responsable'], ['CTI-0000', ...Array(14).fill(''), 'Luis']];
  enviar(s, [pieza(caja(40, 30, 20))]);
  assert.equal(sh.d[0][15], 'Precio'); assert.equal(sh.d[0][21], 'Responsable'); assert.equal(sh.d[1][21], 'Luis'); assert.equal(sh.d[2][15], 'Firme');
});
test('un pedido grande cabe en la celda Detalle', () => {
  const s = conFirme(), ps = Array.from({ length: 45 }, () => pieza(caja(40, 30, 20), { nombre: 'x'.repeat(100) + '.stl' }));
  const r = enviar(s, ps, { subir: [] });
  assert.equal(r.dictamen.firme, false); assert.ok(s.registro().d[1][13].length < 50000);
});
test('las tecnologías de respaldo de index.html coinciden con las del servidor', () => {
  const m = leer('index.html').match(/const CONFIG = (\{[\s\S]*?\n\});/)[1];
  assert.deepEqual(vm.runInNewContext('JSON.stringify((' + m + ').tecnologias)'), JSON.stringify(servidor().tarifas().tecnologias));
});
