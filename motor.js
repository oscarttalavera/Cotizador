/* =====================================================================
   Tritic · Cotizador 3D — motor de cálculo compartido
   Este MISMO archivo se usa en dos lugares:
     1. La página (index.html lo carga con <script src="motor.js">).
     2. El servidor: pega su contenido en un archivo "Motor" del proyecto de Apps Script.
   El servidor recalcula cada cotización con él; si las dos copias difieren, los precios
   no coinciden y los pedidos pasan a revisión manual. Actualiza siempre ambas.
   Solo funciones puras: sin DOM, sin servicios de Google.
   ===================================================================== */

// ===== Geometría =====
// decodificar: convierte Uint8Array a texto (Apps Script no tiene TextDecoder)
function parseSTL(buffer, decodificar = (u8) => new TextDecoder().decode(u8)) {
  const dv = new DataView(buffer);
  const isBinary = (() => {
    if (buffer.byteLength < 84) return false;
    const n = dv.getUint32(80, true);
    if (84 + n * 50 === buffer.byteLength) return true;
    const head = decodificar(new Uint8Array(buffer, 0, Math.min(512, buffer.byteLength)));
    return !/^\s*solid[\s\S]*facet/i.test(head);
  })();
  if (isBinary) {
    const n = dv.getUint32(80, true);
    if (84 + n * 50 > buffer.byteLength) throw new Error("El archivo STL está incompleto o dañado.");
    const pos = new Float32Array(n * 9);
    let o = 84;
    for (let i = 0; i < n; i++) {
      o += 12;
      for (let j = 0; j < 9; j++) { pos[i * 9 + j] = dv.getFloat32(o, true); o += 4; }
      o += 2;
    }
    return pos;
  }
  const text = decodificar(new Uint8Array(buffer));
  const re = /vertex\s+([-+\d.eE]+)\s+([-+\d.eE]+)\s+([-+\d.eE]+)/g;
  const arr = []; let m;
  while ((m = re.exec(text))) arr.push(+m[1], +m[2], +m[3]);
  if (arr.length < 9) throw new Error("No se encontraron triángulos en el archivo STL.");
  return new Float32Array(arr.slice(0, arr.length - (arr.length % 9)));
}

// Volumen (tetraedros con signo), área, caja envolvente
function meshStats(pos) {
  let vol = 0, area = 0;
  // Suma de vectores de área: en una malla cerrada es cero. Si no lo es, le faltan caras y el volumen no es confiable.
  let sx = 0, sy = 0, sz = 0;
  const ox = pos[0], oy = pos[1], oz = pos[2]; // volumen relativo a un vértice: más preciso si el modelo está lejos del origen
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < pos.length; i += 9) {
    const ax = pos[i], ay = pos[i + 1], az = pos[i + 2];
    const bx = pos[i + 3], by = pos[i + 4], bz = pos[i + 5];
    const cx = pos[i + 6], cy = pos[i + 7], cz = pos[i + 8];
    const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    vol += ((ax - ox) * nx + (ay - oy) * ny + (az - oz) * nz) / 6;
    sx += nx / 2; sy += ny / 2; sz += nz / 2;
    area += Math.sqrt(nx * nx + ny * ny + nz * nz) / 2;
    if (ax < minX) minX = ax; if (bx < minX) minX = bx; if (cx < minX) minX = cx;
    if (ay < minY) minY = ay; if (by < minY) minY = by; if (cy < minY) minY = cy;
    if (az < minZ) minZ = az; if (bz < minZ) minZ = bz; if (cz < minZ) minZ = cz;
    if (ax > maxX) maxX = ax; if (bx > maxX) maxX = bx; if (cx > maxX) maxX = cx;
    if (ay > maxY) maxY = ay; if (by > maxY) maxY = by; if (cy > maxY) maxY = cy;
    if (az > maxZ) maxZ = az; if (bz > maxZ) maxZ = bz; if (cz > maxZ) maxZ = cz;
  }
  // Integral de voladizos (área proyectada × altura) para estimar soportes
  let ovFdm = 0, ovSla = 0;
  for (let i = 0; i < pos.length; i += 9) {
    const ax = pos[i], ay = pos[i + 1], az = pos[i + 2];
    const ux = pos[i + 3] - ax, uy = pos[i + 4] - ay, uz = pos[i + 5] - az;
    const vx = pos[i + 6] - ax, vy = pos[i + 7] - ay, vz = pos[i + 8] - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (!len) continue;
    const cz = nz / len;
    if (cz >= -0.5) continue;
    const h = (az + pos[i + 5] + pos[i + 8]) / 3 - minZ;
    if (h < 0.3) continue;
    const proj = Math.abs(nz) / 2 * h;
    ovSla += proj;
    if (cz < -0.7071) ovFdm += proj;
  }
  return {
    volume: Math.abs(vol), area, abierta: Math.hypot(sx, sy, sz) > area * 0.002, triangles: pos.length / 9, ovFdm, ovSla,
    size: [maxX - minX, maxY - minY, maxZ - minZ],
    min: [minX, minY, minZ], max: [maxX, maxY, maxZ]
  };
}

// Medidas dependientes de la orientación: caja, voladizos y área de contacto con la cama
function statsOrientacion(pos, R, c) {
  const [r0, r1, r2, r3, r4, r5, r6, r7, r8] = R;
  const cx = c[0], cy = c[1], cz = c[2];
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i] - cx, y = pos[i + 1] - cy, z = pos[i + 2] - cz;
    const X = r0 * x + r1 * y + r2 * z, Y = r3 * x + r4 * y + r5 * z, Z = r6 * x + r7 * y + r8 * z;
    if (X < minX) minX = X; if (X > maxX) maxX = X;
    if (Y < minY) minY = Y; if (Y > maxY) maxY = Y;
    if (Z < minZ) minZ = Z; if (Z > maxZ) maxZ = Z;
  }
  const tol = Math.max(0.05, (maxZ - minZ) * 0.0005);
  let ovFdm = 0, ovSla = 0, contacto = 0;
  const zr = new Float64Array(3);
  for (let i = 0; i < pos.length; i += 9) {
    for (let k = 0; k < 3; k++) {
      const j = i + k * 3;
      zr[k] = r6 * (pos[j] - cx) + r7 * (pos[j + 1] - cy) + r8 * (pos[j + 2] - cz);
    }
    const ax = pos[i], ay = pos[i + 1], az = pos[i + 2];
    const ux = pos[i + 3] - ax, uy = pos[i + 4] - ay, uz = pos[i + 5] - az;
    const vx = pos[i + 6] - ax, vy = pos[i + 7] - ay, vz = pos[i + 8] - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (!len) continue;
    const NZ = (r6 * nx + r7 * ny + r8 * nz) / len; // componente Z de la normal rotada
    if (NZ >= -0.5) continue;
    const proj = -NZ * len / 2;
    const h = (zr[0] + zr[1] + zr[2]) / 3 - minZ;
    if (NZ < -0.9995 && zr[0] - minZ < tol && zr[1] - minZ < tol && zr[2] - minZ < tol) { contacto += proj; continue; }
    if (h < 0.3) continue;
    ovSla += proj * h;
    if (NZ < -0.7071) ovFdm += proj * h;
  }
  return { size: [maxX - minX, maxY - minY, maxZ - minZ], min: [minX, minY, minZ], max: [maxX, maxY, maxZ], ovFdm, ovSla, contacto };
}

// ===== Precio =====
function descuentoPara(cant, cfg) { let pct = 0; for (const d of cfg.descuentosCantidad) if (cant >= d.desde) pct = d.pct; return pct; }
function escalaDe(p) { return p.unidad * p.escala / 100; }
function cabe(size, vol) {
  // La orientación (qué cara va abajo) ya está fijada; solo se permite girar sobre Z.
  return (size[0] <= vol[0] && size[1] <= vol[1] && size[2] <= vol[2]) || (size[1] <= vol[0] && size[0] <= vol[1] && size[2] <= vol[2]);
}
function calcularPieza(p, cfg, entrega, ori = p.ori) {
  const tec = cfg.tecnologias[p.tec];
  const mat = cfg.materiales.find((m) => m.id === p.material);
  const cal = tec.calidades.find((c) => c.id === p.calidad) || tec.calidades[1];
  const s = escalaDe(p);
  const V = p.geo.volume * s ** 3, A = p.geo.area * s * s;
  const size = ori.size.map((v) => v * s);
  const cabeEn = cabe(size, tec.volumen);
  let impreso, soporte, horasUnidad, placas = null;
  if (p.tec === "fdm") {
    const shell = Math.min(V, A * tec.paredes);
    impreso = shell + (V - shell) * p.relleno / 100;
    soporte = ori.ovFdm * s ** 3 * 0.15;
    const seg = impreso / cal.flujo + soporte / (cal.flujo * 1.5) + (size[2] / cal.capa) * tec.segundosPorCapa + tec.calentamiento;
    horasUnidad = seg / 3600;
  } else {
    impreso = V;
    soporte = ori.ovSla * s ** 3 * 0.08 + V * 0.05;
    const segPlaca = (size[2] / cal.capa) * tec.segundosPorCapa + tec.preparacion;
    const porPlaca = Math.max(1, Math.floor(tec.volumen[0] * tec.volumen[1] * tec.ocupacionPlaca / Math.max(1, size[0] * size[1])));
    placas = Math.ceil(p.cant / porPlaca);
    horasUnidad = placas * segPlaca / 3600 / p.cant;
  }
  const gramos = (impreso + soporte) * (1 + cfg.desperdicio) * mat.densidad / 1000;
  const gramosSoporte = soporte * mat.densidad / 1000;
  const acabado = cfg.acabados.find((a) => a.id === p.acabado) || cfg.acabados[0];
  const cMaterial = gramos / 1000 * mat.precioKg;
  const cMaquina = horasUnidad * mat.tarifaHora;
  const cAcabado = (A / 100) * acabado.porCm2;
  const base = cMaterial + cMaquina + cAcabado;
  const desc = descuentoPara(p.cant, cfg);
  const unitario = base * (1 - desc) * entrega.factor;
  const avisos = [];
  if (!cabeEn) avisos.push({ tipo: "err", txt: `En esta orientación no cabe en el área de impresión (${tec.volumen.join(" × ")} mm). Prueba otra cara base; si no, la cotizamos por separado; puede dividirse en partes.` });
  if (Math.max(...size) < 2) avisos.push({ tipo: "warn", txt: "Mide menos de 2 mm. Revisa las unidades del archivo." });
  const minPared = p.tec === "fdm" ? 0.8 : 0.4;
  if (Math.min(...size) < minPared) avisos.push({ tipo: "warn", txt: `Tiene un espesor menor a ${minPared} mm; podría no imprimirse bien.` });
  return { V, A, size, gramos, gramosSoporte, horasUnidad, placas, cal, mat, tec, cMaterial, cMaquina, cAcabado, base, desc, unitario, importe: unitario * p.cant, cotizable: cabeEn, avisos, contacto: ori.contacto * s * s };
}
// Tiempo mínimo para imprimir todas las unidades con las máquinas disponibles (reparto voraz: la más larga a la máquina más libre)
function horasProduccion(lineas, cfg) {
  let max = 0;
  for (const tecId of Object.keys(cfg.tecnologias)) {
    const n = Math.max(1, cfg.tecnologias[tecId].impresoras || 1);
    const trabajos = [];
    for (const { p, r } of lineas) if (p.tec === tecId && r.cotizable) for (let i = 0; i < p.cant; i++) trabajos.push(r.horasUnidad);
    trabajos.sort((a, b) => b - a);
    const carga = new Array(n).fill(0);
    for (const h of trabajos) { let k = 0; for (let i = 1; i < n; i++) if (carga[i] < carga[k]) k = i; carga[k] += h; }
    max = Math.max(max, ...carga);
  }
  return max;
}
function plazoEntrega(e, t, cfg) {
  const dias = Math.ceil(t.horasProd / cfg.horasProduccionDia);
  const min = Math.max(e.diasMin, dias + e.margen);
  const max = Math.max(e.diasMax, min + (e.diasMax - e.diasMin));
  const ajustado = t.piezas > 0 && min > e.diasMin;
  return { min, max, ajustado, texto: ajustado ? `${min}–${max} días hábiles` : e.plazo };
}
function calcularPedidoCon(partes, entregaId, cfg) {
  const entrega = cfg.entregas.find((e) => e.id === entregaId);
  const t = { material: 0, maquina: 0, acabado: 0, horas: 0, descuento: 0, urgencia: 0, piezas: 0, lineas: [], manuales: 0 };
  for (const p of partes) {
    const r = calcularPieza(p, cfg, entrega);
    t.lineas.push({ p, r });
    if (!r.cotizable) { t.manuales++; continue; }
    const bruto = r.base * p.cant;
    t.material += r.cMaterial * p.cant; t.maquina += r.cMaquina * p.cant; t.acabado += r.cAcabado * p.cant;
    t.horas += r.horasUnidad * p.cant; t.piezas += p.cant;
    t.descuento += bruto * r.desc;
    t.urgencia += bruto * (1 - r.desc) * (entrega.factor - 1);
  }
  const hay = t.piezas > 0;
  t.preparacion = hay ? cfg.cargoPreparacion : 0;
  t.prev = t.material + t.maquina + t.acabado - t.descuento + t.urgencia + t.preparacion;
  t.ajusteMin = hay && t.prev < cfg.pedidoMinimo ? cfg.pedidoMinimo - t.prev : 0;
  t.subtotal = t.prev + t.ajusteMin;
  t.iva = t.subtotal * cfg.iva;
  t.total = t.subtotal + t.iva;
  t.horasProd = horasProduccion(t.lineas, cfg);
  t.entrega = entrega;
  t.plazo = plazoEntrega(entrega, t, cfg);
  return t;
}

// ===== Precio firme =====
/* Decide si el precio puede comprometerse sin revisión humana.
   cfg.precioFirme viene de la pestaña "Precio firme" de la hoja de tarifas; si no existe, nada es firme.
   Devuelve { activo, firme, motivos }: los motivos se muestran al cliente y al equipo. */
function evaluarPrecioFirme(t, cfg) {
  const f = cfg.precioFirme;
  if (!f || !f.activo) return { activo: false, firme: false, motivos: [] };
  const m = [];
  if (!t.lineas.length) return { activo: true, firme: false, motivos: m };
  if (t.total > f.totalMax) m.push("El total supera el monto que confirmamos en automático.");
  if (t.horas > f.horasPedidoMax) m.push("El pedido requiere muchas horas de impresión.");
  if (t.piezas > f.piezasMax) m.push("El pedido tiene muchas piezas.");
  if (t.lineas.length > 30) m.push("El pedido tiene más de 30 archivos.");
  for (const { p, r } of t.lineas) {
    const di = (txt) => m.push(`${p.nombre}: ${txt}`);
    if (!r.cotizable) { di("no cabe en el área de impresión."); continue; }
    if (p.geo.abierta) di("el modelo no es un sólido cerrado, así que su volumen puede no ser real.");
    if (r.avisos.length) di("sus medidas son muy pequeñas o delgadas.");
    // 2·V/A aproxima el espesor promedio de pared
    else if (2 * r.V / r.A < (p.tec === "fdm" ? f.espesorMinFdm : f.espesorMinSla)) di("tiene paredes muy delgadas en promedio.");
    if (r.placas ? r.horasUnidad * p.cant / r.placas > f.horasPiezaMax : r.horasUnidad > f.horasPiezaMax) di("su impresión es muy larga.");
    if (r.gramosSoporte > 1 && r.gramosSoporte > r.gramos * f.soporteMax) di("necesita muchos soportes.");
    if (r.size[2] / Math.max(0.01, Math.min(r.size[0], r.size[1])) > f.esbeltezMax) di("es muy alta para su base y puede caerse al imprimir.");
    if (f.materialesRevision.indexOf(r.mat.id) >= 0) di(`el material ${r.mat.nombre} se confirma con el equipo.`);
    if (f.acabadosRevision.indexOf(p.acabado) >= 0) di("el acabado elegido es manual y se confirma con el equipo.");
  }
  return { activo: true, firme: !m.length, motivos: m };
}
