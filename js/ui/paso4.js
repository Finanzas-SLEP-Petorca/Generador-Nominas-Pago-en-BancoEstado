// Paso 4: bitácora de nóminas, resultado del banco e historial.

import { M_TIPO, EST_PAGO, M_BANCO } from "../catalogos.js";
import { S, normRut, fmtRut, money, fmtFecha, fmtISO, isoLocal, todayISO, resultadoDesde, fmtDue, diaHabilSiguiente, esHabil, nombreDe, nomStatus, nombreNomina, toTxt, today, reportePagos, reporteHojas, reporteNominaHojas, nombreReporteNomina, esCobroCaja, porCobrar, noCobrado, tipoDe, TIPOS_REGISTRO, conDocumentos, conAbonos } from "../formato.js";
import { bankWorkbook, abonosWorkbook, libroReporte, libroDetalle } from "../excel.js";
import { filasDetalle, partesDetalle, nombreDetalle, puedeDetalle } from "../detalle.js";
import { pdfReporte, pdfNomina, cargarPdf } from "../pdf.js";
import { M_FORMA_ABONO } from "../catalogos.js";
import { st, aFecha, suscribirHistorial, cargarNomina, guardarCarga, deshacerCarga, resultadoPago, pagarPendientes, cobroPago, volverPendientes, anularNomina, editarTransferencia, aplicarResultadosBanco, registrarNominaBanco, cambiarFuente, completarFolios, exportarRespaldo } from "../datos.js";
import { leerArchivoBanco, repartir } from "../conciliar.js";
import { nominaDesdeReporte, sinFolio, planFolios } from "../registrar.js";
import { cruzarMisNominas, barridoHojas, CATEGORIAS } from "../barrido.js";
import { htmlSaldosBitacora, htmlSaldoNomina } from "./saldos.js";
import { $, esc, toast, accion, descargar, prefs, guardarPrefs, mensajeError, go } from "./comun.js";
import { fechaHora } from "./paso1.js";

let openNom = null, bitView = "", detallePendiente = false;
let conc = null;   // lectura del reporte del banco pendiente de aplicar
let histNom = { id: null, lista: [], baja: null };

const esAbonos = n => n.tipo === "abonos";
// Convenio y nombre en BancoEstado de una nómina: los guardados, o el convenio de la
// última nómina del mismo tipo, o el nombre si se anotó como observación (P02_…).
// Los convenios ya usados: primero los del mismo tipo de nómina (el más reciente arriba).
const conveniosDe = n => {
  const con = st.nominas.filter(x => S(x.convenioBanco)).sort((a, b) => (tipoDe(b) === tipoDe(n)) - (tipoDe(a) === tipoDe(n)) || b.num - a.num);
  return [...new Set(con.map(x => S(x.convenioBanco)))];
};
const convenioDe = n => S(n.convenioBanco) || S((st.nominas.filter(x => tipoDe(x) === tipoDe(n) && S(x.convenioBanco)).sort((a, b) => b.num - a.num)[0] || {}).convenioBanco);
const nombresBanco = () => [...new Set(st.nominas.slice().sort((a, b) => b.num - a.num).map(nomBancoDe).filter(Boolean))];
const nomBancoDe = n => S(n.nombreBanco);
const status = n => nomStatus(n, st.config.feriados);
const creada = n => { const d = aFecha(n.creadaAt); return d ? fmtISO(isoLocal(d)) : "" };
// Nombre corto bajo la fecha en la tabla (el correo completo queda en el título).
const quien = email => email ? `<span class="hint" style="display:block" title="${esc(email)}">${esc(nombreDe(email))}</span>` : "";
const normDcQ = v => S(v).toLowerCase().replace(/\s+/g, "");
const TARJETAS = [["generada", "Generadas sin cargar"], ["espera", "Esperando resultado"], ["revisar", "Por registrar resultado"], ["reintegrar", "Con rechazos por reintegrar"], ["cobro", "Por cobrar en banco"], ["ok", "Pagadas"]];
const pagadoDe = n => n.pagos.filter(p => p.estado === "pagado" && !noCobrado(n, p)).reduce((a, p) => a + p.monto, 0);
const noCobradoDe = n => n.pagos.filter(p => noCobrado(n, p)).reduce((a, p) => a + p.monto, 0);
const porCobrarDe = n => n.pagos.filter(p => porCobrar(n, p)).reduce((a, p) => a + p.monto, 0);
const COBRO = { "": "Pendiente de cobro", cobrado: "Cobrado", devuelto: "No cobrado (devuelto)" };

// Período del reporte de pagos: por defecto, el mes en curso.
const hoy = () => todayISO();
const mesDe = (d, delta = 0) => { const a = new Date(d.getFullYear(), d.getMonth() + delta, 1), b = new Date(d.getFullYear(), d.getMonth() + delta + 1, 0); return [todayISO(a), todayISO(b)] };
let rep = { periodo: mesDe(new Date()), tipo: "*", fuente: "*", benef: "" };

export function abrirNomina(id) { openNom = id; renderBit() }

export function init() {
  $("hSearch").oninput = () => renderBit();
  $("hFuente").onchange = () => { prefs.bitFuente = $("hFuente").value; guardarPrefs(); renderBit() };
  $("hTipo").value = prefs.bitTipo || "*";
  $("hTipo").onchange = () => { prefs.bitTipo = $("hTipo").value; guardarPrefs(); renderBit() };
  $("hAnul").onchange = () => renderBit();
  // No se redibuja el detalle mientras se escribe en él (llegan cambios de otros usuarios).
  $("hDetail").addEventListener("focusout", () => setTimeout(() => { if (detallePendiente && !escribiendo()) { detallePendiente = false; renderNomDetail() } }, 0));
  $("btnBitCsv").onclick = () => {
    const nominas = st.nominas;
    if (!nominas.length) { toast("La bitácora está vacía"); return }
    const q = v => { v = S(v); return /[;"\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v };
    const rows = [["N NOMINA", "FUENTE", "FECHA GENERACION", "GENERADA POR", "ESTADO NOMINA", "FECHA CARGA", "CARGADA POR", "FECHA PAGO", "N NOMINA BANCOESTADO", "RUT", "BENEFICIARIO", "MONTO PAGO", "RESULTADO", "MOTIVO RECHAZO", "REINTEGRADO", "N DOC", "TIPO DOC", "FECHA DOC", "MONTO DOC", "DC", "TIPO NOMINA", "CONCEPTO", "GLOSA", "COBRO EN BANCO", "FECHA COBRO"]];
    nominas.slice().sort((a, b) => a.num - b.num).forEach(n => { const s = status(n); n.pagos.forEach(p => p.docs.forEach(d => rows.push([n.num, n.fuente, creada(n), n.creadaPor, s.t, fmtISO(n.fechaCarga), n.cargadaPor, fmtISO(n.fechaPago), n.operacion, p.rut, p.nombre, p.monto, n.estado === "anulada" ? "Anulada" : EST_PAGO[p.estado], p.motivo, fmtISO(p.reint), d.ndoc, d.tipo, fmtFecha(d.fecha), d.monto, d.dc, TIPOS_REGISTRO[tipoDe(n)].toUpperCase(), d.concepto || n.concepto, d.glosa, esCobroCaja(n, p) && p.estado === "pagado" ? COBRO[p.cobro || ""] : "", fmtISO(p.cobroFecha)]))) });
    descargar("bitacora_nominas_" + today() + ".csv", "﻿" + rows.map(r => r.map(q).join(";")).join("\r\n"));
  };
  $("fReporteBanco").onchange = e => { const fs = [...e.target.files]; e.target.value = ""; if (fs.length) leerReportes(fs) };
  $("btnIrReporte").onclick = () => $("cardReporte").scrollIntoView({ behavior: "smooth", block: "start" });
  $("bitFiltro").onclick = e => { if (e.target.closest("[data-vertodas]")) { bitView = ""; renderBit() } };
  $("rDesde").onchange = () => { rep.periodo = [$("rDesde").value, rep.periodo[1]]; renderReporte() };
  $("rHasta").onchange = () => { rep.periodo = [rep.periodo[0], $("rHasta").value]; renderReporte() };
  $("rTipo").onchange = () => { rep.tipo = $("rTipo").value; renderReporte() };
  $("rFuente").onchange = () => { rep.fuente = $("rFuente").value; renderReporte() };
  $("rBenef").oninput = () => { rep.benef = $("rBenef").value; renderReporte() };
  $("rPagos").onclick = e => { const tr = e.target.closest("tr[data-nom]"); if (tr) { abrirNomina(tr.dataset.nom); $("hDetail").scrollIntoView({ behavior: "smooth", block: "start" }) } };
  document.querySelectorAll("[data-rper]").forEach(b => b.onclick = () => {
    const k = b.dataset.rper;
    rep.periodo = k === "hoy" ? [hoy(), hoy()] : k === "mes" ? mesDe(new Date()) : k === "ant" ? mesDe(new Date(), -1) : ["", ""];
    renderReporte();
  });
  // Excel y PDF del reporte: mismo período, filtros y tablas.
  const armarReporte = () => {
    const r = reportePagos(st.nominas, filtroReporte());
    if (!r.nominas.length) { toast(S(rep.benef) ? "No hay pagos a ese proveedor o beneficiario en el período" : "No hay nóminas cargadas con fecha de pago en ese período"); return null }
    const [d, h] = rep.periodo;
    // Con un solo beneficiario, el archivo y los filtros llevan su RUT y nombre.
    const benefs = [...new Map(r.nominas.flatMap(n => n.pagos.map(p => [p.rut, p.nombre])))];
    const benef = !S(rep.benef) ? "" : benefs.length === 1 ? `${fmtRut(benefs[0][0])} ${benefs[0][1]}` : `“${S(rep.benef)}”`;
    const nombre = "reporte_pagos_" + (S(rep.benef) ? (benefs.length === 1 ? benefs[0][0] : "busqueda") + "_" : "") + (d || h ? (d || "inicio").replace(/-/g, "") + "_" + (h || "hoy").replace(/-/g, "") : "todo");
    const tipos = { "*": "Todas", ...TIPOS_REGISTRO };
    const meta = { desde: d, hasta: h, filtros: `Tipo: ${tipos[rep.tipo]} · Fuente: ${rep.fuente === "*" ? "Todas" : rep.fuente}${benef ? " · Beneficiario: " + benef : ""}`, generado: fmtISO(todayISO()) + " " + new Date().toTimeString().slice(0, 5), por: nombreDe(st.email) };
    return { r, nombre, meta };
  };
  $("btnReporte").onclick = () => {
    const a = armarReporte(); if (!a) return;
    try { descargar(a.nombre + ".xlsx", libroReporte(reporteHojas(a.r, a.meta))) }
    catch (e) { toast("No se pudo armar el reporte: " + mensajeError(e)) }
  };
  $("btnReportePdf").onclick = () => {
    const a = armarReporte(); if (!a) return;
    accion($("btnReportePdf"), async () => {
      try { descargar(a.nombre + ".pdf", pdfReporte(a.r, a.meta, await cargarPdf())) }
      catch (e) { toast("No se pudo armar el PDF: " + mensajeError(e)) }
    });
  };
  $("btnBackup").onclick = () => descargar("respaldo_panel_pago_" + today() + ".json", JSON.stringify(exportarRespaldo(), null, 1));
}

export function renderBitCount() {
  const act = st.nominas.map(status).filter(s => ["generada", "revisar", "reintegrar"].includes(s.k)).length;
  // Como en Control de DC: solo el número; ámbar si hay nóminas por atender.
  const c = $("cntBit");
  c.textContent = act || st.nominas.length || "";
  c.dataset.alerta = act ? "1" : "";
  c.title = act ? `${act} nómina${act > 1 ? "s" : ""} por atender` : `${st.nominas.length} nóminas en la bitácora`;
}

export function renderBit() {
  const nominas = st.nominas;
  const st2 = nominas.map(n => ({ n, s: status(n) }));
  const cnt = k => st2.filter(x => x.s.k === k).length;
  // Cada tarjeta filtra la tabla; en "Pagadas" el monto es lo pagado, en "Por cobrar" lo que falta retirar
  // en el banco, y en el resto el total de las nóminas.
  const monto = k => st2.filter(x => x.s.k === k).reduce((a, x) => a + (k === "ok" ? pagadoDe(x.n) : k === "cobro" ? porCobrarDe(x.n) : x.n.total), 0);
  $("bitStats").innerHTML = TARJETAS.map(([k, t]) => `<button class="stat" data-k="${k}" aria-pressed="${bitView === k}" title="${bitView === k ? "Toca de nuevo para ver todas" : "Ver solo estas nóminas"}"><b>${cnt(k)}</b><span>${t}</span><small>${money(monto(k))}</small></button>`).join("");
  const fil = $("bitFiltro"); fil.hidden = !bitView;
  if (bitView) fil.innerHTML = `Mostrando solo <b>${esc(TARJETAS.find(c => c[0] === bitView)[1].toLowerCase())}</b>. <button class="btn small" data-vertodas>Ver todas</button>`;
  $("bitStats").querySelectorAll(".stat").forEach(b => b.onclick = () => { bitView = bitView === b.dataset.k ? "" : b.dataset.k; renderBit() });
  // Saldo libre de cada fuente (último reporte de saldos): un clic filtra la bitácora por esa fuente.
  $("bitSaldos").innerHTML = htmlSaldosBitacora(prefs.bitFuente);
  $("bitSaldos").querySelectorAll("[data-sfuente]").forEach(b => b.onclick = () => { prefs.bitFuente = prefs.bitFuente === b.dataset.sfuente ? "*" : b.dataset.sfuente; guardarPrefs(); renderBit() });
  const irSaldos = $("bitSaldos").querySelector("[data-go-saldos]"); if (irSaldos) irSaldos.onclick = () => go(7);
  // La fuente elegida (también desde la franja de saldos) aparece aunque aún no tenga nóminas.
  const fus = [...new Set([...nominas.map(n => n.fuente), ...(prefs.bitFuente && prefs.bitFuente !== "*" ? [prefs.bitFuente] : [])])];
  $("hFuente").innerHTML = `<option value="*">Todas</option>` + fus.map(f => `<option value="${esc(f)}"${f === prefs.bitFuente ? " selected" : ""}>${esc(f)}</option>`).join("");
  const q = S($("hSearch").value).toLowerCase(), qr = normRut(q), qd = q.replace(/\D/g, ""), qdc = normDcQ(q);
  // DC: "dc 54", "DC54" o "54" encuentran el documento con DC "DC 54".
  const dcMatch = dc => !!dc && !!qdc && (normDcQ(dc) === qdc || normDcQ(dc) === "dc" + qdc);
  const docMatch = (p, d) => q && ((qd && d.ndoc === qd) || (qr.length >= 7 && p.rut.includes(qr)) || dcMatch(d.dc));
  // Si lo buscado es el N° que BancoEstado dio a una nómina, se muestra solo esa (aunque el número calce con parte de un RUT).
  const esBanco = n => !!n.operacion && S(n.operacion).toLowerCase() === q;
  const porBanco = !!q && nominas.some(esBanco);
  const nomMatch = n => porBanco ? esBanco(n) : !q || n.pagos.some(p => S(p.nombre).toLowerCase().includes(q) || p.docs.some(d => docMatch(p, d))) || String(n.num) === q.replace(/^n.?\s*/, "");
  let list = st2.filter(x => (!prefs.bitTipo || prefs.bitTipo === "*" || prefs.bitTipo === tipoDe(x.n)) && (prefs.bitFuente === "*" || x.n.fuente === prefs.bitFuente) && ($("hAnul").checked || x.s.k !== "anulada") && (!bitView || x.s.k === bitView) && nomMatch(x.n));
  list.sort((a, b) => b.n.num - a.n.num);
  $("tbBit").innerHTML = list.length ? list.map(({ n, s }) => `<tr class="clickable${n.id === openNom ? " cur" : ""}" data-id="${esc(n.id)}" tabindex="0"><td class="mono"><b>${n.num}</b></td><td class="mono">${n.operacion ? `<b>${esc(n.operacion)}</b>` : n.estado === "cargada" ? `<span class="tag wrn" title="Abre la nómina y anota el N° que asignó BancoEstado">Falta</span>` : "—"}</td><td>${esc(n.fuente)}<span class="hint" style="display:block">${tipoDe(n) === "transferencia" ? "Transferencia" + (n.concepto ? " · " + esc(n.concepto.toLowerCase()) : "") : esAbonos(n) ? "Remuneraciones" + (n.concepto ? " · " + esc(n.concepto.toLowerCase()) : "") : "Proveedores"}</span></td><td>${creada(n)}${quien(n.creadaPor)}</td><td>${n.fechaCarga ? fmtISO(n.fechaCarga) : "—"}${n.fechaCarga ? quien(n.cargadaPor) : ""}</td><td>${n.fechaPago ? fmtISO(n.fechaPago) : "—"}</td><td class="num">${n.pagos.length}</td><td class="num">${money(n.total)}</td><td><span class="tag ${s.c}">${esc(s.t)}</span></td></tr>`).join("")
    : `<tr><td colspan="9" class="empty">${nominas.length ? "Ninguna nómina coincide con el filtro." : "Aún no hay nóminas. Genera la primera en el paso 3."}</td></tr>`;
  // Tocar una nómina abre su detalle; tocar la misma otra vez lo cierra.
  $("tbBit").querySelectorAll("tr[data-id]").forEach(tr => {
    const o = () => {
      const cerrar = openNom === tr.dataset.id;
      openNom = cerrar ? null : tr.dataset.id; renderBit();
      if (!cerrar) $("hDetail").scrollIntoView({ behavior: "smooth", block: "start" });
    };
    tr.onclick = o; tr.onkeydown = e => { if (e.key === "Enter") o() };
    tr.title = openNom === tr.dataset.id ? "Toca de nuevo para cerrar el detalle" : "Ver detalle";
  });
  // trazabilidad de un documento
  const tr = [];
  if (q && !porBanco && (qd || qr.length >= 7 || qdc.startsWith("dc"))) {
    const seenDoc = {};
    nominas.slice().sort((a, b) => a.num - b.num).forEach(n => n.pagos.forEach(p => p.docs.forEach(d => { if (!docMatch(p, d)) return; const key = p.rut + "|" + d.tipo + "|" + d.ndoc; (seenDoc[key] = seenDoc[key] || { p, d, h: [] }).h.push({ n, p }) })));
    Object.values(seenDoc).slice(0, 20).forEach(({ p, d, h }) => {
      tr.push(`<li><b>Doc ${esc(d.ndoc)}</b> (${esc(M_TIPO[d.tipo] || d.tipo)})${d.dc ? " " + esc(d.dc) : ""} de ${esc(p.nombre)}, ${money(d.monto)}: ` + h.map(({ n, p }) => `<a data-go="${esc(n.id)}">N° ${n.num} ${esc(n.fuente)}</a> ${n.estado === "anulada" ? "anulada" : n.estado === "generada" ? "generada sin cargar" : EST_PAGO[p.estado].toLowerCase() + (p.estado === "rechazado" && p.motivo ? " (" + esc(p.motivo) + ")" : "") + (n.fechaCarga ? ", cargada " + fmtISO(n.fechaCarga) : "") + (n.fechaPago ? ", pago " + fmtISO(n.fechaPago) : "")}`).join("; ") + `</li>`);
    });
    const pend = st.docs.filter(d => (qd && S(d.ndoc) === qd) || (qr.length >= 7 && d.rut.includes(qr)) || dcMatch(d.dc));
    if (pend.length) tr.push(`<li>${pend.length} documento${pend.length > 1 ? "s" : ""} coincidente${pend.length > 1 ? "s" : ""} sigue${pend.length > 1 ? "n" : ""} en pendientes (paso 2).</li>`);
  }
  $("hTrace").innerHTML = tr.join("");
  $("hTrace").querySelectorAll("[data-go]").forEach(a => a.onclick = () => { openNom = a.dataset.go; renderBit() });
  renderConciliacion();
  renderNomDetail();
  renderReporte();
}

const filtroReporte = () => ({ desde: rep.periodo[0], hasta: rep.periodo[1], tipo: rep.tipo, fuente: rep.fuente, beneficiario: rep.benef });

// Desde la ficha del proveedor: sus pagos de todas las fechas en el reporte de la bitácora.
export function verPagosDe(rut) {
  rep = { periodo: ["", ""], tipo: "*", fuente: "*", benef: fmtRut(rut) };
  $("rBenef").value = rep.benef;
  go(4);
  renderReporte();
  setTimeout(() => $("cardReporte").scrollIntoView({ behavior: "smooth", block: "start" }), 50);
}

// Reporte de pagos: resumen en pantalla del período elegido (se actualiza en tiempo real).
function renderReporte() {
  $("rDesde").value = rep.periodo[0]; $("rHasta").value = rep.periodo[1]; $("rTipo").value = rep.tipo;
  const fus = [...new Set(st.nominas.map(n => n.fuente))];
  if (rep.fuente !== "*" && !fus.includes(rep.fuente)) rep.fuente = "*";
  $("rFuente").innerHTML = `<option value="*">Todas</option>` + fus.map(f => `<option value="${esc(f)}"${f === rep.fuente ? " selected" : ""}>${esc(f)}</option>`).join("");
  const r = reportePagos(st.nominas, filtroReporte()), t = r.tot;
  // Sugerencias del buscador: proveedores del maestro y beneficiarios de las nóminas.
  const sug = new Map(Object.values(st.maestro).map(p => [p.rut, p.nombre]));
  st.nominas.forEach(n => n.pagos.forEach(p => { if (!sug.has(p.rut)) sug.set(p.rut, p.nombre) }));
  if ($("rBenefLista").childElementCount !== sug.size) $("rBenefLista").innerHTML = [...sug].map(([rut, nom]) => `<option value="${esc(fmtRut(rut))}">${esc(nom)}</option>`).join("");
  if (document.activeElement !== $("rBenef")) $("rBenef").value = rep.benef;
  renderPagosBenef(r);
  $("rKpis").innerHTML = `<div class="kpi hero"><span class="kpi-t">Pagado</span><b>${money(t.pagado)}</b><small>${t.nPagado} pago${t.nPagado === 1 ? "" : "s"} en ${t.nominas} nómina${t.nominas === 1 ? "" : "s"}${t.porCobrar ? ` · ${money(t.porCobrar)} por cobrar en banco` : ""}</small></div>`
    + `<div class="kpi"><span class="kpi-t">Rechazado</span><b>${money(t.rechazado)}</b><small>${t.nRechazado} pago${t.nRechazado === 1 ? "" : "s"}</small></div>`
    + `<div class="kpi"><span class="kpi-t">Pendiente de resultado</span><b>${money(t.pendiente)}</b><small>${t.nPendiente} pago${t.nPendiente === 1 ? "" : "s"}</small></div>`;
  $("tbReporte").innerHTML = r.resumen.length ? r.resumen.map(g => `<tr><td>${g.tipo}</td><td>${esc(g.fuente)}</td><td class="num">${g.nominas}</td><td class="num"><b>${money(g.pagado)}</b></td><td class="num">${money(g.rechazado)}</td><td class="num">${money(g.pendiente)}</td><td class="num">${money(g.porCobrar)}</td></tr>`).join("")
    + (r.resumen.length > 1 ? `<tr><td colspan="2"><b>Total</b></td><td class="num"><b>${t.nominas}</b></td><td class="num"><b>${money(t.pagado)}</b></td><td class="num"><b>${money(t.rechazado)}</b></td><td class="num"><b>${money(t.pendiente)}</b></td><td class="num"><b>${money(t.porCobrar)}</b></td></tr>` : "")
    : `<tr><td colspan="7" class="empty">No hay nóminas cargadas con fecha de pago en este período.</td></tr>`;
}

// Con un proveedor o beneficiario elegido, la lista de sus pagos (uno por fila).
function renderPagosBenef(r) {
  const box = $("rPagos");
  if (!S(rep.benef)) { box.hidden = true; box.innerHTML = ""; return }
  box.hidden = false;
  const filas = r.nominas.flatMap(n => n.pagos.map(p => ({ n, p }))).sort((a, b) => S(b.n.fechaPago || b.n.fechaCarga).localeCompare(S(a.n.fechaPago || a.n.fechaCarga)) || b.n.num - a.n.num);
  const nombres = [...new Set(filas.map(f => fmtRut(f.p.rut) + " " + f.p.nombre))];
  const quien = nombres.length === 1 ? nombres[0] : `“${rep.benef}” (${nombres.length} beneficiarios)`;
  const resultado = (n, p) => noCobrado(n, p) ? "No cobrado" : porCobrar(n, p) ? "Pagado, por cobrar en banco" : EST_PAGO[p.estado] + (p.estado === "rechazado" && p.motivo ? ": " + p.motivo : "");
  const detalle = (n, p) => conDocumentos(n) ? p.docs.map(d => `${esc(d.ndoc)} <span class="hint">${esc((M_TIPO[d.tipo] || d.tipo || "").replace(" electrónica", " e."))}</span>`).join(", ") : esc([...new Set(p.docs.map(d => d.concepto || n.concepto).filter(Boolean))].join(", "));
  box.innerHTML = `<h3>Pagos a ${esc(quien)}</h3>` + (filas.length ? `<div class="tablebox"><table>
    <thead><tr><th>Fecha de pago</th><th>Nómina</th><th>N° BancoEstado</th><th>Tipo · fuente</th>${nombres.length > 1 ? "<th>Beneficiario</th>" : ""}<th>Documentos / concepto</th><th style="text-align:right">Monto</th><th>Resultado</th></tr></thead>
    <tbody>${filas.map(({ n, p }) => `<tr class="clickable" data-nom="${esc(n.id)}" title="Abrir la ${tipoDe(n) === "transferencia" ? "transferencia" : "nómina"}"><td>${fmtISO(n.fechaPago || n.fechaCarga)}</td><td>${tipoDe(n) === "transferencia" ? "Transf. " : "N° "}${n.num}</td><td class="mono">${esc(n.operacion)}</td><td>${TIPOS_REGISTRO[tipoDe(n)]} · ${esc(n.fuente)}</td>${nombres.length > 1 ? `<td>${esc(fmtRut(p.rut))} ${esc(p.nombre)}</td>` : ""}<td>${detalle(n, p)}</td><td class="num">${money(p.monto)}</td><td>${esc(resultado(n, p))}</td></tr>`).join("")}</tbody>
  </table></div>` : `<p class="hint">Sin pagos a ese proveedor o beneficiario en el período elegido${rep.periodo[0] || rep.periodo[1] ? "; prueba con <b>Todo</b>" : ""}.</p>`);
}

const escribiendo = () => { const a = document.activeElement; return $("hDetail").contains(a) && (a.tagName === "INPUT" || a.tagName === "TEXTAREA") };

// Historial de la nómina abierta (pago_historial con ref "nomina:N").
function seguirHistorial(n) {
  if (histNom.id === (n && n.id)) return;
  if (histNom.baja) histNom.baja();
  histNom = { id: n ? n.id : null, lista: [], baja: null };
  if (!n) return;
  histNom.baja = suscribirHistorial("nomina:" + n.num, lista => { histNom.lista = lista; const box = $("nHist"); if (box) box.innerHTML = htmlHistorial(lista) });
}
const htmlHistorial = lista => lista.length ? lista.map(h => `<li><b>${esc(h.accion)}</b> <span class="hint">${fechaHora(h.createdAt)} · ${esc(h.autor)}</span><br>${esc(h.detalle)}</li>`).join("") : `<li class="hint">Sin entradas.</li>`;

// ---------------------------------------------------------------------------
// Reporte de BancoEstado: se lee el Excel del banco, se reparte entre las
// nóminas por su N° BancoEstado y se muestra lo que cambiaría. Nada se escribe
// hasta que la persona lo aprueba. Solo se guardan las lecturas: la comparación
// se rehace en cada render contra st.nominas, así la vista previa no envejece
// si otro usuario registra algo mientras tanto.
// ---------------------------------------------------------------------------
// Nómina del archivo que no está en la bitácora: lo que se registraría.
const fuenteReg = new Map(), registradas = new Set();
const prepRegistro = r => {
  const p = nominaDesdeReporte(r.rep, { fuentes: st.config.fuentes, defFuente: prefs.defFuente || st.config.fuentes[0], maestro: st.maestro, docs: st.docs, abonos: st.abonos, nominas: st.nominas });
  if (!p.error && fuenteReg.has(r.archivo)) p.fuente = fuenteReg.get(r.archivo);
  return p;
};
function htmlRegistrar(r, k) {
  const p = prepRegistro(r);
  if (p.error) return `<p class="hint" style="margin:6px 0 0"><span class="tag err">No está en la bitácora</span> ${esc(r.error)} ${esc(p.error)}</p>`;
  const opciones = [...new Set([...st.config.fuentes, p.fuente])].map(f => `<option${f === p.fuente ? " selected" : ""}>${esc(f)}</option>`).join("");
  const est = [p.resumen.pagados ? `${p.resumen.pagados} pagado${p.resumen.pagados > 1 ? "s" : ""}` : "", p.resumen.rechazados ? `${p.resumen.rechazados} rechazado${p.resumen.rechazados > 1 ? "s" : ""}` : "", p.resumen.pendientes ? `${p.resumen.pendientes} en proceso` : ""].filter(Boolean).join(", ");
  const filas = p.pagos.map(x => `<tr><td class="mono">${esc(fmtRut(x.rut))}</td><td>${esc(x.nombreBanco || x.nombre)}</td><td class="num">${x.docs.length}</td><td class="num">${money(x.monto)}</td><td><span class="tag ${x.estado === "pagado" ? "okk" : x.estado === "rechazado" ? "err" : "neu"}">${esc(EST_PAGO[x.estado] || x.estado)}</span>${x.motivo ? ` <span class="hint">${esc(x.motivo)}</span>` : ""}</td></tr>`).join("");
  const avisos = p.avisos.length ? `<ul class="hint" style="margin:8px 0 0;padding-left:18px">${p.avisos.map(a => `<li>${esc(a)}</li>`).join("")}</ul>` : "";
  return `<p class="hint" style="margin:4px 0 0"><span class="tag wrn">No está en la bitácora</span> ${esc(r.error)} Si se subió a BancoEstado fuera del panel, se puede registrar con sus pagos y estados:
      <b>${esc(p.archivo)}</b> · ${p.tipo === "abonos" ? "Remuneraciones " + esc(p.concepto) : "Proveedores"} · ${p.pagos.length} pago${p.pagos.length > 1 ? "s" : ""}, ${p.resumen.documentos} documento${p.resumen.documentos > 1 ? "s" : ""} · ${money(p.total)} · ${est} · pago ${esc(fmtISO(p.datosCarga.fechaPago))}.
      ${p.sinFolio ? `El banco no informa los documentos de esta nómina (vista Ver Nómina): los folios salen de los documentos pendientes del mismo RUT que suman el monto de cada pago; <b>${p.sinFolio} pago${p.sinFolio > 1 ? "s" : ""} sin folio</b> queda${p.sinFolio > 1 ? "n" : ""} registrado${p.sinFolio > 1 ? "s" : ""} solo con su monto. ` : ""}${p.cruzados ? `<b>${p.cruzados} ${p.tipo === "abonos" ? "abono" : "documento"}${p.cruzados > 1 ? "s" : ""} pendiente${p.cruzados > 1 ? "s" : ""}</b> del panel ${p.cruzados > 1 ? "están" : "está"} en este archivo: deja${p.cruzados > 1 ? "n" : ""} de estar pendiente${p.cruzados > 1 ? "s" : ""} y pasa${p.cruzados > 1 ? "n" : ""} a esta nómina.` : `Ningún ${p.tipo === "abonos" ? "abono" : "documento"} pendiente del panel está en este archivo.`}</p>
    <div class="tablebox"><table><thead><tr><th>RUT</th><th>Beneficiario</th><th style="text-align:right">Docs</th><th style="text-align:right">Monto</th><th>Estado en el banco</th></tr></thead><tbody>${filas}</tbody></table></div>${avisos}
    <div class="row"><label>Fuente <select data-reg-fuente="${esc(r.archivo)}">${opciones}</select></label><button class="btn primary" data-reg="${k}">Registrar en la bitácora</button></div>`;
}

// Barrido con el Excel "Mis Nóminas": qué nóminas del banco faltan en la bitácora y cuáles tienen resultados por registrar.
let filtroBarrido = "pend";
function htmlBarrido(cruce, listas) {
  const r = cruce.resumen;
  const chips = [["pend", "Por atender", r.falta + r.resultados], ["falta", CATEGORIAS.falta.t, r.falta], ["resultados", CATEGORIAS.resultados.t, r.resultados],
    ["ok", CATEGORIAS.ok.t, r.ok], ["sinpago", CATEGORIAS.sinpago.t, r.sinpago], ["solo", "Solo en la bitácora", r.soloPanel], ["todas", "Todas", cruce.filas.length]]
    .map(([k, t, n]) => `<button class="btn small${filtroBarrido === k ? " primary" : ""}" data-barr="${k}">${esc(t)} <b>${n}</b></button>`).join("");
  const ver = cruce.filas.filter(f => filtroBarrido === "todas" || f.cat === filtroBarrido || (filtroBarrido === "pend" && (f.cat === "falta" || f.cat === "resultados")));
  const enBit = n => n ? `<a data-conc-go="${esc(n.id)}">N° ${n.num}</a><br><span class="tag ${status(n).c}">${esc(status(n).t)}</span>` : `<span class="hint">—</span>`;
  const tabla = filtroBarrido === "solo"
    ? (cruce.soloPanel.length ? `<div class="tablebox"><table><thead><tr><th>Nómina</th><th>N° BancoEstado</th><th>Tipo · fuente</th><th>Fecha pago</th><th style="text-align:right">Monto</th></tr></thead><tbody>${cruce.soloPanel.map(n => `<tr><td>${enBit(n)}</td><td class="mono">${esc(S(n.operacion) || "—")}</td><td>${esAbonos(n) ? "Remuneraciones" : "Proveedores"} · ${esc(n.fuente)}</td><td>${esc(fmtISO(n.fechaPago || n.fechaCarga))}</td><td class="num">${money(n.total)}</td></tr>`).join("")}</tbody></table></div>
        <p class="hint" style="margin:6px 0 0">Están en la bitácora pero no en la lista del banco: revisa su N° BancoEstado (o si se generaron y no se subieron).</p>` : `<p class="hint">Todas las nóminas de la bitácora de estos convenios están en la lista del banco.</p>`)
    : ver.length ? `<div class="tablebox"><table><thead><tr><th>N° BancoEstado</th><th>Nombre Nómina</th><th>Fecha pago</th><th style="text-align:right">Monto</th><th style="text-align:right">Pagos</th><th>En el banco</th><th>En la bitácora</th><th>Qué hacer</th></tr></thead><tbody>${ver.map(f => `<tr><td class="mono">${esc(f.operacion)}<br><span class="hint">${f.tipo === "abonos" ? "Remuneraciones" : "Proveedores"}</span></td><td>${esc(f.nombre)}</td><td>${esc(fmtISO(f.fechaPago))}</td><td class="num">${money(f.monto)}</td><td class="num">${f.cantidad}</td><td>${esc(f.estado)}</td><td>${enBit(f.nomina)}</td><td style="white-space:normal;min-width:220px"><span class="tag ${CATEGORIAS[f.cat].c}">${esc(CATEGORIAS[f.cat].t)}</span>${f.nota ? `<br><span class="hint">${esc(f.nota)}</span>` : ""}</td></tr>`).join("")}</tbody></table></div>`
    : `<p class="hint">No hay nóminas en esta categoría.</p>`;
  return `<div class="conc"><div class="row" style="margin-top:0;justify-content:space-between"><b>Barrido de nóminas BancoEstado</b><span class="hint">${listas.map(l => esc(l.archivo)).join(" · ")}</span></div>
    <p class="hint" style="margin:4px 0 0">${cruce.filas.length} nóminas en el banco: <b>${r.falta}</b> faltan en la bitácora, <b>${r.resultados}</b> con resultados por registrar, <b>${r.ok}</b> al día y <b>${r.sinpago}</b> sin pago en el banco. Para cada una que falte o tenga resultados pendientes, descarga su <b>Detalle de Nómina</b> (proveedores en la vista <i>Ver Documentos</i>) y súbelo aquí: se registra o se actualiza. Sube de nuevo este archivo para ver el avance.</p>
    <div class="row" style="flex-wrap:wrap;gap:6px">${chips}<button class="btn small" id="barrXlsx">Descargar barrido (Excel)</button></div>${tabla}</div>`;
}

async function leerReportes(files) {
  const lecturas = [];
  for (const f of files) {
    try { lecturas.push({ archivo: f.name, rep: await leerArchivoBanco(f) }) }
    catch (e) { lecturas.push({ archivo: f.name, rep: { ok: false, error: mensajeError(e) } }) }
  }
  conc = lecturas;
  renderConciliacion();
  $("cardConciliar").scrollIntoView({ behavior: "smooth", block: "start" });
}

const cerrarConciliacion = () => { conc = null; renderConciliacion() };

function renderConciliacion() {
  const box = $("cardConciliar");
  if (!conc || !conc.length) { box.hidden = true; box.innerHTML = ""; return }
  box.hidden = false;
  const res = repartir(conc, st.nominas);
  const total = res.reduce((a, r) => a + (r.cambios ? r.cambios.length : 0), 0);
  // Datos para el Detalle de Nómina: nombre de la nómina, convenio, y nombre y forma de cada pago como los escribe el banco.
  const metaDe = r => ({ convenio: S(r.rep && r.rep.convenio), nombreNomina: S(r.rep && r.rep.nombreNomina), conceptoPago: S(r.rep && r.rep.conceptoPago), detalle: r.detalle || [] });
  // Solo de un archivo que calza entero (sin avisos) o junto con resultados nuevos.
  const datosNuevos = r => { if (r.error || !r.nomina || ((r.avisos || []).length > (r.reintegrados || 0) && !(r.cambios || []).length)) return 0; const m = metaDe(r); return m.detalle.length + ((m.convenio && m.convenio !== S(r.nomina.convenioBanco)) || (m.nombreNomina && m.nombreNomina !== S(r.nomina.nombreBanco)) || (m.conceptoPago && m.conceptoPago !== S(r.nomina.conceptoBanco)) ? 1 : 0) };
  const extra = res.reduce((a, r) => a + datosNuevos(r), 0);

  const listas = res.filter(r => r.lista), cruce = listas.length ? cruzarMisNominas(listas.map(r => r.rep), st.nominas) : null;
  const soloListas = listas.length === res.length;
  const bloques = (cruce ? htmlBarrido(cruce, listas) : "") + res.map((r, k) => {
    if (r.lista) return "";
    const cab = `<div class="row" style="margin-top:0;justify-content:space-between"><b>${esc(r.archivo)}</b>${r.rep && r.rep.operacion ? `<span class="hint">BancoEstado N° ${esc(r.rep.operacion)}${r.rep.estadoNomina ? " · " + esc(r.rep.estadoNomina) : ""}</span>` : ""}</div>`;
    // Recién registrada: hasta que llegue la nómina no se ofrece de nuevo (no se duplica).
    if (r.sinNomina && registradas.has(r.rep.operacion)) return `<div class="conc">${cab}<p class="hint" style="margin:6px 0 0"><span class="tag okk">Registrada</span> Actualizando la bitácora…</p></div>`;
    if (r.sinNomina) return `<div class="conc">${cab}${htmlRegistrar(r, k)}</div>`;
    if (r.error) return `<div class="conc">${cab}<p class="hint" style="margin:6px 0 0"><span class="tag err">No se pudo usar</span> ${esc(r.error)}</p></div>`;
    const n = r.nomina, s = status(n);
    const filas = (r.cambios || []).map(c => `<tr><td class="mono">${esc(fmtRut(c.rut))}</td><td>${esc(c.nombre)}</td><td class="num">${money(c.monto)}</td><td><span class="tag ${c.estado === "pagado" ? "okk" : "err"}">${esc(EST_PAGO[c.estado] || c.estado)}</span>${c.cobro === "cobrado" ? ` <span class="hint">cobrado en banco</span>` : c.cobro !== undefined ? ` <span class="hint">por cobrar en banco</span>` : ""}</td><td>${esc(c.motivo)}</td></tr>`).join("");
    const tabla = filas ? `<div class="tablebox"><table><thead><tr><th>RUT</th><th>Beneficiario</th><th style="text-align:right">Monto</th><th>Queda como</th><th>Motivo del banco</th></tr></thead><tbody>${filas}</tbody></table></div>` : "";
    const ya = (r.iguales || []).length ? `<p class="hint" style="margin:8px 0 0">${r.iguales.length} pago${r.iguales.length > 1 ? "s" : ""} ya ${r.iguales.length > 1 ? "estaban" : "estaba"} registrado${r.iguales.length > 1 ? "s" : ""} así; no se ${r.iguales.length > 1 ? "tocan" : "toca"}.</p>` : "";
    const avisos = (r.avisos || []).length ? `<ul class="hint" style="margin:8px 0 0;padding-left:18px">${r.avisos.map(a => `<li>${esc(a)}</li>`).join("")}</ul>` : "";
    const dat = datosNuevos(r) ? `<p class="hint" style="margin:8px 0 0">Se guardan como los escribe el banco, para emitir el Detalle de Nómina igual: ${[
      (metaDe(r).nombreNomina && metaDe(r).nombreNomina !== S(n.nombreBanco)) ? `nombre de la nómina <b>${esc(metaDe(r).nombreNomina)}</b>` : "",
      (metaDe(r).convenio && metaDe(r).convenio !== S(n.convenioBanco)) ? "convenio" : "",
      (metaDe(r).conceptoPago && metaDe(r).conceptoPago !== S(n.conceptoBanco)) ? "concepto de pago" : "",
      r.detalle.length ? `nombre, banco y forma de pago de ${r.detalle.length} beneficiario${r.detalle.length > 1 ? "s" : ""}` : ""].filter(Boolean).join(", ")}.</p>` : "";
    const nada = !filas && !ya && !dat ? `<p class="hint" style="margin:6px 0 0">Nada que registrar desde este archivo.</p>` : "";
    return `<div class="conc">${cab}<p class="hint" style="margin:4px 0 0">Nómina <a data-conc-go="${esc(n.id)}">N° ${n.num}</a> · ${esc(n.fuente)} · ${esAbonos(n) ? "Remuneraciones" : "Proveedores"} · <span class="tag ${s.c}">${esc(s.t)}</span></p>${tabla}${ya}${dat}${avisos}${nada}</div>`;
  }).join("");

  box.innerHTML = `<div class="row" style="margin-top:0;justify-content:space-between"><h2 style="margin:0">Reporte de BancoEstado</h2><button class="btn small" id="concCerrar">Cerrar ✕</button></div>
    ${soloListas ? "" : `<p class="sub" style="margin-top:4px">Esto es lo que se registraría. Revísalo y aplícalo; hasta entonces no se escribe nada. Un pago cuyo monto no calce con el del banco, o con un estado que el panel no reconozca, se deja para registrar a mano.</p>`}
    ${bloques}
    <div class="row">${soloListas ? "" : total ? `<button class="btn primary" id="concAplicar">Registrar ${total} resultado${total > 1 ? "s" : ""}</button>` : extra ? `<button class="btn primary" id="concAplicar">Guardar los datos del banco</button>` : `<span class="hint">No hay resultados nuevos que registrar.</span>`}<button class="btn" id="concCancelar">Cancelar</button></div>`;

  // Nóminas que no están en la bitácora: se registran desde el archivo, con su fuente elegida.
  box.querySelectorAll("[data-reg-fuente]").forEach(sel => sel.onchange = () => { fuenteReg.set(sel.dataset.regFuente, sel.value) });
  box.querySelectorAll("[data-reg]").forEach(b => b.onclick = () => accion(b, async () => {
    const r = res[+b.dataset.reg], prep = prepRegistro(r);
    if (prep.error) { toast(prep.error); return }
    try {
      registradas.add(r.rep.operacion);
      let n;
      try { n = await registrarNominaBanco(prep, r.archivo) } catch (e) { registradas.delete(r.rep.operacion); throw e }
      toast(`Nómina BancoEstado N° ${prep.datosCarga.operacion} registrada en la bitácora como N° ${n.num}` + (prep.cruzados ? `; ${prep.cruzados} pendiente${prep.cruzados > 1 ? "s" : ""} pasa${prep.cruzados > 1 ? "n" : ""} a ella` : ""));
      // El archivo ya tiene su nómina: se vuelve a comparar (queda "ya registrado así").
      renderConciliacion();
    } catch (e) { toast("No se pudo registrar la nómina: " + mensajeError(e)) }
  }));
  // Barrido: filtro por categoría y descarga en Excel.
  box.querySelectorAll("[data-barr]").forEach(b => b.onclick = () => { filtroBarrido = b.dataset.barr; renderConciliacion() });
  if ($("barrXlsx")) $("barrXlsx").onclick = () => descargar("barrido_nominas_bancoestado_" + todayISO() + ".xlsx", libroReporte(barridoHojas(cruce, fmtISO)));
  $("concCerrar").onclick = cerrarConciliacion;
  $("concCancelar").onclick = cerrarConciliacion;
  box.querySelectorAll("[data-conc-go]").forEach(a => a.onclick = () => { openNom = a.dataset.concGo; renderBit(); $("hDetail").scrollIntoView({ behavior: "smooth", block: "start" }) });
  const btn = $("concAplicar");
  if (btn) btn.onclick = () => accion(btn, async () => {
    // Una transacción por nómina: si dos archivos son de la misma, se agrupan.
    const porNomina = new Map();
    res.forEach(r => {
      if (r.error || !((r.cambios || []).length || datosNuevos(r))) return;
      const e = porNomina.get(r.nomina.id) || { n: r.nomina, archivos: [], resultados: new Map(), meta: { ...metaDe(r), detalle: [] } };
      e.archivos.push(r.archivo);
      e.meta.detalle.push(...(r.detalle || []));
      r.cambios.forEach(c => e.resultados.set(c.rut + "|" + c.monto, { rut: c.rut, monto: c.monto, estado: c.estado, motivo: c.motivo, cobro: c.cobro }));
      porNomina.set(r.nomina.id, e);
    });
    let aplicados = 0, datos = 0; const problemas = [];
    for (const e of porNomina.values()) {
      try {
        const out = await aplicarResultadosBanco(e.n.id, [...e.resultados.values()], e.archivos.join(", "), e.meta);
        aplicados += (out && out.aplicados) || 0; datos += (out && out.detalle) || 0;
        (out && out.omitidos || []).forEach(o => problemas.push(`N° ${e.n.num}: ${o}`));
      } catch (err) { problemas.push(`N° ${e.n.num}: ${mensajeError(err)}`); }
    }
    conc = null; renderBit();
    toast(aplicados
      ? `${aplicados} resultado${aplicados > 1 ? "s" : ""} registrado${aplicados > 1 ? "s" : ""} desde el reporte del banco` + (problemas.length ? `. ${problemas.length} quedaron sin aplicar` : "")
      : problemas.length ? "No se registró nada: " + problemas[0] : extra || datos ? "Datos del banco guardados para el Detalle de Nómina" : "No había nada que registrar");
    if (problemas.length) console.warn("Sin aplicar:", problemas);
  });
}

function renderNomDetail() {
  const box = $("hDetail"); const n = st.nominas.find(x => x.id === openNom);
  seguirHistorial(n);
  if (!n) { box.hidden = true; return }
  if (escribiendo() && box.dataset.id === n.id) { detallePendiente = true; return }
  box.dataset.id = n.id;
  box.hidden = false; const s = status(n);
  const cargada = n.estado === "cargada", anul = n.estado === "anulada", tef = tipoDe(n) === "transferencia";
  const conCobro = n.pagos.some(p => esCobroCaja(n, p));
  // Con columna de cobro, "Volver a pendientes" va dentro de la celda del motivo o del cobro, para que la tabla quepa.
  const reintegro = (p, i) => { const e = conCobro ? `<div style="margin-top:4px">` : "", c = conCobro ? "</div>" : ""; return p.reint ? `${e}<span class="hint">Reintegrado ${fmtISO(p.reint)}</span>${c}` : anul || (!conDocumentos(n) && !conAbonos(n)) ? "" : `${e}<button class="btn small" data-pr="${i}">Volver a pendientes</button>${c}` };
  const celdaCobro = (p, i) => !esCobroCaja(n, p) || p.estado !== "pagado" ? "" : `<select class="inl" data-co="${i}" ${cargada && !p.reint ? "" : "disabled"} aria-label="Cobro en banco">${Object.entries(COBRO).map(([k, t]) => `<option value="${k}"${(p.cobro || "") === k ? " selected" : ""}>${t}</option>`).join("")}</select>${p.cobro ? `<input type="date" class="inl" data-cf="${i}" value="${esc(p.cobroFecha || "")}" ${cargada && !p.reint ? "" : "disabled"} aria-label="Fecha de ${p.cobro === "cobrado" ? "cobro" : "devolución"}" title="Fecha de ${p.cobro === "cobrado" ? "cobro" : "devolución a la cuenta"}" style="margin-top:4px;width:150px;display:block">` : ""}`;
  const due = n.fechaCarga ? resultadoDesde(n, st.config.feriados) : null;
  const pend = n.pagos.filter(p => p.estado === "pendiente").length, pag = n.pagos.filter(p => p.estado === "pagado"), rech = n.pagos.filter(p => p.estado === "rechazado");
  // Reporte de pago de esta nómina: el respaldo de lo pagado, en Excel y PDF (no es el formato del banco).
  const botonesReporte = `<button class="btn" id="nRepXlsx" title="Respaldo de lo pagado en esta ${tef ? "transferencia" : "nómina"}: ficha, totales, detalle, rechazos e historial">Reporte de pago (Excel)</button><button class="btn" id="nRepPdf" title="El mismo reporte en PDF">Reporte de pago (PDF)</button>`;
  const topNom = () => `
  <div class="row" style="margin-top:0;justify-content:space-between"><h2 style="margin:0">Nómina N° ${n.num}${n.operacion ? ` <span class="hint" style="font-size:.7em">· BancoEstado N° ${esc(n.operacion)}</span>` : ""}, ${esc(n.fuente)}${esAbonos(n) ? ` · remuneraciones${n.concepto ? " (" + esc(n.concepto.toLowerCase()) + ")" : ""}` : ""}</h2><span class="row" style="margin-top:0"><span class="tag ${s.c}">${esc(s.t)}</span><button class="btn small" id="nCerrar" title="Cerrar el detalle">Cerrar ✕</button></span></div>
  <p class="due">Generada el ${creada(n)}${n.creadaPor ? ` por <b title="${esc(n.creadaPor)}">${esc(nombreDe(n.creadaPor))}</b>` : ""}.${n.fechaCarga ? ` Cargada en BancoEstado el ${fmtISO(n.fechaCarga)}${n.cargadaPor ? ` por <b title="${esc(n.cargadaPor)}">${esc(nombreDe(n.cargadaPor))}</b>` : ""}.` : ""} Archivo ${esc(nombreNomina(n))}.txt. ${n.pagos.length} pago${n.pagos.length === 1 ? "" : "s"} por ${money(n.total)}.${n.fechaPago ? ` Fecha de pago: ${fmtISO(n.fechaPago)}.` : ""}${cargada ? ` Pagado ${money(pagadoDe(n))}${noCobradoDe(n) ? `, no cobrado ${money(noCobradoDe(n))}` : ""}, rechazado ${money(rech.reduce((a, p) => a + p.monto, 0))}, pendiente de resultado ${money(n.pagos.filter(p => p.estado === "pendiente").reduce((a, p) => a + p.monto, 0))}${porCobrarDe(n) ? `, por cobrar en banco ${money(porCobrarDe(n))}` : ""}.` : ""}</p>
  <div class="grid">
    <label>Fecha de carga en BancoEstado<input type="date" id="nFecha" value="${n.fechaCarga || todayISO()}" ${anul ? "disabled" : ""}></label>
    <label title="Día en que el banco paga la nómina. Queda registrada aunque después haya pagos rechazados.">Fecha de pago de la nómina<input type="date" id="nFechaPago" value="${n.fechaPago || diaHabilSiguiente(n.fechaCarga || todayISO(), st.config.feriados)}" ${anul ? "disabled" : ""}></label>
    <label title="El número que BancoEstado asigna a la nómina al cargarla. Sirve para buscarla después en el banco.">N° de nómina BancoEstado<input id="nOper" value="${esc(n.operacion)}" inputmode="numeric" placeholder="Ej. 1234567" ${anul ? "disabled" : ""}></label>
    <label title="El nombre que se le pone a la nómina al subirla a BancoEstado (Nombre Nómina en el Detalle del banco), ej. P02_PROVEEDORES_GENERAL.">Nombre de la nómina en BancoEstado<input id="nNomBanco" value="${esc(nomBancoDe(n))}" list="nNombres" placeholder="Ej. P02_PROVEEDORES_GENERAL" autocomplete="off" ${anul ? "disabled" : ""}></label>
    <datalist id="nNombres">${nombresBanco().map(v => `<option value="${esc(v)}"></option>`).join("")}</datalist>
    ${!anul && tipoDe(n) !== "transferencia" ? `<label title="Si la nómina quedó con la fuente equivocada, elige la correcta y pulsa Cambiar; queda en el historial.">Fuente de financiamiento
      <span class="row" style="margin:0;gap:6px;flex-wrap:nowrap"><select id="nFuente">${[...new Set([...st.config.fuentes, n.fuente])].map(f => `<option${f === n.fuente ? " selected" : ""}>${esc(f)}</option>`).join("")}</select><button class="btn small" id="nFuenteBtn">Cambiar</button></span></label>` : ""}
    <label class="wide">Observación<input id="nObs" value="${esc(n.obs)}" ${anul ? "disabled" : ""}></label>
    ${cargada ? `<label class="wide" title="Como aparece en “Convenio” en el Detalle de Nómina del banco: uno para proveedores y otro para remuneraciones. Viene elegido el del tipo de nómina.">Convenio BancoEstado
      <select id="nConvSel">${conveniosDe(n).map(c => `<option value="${esc(c)}"${c === convenioDe(n) ? " selected" : ""}>${esc(c)}</option>`).join("")}<option value="__otro"${convenioDe(n) ? "" : " selected"}>${conveniosDe(n).length ? "Otro… (escribirlo)" : "Escribir el convenio…"}</option></select>
      <input id="nConvenio" value="${esc(convenioDe(n))}" placeholder="Ej. el que aparece en “Convenio” del Detalle del banco" autocomplete="off" ${convenioDe(n) ? "hidden" : ""} style="margin-top:6px"></label>` : ""}
  </div>
  ${!tef && (n.estado === "generada" || (cargada && pend)) ? htmlSaldoNomina(n) : ""}
  ${due ? `<p class="hint" style="margin-top:8px">Resultado del banco disponible desde el ${fmtDue(due)} (${n.fechaPago ? "14:00 del día de pago de la nómina; si cae en día no hábil, del hábil siguiente" : "día hábil siguiente a la carga"}; considera los feriados de Configuración).</p>` : ""}
  ${!anul && sinFolio(n) ? `<p class="hint" style="margin-top:8px"><span class="tag wrn">${sinFolio(n)} pago${sinFolio(n) > 1 ? "s" : ""} sin folio</span> El banco no informó sus documentos. Importa los documentos como pendientes (paso 1 o 2, <b>Importar archivo</b>) y pulsa <b>Completar folios</b>: se toman los del mismo proveedor que suman el monto de cada pago.</p>` : ""}
  <div class="row">
    ${!anul && sinFolio(n) ? `<button class="btn primary" id="nFolios">Completar folios</button>` : ""}
    ${n.estado === "generada" ? `<button class="btn primary" id="nCargar">Marcar como cargada en BancoEstado</button>` : ""}
    ${cargada ? `<button class="btn" id="nGuardar">Guardar cambios</button>` : ""}
    ${cargada && pend ? `<button class="btn primary" id="nPagarRest">Marcar ${pend} pendiente${pend > 1 ? "s" : ""} como pagado${pend > 1 ? "s" : ""}</button>` : ""}
    <button class="btn" id="nTxt">Descargar .txt</button>
    <button class="btn" id="nXlsx">Descargar Excel BancoEstado</button>
    ${cargada ? `<button class="btn" id="nDetalleBanco" ${puedeDetalle(n).ok ? "" : "disabled"} title="${esc(puedeDetalle(n).ok ? "El Detalle de Nómina en el formato que emite BancoEstado al terminar el proceso (14:00 del día de pago), con el resultado de cada pago" : puedeDetalle(n).motivo + ": el Detalle de Nómina se emite con la nómina completamente procesada")}">Detalle Nómina BancoEstado (Excel)</button>` : ""}
    ${cargada ? botonesReporte : ""}
    ${n.estado === "generada" ? `<button class="btn danger" id="nAnular">Anular nómina</button>` : ""}
    ${cargada && n.pagos.every(p => p.estado === "pendiente") ? `<button class="btn small" id="nDescargar" title="Vuelve al estado generada">Deshacer carga</button>` : ""}
  </div>
  ${cargada && pend && Date.now() < due.getTime() ? `<p class="hint">Si el banco rechaza algún pago, márcalo como Rechazado con su motivo. Al resto le puedes aplicar “Marcar pendientes como pagados”.</p>` : ""}
  ${anul ? `<p class="hint">Nómina anulada: queda cerrada y no se puede volver a editar.</p>` : ""}
`;
  // Transferencia electrónica: datos del comprobante; nace pagada, no tiene archivo ni carga.
  const topTef = () => `
  <div class="row" style="margin-top:0;justify-content:space-between"><h2 style="margin:0">Transferencia N° ${esc(n.operacion)} <span class="hint" style="font-size:.7em">· registro N° ${n.num}</span>, ${esc(n.fuente)}</h2><span class="row" style="margin-top:0"><span class="tag ${s.c}">${esc(s.t)}</span><button class="btn small" id="nCerrar" title="Cerrar el detalle">Cerrar ✕</button></span></div>
  <p class="due">Transferencia electrónica del ${fmtISO(n.fechaPago)}${n.horaTef ? " " + esc(n.horaTef) : ""}, ${money(n.total)}, desde la cuenta ${esc(n.cuentaOrigen)}${n.cuentaNombre ? " (" + esc(n.cuentaNombre) + ")" : ""}.${n.idTef ? ` ID TEF ${esc(n.idTef)}.` : ""} Registrada el ${creada(n)}${n.creadaPor ? ` por <b title="${esc(n.creadaPor)}">${esc(nombreDe(n.creadaPor))}</b>` : ""}. ${n.origen === "documentos" ? "Paga documentos del paso 2." : n.origen === "abonos" ? "Paga abonos de Remuneraciones." : "Pago sin documento en el panel."}</p>
  <div class="grid">
    <label>N° de transferencia<input id="tOper" value="${esc(n.operacion)}" inputmode="numeric" ${anul ? "disabled" : ""}></label>
    <label>ID TEF<input id="tIdTef" value="${esc(n.idTef)}" inputmode="numeric" ${anul ? "disabled" : ""}></label>
    <label>Hora<input type="time" id="tHoraD" value="${esc(n.horaTef)}" ${anul ? "disabled" : ""}></label>
    <label>Concepto<input id="tConceptoD" value="${esc(n.concepto)}" ${anul ? "disabled" : ""}></label>
    <label>Mensaje al beneficiario<input id="tMensajeD" value="${esc(n.mensaje)}" ${anul ? "disabled" : ""}></label>
    <label>Preparó<input id="tPreparoD" value="${esc(n.preparo)}" ${anul ? "disabled" : ""}></label>
    <label>Autorizó<input id="tAutorizoD" value="${esc(n.autorizo)}" ${anul ? "disabled" : ""}></label>
    <label class="wide">Observación<input id="tObsD" value="${esc(n.obs)}" ${anul ? "disabled" : ""}></label>
  </div>
  <div class="row">
    ${cargada ? `<button class="btn" id="tGuardar">Guardar cambios</button>` : ""}
    ${cargada ? botonesReporte : ""}
    ${cargada && !n.pagos.some(p => p.reint) ? `<button class="btn danger" id="tAnular" title="Solo si se registró por error: la fecha, la fuente y el monto no se editan">Anular transferencia</button>` : ""}
  </div>
  ${cargada ? `<p class="hint">La fecha, la cuenta de origen, el beneficiario y el monto no se editan: si alguno quedó mal, anula la transferencia y regístrala de nuevo.${!conDocumentos(n) && !conAbonos(n) ? "" : " Si el banco la rechazara, márcala como Rechazada y usa “Volver a pendientes”."}</p>` : ""}
  ${anul ? `<p class="hint">Transferencia anulada: queda cerrada y no se puede volver a editar.</p>` : ""}`;
  box.innerHTML = `
  ${tef ? topTef() : topNom()}
  ${conCobro && cargada ? `<p class="hint">Pago cash o vale vista: aunque el banco lo pague, queda <b>Pendiente de cobro</b> hasta que se retira. Marca <b>Cobrado</b> cuando se retire, o <b>No cobrado</b> si los fondos volvieron a la cuenta; en ese caso “Volver a pendientes” lo deja listo para pagarlo de nuevo.</p>` : ""}
  <div class="tablebox"><table>
    <thead><tr><th>Beneficiario</th><th>Cuenta</th><th>${conDocumentos(n) ? "Documentos" : conAbonos(n) ? "Abonos" : "Detalle"}</th><th style="text-align:right">Monto</th><th>Resultado</th><th>Motivo de rechazo</th>${conCobro ? `<th title="Pago cash o vale vista: queda pendiente de cobro hasta que se retira en el banco">Cobro en banco</th>` : "<th></th>"}</tr></thead>
    <tbody>${n.pagos.map((p, i) => `<tr>
      <td><span class="mono">${esc(fmtRut(p.rut))}</span><br>${esc(p.nombre)}</td>
      <td class="mono"${p.forma ? ` title="${esc(M_FORMA_ABONO[p.forma] || "")}"` : ""}>${esc(p.banco)}${p.forma ? " · " + esc(p.forma) + " ·" : ""} ${esc(p.cuenta) || "sin cuenta"}</td>
      <td>${!conDocumentos(n) ? p.docs.map(d => `<span class="hint">${esc(d.concepto || n.concepto)}${d.glosa ? " · " + esc(d.glosa) : ""} ${money(d.monto)}</span>`).join("<br>") : p.docs.map(d => `${d.ndoc ? `<span class="mono">${esc(d.ndoc)}</span>` : `<span class="tag wrn">sin folio</span>`} <span class="hint">${esc((M_TIPO[d.tipo] || d.tipo))} ${money(d.monto)}${d.dc ? " · " + esc(d.dc) : ""}</span>`).join("<br>")}</td>
      <td class="num">${money(p.monto)}</td>
      <td><select class="inl" data-pe="${i}" ${cargada && !p.reint && !p.cobro ? "" : "disabled"}${p.cobro ? ` title="Vuelve el cobro a «Pendiente de cobro» para cambiar el resultado"` : ""} aria-label="Resultado">${Object.entries(EST_PAGO).map(([k, t]) => `<option value="${k}"${p.estado === k ? " selected" : ""}>${t}</option>`).join("")}</select></td>
      <td>${p.estado === "rechazado" ? `<input class="inl" data-pm="${i}" value="${esc(p.motivo)}" placeholder="Ej. cuenta inexistente" ${cargada ? "" : "disabled"}>` : ""}${conCobro && p.estado === "rechazado" ? reintegro(p, i) : ""}</td>
      ${conCobro ? `<td>${celdaCobro(p, i)}${noCobrado(n, p) ? reintegro(p, i) : ""}</td>` : `<td>${p.estado === "rechazado" ? reintegro(p, i) : ""}</td>`}
    </tr>`).join("")}</tbody>
  </table></div>
  <h3>Historial de la ${tef ? "transferencia" : "nómina"}</h3>
  <ul class="trace" id="nHist">${htmlHistorial(histNom.lista)}</ul>`;
  const q = id => box.querySelector("#" + id);
  q("nCerrar").onclick = () => { const id = openNom; openNom = null; renderBit(); const tr = $("tbBit").querySelector(`tr[data-id="${CSS.escape(id)}"]`); if (tr) tr.scrollIntoView({ behavior: "smooth", block: "center" }) };
  const datosCarga = () => ({ fechaCarga: q("nFecha").value, fechaPago: q("nFechaPago").value, operacion: S(q("nOper").value), obs: S(q("nObs").value),
    ...(q("nNomBanco") ? { nombreBanco: S(q("nNomBanco").value) } : {}), ...(q("nConvenio") ? { convenioBanco: S(q("nConvenio").value) } : {}) });
  if (q("nConvSel")) q("nConvSel").onchange = () => { const otro = q("nConvSel").value === "__otro"; q("nConvenio").hidden = !otro; q("nConvenio").value = otro ? "" : q("nConvSel").value; if (otro) q("nConvenio").focus() };
  // Detalle de Nómina en el formato del banco: requiere convenio y nombre; si cambiaron, se guardan para la próxima vez.
  if (q("nDetalleBanco")) q("nDetalleBanco").onclick = () => accion(q("nDetalleBanco"), async () => {
    const d = datosCarga();
    if (!d.convenioBanco) { toast("Elige o escribe el convenio BancoEstado, como aparece en el Detalle de Nómina del banco"); q("nConvenio").hidden = false; q("nConvenio").focus(); return }
    if (!d.nombreBanco) { toast("Escribe el nombre con que se subió la nómina en BancoEstado"); q("nNomBanco").focus(); return }
    try {
      if (d.convenioBanco !== S(n.convenioBanco) || d.nombreBanco !== S(n.nombreBanco)) await guardarCarga(n.id, { nombreBanco: d.nombreBanco, convenioBanco: d.convenioBanco });
      const ahora = new Date(), det = filasDetalle(n, { convenio: d.convenioBanco, nombreBanco: d.nombreBanco, ahora }, M_BANCO);
      descargar(nombreDetalle(n, ahora), await libroDetalle(partesDetalle(det, ahora)));
    } catch (e) { toast("No se pudo armar el Detalle de Nómina: " + mensajeError(e)) }
  });
  // Mientras no se haya guardado ni tocado, la fecha de pago sigue al día hábil siguiente a la carga.
  let pagoTocado = !!n.fechaPago;
  if (q("nFechaPago")) q("nFechaPago").addEventListener("input", () => { pagoTocado = true });
  if (q("nFecha")) q("nFecha").addEventListener("change", () => { if (!pagoTocado && q("nFecha").value) q("nFechaPago").value = diaHabilSiguiente(q("nFecha").value, st.config.feriados) });
  const fechasOk = d => {
    if (!d.fechaCarga) { toast("Indica la fecha de carga"); return false }
    if (!d.fechaPago) { toast("Indica la fecha de pago de la nómina"); return false }
    if (d.fechaPago < d.fechaCarga) { toast("La fecha de pago no puede ser anterior a la fecha de carga"); return false }
    if (!esHabil(d.fechaPago, st.config.feriados) && !confirm(`La fecha de pago ${fmtISO(d.fechaPago)} cae en sábado, domingo o feriado. ¿Guardarla igual?`)) return false;
    return true;
  };
  // El N° BancoEstado identifica la nómina al leer el reporte del banco: no puede repetirse.
  const operRepetida = d => st.nominas.find(x => x.id !== n.id && x.estado !== "anulada" && tipoDe(x) !== "transferencia" && d.operacion && S(x.operacion) === d.operacion);
  const avisoRepetida = x => { toast(`El N° BancoEstado ${S(x.operacion)} ya es de la nómina N° ${x.num}`); q("nOper").focus() };
  if (q("nCargar")) q("nCargar").onclick = () => { const d = datosCarga(); if (!fechasOk(d)) return; if (!d.operacion) { toast("Indica el N° de nómina que asignó BancoEstado"); q("nOper").focus(); return } const rep2 = operRepetida(d); if (rep2) { avisoRepetida(rep2); return } accion(q("nCargar"), async () => { await cargarNomina(n.id, d); toast(`Nómina N° ${n.num} marcada como cargada el ${fmtISO(d.fechaCarga)}, con pago el ${fmtISO(d.fechaPago)}. Resultado desde el ${fmtDue(resultadoDesde(d, st.config.feriados))}`) }) };
  if (q("nGuardar")) q("nGuardar").onclick = () => { const d = datosCarga(); if (!fechasOk(d)) return; const rep2 = operRepetida(d); if (rep2) { avisoRepetida(rep2); return } accion(q("nGuardar"), async () => { await guardarCarga(n.id, d); toast("Cambios guardados") }) };
  if (q("nPagarRest")) q("nPagarRest").onclick = () => { if (Date.now() < due.getTime() && !confirm("Aún no es la hora del resultado del banco (14:00 del día de pago). ¿Marcar igual los pendientes como pagados?")) return; accion(q("nPagarRest"), async () => { await pagarPendientes(n.id); const sinR = n.pagos.some(p => p.estado === "rechazado" && !p.reint), caja = n.pagos.some(p => p.estado !== "rechazado" && esCobroCaja(n, p) && !p.cobro); toast(`Pagos pendientes marcados como pagados. La nómina N° ${n.num} queda en «${sinR ? "Con rechazos por reintegrar" : caja ? "Por cobrar en banco" : "Pagadas"}».`) }) };
  if (q("nTxt")) q("nTxt").onclick = () => descargar(nombreNomina(n) + ".txt", toTxt(n.lineas));
  const metaReporte = () => ({ estado: status(n).t, creada: creada(n), generado: fmtISO(todayISO()) + " " + new Date().toTimeString().slice(0, 5), por: nombreDe(st.email),
    historial: histNom.id === n.id ? histNom.lista.map(h => ({ fecha: fechaHora(h.createdAt), accion: S(h.accion), detalle: S(h.detalle), autor: nombreDe(h.autor) })) : [] });
  if (q("nRepXlsx")) q("nRepXlsx").onclick = () => {
    try { descargar(nombreReporteNomina(n) + ".xlsx", libroReporte(reporteNominaHojas(n, metaReporte()))) }
    catch (e) { toast("No se pudo armar el reporte: " + mensajeError(e)) }
  };
  if (q("nRepPdf")) q("nRepPdf").onclick = () => accion(q("nRepPdf"), async () => {
    try { descargar(nombreReporteNomina(n) + ".pdf", pdfNomina(n, metaReporte(), await cargarPdf())) }
    catch (e) { toast("No se pudo armar el PDF: " + mensajeError(e)) }
  });
  if (q("nXlsx")) q("nXlsx").onclick = () => accion(q("nXlsx"), async () => { try { descargar(nombreNomina(n) + ".xlsx", await (esAbonos(n) ? abonosWorkbook : bankWorkbook)(n.lineas)) } catch (e) { toast("No se pudo armar el Excel: " + mensajeError(e)) } });
  if (q("nFolios")) q("nFolios").onclick = () => accion(q("nFolios"), async () => {
    const plan = planFolios(n, st.docs);
    if (!plan.pagos.length) { toast(`Ningún documento pendiente calza con los ${plan.sinFolio} pagos sin folio (mismo proveedor y que sumen el monto del pago). Impórtalos primero con Importar archivo.`); return }
    const nDocs = plan.pagos.reduce((a, x) => a + x.docs.length, 0);
    if (!confirm(`Completar los folios de ${plan.pagos.length} de ${plan.sinFolio} pagos sin folio con ${nDocs} documento${nDocs > 1 ? "s" : ""} pendiente${nDocs > 1 ? "s" : ""} (dejan de estar pendientes y quedan en esta nómina):\n\n` +
      plan.pagos.map(x => `${fmtRut(x.rut)} ${x.nombre} ${money(x.monto)} → ${x.docs.map(d => d.ndoc).join(", ")}`).join("\n") + (plan.avisos.length ? "\n\n" + plan.avisos.join("\n") : ""))) return;
    try { const r = await completarFolios(n.id, plan); toast(`Folios completados: ${r.pagos} pago${r.pagos > 1 ? "s" : ""} con ${r.documentos} documento${r.documentos > 1 ? "s" : ""}` + (plan.sinFolio - r.pagos ? `; quedan ${plan.sinFolio - r.pagos} sin folio` : "")) }
    catch (e) { toast("No se pudieron completar los folios: " + mensajeError(e)) }
  });
  if (q("nFuenteBtn")) q("nFuenteBtn").onclick = () => accion(q("nFuenteBtn"), async () => {
    const f = q("nFuente").value;
    if (f === n.fuente) { toast("Elige otra fuente en la lista"); return }
    if (!confirm(`¿Cambiar la fuente de la nómina N° ${n.num} de ${n.fuente} a ${f}?`)) return;
    try { await cambiarFuente(n.id, f); toast(`Nómina N° ${n.num}: fuente ${f}`) } catch (e) { toast("No se pudo cambiar la fuente: " + mensajeError(e)) }
  });
  if (q("nAnular")) q("nAnular").onclick = () => { if (!confirm(`¿Anular la nómina N° ${n.num}? Sus ${n.pagos.reduce((a, p) => a + p.docs.length, 0)} ${esAbonos(n) ? "abonos" : "documentos"} vuelven a pendientes. Hazlo solo si no se cargó en el banco.`)) return; accion(q("nAnular"), async () => { await anularNomina(n.id); toast(`Nómina anulada; ${esAbonos(n) ? "abonos de vuelta en la pestaña Remuneraciones" : "documentos de vuelta en pendientes"}`) }) };
  if (q("tGuardar")) q("tGuardar").onclick = () => {
    const d = { operacion: S(q("tOper").value), idTef: S(q("tIdTef").value), horaTef: q("tHoraD").value, concepto: S(q("tConceptoD").value), mensaje: S(q("tMensajeD").value), preparo: S(q("tPreparoD").value), autorizo: S(q("tAutorizoD").value), obs: S(q("tObsD").value) };
    if (!d.operacion) { toast("El N° de transferencia no puede quedar vacío"); return }
    const otra = st.nominas.find(x => x.id !== n.id && tipoDe(x) === "transferencia" && x.estado !== "anulada" && S(x.operacion) === d.operacion);
    if (otra) { toast(`La transferencia N° ${d.operacion} ya está registrada (registro N° ${otra.num})`); return }
    accion(q("tGuardar"), async () => { await editarTransferencia(n.id, d); toast("Cambios guardados") });
  };
  if (q("tAnular")) q("tAnular").onclick = () => {
    const vuelve = conDocumentos(n) ? " Sus documentos vuelven a pendientes (paso 2)." : conAbonos(n) ? " Sus abonos vuelven a Remuneraciones." : "";
    if (!confirm(`¿Anular la transferencia N° ${n.operacion}? Hazlo solo si se registró por error.${vuelve}`)) return;
    accion(q("tAnular"), async () => { await anularNomina(n.id); toast("Transferencia anulada." + vuelve) });
  };
  if (q("nDescargar")) q("nDescargar").onclick = () => accion(q("nDescargar"), () => deshacerCarga(n.id));
  box.querySelectorAll("[data-pe]").forEach(sel => sel.onchange = () => {
    const p = n.pagos[+sel.dataset.pe];
    if (p.reint && sel.value !== "rechazado") { toast("Este pago ya se reintegró a pendientes; no se puede cambiar"); sel.value = "rechazado"; return }
    accion(sel, () => resultadoPago(n.id, +sel.dataset.pe, sel.value, p.motivo));
  });
  box.querySelectorAll("[data-co]").forEach(sel => sel.onchange = () => {
    const i = +sel.dataset.co, f = box.querySelector(`[data-cf="${i}"]`);
    accion(sel, async () => { await cobroPago(n.id, i, sel.value, sel.value && f ? f.value : todayISO()); toast(`${n.pagos[i].nombre}: ${sel.value === "devuelto" ? "no cobrado, fondos devueltos a la cuenta" : COBRO[sel.value].toLowerCase()}`) });
  });
  box.querySelectorAll("[data-cf]").forEach(inp => inp.onchange = () => { const i = +inp.dataset.cf; if (inp.value) accion(null, () => cobroPago(n.id, i, n.pagos[i].cobro, inp.value)) });
  box.querySelectorAll("[data-pm]").forEach(inp => inp.onchange = () => accion(null, () => resultadoPago(n.id, +inp.dataset.pm, "rechazado", S(inp.value))));
  box.querySelectorAll("[data-pr]").forEach(b => b.onclick = () => { const p = n.pagos[+b.dataset.pr]; accion(b, async () => { await volverPendientes(n.id, +b.dataset.pr); toast(`${p.docs.length} ${conAbonos(n) ? "abono" : "documento"}${p.docs.length > 1 ? "s" : ""} de ${p.nombre} de vuelta en pendientes${conAbonos(n) ? " (pestaña Remuneraciones)" : ""}. Corrige los datos bancarios si hace falta.`) }) });
}
