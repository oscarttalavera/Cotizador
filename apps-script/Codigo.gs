/**
 * Tritic · Cotizador 3D — servidor de solicitudes
 * Google Apps Script (aplicación web)
 *
 * Qué hace:
 *  - Asigna folios consecutivos CTI-0001, CTI-0002…
 *  - Guarda cada solicitud en una carpeta de Google Drive con los modelos del cliente
 *  - Registra cada cotización en una hoja de cálculo
 *  - Avisa al equipo por correo (con los modelos adjuntos si son ligeros) y confirma al cliente
 *
 *  - Recalcula cada cotización, compara los archivos STL con lo cotizado y decide si el precio es firme
 *
 * Requiere un segundo archivo en el proyecto, "Motor", con el contenido de motor.js.
 * Instalación: ver GUIA-INSTALACION.md
 */

// ======================= CONFIGURACIÓN =======================
const CFG = {
  EMAIL_EQUIPO: 'oscar.talavera@tritic3d.com,contacto@tritic3d.com',        // a quién llegan las solicitudes (varios: separados por coma)
  NOMBRE_REMITENTE: 'Tritic · Cotizador 3D',
  PREFIJO: 'CTI-',
  DIGITOS: 4,                                  // CTI-0001
  FOLIO_INICIAL: 1,                            // primer número que se asignará
  CONFIRMAR_AL_CLIENTE: true,                  // enviar acuse al cliente
  ADJUNTAR_HASTA_MB: 20,                       // si los modelos pesan menos, se adjuntan al correo del equipo
  MAX_ARCHIVO_MB: 30,                          // límite por archivo (debe coincidir con la página)
  WHATSAPP_EQUIPO: '526145516027',                         // opcional, p. ej. '526141234567': se incluye como enlace en el correo al cliente

  // Opcional: aviso automático por WhatsApp al equipo mediante WhatsApp Cloud API (Meta).
  // Requiere cuenta de WhatsApp Business verificada y una plantilla aprobada con 3 variables: {{1}} folio, {{2}} cliente, {{3}} total.
  WHATSAPP_API: { activo: false, token: '', phoneNumberId: '', destino: '', plantilla: 'nueva_solicitud', idioma: 'es_MX' }
};

// Máquinas y calidades. La página las recibe junto con las tarifas, así que este es el único lugar donde se editan
// (las de index.html son solo respaldo por si el servidor no responde).
const TECNOLOGIAS = {
  fdm: {
    nombre: 'Filamento', corto: 'FDM',
    volumen: [300, 300, 300],           // área útil de impresión (mm)
    impresoras: 4,                      // máquinas disponibles
    paredes: 1.2,                       // espesor de perímetros (mm)
    anguloSoporte: 45,
    calidades: [
      { id: 'borrador', nombre: 'Borrador', capa: 0.28, flujo: 13 },   // flujo efectivo mm³/s
      { id: 'estandar', nombre: 'Estándar', capa: 0.20, flujo: 9 },
      { id: 'fino', nombre: 'Fino', capa: 0.12, flujo: 5 }
    ],
    segundosPorCapa: 3, calentamiento: 300
  },
  sla: {
    nombre: 'Resina', corto: 'SLA',
    volumen: [145, 145, 175],
    impresoras: 1,
    anguloSoporte: 30,
    calidades: [
      { id: 'borrador', nombre: 'Borrador', capa: 0.10 },
      { id: 'estandar', nombre: 'Estándar', capa: 0.05 },
      { id: 'fino', nombre: 'Fino', capa: 0.025 }
    ],
    segundosPorCapa: 9, preparacion: 600, ocupacionPlaca: 0.6
  }
};
// =============================================================

const COLS = ['Folio', 'Fecha', 'Estado', 'Nombre', 'Empresa', 'Correo', 'Teléfono', 'Piezas', 'Subtotal', 'Total', 'Entrega', 'Carpeta', 'Notas', 'Detalle', 'Token',
  'Precio', 'Motivos de revisión', 'Horas est.', 'Gramos est.', 'Horas reales', 'Gramos reales'];
const COLS_V2 = 15;   // columnas originales; las siguientes se insertan solas en hojas ya existentes
const C = Object.fromEntries(COLS.map((c, i) => [c, i + 1]));

/** Ejecútala una vez desde el editor: crea la carpeta y la hoja de registro. */
function configurar() {
  const props = PropertiesService.getScriptProperties();
  let carpeta;
  const idC = props.getProperty('CARPETA_ID');
  if (idC) carpeta = DriveApp.getFolderById(idC);
  else { carpeta = DriveApp.createFolder('Cotizaciones CTI · Cotizador 3D'); props.setProperty('CARPETA_ID', carpeta.getId()); }
  let ss;
  const idH = props.getProperty('HOJA_ID');
  if (idH) ss = SpreadsheetApp.openById(idH);
  else {
    ss = SpreadsheetApp.create('Registro de cotizaciones CTI');
    DriveApp.getFileById(ss.getId()).moveTo(carpeta);
    props.setProperty('HOJA_ID', ss.getId());
    const sh = ss.getSheets()[0];
    sh.setName('Cotizaciones');
    sh.getRange(1, 1, 1, COLS.length).setValues([COLS]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.hideColumns(C.Token);
    sh.setColumnWidth(C.Detalle, 320);
  }
  if (!props.getProperty('CONTADOR')) props.setProperty('CONTADOR', String(CFG.FOLIO_INICIAL - 1));
  Logger.log('Carpeta: ' + carpeta.getUrl());
  Logger.log('Hoja: ' + ss.getUrl());
  Logger.log('Siguiente folio: ' + formatoFolio(Number(props.getProperty('CONTADOR')) + 1));
}

function doGet(e) {
  const accion = e && e.parameter && e.parameter.accion;
  if (accion === 'tarifas') {
    try { return salida({ ok: true, tarifas: conTecnologias(tarifasPublicadas()) }); }
    catch (err) { return salida({ ok: false, error: String(err && err.message ? err.message : err) }); }
  }
  return salida({ ok: true, servicio: 'Cotizador Tritic', version: 3 });
}

function doPost(e) {
  let r;
  try {
    const d = JSON.parse(e.postData.contents);
    switch (d.accion) {
      case 'registrar': r = registrar(d.cotizacion, 'PDF descargado'); break;
      case 'crear': r = crear(d); break;
      case 'archivo': r = archivo(d); break;
      case 'finalizar': r = finalizar(d); break;
      default: throw new Error('Acción no válida.');
    }
  } catch (err) {
    r = { ok: false, error: String(err && err.message ? err.message : err) };
  }
  return salida(r);
}

// ---------- Acciones ----------
function registrar(cot, estado, dictamen) {
  validarCotizacion(cot);
  if (!dictamen) dictamen = dictaminar(cot, null, null);
  const folio = siguienteFolio();
  const token = Utilities.getUuid();
  const fila = new Array(COLS.length).fill('');
  fila[C.Folio - 1] = folio;
  fila[C.Fecha - 1] = new Date();
  fila[C.Estado - 1] = estado;
  llenarCotizacion(fila, cot);
  fila[C.Token - 1] = token;
  hoja().appendRow(fila);
  return { ok: true, folio, token, dictamen: publico(dictamen) };
}

function crear(d) {
  const cli = d.cliente || {};
  if (!cli.nombre || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cli.correo || '')) throw new Error('Faltan nombre o correo válido.');
  validarCotizacion(d.cotizacion);
  let folio = d.folio, token = d.token, fila = null;
  // Reutiliza el folio si el cliente ya descargó esta misma cotización en PDF
  if (folio && token) {
    fila = buscar(folio);
    if (!fila || valor(fila, 'Token') !== token || valor(fila, 'Estado') !== 'PDF descargado') fila = null;
  }
  const dictamen = dictaminar(d.cotizacion, cli, fila ? leerDetalle(fila) : null);
  if (!fila) { const r = registrar(d.cotizacion, 'Recibiendo archivos', dictamen); folio = r.folio; token = r.token; fila = buscar(folio); }
  const sh = hoja();
  const carpeta = raiz().createFolder(folio + ' · ' + limpio(cli.nombre).slice(0, 60));
  const f = new Array(COLS.length);
  sh.getRange(fila, 1, 1, COLS.length).getValues()[0].forEach((v, i) => (f[i] = v));
  f[C.Estado - 1] = 'Recibiendo archivos';
  f[C.Nombre - 1] = limpio(cli.nombre); f[C.Empresa - 1] = limpio(cli.empresa); f[C.Correo - 1] = limpio(cli.correo);
  f[C['Teléfono'] - 1] = limpio(cli.tel); f[C.Notas - 1] = limpio(cli.notas).slice(0, 2000);
  f[C.Carpeta - 1] = carpeta.getUrl();
  llenarCotizacion(f, d.cotizacion);
  sh.getRange(fila, 1, 1, COLS.length).setValues([f]);
  carpeta.createFile(folio + ' - resumen.txt', textoResumen(folio, f, d.cotizacion), MimeType.PLAIN_TEXT);
  return { ok: true, folio, token, dictamen: publico(dictamen) };
}

function archivo(d) {
  const fila = autorizar(d);
  const nombre = limpio(d.nombre).replace(/[\\/:*?"<>|]/g, '_').slice(0, 150) || 'modelo';
  if (!/\.(stl|stp|step)$/i.test(nombre)) throw new Error('Tipo de archivo no permitido.');
  const bytes = Utilities.base64Decode(String(d.b64 || ''));
  if (!bytes.length) throw new Error('Archivo vacío.');
  if (bytes.length > CFG.MAX_ARCHIVO_MB * 1048576) throw new Error('El archivo supera ' + CFG.MAX_ARCHIVO_MB + ' MB.');
  const carpeta = carpetaDe(fila);
  const f = carpeta.createFile(Utilities.newBlob(bytes, 'application/octet-stream', nombre));
  anotarVerificacion(fila, d.indice, bytes, nombre);
  return { ok: true, url: f.getUrl() };
}

function finalizar(d) {
  const fila = autorizar(d);
  const sh = hoja();
  const f = sh.getRange(fila, 1, 1, COLS.length).getValues()[0];
  const get = (k) => f[C[k] - 1];
  const folio = get('Folio');
  const cot = JSON.parse(get('Detalle') || '{}');
  const dic = dictamenFinal(cot);
  cot.dictamen = dic;
  const carpeta = carpetaDe(fila);
  const modelos = [];
  const it = carpeta.getFiles();
  while (it.hasNext()) { const x = it.next(); if (/\.(stl|stp|step)$/i.test(x.getName())) modelos.push(x); }
  const pesoTotal = modelos.reduce((a, x) => a + x.getSize(), 0);
  const adjuntos = pesoTotal <= CFG.ADJUNTAR_HASTA_MB * 1048576 ? modelos.map((x) => x.getBlob()) : [];
  const omitidos = (d.omitidos || []).map(limpio);

  const tabla = tablaHtml(cot.lineas || []);
  const mxn = (v) => v == null ? '—' : '$' + Number(v).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const htmlEquipo =
    '<div style="font-family:Arial,sans-serif;color:#0E1B24;font-size:14px;line-height:1.5">' +
    '<h2 style="color:#00476A;margin:0 0 8px">Nueva solicitud ' + folio + '</h2>' +
    avisoEquipo(dic, cot) +
    '<p><b>' + esc(get('Nombre')) + '</b>' + (get('Empresa') ? ' · ' + esc(get('Empresa')) : '') + '<br>' +
    esc(get('Correo')) + (get('Teléfono') ? ' · ' + esc(get('Teléfono')) : '') + '</p>' +
    tabla +
    '<p>Entrega: ' + esc(cot.entrega || '') + '<br>Subtotal: ' + mxn(cot.subtotal) + ' · IVA: ' + mxn(cot.iva) + ' · <b>Total: ' + mxn(cot.total) + '</b></p>' +
    (get('Notas') ? '<p><b>Notas del cliente:</b><br>' + esc(get('Notas')).replace(/\n/g, '<br>') + '</p>' : '') +
    '<p><a href="' + carpeta.getUrl() + '">Abrir carpeta con los modelos en Drive</a>' +
    (adjuntos.length ? ' (también van adjuntos)' : ' (pesan demasiado para adjuntarlos)') + '</p>' +
    (omitidos.length ? '<p style="color:#A15300"><b>No se subieron por tamaño:</b> ' + esc(omitidos.join(', ')) + '. Hay que pedírselos al cliente.</p>' : '') +
    '</div>';
  MailApp.sendEmail({
    to: CFG.EMAIL_EQUIPO, subject: (dic.firme ? '[Precio firme] ' : '[Revisar] ') + 'Solicitud ' + folio + ' · ' + get('Nombre') + ' · ' + mxn(cot.total),
    htmlBody: htmlEquipo, body: textoResumen(folio, f, cot), replyTo: get('Correo'), name: CFG.NOMBRE_REMITENTE, attachments: adjuntos
  });

  if (CFG.CONFIRMAR_AL_CLIENTE) {
    const wa = CFG.WHATSAPP_EQUIPO ? '<p>¿Dudas? Escríbenos por <a href="https://wa.me/' + CFG.WHATSAPP_EQUIPO + '?text=' + encodeURIComponent('Hola, tengo una duda sobre la solicitud ' + folio) + '">WhatsApp</a> o responde a este correo.</p>' : '<p>¿Dudas? Responde a este correo.</p>';
    const saludo = '<p>Hola ' + esc(String(get('Nombre')).split(' ')[0]) + ', gracias por cotizar con Tritic. ';
    const cuerpo = dic.firme
      ? saludo + 'Tu precio quedó confirmado: es definitivo hasta el ' + esc(dic.vigencia) + ' para los archivos y parámetros de esta cotización. Te contactaremos para coordinar el pago e iniciar la producción.</p>' +
        tabla + '<p>Total con IVA: <b>' + mxn(cot.total) + '</b> · Entrega ' + esc(cot.entrega || '') + ' a partir de la confirmación del pedido</p>' +
        '<p style="color:#5A6973;font-size:12px">Si cambias el archivo, la cantidad o los parámetros, se genera una cotización nueva.</p>'
      : saludo + 'Revisaremos tus modelos y te confirmaremos precio y fecha de entrega.</p>' + listaHtml('Qué vamos a revisar', dic.motivos) +
        tabla + '<p>Total estimado con IVA: <b>' + mxn(cot.total) + '</b> · Entrega ' + esc(cot.entrega || '') + '</p>' +
        '<p style="color:#5A6973;font-size:12px">Cotización generada automáticamente; el precio final se confirma tras la revisión técnica del archivo.</p>';
    MailApp.sendEmail({
      to: get('Correo'), subject: (dic.firme ? 'Precio confirmado · solicitud ' : 'Recibimos tu solicitud ') + folio, name: CFG.NOMBRE_REMITENTE, replyTo: CFG.EMAIL_EQUIPO.split(',')[0].trim(),
      htmlBody: '<div style="font-family:Arial,sans-serif;color:#0E1B24;font-size:14px;line-height:1.5">' +
        '<h2 style="color:#00476A;margin:0 0 8px">' + (dic.firme ? 'Precio confirmado · ' : 'Recibimos tu solicitud ') + folio + '</h2>' + cuerpo + wa + '</div>'
    });
  }

  sh.getRange(fila, C.Detalle).setValue(aDetalle(cot));
  sh.getRange(fila, C.Precio, 1, 2).setValues([columnasDictamen(dic)]);
  sh.getRange(fila, C.Estado).setValue('Nueva solicitud');
  if (CFG.WHATSAPP_API.activo) { try { avisarWhatsApp(folio, get('Nombre'), mxn(cot.total)); } catch (err) { console.error(err); } }
  return { ok: true, folio, dictamen: publico(dic) };
}

// ---------- Precio firme ----------
/* La página propone; el servidor decide. Un precio es firme solo si:
   1. El total recalculado aquí coincide con el que vio el cliente.
   2. El pedido cumple los límites de la pestaña "Precio firme".
   3. El cliente aceptó y no marcó requisitos especiales.
   4. Llegaron todos los archivos y los STL miden lo que se cotizó (se revisa en finalizar). */
function dictaminar(cot, cliente, previa) {
  const d = { firme: false, activo: false, motivos: [], interno: [], vigencia: '' };
  cot.dictamen = d;
  let vigente;
  try { vigente = conTecnologias(tarifasPublicadas()); } catch (e) { return d; }
  if (!vigente.precioFirme || !vigente.precioFirme.activo) return d;
  d.activo = true;

  let cfg = vigente, ped = null;
  try {
    ped = recalcular(cot, vigente);
    if (!coincide(ped, cot)) {
      const anterior = tarifasAceptables(cot.tarifas, previa);
      const ped2 = anterior ? recalcular(cot, anterior) : null;
      if (ped2 && coincide(ped2, cot)) { ped = ped2; cfg = anterior; }
      else { d.interno.push('Total mostrado al cliente: ' + cot.total + '; recalculado con tarifas vigentes: ' + ped.total.toFixed(2) + '.'); ped = null; }
    }
  } catch (e) { d.interno.push('No se pudo recalcular: ' + (e && e.message ? e.message : e)); ped = null; }
  if (!ped) { d.motivos.push('No pudimos validar el precio con las tarifas vigentes.'); return d; }

  normalizar(cot, ped, cfg);
  d.motivos = evaluarPrecioFirme(ped, Object.assign({}, cfg, { precioFirme: vigente.precioFirme })).motivos;
  if (cliente) {
    if (cliente.especial) d.motivos.push('Pediste tolerancias, resistencia u otros requisitos especiales.');
    if (!cliente.acepta && !d.motivos.length) d.motivos.push('Falta tu aceptación del precio firme.');
  }
  d.firme = !d.motivos.length;
  const vence = new Date(); vence.setDate(vence.getDate() + cfg.vigenciaDias);
  d.vigencia = Utilities.formatDate(vence, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  d.horas = Math.round(ped.horas * 10) / 10;
  d.gramos = Math.round(ped.lineas.reduce((a, l) => a + (l.r.cotizable ? l.r.gramos * l.p.cant : 0), 0) * 10) / 10;
  return d;
}
function publico(d) { return { activo: d.activo, firme: d.firme, motivos: d.motivos, vigencia: d.vigencia }; }
function coincide(ped, cot) { return Math.abs(ped.total - Number(cot.total)) <= 0.05; }
function conTecnologias(t) { return Object.assign({}, t, { tecnologias: TECNOLOGIAS }); }

/** Tarifas anteriores que aún se respetan: las de un PDF firme vigente, o las reemplazadas hace menos de 24 h (página abierta durante el cambio). */
function tarifasAceptables(version, previa) {
  if (!/^\d{8}-\d{6}$/.test(String(version || ''))) return null;
  const hist = ssTarifas().getSheetByName('Historial');
  if (!hist || hist.getLastColumn() < 4) return null;
  const v = hist.getDataRange().getValues();
  const i = v.findIndex((r) => String(r[0]) === version);
  if (i < 1 || !v[i][3]) return null;
  const tz = Session.getScriptTimeZone();
  const hoy = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  const pdf = previa && previa.tarifas === version && previa.dictamen;
  const porPdf = pdf && pdf.firme && pdf.vigencia >= hoy;
  const reemplazo = v[i + 1] && Utilities.parseDate(String(v[i + 1][0]), tz, 'yyyyMMdd-HHmmss');
  const reciente = reemplazo && Date.now() - reemplazo.getTime() < 864e5;
  return porPdf || reciente ? conTecnologias(JSON.parse(v[i][3])) : null;
}

/** Recalcula el pedido a partir de los parámetros; no confía en ningún importe de la página. */
function recalcular(cot, cfg) {
  const n = (x, min, max) => typeof x === 'number' && isFinite(x) && x >= min && x <= max;
  const exige = (ok, msg) => { if (!ok) throw new Error(msg); };
  exige(cfg.entregas.some((e) => e.id === cot.entregaId), 'entrega desconocida.');
  const partes = cot.lineas.map((l) => {
    const p = l.param;
    exige(p && p.geo && p.ori, 'faltan los parámetros de ' + l.archivo + ' (página sin actualizar).');
    const mat = cfg.materiales.find((m) => m.id === p.material), tec = Object.prototype.hasOwnProperty.call(cfg.tecnologias, p.tec) && cfg.tecnologias[p.tec];
    exige(tec && mat && mat.tec === p.tec && mat.colores.indexOf(p.color) >= 0, 'material o color no disponible.');
    exige(tec.calidades.some((c) => c.id === p.calidad) && cfg.acabados.some((a) => a.id === p.acabado), 'calidad o acabado no disponible.');
    exige(n(p.cant, 1, 10000) && Math.floor(p.cant) === p.cant && n(p.relleno, 10, 100) && n(p.escala, 1, 1000) && [1, 10, 25.4].indexOf(p.unidad) >= 0, 'parámetros fuera de rango.');
    const g = p.geo, o = p.ori;
    exige(n(g.volume, 1e-9, 1e12) && n(g.area, 1e-9, 1e12) && Array.isArray(o.size) && o.size.length === 3 && o.size.every((x) => n(x, 1e-6, 1e6)) && n(o.ovFdm, 0, 1e15) && n(o.ovSla, 0, 1e15) && n(o.contacto, 0, 1e12), 'geometría inválida.');
    // Límites físicos: el volumen cabe en su caja y la superficie no es menor que la de una esfera equivalente
    exige(g.volume <= o.size[0] * o.size[1] * o.size[2] * 1.01 && Math.pow(g.area, 3) >= 36 * Math.PI * g.volume * g.volume * 0.98, 'geometría imposible.');
    exige(esRotacion(o.R), 'orientación inválida.');
    return Object.assign({}, p, { nombre: limpio(l.archivo).slice(0, 150) });
  });
  return calcularPedidoCon(partes, cot.entregaId, cfg);
}
function esRotacion(R) {
  if (!Array.isArray(R) || R.length !== 9 || !R.every((x) => typeof x === 'number' && isFinite(x))) return false;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    const d = R[i * 3] * R[j * 3] + R[i * 3 + 1] * R[j * 3 + 1] + R[i * 3 + 2] * R[j * 3 + 2];
    if (Math.abs(d - (i === j ? 1 : 0)) > 1e-3) return false;
  }
  return true;
}

/** Sustituye textos e importes de la página por los calculados aquí, para que correo y registro digan lo que realmente se cobró. */
function normalizar(cot, ped, cfg) {
  const r2 = (v) => Math.round(v * 100) / 100;
  cot.tarifas = cfg.version;
  cot.piezas = ped.piezas; cot.subtotal = r2(ped.subtotal); cot.iva = r2(ped.iva); cot.total = r2(ped.total);
  cot.entrega = ped.entrega.nombre + ' (' + ped.plazo.texto + ')';
  ped.lineas.forEach(({ p, r }, i) => {
    Object.assign(cot.lineas[i], {
      archivo: p.nombre, tecnologia: r.tec.corto, material: r.mat.nombre, color: cfg.colores[p.color].nombre,
      calidad: r.cal.nombre + ' ' + r.cal.capa + ' mm', relleno: p.tec === 'fdm' ? p.relleno + ' %' : '—',
      acabado: cfg.acabados.find((a) => a.id === p.acabado).nombre.split(' —')[0],
      medidas: r.size.map((v) => v.toFixed(1)).join(' × ') + ' mm', peso_g: Math.round(r.gramos * 10) / 10,
      cantidad: p.cant, unitario: r.cotizable ? r2(r.unitario) : null, importe: r.cotizable ? r2(r.importe) : null
    });
    delete cot.lineas[i].verif;
  });
}

/** Mide el archivo recibido y anota el resultado en la línea: 'ok', 'step' (no medible aquí), 'difiere' o 'error'. */
function anotarVerificacion(fila, indice, bytes, nombre) {
  const cot = leerDetalle(fila);
  if (!cot || !cot.dictamen || !cot.dictamen.firme) return;
  const l = cot.lineas[indice];
  if (!l || l.verif === 'difiere') return;
  l.verif = verificarModelo(bytes, nombre, l.param);
  hoja().getRange(fila, C.Detalle).setValue(aDetalle(cot));
}
function verificarModelo(bytes, nombre, p) {
  try {
    const u8 = new Uint8Array(bytes);
    const texto = (u) => Utilities.newBlob(Array.from(new Int8Array(u.buffer, u.byteOffset, u.length))).getDataAsString();
    if (!/\.stl$/i.test(nombre)) return /ISO-10303-21/.test(texto(u8.slice(0, 512))) ? 'step' : 'difiere';
    const tris = parseSTL(u8.buffer, texto);
    const st = meshStats(tris);
    const o = statsOrientacion(tris, p.ori.R, [0, 1, 2].map((i) => (st.min[i] + st.max[i]) / 2));
    const igual = (a, b) => Math.abs(a - b) <= 0.001 * Math.max(Math.abs(a), Math.abs(b)) + 0.001;
    return !st.abierta && igual(st.volume, p.geo.volume) && igual(st.area, p.geo.area) && o.size.every((v, i) => igual(v, p.ori.size[i])) &&
      igual(o.ovFdm, p.ori.ovFdm) && igual(o.ovSla, p.ori.ovSla) ? 'ok' : 'difiere';
  } catch (e) { console.error(e); return 'error'; }
}

/** Última palabra al terminar el envío: un precio firme se conserva solo si todos los archivos llegaron y coinciden. */
function dictamenFinal(cot) {
  const d = cot.dictamen || { firme: false, motivos: [] };
  if (!d.firme) return d;
  (cot.lineas || []).forEach((l) => {
    if (l.verif === 'ok' || l.verif === 'step') return;
    d.motivos.push(l.archivo + ': ' + (l.verif === 'difiere' ? 'el archivo recibido no coincide con el que se cotizó.' : l.verif === 'error' ? 'no pudimos medir el archivo automáticamente.' : 'no recibimos el archivo.'));
  });
  d.firme = !d.motivos.length;
  return d;
}

// ---------- WhatsApp Cloud API (opcional) ----------
function avisarWhatsApp(folio, cliente, total) {
  const w = CFG.WHATSAPP_API;
  UrlFetchApp.fetch('https://graph.facebook.com/v20.0/' + w.phoneNumberId + '/messages', {
    method: 'post', contentType: 'application/json', headers: { Authorization: 'Bearer ' + w.token }, muteHttpExceptions: true,
    payload: JSON.stringify({
      messaging_product: 'whatsapp', to: w.destino, type: 'template',
      template: { name: w.plantilla, language: { code: w.idioma }, components: [{ type: 'body', parameters: [folio, cliente, total].map((t) => ({ type: 'text', text: String(t) })) }] }
    })
  });
}

// ---------- Utilidades ----------
function salida(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function props() { return PropertiesService.getScriptProperties(); }
function hoja() {
  const id = props().getProperty('HOJA_ID');
  if (!id) throw new Error('El servidor no está configurado. Ejecuta configurar().');
  const sh = SpreadsheetApp.openById(id).getSheets()[0];
  asegurarColumnas(sh);
  return sh;
}
/** Agrega las columnas nuevas a un registro creado con una versión anterior, sin pisar las que el equipo haya añadido a la derecha. */
let columnasListas = false;
function asegurarColumnas(sh) {
  if (columnasListas) return;
  const listo = () => sh.getMaxColumns() > COLS_V2 && sh.getRange(1, COLS_V2 + 1).getValue() === COLS[COLS_V2];
  if (!listo()) {
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      if (!listo()) {
        const n = COLS.length - COLS_V2;
        sh.insertColumnsAfter(COLS_V2, n);
        const r = sh.getRange(1, COLS_V2 + 1, 1, n);
        sh.showColumns(COLS_V2 + 1, n);
        r.setValues([COLS.slice(COLS_V2)]).setFontWeight('bold');
        SpreadsheetApp.flush();
      }
    } finally { lock.releaseLock(); }
  }
  columnasListas = true;
}
function raiz() { return DriveApp.getFolderById(props().getProperty('CARPETA_ID')); }
function formatoFolio(n) { return CFG.PREFIJO + String(n).padStart(CFG.DIGITOS, '0'); }
function siguienteFolio() {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const p = props();
    const n = Number(p.getProperty('CONTADOR') || CFG.FOLIO_INICIAL - 1) + 1;
    p.setProperty('CONTADOR', String(n));
    return formatoFolio(n);
  } finally { lock.releaseLock(); }
}
function buscar(folio) {
  const r = hoja().getRange('A:A').createTextFinder(String(folio)).matchEntireCell(true).findNext();
  return r ? r.getRow() : null;
}
function valor(fila, col) { return hoja().getRange(fila, C[col]).getValue(); }
function autorizar(d) {
  const fila = d.folio ? buscar(d.folio) : null;
  if (!fila || valor(fila, 'Token') !== d.token) throw new Error('Solicitud no autorizada.');
  return fila;
}
function carpetaDe(fila) {
  const url = String(valor(fila, 'Carpeta'));
  const m = url.match(/folders\/([\w-]+)/);
  if (!m) throw new Error('La solicitud no tiene carpeta.');
  return DriveApp.getFolderById(m[1]);
}
function validarCotizacion(cot) {
  if (!cot || !Array.isArray(cot.lineas) || !cot.lineas.length) throw new Error('Cotización vacía.');
  if (cot.lineas.length > 50) throw new Error('Demasiadas piezas en una sola solicitud.');
}
function llenarCotizacion(f, cot) {
  f[C.Piezas - 1] = Number(cot.piezas) || 0;
  f[C.Subtotal - 1] = Number(cot.subtotal) || 0;
  f[C.Total - 1] = Number(cot.total) || 0;
  f[C.Entrega - 1] = limpio(cot.entrega);
  f[C.Detalle - 1] = aDetalle(cot);
  const dic = cot.dictamen || {};
  const col = columnasDictamen(dic);
  f[C.Precio - 1] = col[0]; f[C['Motivos de revisión'] - 1] = col[1];
  f[C['Horas est.'] - 1] = dic.horas || ''; f[C['Gramos est.'] - 1] = dic.gramos || '';
}
/** JSON para la celda Detalle (límite de Google: 50 000 caracteres). Nunca se corta a la mitad. */
function aDetalle(cot) {
  const c = Object.assign({}, cot);
  delete c.texto;
  let j = JSON.stringify(c);
  if (j.length > 49000) { c.lineas = c.lineas.map((l) => { const x = Object.assign({}, l); delete x.param; return x; }); j = JSON.stringify(c); }
  if (j.length > 49000) throw new Error('La cotización es demasiado grande. Divídela en varias solicitudes.');
  return j;
}
function leerDetalle(fila) { try { return JSON.parse(valor(fila, 'Detalle')); } catch (e) { return null; } }
function columnasDictamen(d) { return [d.firme ? 'Firme' : 'Por confirmar', (d.motivos || []).concat(d.interno || []).join('\n').slice(0, 5000)]; }
function listaHtml(titulo, items) {
  return items && items.length ? '<p style="margin-bottom:4px"><b>' + titulo + ':</b></p><ul style="margin-top:0">' + items.map((m) => '<li>' + esc(m) + '</li>').join('') + '</ul>' : '';
}
function avisoEquipo(dic, cot) {
  const step = (cot.lineas || []).filter((l) => l.verif === 'step').map((l) => l.archivo);
  return dic.firme
    ? '<p style="background:#E0FBF4;color:#006B53;padding:8px 12px"><b>Precio firme.</b> El cliente ya lo aceptó; vence el ' + esc(dic.vigencia) + '. No hace falta confirmarlo.</p>' +
      (step.length ? '<p>Archivos STEP: el servidor no puede medirlos. Al laminar, compara contra el peso cotizado: ' + esc(step.join(', ')) + '.</p>' : '')
    : '<p style="background:#FFF4E0;color:#A15300;padding:8px 12px"><b>Precio por confirmar.</b></p>' + listaHtml('Motivos', (dic.motivos || []).concat(dic.interno || []));
}
function textoResumen(folio, f, cot) {
  const get = (k) => f[C[k] - 1], m = (v) => v == null ? 'cotización manual' : '$' + Number(v).toFixed(2);
  const dic = cot.dictamen || {};
  const L = ['Solicitud de producción — ' + folio, 'Precio: ' + (dic.firme ? 'FIRME hasta ' + dic.vigencia : 'POR CONFIRMAR'),
    'Cliente: ' + get('Nombre') + (get('Empresa') ? ' (' + get('Empresa') + ')' : ''), 'Correo: ' + get('Correo') + '  Tel.: ' + (get('Teléfono') || '—'), '', 'Piezas:'];
  cot.lineas.forEach((l, i) => L.push((i + 1) + '. ' + l.archivo + ' — ' + l.medidas + ' (orientación ' + l.orientacion + ')',
    '   ' + l.tecnologia + ' ' + l.material + ', ' + l.color + ', ' + l.calidad + ', relleno ' + l.relleno + ', ' + l.acabado,
    '   Cantidad ' + l.cantidad + ' — ' + m(l.unitario) + ' c/u = ' + m(l.importe) + ' · ' + l.peso_g + ' g c/u'));
  L.push('', 'Entrega: ' + cot.entrega, 'Subtotal: ' + m(cot.subtotal), 'IVA: ' + m(cot.iva), 'Total: ' + m(cot.total));
  if (dic.motivos && dic.motivos.length) L.push('', 'Motivos de revisión:', ...dic.motivos.map((x) => '- ' + x));
  if (get('Notas')) L.push('', 'Notas: ' + get('Notas'));
  return L.join('\n');
}
function limpio(s) { return String(s == null ? '' : s).trim(); }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function tablaHtml(lineas) {
  const th = 'style="text-align:left;padding:6px 8px;border-top:1px solid #5A6973;border-bottom:1px solid #5A6973;font-size:13px"';
  const td = 'style="padding:6px 8px;border-bottom:1px solid #D5DDE1;font-size:13px;vertical-align:top"';
  const tdn = 'style="padding:6px 8px;border-bottom:1px solid #D5DDE1;font-size:13px;text-align:right;font-family:Consolas,monospace;white-space:nowrap"';
  const mxn = (v) => v == null ? 'Manual' : '$' + Number(v).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return '<table style="border-collapse:collapse;width:100%;margin:12px 0"><thead><tr>' +
    ['Pieza', 'Especificación', 'Cant.', 'P. unitario', 'Importe'].map((h) => '<th ' + th + '>' + h + '</th>').join('') + '</tr></thead><tbody>' +
    lineas.map((l) => '<tr><td ' + td + '><b>' + esc(l.archivo) + '</b><br><span style="color:#5A6973">' + esc(l.medidas) + '</span></td>' +
      '<td ' + td + '>' + esc(l.tecnologia + ' ' + l.material + ', ' + l.color) + '<br><span style="color:#5A6973">' + esc(l.calidad + ' · relleno ' + l.relleno + ' · ' + l.acabado + ' · orientación ' + l.orientacion) + '</span></td>' +
      '<td ' + tdn + '>' + esc(l.cantidad) + '</td><td ' + tdn + '>' + mxn(l.unitario) + '</td><td ' + tdn + '>' + mxn(l.importe) + '</td></tr>').join('') +
    '</tbody></table>';
}


// =====================================================================
//  TARIFAS EDITABLES (materiales, colores, acabados, descuentos, entregas)
//  Se editan en la hoja "Tarifas Cotizador Tritic"; el menú Cotizador →
//  Publicar valida y publica. La página las descarga con GET ?accion=tarifas.
// =====================================================================
const H_GEN = { moneda: 'Moneda', iva: 'IVA', cargoPreparacion: 'Cargo de preparación por pedido (MXN)', pedidoMinimo: 'Pedido mínimo antes de IVA (MXN)', vigenciaDias: 'Vigencia de la cotización (días)', desperdicio: 'Desperdicio de material', horasProduccionDia: 'Horas de producción por máquina al día' };
const TABLAS = {
  Materiales: ['Activo', 'Tecnología', 'Nombre', 'Densidad (g/cm³)', 'Precio por kg (MXN)', 'Tarifa por hora (MXN)', 'Descripción', 'Colores'],
  Colores: ['Nombre', 'Hex'],
  Acabados: ['Activo', 'Nombre', 'Precio por cm² (MXN)'],
  Descuentos: ['Desde (piezas)', 'Descuento'],
  Entregas: ['Activo', 'Nombre', 'Plazo (texto)', 'Factor de precio', 'Días mín.', 'Días máx.', 'Margen (días)']
};
const TECNOLOGIAS_VALIDAS = Object.keys(TECNOLOGIAS);

// Pestaña "Precio firme": [clave, etiqueta, valor inicial, mínimo, máximo]
const REGLAS_FIRME = [
  ['totalMax', 'Total máximo del pedido con IVA (MXN)', 5000, 0, 1e7],
  ['horasPiezaMax', 'Horas máximas de una impresión', 24, 0, 1000],
  ['horasPedidoMax', 'Horas máximas de impresión del pedido', 80, 0, 100000],
  ['piezasMax', 'Piezas máximas del pedido', 50, 1, 10000],
  ['soporteMax', 'Soportes máximos (fracción del peso)', 0.35, 0, 1],
  ['espesorMinFdm', 'Espesor promedio mínimo en filamento (mm)', 1.2, 0, 50],
  ['espesorMinSla', 'Espesor promedio mínimo en resina (mm)', 0.8, 0, 50],
  ['esbeltezMax', 'Altura máxima respecto al lado menor de la base (veces)', 8, 1, 1000]
];
const FIRME_ACTIVO = 'Activo (Sí / No)', FIRME_MATERIALES = 'Materiales que siempre se revisan', FIRME_ACABADOS = 'Acabados que siempre se revisan';

const TARIFAS_SEED = {
  General: [[H_GEN.moneda, 'MXN'], [H_GEN.iva, 0.16], [H_GEN.cargoPreparacion, 100], [H_GEN.pedidoMinimo, 240], [H_GEN.vigenciaDias, 15], [H_GEN.desperdicio, 0.05], [H_GEN.horasProduccionDia, 20]],
  Materiales: [
    [true, 'fdm', 'PLA', 1.24, 450, 55, 'Prototipos, maquetas y piezas de exhibición. Fácil de imprimir, buen detalle.', 'Blanco, Negro, Gris, Azul, Rojo'],
    [true, 'fdm', 'PETG', 1.27, 550, 60, 'Piezas funcionales: resistente al impacto y a químicos ligeros, hasta 70 °C.', 'Negro, Blanco, Transparente'],
    [true, 'fdm', 'ABS', 1.04, 550, 65, 'Carcasas y piezas de ingeniería; soporta hasta 90 °C y se puede lijar y pegar.', 'Negro, Blanco, Gris'],
    [true, 'fdm', 'ASA', 1.07, 700, 65, 'Como ABS, con resistencia a rayos UV. Ideal para uso en exterior.', 'Negro, Blanco'],
    [true, 'fdm', 'TPU 95A', 1.21, 900, 75, 'Flexible tipo hule: juntas, topes, fundas y agarres.', 'Negro, Transparente'],
    [true, 'fdm', 'Nylon con fibra de carbono (PA-CF)', 1.15, 1800, 90, 'Alta rigidez y estabilidad térmica para herramentales, jigs y piezas industriales.', 'Negro'],
    [true, 'sla', 'Resina estándar', 1.15, 1400, 80, 'Máximo detalle y superficie lisa: joyería, dental, figuras y prototipos visuales.', 'Gris, Blanco, Negro'],
    [true, 'sla', 'Resina tenaz (tipo ABS)', 1.18, 2400, 85, 'Detalle de resina con mejor resistencia al impacto para ensambles a presión.', 'Gris, Negro']
  ],
  Colores: [['Blanco', '#EEF1F3'], ['Negro', '#23282C'], ['Gris', '#8A969E'], ['Azul', '#1D5F8A'], ['Rojo', '#B3261E'], ['Transparente', '#CFE3EA']],
  Acabados: [[true, 'Estándar — retiro de soportes', 0], [true, 'Lijado de superficies visibles', 0.5], [true, 'Lijado + primer para pintar', 1.1]],
  Descuentos: [[1, 0], [5, 0.05], [10, 0.10], [25, 0.15], [50, 0.20]],
  Entregas: [[true, 'Estándar', '5–7 días hábiles', 1, 5, 7, 2], [true, 'Prioritaria', '48–72 h', 1.35, 2, 3, 1]]
};

/** Ejecútala una vez (después de configurar()): crea la hoja de tarifas con los valores actuales y publica. */
function configurarTarifas() {
  const p = props();
  if (p.getProperty('TARIFAS_HOJA_ID')) { Logger.log('Ya existe: ' + SpreadsheetApp.openById(p.getProperty('TARIFAS_HOJA_ID')).getUrl()); return; }
  const ss = SpreadsheetApp.create('Tarifas Cotizador Tritic');
  const idC = p.getProperty('CARPETA_ID');
  if (idC) DriveApp.getFileById(ss.getId()).moveTo(DriveApp.getFolderById(idC));
  p.setProperty('TARIFAS_HOJA_ID', ss.getId());

  const gen = ss.getSheets()[0].setName('General');
  gen.getRange(1, 1, 1, 2).setValues([['Parámetro', 'Valor']]);
  gen.getRange(2, 1, TARIFAS_SEED.General.length, 2).setValues(TARIFAS_SEED.General);
  gen.getRange('B3').setNumberFormat('0%'); gen.getRange('B7').setNumberFormat('0.0%');
  gen.setColumnWidth(1, 340);

  Object.keys(TABLAS).forEach((nombre) => {
    const sh = ss.insertSheet(nombre), cab = TABLAS[nombre], datos = TARIFAS_SEED[nombre];
    sh.getRange(1, 1, 1, cab.length).setValues([cab]);
    if (cab[0] === 'Activo') sh.getRange(2, 1, 300, 1).insertCheckboxes();
    sh.getRange(2, 1, datos.length, cab.length).setValues(datos);
    cab.forEach((_, i) => sh.setColumnWidth(i + 1, 130));
  });
  const mat = ss.getSheetByName('Materiales');
  mat.getRange(2, 2, 300, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(TECNOLOGIAS_VALIDAS, true).build());
  mat.setColumnWidth(3, 260); mat.setColumnWidth(7, 420); mat.setColumnWidth(8, 260);
  ss.getSheetByName('Acabados').setColumnWidth(2, 280);
  ss.getSheetByName('Descuentos').getRange(2, 2, 300, 1).setNumberFormat('0%');
  ss.getSheetByName('Colores').setColumnWidth(1, 200);
  ss.getSheetByName('Entregas').setColumnWidth(2, 160); ss.getSheetByName('Entregas').setColumnWidth(3, 180);

  ss.getSheets().forEach((sh) => {
    sh.getRange(1, 1, 1, sh.getLastColumn()).setFontWeight('bold').setBackground('#00476A').setFontColor('#FFFFFF');
    sh.setFrozenRows(1);
  });

  const ayuda = ss.insertSheet('Ayuda', 0);
  ayuda.getRange(1, 1, 11, 1).setValues([
    ['CÓMO EDITAR LAS TARIFAS DEL COTIZADOR'],
    ['1. Edita cualquier pestaña (precios, materiales, colores, acabados, descuentos, entregas). Los cambios NO se ven en la página todavía.'],
    ['2. Menú Cotizador → Publicar cambios. Se validan los datos; si hay errores, te dice qué corregir y no publica nada.'],
    ['3. Para quitar un material, acabado o entrega sin borrarlo, desmarca "Activo".'],
    ['4. Materiales → columna Colores: nombres separados por coma, tal como están en la pestaña Colores (p. ej. "Negro, Blanco").'],
    ['5. Colores: pinta la celda de la columna Hex con el color que quieras (relleno de celda); al publicar se escribe su código #RRGGBB. Si no tiene relleno, se usa el código escrito (p. ej. #1D5F8A). Para cambiar un color escribiendo el código, primero quita el relleno de esa celda.'],
    ['6. Porcentajes: escríbelos con el signo % (p. ej. 5%). Descuentos: la primera fila debe ser "Desde 1 pieza".'],
    ['7. Tecnología: fdm (filamento) o sla (resina). Cada tecnología debe tener al menos un material activo.'],
    ['8. No cambies los títulos de la fila 1 ni los nombres de las pestañas.'],
    ['9. Cada cotización guarda la versión de tarifas con que se calculó (ver Detalle en el registro de cotizaciones).'],
    ['Si algo sale mal: Cotizador → Ver versión publicada. La pestaña Historial lista quién publicó y cuándo.']
  ]);
  ayuda.setColumnWidth(1, 900); ayuda.getRange('A1').setFontWeight('bold');

  if (!ScriptApp.getProjectTriggers().some((t) => t.getHandlerFunction() === 'menuTarifas'))
    ScriptApp.newTrigger('menuTarifas').forSpreadsheet(ss).onOpen().create();

  const r = publicarTarifasSilencioso();
  if (r.errores.length) throw new Error('Las tarifas iniciales no validaron:\n' + r.errores.join('\n'));
  Logger.log('Hoja de tarifas: ' + ss.getUrl());
  Logger.log('Versión publicada: ' + r.tarifas.version);
}

/** Ejecútala una vez: agrega la pestaña "Precio firme". No publica: revisa los límites y usa Cotizador → Publicar cambios para activarla. */
function configurarPrecioFirme() {
  const ss = ssTarifas();
  if (ss.getSheetByName('Precio firme')) { Logger.log('La pestaña ya existe: ' + ss.getUrl()); return; }
  const filas = [['Parámetro', 'Valor'], [FIRME_ACTIVO, 'Sí']].concat(REGLAS_FIRME.map((r) => [r[1], r[2]]), [
    [FIRME_MATERIALES, 'Nylon con fibra de carbono (PA-CF)'],
    [FIRME_ACABADOS, 'Lijado de superficies visibles, Lijado + primer para pintar']
  ]);
  const sh = ss.insertSheet('Precio firme');
  sh.getRange(1, 1, filas.length, 2).setValues(filas);
  sh.getRange(1, 1, 1, 2).setFontWeight('bold').setBackground('#00476A').setFontColor('#FFFFFF');
  sh.getRange(1 + 1 + 5, 2).setNumberFormat('0%');
  sh.setFrozenRows(1); sh.setColumnWidth(1, 400); sh.setColumnWidth(2, 420);
  Logger.log('Pestaña creada. Revisa los límites y publica: ' + ss.getUrl());
}

function menuTarifas() {
  SpreadsheetApp.getUi().createMenu('Cotizador')
    .addItem('Publicar cambios', 'publicarTarifas')
    .addItem('Validar sin publicar', 'validarTarifas')
    .addItem('Ver versión publicada', 'verPublicada')
    .addToUi();
}

function mostrarErrores(errores) {
  const ui = SpreadsheetApp.getUi();
  ui.alert('Hay ' + errores.length + ' problema(s). Nada se publicó', errores.slice(0, 25).join('\n') + (errores.length > 25 ? '\n…' : ''), ui.ButtonSet.OK);
}

function validarTarifas() {
  const r = construirTarifasDeHoja();
  if (r.errores.length) return mostrarErrores(r.errores);
  SpreadsheetApp.getUi().alert('Todo en orden', 'Los datos son válidos. Usa "Publicar cambios" para que aparezcan en el cotizador.', SpreadsheetApp.getUi().ButtonSet.OK);
}

function publicarTarifas() {
  const ui = SpreadsheetApp.getUi();
  const r = construirTarifasDeHoja();
  if (r.errores.length) return mostrarErrores(r.errores);
  const t = r.tarifas;
  const resumen = t.materiales.length + ' materiales, ' + Object.keys(t.colores).length + ' colores, ' + t.acabados.length + ' acabados, ' + t.entregas.length + ' entregas.';
  if (ui.alert('Publicar cambios', resumen + '\nLos clientes verán estos precios de inmediato. ¿Publicar?', ui.ButtonSet.YES_NO) !== ui.Button.YES) return;
  guardarPublicacion(t);
  ui.alert('Publicado', 'Versión ' + t.version + '. Recarga el cotizador para verla.', ui.ButtonSet.OK);
}

function publicarTarifasSilencioso() {
  const r = construirTarifasDeHoja();
  if (!r.errores.length) guardarPublicacion(r.tarifas);
  return r;
}

function verPublicada() {
  const t = tarifasPublicadas();
  const ui = SpreadsheetApp.getUi();
  ui.alert('Versión publicada: ' + t.version, 'Publicada: ' + t.publicadoEn + '\n' + t.materiales.map((m) => m.nombre + ' — $' + m.precioKg + '/kg, $' + m.tarifaHora + '/h').join('\n'), ui.ButtonSet.OK);
}

function ssTarifas() {
  const id = props().getProperty('TARIFAS_HOJA_ID');
  if (!id) throw new Error('Falta ejecutar configurarTarifas().');
  return SpreadsheetApp.openById(id);
}

function leerTabla(ss, nombre) {
  const sh = ss.getSheetByName(nombre);
  if (!sh) return { error: 'Falta la pestaña "' + nombre + '".', filas: [] };
  const v = sh.getDataRange().getValues();
  const cab = v[0].map((c) => String(c).trim());
  const filas = [];
  for (let i = 1; i < v.length; i++) {
    if (v[i].every((c) => c === '' || c === false)) continue;
    const o = { _fila: i + 1 };
    cab.forEach((c, j) => (o[c] = v[i][j]));
    filas.push(o);
  }
  return { cab, filas };
}

function construirTarifasDeHoja() {
  const ss = ssTarifas();
  const datos = {}, errores = [];
  const g = ss.getSheetByName('General');
  datos.General = g ? g.getDataRange().getValues().slice(1) : [];
  if (!g) errores.push('Falta la pestaña "General".');
  Object.keys(TABLAS).forEach((n) => {
    const t = leerTabla(ss, n);
    if (t.error) { errores.push(t.error); datos[n] = []; return; }
    TABLAS[n].forEach((c) => { if (t.cab.indexOf(c) < 0) errores.push('En "' + n + '" falta la columna "' + c + '".'); });
    datos[n] = t.filas;
  });
  if (errores.length) return { errores, tarifas: null };
  const pf = ss.getSheetByName('Precio firme');
  datos.PrecioFirme = pf ? pf.getDataRange().getValues().slice(1) : null;
  aplicarRellenoColores(ss, datos.Colores);
  const r = armarTarifas(datos);
  if (!r.errores.length) sincronizarColores(ss, datos.Colores);
  return r;
}

/** El color de relleno de la celda Hex manda; si no tiene relleno, se usa el hex escrito. */
function aplicarRellenoColores(ss, colores) {
  const sh = ss.getSheetByName('Colores');
  colores.forEach((c) => {
    const bg = String(sh.getRange(c._fila, 2).getBackground()).toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(bg) && bg !== '#ffffff') c.Hex = bg.toUpperCase();
  });
}

/** Escribe el hex en la celda y la pinta, con texto legible según el brillo del color. */
function sincronizarColores(ss, colores) {
  const sh = ss.getSheetByName('Colores');
  colores.forEach((c) => {
    const hex = String(c.Hex).trim().toUpperCase();
    const lum = (parseInt(hex.substr(1, 2), 16) * 299 + parseInt(hex.substr(3, 2), 16) * 587 + parseInt(hex.substr(5, 2), 16) * 114) / 1000;
    sh.getRange(c._fila, 2).setValue(hex).setBackground(hex).setFontColor(lum > 140 ? '#000000' : '#FFFFFF');
  });
}

/** Función pura: valida y convierte los datos de las pestañas al formato CONFIG de la página. */
function armarTarifas(d) {
  const errores = [];
  const err = (pest, fila, msg) => { errores.push((fila ? pest + ', fila ' + fila : pest) + ': ' + msg); };
  const slug = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const num = (v) => (typeof v === 'number' ? v : (String(v).trim() === '' ? NaN : Number(String(v).replace(',', '.').trim())));
  const pct = (v) => {
    if (typeof v === 'number') return v > 1 ? v / 100 : v;
    const s = String(v).trim(), n = Number(s.replace('%', '').replace(',', '.'));
    return s.indexOf('%') >= 0 ? n / 100 : (n > 1 ? n / 100 : n);
  };
  const esNum = (n, min, max) => typeof n === 'number' && isFinite(n) && n >= min && (max == null || n <= max);

  const t = {};
  const gmap = {};
  d.General.forEach((f) => { gmap[String(f[0]).trim()] = f[1]; });
  Object.keys(H_GEN).forEach((k) => { if (gmap[H_GEN[k]] === undefined || gmap[H_GEN[k]] === '') err('General', 0, 'falta "' + H_GEN[k] + '".'); });
  t.moneda = String(gmap[H_GEN.moneda] || '').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(t.moneda)) err('General', 0, 'Moneda debe ser un código de 3 letras (p. ej. MXN).');
  t.iva = pct(gmap[H_GEN.iva] === undefined ? '' : gmap[H_GEN.iva]); if (!esNum(t.iva, 0, 0.5)) err('General', 0, 'IVA debe estar entre 0% y 50%.');
  t.cargoPreparacion = num(gmap[H_GEN.cargoPreparacion]); if (!esNum(t.cargoPreparacion, 0)) err('General', 0, 'Cargo de preparación inválido.');
  t.pedidoMinimo = num(gmap[H_GEN.pedidoMinimo]); if (!esNum(t.pedidoMinimo, 0)) err('General', 0, 'Pedido mínimo inválido.');
  t.vigenciaDias = num(gmap[H_GEN.vigenciaDias]); if (!esNum(t.vigenciaDias, 1, 365)) err('General', 0, 'Vigencia debe estar entre 1 y 365 días.');
  t.desperdicio = pct(gmap[H_GEN.desperdicio] === undefined ? '' : gmap[H_GEN.desperdicio]); if (!esNum(t.desperdicio, 0, 1)) err('General', 0, 'Desperdicio debe estar entre 0% y 100%.');
  t.horasProduccionDia = num(gmap[H_GEN.horasProduccionDia]); if (!esNum(t.horasProduccionDia, 1, 24)) err('General', 0, 'Horas de producción debe estar entre 1 y 24.');

  t.colores = {};
  d.Colores.forEach((f) => {
    const nombre = String(f.Nombre).trim(), hex = String(f.Hex).trim();
    if (!nombre) return err('Colores', f._fila, 'falta el nombre.');
    if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return err('Colores', f._fila, '"' + nombre + '" tiene un Hex inválido (usa #RRGGBB).');
    const id = slug(nombre);
    if (t.colores[id]) return err('Colores', f._fila, 'color repetido: "' + nombre + '".');
    t.colores[id] = { nombre, hex: hex.toUpperCase() };
  });
  if (!Object.keys(t.colores).length) err('Colores', 0, 'debe haber al menos un color.');

  t.materiales = [];
  const ids = {};
  d.Materiales.forEach((f) => {
    if (f.Activo !== true) return;
    const nombre = String(f.Nombre).trim();
    if (!nombre) return err('Materiales', f._fila, 'falta el nombre.');
    const tec = String(f['Tecnología']).trim().toLowerCase();
    if (TECNOLOGIAS_VALIDAS.indexOf(tec) < 0) err('Materiales', f._fila, '"' + nombre + '": tecnología debe ser ' + TECNOLOGIAS_VALIDAS.join(' o ') + '.');
    const dens = num(f['Densidad (g/cm³)']), pkg = num(f['Precio por kg (MXN)']), hr = num(f['Tarifa por hora (MXN)']);
    if (!esNum(dens, 0.3, 5)) err('Materiales', f._fila, '"' + nombre + '": densidad debe estar entre 0.3 y 5 g/cm³.');
    if (!esNum(pkg, 0.01)) err('Materiales', f._fila, '"' + nombre + '": precio por kg inválido.');
    if (!esNum(hr, 0)) err('Materiales', f._fila, '"' + nombre + '": tarifa por hora inválida.');
    const colIds = [];
    String(f['Colores']).split(',').map((c) => c.trim()).filter(String).forEach((c) => {
      const id = slug(c);
      if (!t.colores[id]) err('Materiales', f._fila, '"' + nombre + '": el color "' + c + '" no existe en Colores.');
      else if (colIds.indexOf(id) < 0) colIds.push(id);
    });
    if (!colIds.length) err('Materiales', f._fila, '"' + nombre + '": necesita al menos un color.');
    const id = slug(nombre);
    if (ids[id]) err('Materiales', f._fila, 'material repetido: "' + nombre + '".');
    ids[id] = true;
    t.materiales.push({ id, tec, nombre, densidad: dens, precioKg: pkg, tarifaHora: hr, desc: String(f['Descripción']).trim(), colores: colIds });
  });
  TECNOLOGIAS_VALIDAS.forEach((tc) => { if (!t.materiales.some((m) => m.tec === tc)) err('Materiales', 0, 'la tecnología "' + tc + '" necesita al menos un material activo.'); });

  t.acabados = [];
  d.Acabados.forEach((f) => {
    if (f.Activo !== true) return;
    const nombre = String(f.Nombre).trim(), precio = num(f['Precio por cm² (MXN)']);
    if (!nombre) return err('Acabados', f._fila, 'falta el nombre.');
    if (!esNum(precio, 0)) return err('Acabados', f._fila, '"' + nombre + '": precio inválido.');
    t.acabados.push({ id: slug(nombre), nombre, porCm2: precio });
  });
  if (!t.acabados.length) err('Acabados', 0, 'debe haber al menos un acabado activo.');
  if (new Set(t.acabados.map((a) => a.id)).size !== t.acabados.length) err('Acabados', 0, 'hay nombres repetidos.');

  t.descuentosCantidad = [];
  d.Descuentos.forEach((f) => {
    const desde = num(f['Desde (piezas)']), p = pct(f['Descuento']);
    if (!esNum(desde, 1) || Math.floor(desde) !== desde) return err('Descuentos', f._fila, '"Desde" debe ser un entero ≥ 1.');
    if (!esNum(p, 0, 0.9)) return err('Descuentos', f._fila, 'el descuento debe estar entre 0% y 90%.');
    t.descuentosCantidad.push({ desde, pct: p });
  });
  t.descuentosCantidad.sort((a, b) => a.desde - b.desde);
  if (!t.descuentosCantidad.length || t.descuentosCantidad[0].desde !== 1) err('Descuentos', 0, 'la primera fila debe empezar en 1 pieza (con 0% si no hay descuento).');
  if (new Set(t.descuentosCantidad.map((x) => x.desde)).size !== t.descuentosCantidad.length) err('Descuentos', 0, 'hay cantidades repetidas.');

  t.entregas = [];
  d.Entregas.forEach((f) => {
    if (f.Activo !== true) return;
    const nombre = String(f.Nombre).trim(), factor = num(f['Factor de precio']), dmin = num(f['Días mín.']), dmax = num(f['Días máx.']), margen = num(f['Margen (días)']);
    if (!nombre) return err('Entregas', f._fila, 'falta el nombre.');
    if (!esNum(factor, 1, 5)) err('Entregas', f._fila, '"' + nombre + '": el factor debe estar entre 1 y 5.');
    if (!esNum(dmin, 0) || !esNum(dmax, dmin)) err('Entregas', f._fila, '"' + nombre + '": días mín./máx. inválidos.');
    if (!esNum(margen, 0)) err('Entregas', f._fila, '"' + nombre + '": margen inválido.');
    t.entregas.push({ id: slug(nombre), nombre, plazo: String(f['Plazo (texto)']).trim(), factor, diasMin: dmin, diasMax: dmax, margen });
  });
  if (!t.entregas.length) err('Entregas', 0, 'debe haber al menos una entrega activa.');
  if (new Set(t.entregas.map((e) => e.id)).size !== t.entregas.length) err('Entregas', 0, 'hay nombres repetidos.');

  if (d.PrecioFirme) {
    const m = {}, P = 'Precio firme';
    d.PrecioFirme.forEach((f) => { m[String(f[0]).trim()] = f[1]; });
    const act = m[FIRME_ACTIVO] === true ? 'si' : slug(m[FIRME_ACTIVO] === undefined ? '' : m[FIRME_ACTIVO]);
    if (act !== 'si' && act !== 'no' && m[FIRME_ACTIVO] !== false) err(P, 0, '"' + FIRME_ACTIVO + '" debe ser Sí o No.');
    const f = { activo: act === 'si' };
    REGLAS_FIRME.forEach((r) => {
      const v = m[r[1]] === undefined ? NaN : r[0] === 'soporteMax' ? pct(m[r[1]] === '' ? 'x' : m[r[1]]) : num(m[r[1]]);
      if (!esNum(v, r[3], r[4])) err(P, 0, '"' + r[1] + '" falta o está fuera de rango.');
      f[r[0]] = v;
    });
    // Un nombre mal escrito dejaría pasar un material sin revisión: se valida contra todas las filas, activas o no
    const lista = (etq, filas) => {
      if (m[etq] === undefined) { err(P, 0, 'falta "' + etq + '".'); return []; }
      const conocidos = filas.map((x) => slug(x.Nombre));
      return String(m[etq]).split(',').map((x) => x.trim()).filter(String).map((x) => {
        if (conocidos.indexOf(slug(x)) < 0) err(P, 0, '"' + x + '" no existe (en "' + etq + '").');
        return slug(x);
      });
    };
    f.materialesRevision = lista(FIRME_MATERIALES, d.Materiales);
    f.acabadosRevision = lista(FIRME_ACABADOS, d.Acabados);
    t.precioFirme = f;
  }

  return { errores, tarifas: errores.length ? null : t };
}

function guardarPublicacion(t) {
  const ahora = new Date(), tz = Session.getScriptTimeZone();
  t.version = Utilities.formatDate(ahora, tz, 'yyyyMMdd-HHmmss');
  t.publicadoEn = Utilities.formatDate(ahora, tz, 'yyyy-MM-dd HH:mm');
  const json = JSON.stringify(t);
  if (json.length > 45000) throw new Error('Las tarifas son demasiado grandes (' + json.length + ' caracteres).');
  const ss = ssTarifas();
  let sh = ss.getSheetByName('_Publicado');
  if (!sh) { sh = ss.insertSheet('_Publicado'); sh.hideSheet(); sh.getRange('A1:C1').setValues([['JSON publicado', 'Versión', 'Fecha']]); }
  const saliente = sh.getRange('A2:B2').getValues()[0];
  sh.getRange('A2:C2').setValues([[json, t.version, t.publicadoEn]]);
  const hist = ss.getSheetByName('Historial') || ss.insertSheet('Historial');
  // La columna Tarifas conserva cada versión para respetar los precios firmes ya emitidos
  hist.getRange(1, 1, 1, 4).setValues([['Versión', 'Fecha', 'Usuario', 'Tarifas']]).setFontWeight('bold');
  if (saliente[0]) {
    const v = hist.getDataRange().getValues(), i = v.findIndex((r) => String(r[0]) === String(saliente[1]));
    if (i > 0 && !v[i][3]) hist.getRange(i + 1, 4).setValue(saliente[0]);
  }
  hist.appendRow([t.version, t.publicadoEn, Session.getEffectiveUser().getEmail(), json]);
  const cache = CacheService.getScriptCache();
  cache.remove('tarifas');
  cache.put('tarifas', json, 21600);
}

function tarifasPublicadas() {
  const cache = CacheService.getScriptCache();
  const c = cache.get('tarifas');
  if (c) return JSON.parse(c);
  const sh = ssTarifas().getSheetByName('_Publicado');
  const json = sh ? sh.getRange('A2').getValue() : '';
  if (!json) throw new Error('Aún no hay tarifas publicadas.');
  cache.put('tarifas', json, 21600);
  return JSON.parse(json);
}
