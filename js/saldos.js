// Saldos de las cuentas en BancoEstado: el Excel "Saldos Consolidados" que se
// descarga del banco (hojas "Resumen" y "Registros CCT") se lee aquí y se
// agrupa por fuente de financiamiento según las cuentas de Configuración.
// Funciones puras (sin DOM ni Firestore), se prueban en Node (tests/formato.test.mjs).

import { S, parseMonto } from "./formato.js";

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
