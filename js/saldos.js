// Saldos de las cuentas en BancoEstado: el Excel "Saldos Consolidados" que se
// descarga del banco (hojas "Resumen" y "Registros CCT") se lee aquí y se
// agrupa por fuente de financiamiento según las cuentas de Configuración.
// Funciones puras (sin DOM ni Firestore), se prueban en Node (tests/formato.test.mjs).

import { S, parseMonto, tipoDe } from "./formato.js";

const llave = v => S(v).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[º°]/g, "").replace(/\s+/g, " ").trim();
const monto = v => typeof v === "number" ? Math.round(v) : (parseMonto(v) || 0);
export const digitos = v => S(v).replace(/\D/g, "");

// hojas: { nombreHoja: matriz de celdas }. Devuelve { ok, fecha ("AAAA-MM-DDTHH:MM"), resumen, cuentas, avisos } o { ok: false, error }.
export function leerSaldos(hojas) {
  const nombres = Object.keys(hojas);
  const hCuentas = nombres.find(n => /registros/i.test(n)) || nombres.find(n => (hojas[n] || []).some(f => (f || []).map(llave).includes("n cuenta")));
  const hResumen = nombres.find(n => /resumen/i.test(n));
  if (!hCuentas) return { ok: false, error: "No parece el Excel Saldos Consolidados de BancoEstado: no encontré la hoja con las cuentas (N° Cuenta, Alias, Saldo Disponible)." };
  const filas = hojas[hCuentas];
  const hi = filas.findIndex(f => (f || []).map(llave).includes("n cuenta"));
  const h = filas[hi].map(llave), col = k => h.indexOf(k);
  const c = { cuenta: col("n cuenta"), alias: col("alias"), disponible: col("saldo disponible"), contable: col("saldo contable"), retenciones: col("retenciones") };
  if (c.disponible < 0) return { ok: false, error: "La hoja de cuentas no trae la columna Saldo Disponible." };
  const cuentas = [];
  for (const f of filas.slice(hi + 1)) {
    const cuenta = digitos(f[c.cuenta]);
    if (!cuenta) continue;
    cuentas.push({ cuenta, alias: S(f[c.alias]), disponible: monto(f[c.disponible]), contable: c.contable >= 0 ? monto(f[c.contable]) : monto(f[c.disponible]), retenciones: c.retenciones >= 0 ? monto(f[c.retenciones]) : 0 });
  }
  if (!cuentas.length) return { ok: false, error: "El archivo no trae ninguna cuenta." };
  // Resumen: fecha y hora del reporte y los totales que informa el banco.
  const res = hResumen ? hojas[hResumen] : [];
  let fecha = "";
  const resumen = {};
  for (const f of res) for (let j = 0; j < (f || []).length; j++) {
    const m = S(f[j]).match(/(\d{2})\/(\d{2})\/(\d{4})\s*-\s*(\d{2}):(\d{2})/);
    if (m && !fecha) fecha = `${m[3]}-${m[2]}-${m[1]}T${m[4]}:${m[5]}`;
    const k = llave(f[j]);
    if (["saldo contable", "saldo disponible", "retenciones"].includes(k)) {
      const v = (f.slice(j + 1).find(x => S(x) !== "")); if (v !== undefined && resumen[k] === undefined) resumen[k] = monto(v);
    }
  }
  const suma = k => cuentas.reduce((a, x) => a + x[k], 0);
  const avisos = [];
  if (resumen["saldo disponible"] !== undefined && resumen["saldo disponible"] !== suma("disponible"))
    avisos.push("La suma de las cuentas no cuadra con el Saldo Disponible del resumen del banco.");
  return {
    ok: true, fecha, cuentas, avisos,
    resumen: { disponible: resumen["saldo disponible"] ?? suma("disponible"), contable: resumen["saldo contable"] ?? suma("contable"), retenciones: resumen["retenciones"] ?? suma("retenciones") }
  };
}

// Agrupa las cuentas por fuente según las cuentas de Configuración ([{ cuenta, nombre, fuente }],
// comparadas por sus dígitos). Devuelve { fuentes: [{ fuente, cuentas, disponible, contable, retenciones }],
// sinFuente: [cuentas], total: { disponible, contable, retenciones } }, ordenadas de mayor a menor saldo.
export function saldosPorFuente(saldo, cuentasConfig = []) {
  const fuenteDe = new Map(cuentasConfig.filter(c => S(c.fuente)).map(c => [digitos(c.cuenta), S(c.fuente)]));
  const grupos = new Map(), sinFuente = [];
  saldo.cuentas.forEach(x => {
    const f = fuenteDe.get(x.cuenta);
    if (!f) { sinFuente.push(x); return }
    if (!grupos.has(f)) grupos.set(f, { fuente: f, cuentas: [], disponible: 0, contable: 0, retenciones: 0 });
    const g = grupos.get(f); g.cuentas.push(x); g.disponible += x.disponible; g.contable += x.contable; g.retenciones += x.retenciones;
  });
  const total = k => saldo.cuentas.reduce((a, x) => a + x[k], 0);
  return {
    fuentes: [...grupos.values()].sort((a, b) => b.disponible - a.disponible || a.fuente.localeCompare(b.fuente)),
    sinFuente: sinFuente.sort((a, b) => b.disponible - a.disponible),
    total: { disponible: total("disponible"), contable: total("contable"), retenciones: total("retenciones") }
  };
}

// Id del documento en Firestore: la fecha y hora del reporte (un mismo reporte no se guarda dos veces).
export const idSaldo = fecha => digitos(fecha);

// ---------------------------------------------------------------------------
// Cuadre con la bitácora: lo pagado en las nóminas del panel entre dos reportes
// de saldos, lo que aún está por pagar y la diferencia con lo que informa el banco.
// ---------------------------------------------------------------------------

// Momento en que un pago sale de la cuenta, como "AAAA-MM-DDTHH:MM": una nómina se
// procesa a las 14:00 de su fecha de pago; una transferencia, a su hora (o al inicio del día).
export const momentoPago = n => {
  const f = S(n.fechaPago || n.fechaCarga); if (!f) return "";
  const h = tipoDe(n) === "transferencia" ? (S(n.horaTef).match(/^\d{1,2}:\d{2}/) || ["00:00"])[0].padStart(5, "0") : "14:00";
  return f.slice(0, 10) + "T" + h;
};

// Pagado por fuente en las nóminas (no anuladas) cuyo pago cae en (desde, hasta]: los pagos
// pagados (un cash por cobrar ya salió de la cuenta) y los que siguen sin resultado (el banco ya
// procesó la nómina); los rechazados vuelven a la cuenta y no cuentan.
export const nominasPagadasEntre = (nominas, desde, hasta) => nominas.filter(n => {
  if (n.estado !== "cargada") return false;
  const t = momentoPago(n);
  return !!t && !(desde && t <= desde) && !(hasta && t > hasta);
});
export function pagadoPorFuente(nominas, desde, hasta) {
  const m = new Map();
  nominasPagadasEntre(nominas, desde, hasta).forEach(n => {
    const v = n.pagos.filter(p => p.estado !== "rechazado").reduce((a, p) => a + p.monto, 0);
    if (v) m.set(n.fuente, (m.get(n.fuente) || 0) + v);
  });
  return m;
}

// Desde cuándo se suma lo pagado: "cuadre" (desde el reporte anterior: con variación y
// diferencia), "mes" o "anio" (del reporte actual) o "todo". Devuelve el límite exclusivo.
export const desdePeriodo = (periodo, actual, anterior) =>
  periodo === "mes" ? actual.fecha.slice(0, 7) + "-00T23:59"
  : periodo === "anio" ? actual.fecha.slice(0, 4) + "-00-00T00:00"
  : periodo === "todo" ? ""
  : anterior ? anterior.fecha : null;

// Por pagar por fuente: lo que todavía no sale de la cuenta según el reporte (`hasta`): nóminas
// generadas, y pagos pendientes de nóminas cargadas que el banco procesa después del reporte.
export function porPagarPorFuente(nominas, hasta = "") {
  const m = new Map();
  nominas.forEach(n => {
    if (n.estado === "anulada" || tipoDe(n) === "transferencia") return;
    if (n.estado === "cargada" && hasta && momentoPago(n) && momentoPago(n) <= hasta) return;
    const v = n.estado === "generada" ? n.total : n.pagos.filter(p => p.estado === "pendiente").reduce((a, p) => a + p.monto, 0);
    if (v) m.set(n.fuente, (m.get(n.fuente) || 0) + v);
  });
  return m;
}

// Una fila por fuente con: disponible (banco), anterior (reporte anterior, si hay), variación,
// pagado en el panel entre los dos reportes, diferencia (variación + pagado: ingresos o
// movimientos fuera del panel), por pagar y libre (disponible − por pagar).
export function cuadreSaldos(actual, anterior, nominas, cuentasConfig = [], periodo = "cuadre") {
  const cuadre = periodo === "cuadre" || !["mes", "anio", "todo"].includes(periodo);
  const desde = desdePeriodo(cuadre ? "cuadre" : periodo, actual, anterior);
  const g = saldosPorFuente(actual, cuentasConfig), ga = cuadre && anterior ? saldosPorFuente(anterior, cuentasConfig) : null;
  const pagadas = desde === null ? [] : nominasPagadasEntre(nominas, desde, actual.fecha);
  const pag = desde === null ? new Map() : pagadoPorFuente(nominas, desde, actual.fecha), xp = porPagarPorFuente(nominas, actual.fecha);
  const fila = f => {
    const a = ga ? ga.fuentes.find(x => x.fuente === f.fuente) : null;
    const anteriorD = ga ? (a ? a.disponible : 0) : null, pagado = pag.get(f.fuente) || 0;
    const variacion = anteriorD === null ? null : f.disponible - anteriorD;
    return { ...f, anterior: anteriorD, variacion, pagado, diferencia: variacion === null ? null : variacion + pagado, porPagar: xp.get(f.fuente) || 0, libre: f.disponible - (xp.get(f.fuente) || 0) };
  };
  const filas = g.fuentes.map(fila);
  // Fuentes con pagos o por pagar en el panel pero sin cuenta asignada: también se muestran.
  new Set([...pag.keys(), ...xp.keys()]).forEach(fu => { if (!filas.some(x => x.fuente === fu)) filas.push(fila({ fuente: fu, cuentas: [], disponible: 0, contable: 0, retenciones: 0, sinCuenta: true })) });
  return { filas, sinFuente: g.sinFuente, total: g.total, desde: cuadre && anterior ? anterior.fecha : "", periodo: cuadre ? "cuadre" : periodo, nominasPagadas: pagadas.length };
}
