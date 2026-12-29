// Saldos BancoEstado: se sube el Excel "Saldos Consolidados" y se muestra el
// saldo vigente por fuente de financiamiento (cuentas de Configuración),
// cuadrado con lo pagado en las nóminas del panel entre dos reportes.

import { st, aFecha, guardarSaldos, guardarConfig } from "../datos.js";
import { leerSaldos, cuadreSaldos, digitos } from "../saldos.js";
import { S, money, fmtISO, nombreDe } from "../formato.js";
import { $, esc, toast, accion, mensajeError, prefs, guardarPrefs, go } from "./comun.js";
import { abrirNomina } from "./paso4.js";

export const fechaHoraTxt = f => f ? `${fmtISO(f.slice(0, 10))} ${f.slice(11, 16)}` : "—";
const cargadoTxt = s => { const d = aFecha(s.createdAt); return `${s.createdBy ? "cargado por " + esc(nombreDe(s.createdBy)) : "cargado"}${d ? " el " + d.toLocaleDateString("es-CL") + " " + d.toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit" }) : ""}` };
const signo = v => (v > 0 ? "+" : v < 0 ? "−" : "") + money(Math.abs(v));
const pesos = v => (v < 0 ? "−" : "") + money(Math.abs(v));                       // negativo: −$7.000

// Cuadre del último reporte con el anterior y la bitácora (null si no hay saldos).
export const cuadreActual = () => st.saldos[0] ? cuadreSaldos(st.saldos[0], st.saldos[1] || null, st.nominas, st.config.cuentas) : null;

// Diferencia entre lo que cambió el saldo y lo pagado en el panel: 0 cuadra.
export const celdaDiferencia = d => d === null ? `<span class="hint">—</span>`
  : d === 0 ? `<span class="tag okk">Cuadra</span>`
  : `<span class="tag wrn" title="${d > 0 ? "Entró más de lo que explica el panel: ingresos u otros abonos a la cuenta" : "Salió más de lo pagado en el panel: pagos o cargos hechos fuera del panel"}">${signo(d)}</span>`;

const PERIODOS = { cuadre: "Entre reportes (cuadre)", mes: "En el mes", anio: "En el año", todo: "Todo" };
const ORDENES = { mayor: "Mayor saldo disponible", menor: "Menor saldo disponible", libre: "Menor saldo libre", diferencia: "Mayor diferencia", fuente: "Fuente (A–Z)" };
const ordenar = (filas, k) => filas.slice().sort(
  k === "menor" ? (a, b) => a.disponible - b.disponible
  : k === "libre" ? (a, b) => a.libre - b.libre
  : k === "diferencia" ? (a, b) => Math.abs(b.diferencia || 0) - Math.abs(a.diferencia || 0)
  : k === "fuente" ? (a, b) => a.fuente.localeCompare(b.fuente)
  : (a, b) => b.disponible - a.disponible);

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
  const periodo = PERIODOS[prefs.saldosPeriodo] ? prefs.saldosPeriodo : "cuadre";
  const c = cuadreSaldos(s, st.saldos[1] || null, st.nominas, st.config.cuentas, periodo), ant = st.saldos[1];
  const orden = ORDENES[prefs.saldosOrden] ? prefs.saldosOrden : "mayor", verCuentas = !!prefs.saldosCuentas;
  info.innerHTML = `Saldos al <b>${esc(fechaHoraTxt(s.fecha))}</b> según BancoEstado · ${cargadoTxt(s)}${ant ? ` · reporte anterior: ${esc(fechaHoraTxt(ant.fecha))}` : ""}`;
  const porPagar = c.filas.reduce((a, f) => a + f.porPagar, 0), disponible = c.total.disponible;
  // Cada cuenta con su fuente, que se puede cambiar (queda en las cuentas de Configuración).
  const opciones = sel => `<option value="">${sel ? "Sin fuente" : "Asignar fuente…"}</option>` + [...new Set([...st.config.fuentes, ...(sel ? [sel] : [])])].map(f => `<option${f === sel ? " selected" : ""}>${esc(f)}</option>`).join("");
  const cuenta = (x, fuente) => `<tr class="sub"><td><span class="cta">${esc(x.alias || "Sin alias")}</span> <span class="mono hint">${esc(x.cuenta)}</span></td><td class="num">${money(x.disponible)}</td>
    <td colspan="5"><select class="inl" data-sfu="${esc(x.cuenta)}" aria-label="Fuente de la cuenta ${esc(x.cuenta)}">${opciones(fuente)}</select></td></tr>`;
  const conAnt = !!c.desde, conPagado = periodo !== "cuadre" || conAnt;
  const pagadoTit = { cuadre: conAnt ? "Pagado desde " + esc(fechaHoraTxt(c.desde)) : "Pagado entre reportes", mes: "Pagado en el mes", anio: "Pagado en el año", todo: "Pagado (todo)" }[periodo];
  const filas = ordenar(c.filas, orden).map(f => `<tr class="fu"><td><b>${esc(f.fuente)}</b>${f.sinCuenta ? ` <span class="tag wrn" title="Hay pagos de esta fuente en el panel, pero ninguna cuenta del reporte tiene esta fuente asignada">sin cuenta</span>` : ""}</td>
      <td class="num"><b>${money(f.disponible)}</b></td><td class="num">${f.porPagar ? money(f.porPagar) : "—"}</td><td class="num"><b class="${f.libre < 0 ? "neg" : ""}">${pesos(f.libre)}</b></td>
      <td class="num">${conPagado ? (f.pagado ? money(f.pagado) : "—") : "—"}</td><td class="num">${f.variacion === null ? "—" : signo(f.variacion)}</td><td class="num">${celdaDiferencia(f.diferencia)}</td></tr>` +
    // Qué nóminas suman lo por pagar: una generada que ya se subió al banco hay que marcarla cargada.
    (f.porPagarNominas.length ? `<tr class="sub pp"><td colspan="7">Por pagar: ${f.porPagarNominas.map(n => `<a data-abrir-nom="${esc(n.id)}">N° ${n.num}</a> ${n.estado === "generada" ? `<span class="tag wrn">generada</span>` : `<span class="tag neu">cargada el ${esc(fmtISO(n.fechaCarga))}</span>`} ${money(n.total)}`).join(" · ")}${f.porPagarNominas.some(n => n.estado === "generada") ? ` <span class="hint">— si ya la subiste a BancoEstado, márcala como cargada: el banco ya provisionó sus fondos y dejará de restarse.</span>` : ""}</td></tr>` : "") +
    (verCuentas ? f.cuentas.map(x => cuenta(x, f.fuente)).join("") : "")).join("");
  const sin = c.sinFuente.length ? `<tr class="fu"><td><b>Sin fuente asignada</b> <span class="hint">elige la fuente de cada cuenta</span></td><td class="num"><b>${money(c.sinFuente.reduce((a, x) => a + x.disponible, 0))}</b></td><td colspan="5"></td></tr>` + c.sinFuente.map(x => cuenta(x, "")).join("") : "";
  const dif = c.filas.filter(f => f.diferencia).length;
  box.innerHTML = `<div class="kpis">
      <div class="kpi hero"><span class="kpi-t">Saldo disponible</span><b>${money(disponible)}</b><small>${s.cuentas.length} cuentas, al ${esc(fechaHoraTxt(s.fecha))}${c.total.retenciones ? " · retenciones " + money(c.total.retenciones) : ""}</small></div>
      <div class="kpi"><span class="kpi-t">Por pagar en nóminas</span><b>${money(porPagar)}</b><small>nóminas generadas que aún no se suben al banco (una cargada ya está provisionada)</small></div>
      <div class="kpi"><span class="kpi-t">Saldo libre</span><b class="${disponible - porPagar < 0 ? "neg" : ""}">${pesos(disponible - porPagar)}</b><small>disponible menos lo por pagar</small></div>
    </div>
    <div class="bar" style="margin-top:12px">
      <label class="toggle" style="color:var(--muted)">Ordenar por <select id="saldosOrden">${Object.entries(ORDENES).map(([k, t]) => `<option value="${k}"${k === orden ? " selected" : ""}>${t}</option>`).join("")}</select></label>
      <label class="toggle" style="color:var(--muted)" title="Entre reportes muestra el cuadre (variación del saldo y diferencia); los demás, solo el total pagado en el panel">Pagado <select id="saldosPeriodo">${Object.entries(PERIODOS).map(([k, t]) => `<option value="${k}"${k === periodo ? " selected" : ""}>${t}</option>`).join("")}</select></label>
      <label class="toggle" style="color:var(--muted)"><input type="checkbox" id="saldosCuentas"${verCuentas ? " checked" : ""}> Ver cuentas y cambiar su fuente</label>
      <span class="sp"></span>
      <span class="hint">${periodo !== "cuadre" ? "El cuadre se ve con Pagado entre reportes" : conAnt ? (dif ? `${dif} fuente${dif > 1 ? "s" : ""} con diferencia` : "Todas las fuentes cuadran con lo pagado en el panel") : "Con un segundo reporte se ve el cuadre con lo pagado"}</span>
    </div>
    <div class="tablebox"><table class="saldos"><thead><tr><th>Fuente</th><th style="text-align:right">Saldo disponible</th><th style="text-align:right">Por pagar</th><th style="text-align:right">Saldo libre</th>
      <th style="text-align:right" title="Pagado en las nóminas y transferencias del panel en el período elegido, hasta este reporte">${pagadoTit}</th><th style="text-align:right" title="Saldo disponible de este reporte menos el del anterior">Variación del saldo</th><th style="text-align:right" title="Variación del saldo más lo pagado en el panel: lo que el panel no explica (ingresos, pagos o cargos fuera del panel)">Diferencia</th></tr></thead>
      <tbody>${filas}${sin}</tbody>
      <tfoot><tr><td><b>Total</b></td><td class="num"><b>${money(disponible)}</b></td><td class="num">${money(porPagar)}</td><td class="num"><b>${pesos(disponible - porPagar)}</b></td>
        <td class="num">${conPagado ? money(c.filas.reduce((a, f) => a + f.pagado, 0)) : "—"}</td><td class="num">${conAnt ? signo(c.filas.reduce((a, f) => a + (f.variacion || 0), 0)) : "—"}</td><td class="num">${conAnt ? celdaDiferencia(c.filas.reduce((a, f) => a + (f.diferencia || 0), 0)) : "—"}</td></tr></tfoot></table></div>
    <p class="hint" style="margin-top:8px">${conPagado ? `<b>${c.nominasPagadas} nómina${c.nominasPagadas === 1 ? "" : "s"} o transferencia${c.nominasPagadas === 1 ? "" : "s"}</b> del panel con pago ${periodo === "cuadre" ? `entre el ${esc(fechaHoraTxt(c.desde))} y el ${esc(fechaHoraTxt(s.fecha))}` : periodo === "mes" ? "en el mes, hasta el " + esc(fechaHoraTxt(s.fecha)) : periodo === "anio" ? "en el año, hasta el " + esc(fechaHoraTxt(s.fecha)) : "hasta el " + esc(fechaHoraTxt(s.fecha))}. ` : ""}Pagado: lo que movieron la cuenta las nóminas y transferencias del panel. Una nómina sale completa al cargarla (BancoEstado provisiona los fondos) y sus rechazos vuelven a las 14:00 de su fecha de pago; un cash no cobrado vuelve al devolverse; una transferencia sale a su hora. Diferencia = variación del saldo + pagado entre los dos reportes: si no es cero, entró o salió dinero que el panel no registra.</p>`;
  $("saldosOrden").onchange = () => { prefs.saldosOrden = $("saldosOrden").value; guardarPrefs(); renderSaldos() };
  box.querySelectorAll("[data-abrir-nom]").forEach(a => a.onclick = () => { abrirNomina(a.dataset.abrirNom); go(4) });
  $("saldosPeriodo").onchange = () => { prefs.saldosPeriodo = $("saldosPeriodo").value; guardarPrefs(); renderSaldos() };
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

// Franja de saldos en la Bitácora: saldo libre por fuente (clic filtra la bitácora por esa fuente);
// con una fuente elegida, su detalle.
export function htmlSaldosBitacora(fuenteSel) {
  const c = cuadreActual(); if (!c) return "";
  const filas = c.filas.slice().sort((a, b) => a.fuente.localeCompare(b.fuente));
  const f = fuenteSel && fuenteSel !== "*" ? c.filas.find(x => x.fuente === fuenteSel) : null;
  const chips = filas.map(x => `<button class="chip${x.fuente === fuenteSel ? " on" : ""}${x.libre < 0 ? " neg" : ""}" data-sfuente="${esc(x.fuente)}" title="Disponible ${money(x.disponible)} · por pagar ${money(x.porPagar)}">${esc(x.fuente)} <b>${pesos(x.libre)}</b></button>`).join("");
  const det = f ? `<p class="hint" style="margin:6px 0 0"><b>${esc(f.fuente)}</b>: disponible ${money(f.disponible)} · por pagar ${money(f.porPagar)} · <b>saldo libre ${pesos(f.libre)}</b>${c.desde ? ` · pagado desde ${esc(fechaHoraTxt(c.desde))}: ${money(f.pagado)} · variación del saldo ${signo(f.variacion)} · diferencia ` + celdaDiferencia(f.diferencia) : ""}</p>` : "";
  return `<div class="saldosbit"><span class="hint">Saldo libre por fuente al ${esc(fechaHoraTxt(st.saldos[0].fecha))} <a data-go-saldos>ver saldos</a></span><div class="chips">${chips}</div>${det}</div>`;
}

// Línea para el detalle de una nómina sin pagar: saldo de su fuente. Una cargada ya está
// provisionada (el saldo disponible la descuenta); una generada se resta como por pagar.
export function htmlSaldoNomina(n) {
  const c = cuadreActual(); if (!c) return "";
  const f = c.filas.find(x => x.fuente === n.fuente);
  if (!f) return `<p class="hint" style="margin-top:8px">La fuente ${esc(n.fuente)} no tiene cuentas asignadas en Saldos.</p>`;
  const al = esc(fechaHoraTxt(st.saldos[0].fecha));
  if (n.estado === "cargada") return `<p class="hint" style="margin-top:8px">Saldo de <b>${esc(n.fuente)}</b> al ${al}: disponible ${money(f.disponible)}. Esta nómina ya está cargada: BancoEstado provisiona sus fondos al cargarla, así que ese saldo ya la descuenta.</p>`;
  return `<p class="hint" style="margin-top:8px">Saldo de <b>${esc(n.fuente)}</b> al ${al}: disponible ${money(f.disponible)}, por pagar en nóminas generadas de la fuente ${money(f.porPagar)} (incluye esta) · <b class="${f.libre < 0 ? "neg" : ""}">saldo libre ${pesos(f.libre)}</b>${f.libre < 0 ? ` <span class="tag err">no alcanza</span>` : ""}</p>`;
}
