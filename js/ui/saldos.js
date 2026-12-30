// Saldos BancoEstado: se sube el Excel "Saldos Consolidados" y se muestra el
// saldo vigente por fuente de financiamiento (cuentas de Configuración) y, contra
// el reporte anterior, lo pagado en el panel y los otros movimientos de la cuenta.

import { st, aFecha, guardarSaldos, guardarConfig } from "../datos.js";
import { leerSaldos, cuadreSaldos, digitos } from "../saldos.js";
import { S, money, fmtISO, nombreDe } from "../formato.js";
import { $, esc, toast, accion, mensajeError, prefs, guardarPrefs, go } from "./comun.js";
import { abrirNomina } from "./paso4.js";

export const fechaHoraTxt = f => f ? `${fmtISO(f.slice(0, 10))} ${f.slice(11, 16)}` : "—";
const corto = f => f ? `${f.slice(8, 10)}/${f.slice(5, 7)} ${f.slice(11, 16)}` : "—";
const cargadoTxt = s => { const d = aFecha(s.createdAt); return `${s.createdBy ? "cargado por " + esc(nombreDe(s.createdBy)) : "cargado"}${d ? " el " + d.toLocaleDateString("es-CL") + " " + d.toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit" }) : ""}` };
const pesos = v => (v < 0 ? "−" : "") + money(Math.abs(v));                       // negativo: −$7.000

// Comparación del último reporte con el anterior y la bitácora (null si no hay saldos).
export const cuadreActual = () => st.saldos[0] ? cuadreSaldos(st.saldos[0], st.saldos[1] || null, st.nominas, st.config.cuentas) : null;

// Otros movimientos: lo que cambió el saldo y el panel no explica (0: todo registrado).
export const celdaOtros = d => d === null ? `<span class="hint">—</span>`
  : d === 0 ? `<span class="tag okk" title="El saldo cambió exactamente lo que se pagó en el panel">Sin otros</span>`
  : `<span class="tag wrn" title="${d > 0 ? "Entró dinero que el panel no registra: ingresos o abonos a la cuenta" : "Salió dinero que el panel no registra: pagos o cargos hechos fuera del panel, o una nómina sin marcar cargada o con otra fecha de carga"}">${d > 0 ? "Entró " : "Salió "}${money(Math.abs(d))}</span>`;

const VISTAS = { cuadre: "Comparar con el reporte anterior", mes: "Pagado en el mes", anio: "Pagado en el año", todo: "Pagado (todo)" };
const ORDENES = { mayor: "Mayor saldo", menor: "Menor saldo", otros: "Más otros movimientos", fuente: "Fuente (A–Z)" };
const ordenar = (filas, k) => filas.slice().sort(
  k === "menor" ? (a, b) => a.disponible - b.disponible
  : k === "otros" ? (a, b) => Math.abs(b.diferencia || 0) - Math.abs(a.diferencia || 0)
  : k === "fuente" ? (a, b) => a.fuente.localeCompare(b.fuente)
  : (a, b) => b.disponible - a.disponible);
// En "saldo anterior − pagado": lo pagado resta; si lo devuelto supera lo pagado, suma.
const restaPagado = v => !v ? "—" : v > 0 ? "−" + money(v) : "+" + money(-v);
const enlaceNom = n => `<a data-abrir-nom="${esc(n.id)}">N° ${n.num}</a>`;

export function init() {
  $("fSaldos").onchange = async e => {
    const file = e.target.files[0]; e.target.value = "";
    if (!file) return;
    try {
      if (typeof XLSX === "undefined") throw new Error("no se pudo cargar el lector de Excel");
      const wb = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: false });
      const hojas = Object.fromEntries(wb.SheetNames.map(n => [n, XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: "" })]));
      const s = leerSaldos(hojas);
      if (!s.ok) { toast(s.error); return }
      if (!s.fecha) { toast("El archivo no trae la fecha y hora del reporte (hoja Resumen). Descárgalo de nuevo desde Saldos Consolidados."); return }
      if (st.saldos.some(x => x.fecha === s.fecha)) { toast(`Los saldos al ${fechaHoraTxt(s.fecha)} ya estaban cargados.`); return }
      await guardarSaldos(s, file.name);
      toast(`Saldos actualizados al ${fechaHoraTxt(s.fecha)}: ${s.cuentas.length} cuentas, disponible ${money(s.resumen.disponible)}` + (s.avisos.length ? ". " + s.avisos.join(" ") : ""));
    } catch (err) {
      toast("No se pudieron cargar los saldos: " + mensajeError(err) + (err && err.code === "permission-denied" ? ". Falta publicar en Firebase las reglas con el bloque pago_saldos." : ""));
    }
  };
}

export function renderSaldos() {
  const info = $("saldosInfo"), box = $("saldosVista");
  if (st.saldosError) {
    info.innerHTML = `<span class="tag err">Sin acceso</span> Firestore no deja leer los saldos. Publica en Firebase las reglas con el bloque <b>pago_saldos</b>.`;
    box.innerHTML = ""; return;
  }
  const s = st.saldos[0];
  if (!s) {
    info.innerHTML = `Aún no se cargan saldos. En BancoEstado descarga <b>Saldos Consolidados</b> en Excel y súbelo con <b>Actualizar saldos</b>.`;
    box.innerHTML = ""; return;
  }
  const ant = st.saldos[1] || null;
  let vista = VISTAS[prefs.saldosPeriodo] ? prefs.saldosPeriodo : "cuadre";
  if (vista === "cuadre" && !ant) vista = "mes";                                   // sin reporte anterior no hay comparación
  const c = cuadreSaldos(s, ant, st.nominas, st.config.cuentas, vista);
  const orden = ORDENES[prefs.saldosOrden] ? prefs.saldosOrden : "mayor", detalle = !!prefs.saldosCuentas;
  const comparar = vista === "cuadre";
  info.innerHTML = `Saldos al <b>${esc(fechaHoraTxt(s.fecha))}</b> según BancoEstado · ${cargadoTxt(s)}${ant ? ` · reporte anterior: ${esc(fechaHoraTxt(ant.fecha))}` : ""}`;
  const disponible = c.total.disponible, pagado = c.filas.reduce((a, f) => a + f.pagado, 0);
  // Totales de todas las cuentas (también las sin fuente): anterior − pagado ± otros = actual.
  const antTotal = ant ? ant.cuentas.reduce((a, x) => a + x.disponible, 0) : 0;
  const otros = comparar ? disponible - antTotal + pagado : null;
  const generadas = c.filas.flatMap(f => f.generadas.map(n => ({ ...n, fuente: f.fuente })));
  const pagTit = { cuadre: `Pagado en el panel desde el ${corto(c.desde)}`, mes: "Pagado en el mes", anio: "Pagado en el año", todo: "Pagado en el panel (todo)" }[vista];
  // Cada cuenta con su fuente, que se puede cambiar (queda en las cuentas de Configuración).
  const opciones = sel => `<option value="">${sel ? "Sin fuente" : "Asignar fuente…"}</option>` + [...new Set([...st.config.fuentes, ...(sel ? [sel] : [])])].map(f => `<option${f === sel ? " selected" : ""}>${esc(f)}</option>`).join("");
  const cols = comparar ? 5 : 3;
  const cuenta = (x, fuente) => `<tr class="sub"><td><span class="cta">${esc(x.alias || "Sin alias")}</span> <span class="mono hint">${esc(x.cuenta)}</span>
    <select class="inl" data-sfu="${esc(x.cuenta)}" aria-label="Fuente de la cuenta ${esc(x.cuenta)}">${opciones(fuente)}</select></td>
    ${comparar ? `<td></td><td></td><td></td>` : ""}<td class="num">${money(x.disponible)}</td>${comparar ? "" : "<td></td>"}</tr>`;
  const nominasDe = f => f.pagadoNominas.length ? `<tr class="sub pp"><td colspan="${cols}">Pagado: ${f.pagadoNominas.map(n => `${enlaceNom(n)} <span class="hint">${n.tipo === "transferencia" ? "transferencia del " + esc(fmtISO(n.fechaPago)) : "cargada el " + esc(fmtISO(n.fechaCarga))}</span> ${pesos(n.monto)}`).join(" · ")}</td></tr>` : "";
  const filas = ordenar(c.filas, orden).map(f => (comparar
      ? `<tr class="fu"><td><b>${esc(f.fuente)}</b>${f.sinCuenta ? ` <span class="tag wrn" title="Hay pagos de esta fuente en el panel, pero ninguna cuenta del reporte tiene esta fuente asignada">sin cuenta</span>` : ""}</td>
        <td class="num">${money(f.anterior || 0)}</td><td class="num">${restaPagado(f.pagado)}</td><td class="num">${celdaOtros(f.diferencia)}</td><td class="num"><b>${money(f.disponible)}</b></td></tr>`
      : `<tr class="fu"><td><b>${esc(f.fuente)}</b>${f.sinCuenta ? ` <span class="tag wrn">sin cuenta</span>` : ""}</td><td class="num"><b>${money(f.disponible)}</b></td><td class="num">${f.pagado ? pesos(f.pagado) : "—"}</td></tr>`)
    + (detalle ? nominasDe(f) + f.cuentas.map(x => cuenta(x, f.fuente)).join("") : "")).join("");
  const sin = c.sinFuente.length ? `<tr class="fu"><td><b>Sin fuente asignada</b> <span class="hint">elige la fuente de cada cuenta</span></td>${comparar ? `<td></td><td></td><td></td>` : ""}<td class="num"><b>${money(c.sinFuente.reduce((a, x) => a + x.disponible, 0))}</b></td>${comparar ? "" : "<td></td>"}</tr>` + c.sinFuente.map(x => cuenta(x, "")).join("") : "";
  const conOtros = comparar ? c.filas.filter(f => f.diferencia).length : 0;
  const aviso = generadas.length ? `<div class="aviso"><b>${generadas.length} nómina${generadas.length > 1 ? "s" : ""} generada${generadas.length > 1 ? "s" : ""} sin marcar como cargada${generadas.length > 1 ? "s" : ""}</b>: ${generadas.map(n => `${enlaceNom(n)} ${esc(n.fuente)} ${money(n.total)}`).join(" · ")}. Si ya la${generadas.length > 1 ? "s" : ""} subiste a BancoEstado, márcala${generadas.length > 1 ? "s" : ""} como cargada${generadas.length > 1 ? "s" : ""} con su fecha de carga: el banco ya descontó sus fondos del saldo y así el panel la${generadas.length > 1 ? "s" : ""} cuenta como pagada${generadas.length > 1 ? "s" : ""}.</div>` : "";
  box.innerHTML = `<div class="kpis">
      <div class="kpi hero"><span class="kpi-t">Saldo disponible</span><b>${money(disponible)}</b><small>${s.cuentas.length} cuentas, al ${esc(fechaHoraTxt(s.fecha))}${c.total.retenciones ? " · retenciones " + money(c.total.retenciones) : ""}</small></div>
      <div class="kpi"><span class="kpi-t">${esc(pagTit)}</span><b>${pesos(pagado)}</b><small>${c.nominasPagadas} nómina${c.nominasPagadas === 1 ? "" : "s"} o transferencia${c.nominasPagadas === 1 ? "" : "s"} del panel</small></div>
      ${comparar ? `<div class="kpi"><span class="kpi-t">Otros movimientos</span><b>${otros === 0 ? "Sin otros" : (otros > 0 ? "Entró " : "Salió ") + money(Math.abs(otros))}</b><small>${conOtros ? `en ${conOtros} fuente${conOtros > 1 ? "s" : ""}: lo que el panel no registra` : "el saldo cambió solo por lo pagado en el panel"}</small></div>`
        : `<div class="kpi"><span class="kpi-t">Nóminas generadas</span><b>${money(generadas.reduce((a, n) => a + n.total, 0))}</b><small>${generadas.length} sin marcar como cargadas</small></div>`}
    </div>
    ${aviso}
    <div class="bar" style="margin-top:12px">
      <label class="toggle" style="color:var(--muted)">Ver <select id="saldosPeriodo">${Object.entries(VISTAS).filter(([k]) => k !== "cuadre" || ant).map(([k, t]) => `<option value="${k}"${k === vista ? " selected" : ""}>${t}</option>`).join("")}</select></label>
      <label class="toggle" style="color:var(--muted)">Ordenar por <select id="saldosOrden">${Object.entries(ORDENES).filter(([k]) => k !== "otros" || comparar).map(([k, t]) => `<option value="${k}"${k === orden ? " selected" : ""}>${t}</option>`).join("")}</select></label>
      <label class="toggle" style="color:var(--muted)"><input type="checkbox" id="saldosCuentas"${detalle ? " checked" : ""}> Ver detalle (nóminas pagadas y cuentas)</label>
    </div>
    <div class="tablebox"><table class="saldos"><thead><tr><th>Fuente</th>${comparar
        ? `<th style="text-align:right">Saldo al ${esc(corto(c.desde))}</th><th style="text-align:right" title="Lo que salió en las nóminas y transferencias del panel entre los dos reportes">Pagado en el panel</th><th style="text-align:right" title="Lo que cambió el saldo y el panel no explica">Otros movimientos</th><th style="text-align:right">Saldo al ${esc(corto(s.fecha))}</th>`
        : `<th style="text-align:right">Saldo disponible</th><th style="text-align:right">${esc(pagTit)}</th>`}</tr></thead>
      <tbody>${filas}${sin}</tbody>
      <tfoot><tr><td><b>Total</b></td>${comparar
        ? `<td class="num">${money(antTotal)}</td><td class="num">${restaPagado(pagado)}</td><td class="num">${celdaOtros(otros)}</td><td class="num"><b>${money(disponible)}</b></td>`
        : `<td class="num"><b>${money(disponible)}</b></td><td class="num">${pesos(pagado)}</td>`}</tr></tfoot></table></div>
    <p class="hint" style="margin-top:8px">${comparar ? `Cómo se lee: <b>saldo al ${esc(corto(c.desde))} − pagado en el panel ± otros movimientos = saldo al ${esc(corto(s.fecha))}</b>. Otros movimientos es lo que entró o salió de la cuenta sin pasar por el panel (ingresos, pagos o cargos hechos fuera, o una nómina sin marcar cargada o con otra fecha de carga). ` : ""}Una nómina descuenta el saldo el día en que se carga en BancoEstado (el banco provisiona sus fondos) y sus rechazos vuelven a las 14:00 de su fecha de pago; una transferencia sale a su hora.</p>`;
  box.querySelectorAll("[data-abrir-nom]").forEach(a => a.onclick = () => { abrirNomina(a.dataset.abrirNom); go(4) });
  $("saldosPeriodo").onchange = () => { prefs.saldosPeriodo = $("saldosPeriodo").value; guardarPrefs(); renderSaldos() };
  $("saldosOrden").onchange = () => { prefs.saldosOrden = $("saldosOrden").value; guardarPrefs(); renderSaldos() };
  $("saldosCuentas").onchange = () => { prefs.saldosCuentas = $("saldosCuentas").checked; guardarPrefs(); renderSaldos() };
  box.querySelectorAll("[data-sfu]").forEach(sel => sel.onchange = () => {
    const fuente = sel.value;
    const x = s.cuentas.find(k => k.cuenta === sel.dataset.sfu);
    const cuentas = st.config.cuentas.some(k => digitos(k.cuenta) === x.cuenta)
      ? st.config.cuentas.map(k => digitos(k.cuenta) === x.cuenta ? { ...k, fuente } : k)
      : [...st.config.cuentas, { cuenta: x.cuenta, nombre: S(x.alias), fuente }];
    accion(sel, async () => { await guardarConfig({ cuentas }); toast(`${x.alias || "Cuenta " + x.cuenta}: ${fuente ? "fuente " + fuente : "sin fuente"}`) });
  });
}

// Franja de saldos en la Bitácora: saldo disponible por fuente (clic filtra la bitácora por esa
// fuente); con una fuente elegida, su detalle.
export function htmlSaldosBitacora(fuenteSel) {
  const c = cuadreActual(); if (!c) return "";
  const filas = c.filas.slice().sort((a, b) => a.fuente.localeCompare(b.fuente));
  const f = fuenteSel && fuenteSel !== "*" ? c.filas.find(x => x.fuente === fuenteSel) : null;
  const chips = filas.map(x => `<button class="chip${x.fuente === fuenteSel ? " on" : ""}" data-sfuente="${esc(x.fuente)}" title="Saldo disponible al ${esc(fechaHoraTxt(st.saldos[0].fecha))}">${esc(x.fuente)} <b>${money(x.disponible)}</b></button>`).join("");
  const det = f ? `<p class="hint" style="margin:6px 0 0"><b>${esc(f.fuente)}</b>: saldo disponible ${money(f.disponible)}${c.desde ? ` · pagado en el panel desde el ${esc(corto(c.desde))}: ${pesos(f.pagado)} · otros movimientos ` + celdaOtros(f.diferencia) : ""}${f.generadas.length ? ` · ${f.generadas.length} nómina${f.generadas.length > 1 ? "s" : ""} generada${f.generadas.length > 1 ? "s" : ""} sin marcar cargada${f.generadas.length > 1 ? "s" : ""} (${money(f.generadas.reduce((a, n) => a + n.total, 0))})` : ""}</p>` : "";
  return `<div class="saldosbit"><span class="hint">Saldo disponible por fuente al ${esc(fechaHoraTxt(st.saldos[0].fecha))} <a data-go-saldos>ver saldos</a></span><div class="chips">${chips}</div>${det}</div>`;
}

// Línea para el detalle de una nómina sin pagar: saldo de su fuente. Una cargada ya está
// provisionada (el saldo disponible la descuenta); una generada, si aún no se sube, todavía no.
export function htmlSaldoNomina(n) {
  const c = cuadreActual(); if (!c) return "";
  const f = c.filas.find(x => x.fuente === n.fuente);
  if (!f) return `<p class="hint" style="margin-top:8px">La fuente ${esc(n.fuente)} no tiene cuentas asignadas en Saldos.</p>`;
  const al = esc(fechaHoraTxt(st.saldos[0].fecha));
  if (n.estado === "cargada") return `<p class="hint" style="margin-top:8px">Saldo disponible de <b>${esc(n.fuente)}</b> al ${al}: ${money(f.disponible)}. Esta nómina ya está cargada: BancoEstado provisiona sus fondos al cargarla, así que ese saldo ya la descuenta.</p>`;
  const queda = f.disponible - n.total;
  return `<p class="hint" style="margin-top:8px">Saldo disponible de <b>${esc(n.fuente)}</b> al ${al}: ${money(f.disponible)}. Al cargar esta nómina (${money(n.total)}) quedaría <b class="${queda < 0 ? "neg" : ""}">${pesos(queda)}</b>${queda < 0 ? ` <span class="tag err">no alcanza</span>` : ""}. Si ya la subiste a BancoEstado, el banco ya la descontó: márcala como cargada.</p>`;
}
