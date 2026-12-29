// Saldos BancoEstado: se sube el Excel "Saldos Consolidados" y se muestra el
// saldo vigente por fuente de financiamiento (cuentas de Configuración).

import { st, aFecha, guardarSaldos, guardarConfig } from "../datos.js";
import { leerSaldos, saldosPorFuente, digitos } from "../saldos.js";
import { S, money, fmtISO, nombreDe } from "../formato.js";
import { $, esc, toast, accion, mensajeError } from "./comun.js";

const fechaHoraTxt = f => f ? `${fmtISO(f.slice(0, 10))} ${f.slice(11, 16)}` : "—";
const cargadoTxt = s => { const d = aFecha(s.createdAt); return `${s.createdBy ? "cargado por " + esc(nombreDe(s.createdBy)) : "cargado"}${d ? " el " + d.toLocaleDateString("es-CL") + " " + d.toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit" }) : ""}` };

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
  const g = saldosPorFuente(s, st.config.cuentas);
  const ant = st.saldos[1];
  info.innerHTML = `Saldos al <b>${esc(fechaHoraTxt(s.fecha))}</b> según BancoEstado · ${cargadoTxt(s)}${ant ? ` · carga anterior: ${esc(fechaHoraTxt(ant.fecha))}` : ""}`;
  const fila = (x, extra = "") => `<tr class="sub"><td></td><td><span class="hint">${esc(x.alias || "Sin alias")}</span> <span class="mono hint">${esc(x.cuenta)}</span>${extra}</td><td class="num">${money(x.disponible)}</td><td class="num">${money(x.contable)}</td><td class="num">${x.retenciones ? money(x.retenciones) : "—"}</td></tr>`;
  const grupos = g.fuentes.map(f => `<tr><td><b>${esc(f.fuente)}</b></td><td class="hint">${f.cuentas.length} cuenta${f.cuentas.length > 1 ? "s" : ""}</td><td class="num"><b>${money(f.disponible)}</b></td><td class="num">${money(f.contable)}</td><td class="num">${f.retenciones ? money(f.retenciones) : "—"}</td></tr>` + f.cuentas.map(x => fila(x)).join("")).join("");
  const opciones = `<option value="">Asignar fuente…</option>` + st.config.fuentes.map(f => `<option>${esc(f)}</option>`).join("");
  const sin = g.sinFuente.length ? `<tr><td><b>Sin fuente asignada</b></td><td class="hint">${g.sinFuente.length} cuenta${g.sinFuente.length > 1 ? "s" : ""}: asigna su fuente y queda guardada en Configuración</td><td class="num"><b>${money(g.sinFuente.reduce((a, x) => a + x.disponible, 0))}</b></td><td class="num">${money(g.sinFuente.reduce((a, x) => a + x.contable, 0))}</td><td class="num"></td></tr>` +
    g.sinFuente.map(x => fila(x, ` <select class="inl" data-sfu="${esc(x.cuenta)}" aria-label="Fuente de la cuenta ${esc(x.cuenta)}">${opciones}</select>`)).join("") : "";
  box.innerHTML = `<div class="kpis">
      <div class="kpi hero"><span class="kpi-t">Saldo disponible</span><b>${money(g.total.disponible)}</b><small>${s.cuentas.length} cuentas, al ${esc(fechaHoraTxt(s.fecha))}</small></div>
      <div class="kpi"><span class="kpi-t">Saldo contable</span><b>${money(g.total.contable)}</b><small>según BancoEstado</small></div>
      <div class="kpi"><span class="kpi-t">Retenciones</span><b>${money(g.total.retenciones)}</b><small>${g.fuentes.length} fuente${g.fuentes.length === 1 ? "" : "s"} con cuentas asignadas</small></div>
    </div>
    <div class="tablebox"><table class="saldos"><thead><tr><th>Fuente</th><th>Cuentas</th><th style="text-align:right">Saldo disponible</th><th style="text-align:right">Saldo contable</th><th style="text-align:right">Retenciones</th></tr></thead>
      <tbody>${grupos}${sin}</tbody>
      <tfoot><tr><td><b>Total</b></td><td></td><td class="num"><b>${money(g.total.disponible)}</b></td><td class="num"><b>${money(g.total.contable)}</b></td><td class="num">${g.total.retenciones ? money(g.total.retenciones) : "—"}</td></tr></tfoot></table></div>`;
  // Asignar la fuente de una cuenta: se guarda en las cuentas de Configuración (las mismas de las transferencias).
  box.querySelectorAll("[data-sfu]").forEach(sel => sel.onchange = () => {
    const fuente = sel.value; if (!fuente) return;
    const x = s.cuentas.find(c => c.cuenta === sel.dataset.sfu);
    const cuentas = st.config.cuentas.some(c => digitos(c.cuenta) === x.cuenta)
      ? st.config.cuentas.map(c => digitos(c.cuenta) === x.cuenta ? { ...c, fuente } : c)
      : [...st.config.cuentas, { cuenta: x.cuenta, nombre: S(x.alias), fuente }];
    accion(sel, async () => { await guardarConfig({ cuentas }); toast(`Cuenta ${x.cuenta} (${x.alias}): fuente ${fuente}`) });
  });
}
