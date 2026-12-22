// ==========================================
// DÓLAR VS INFLACIÓN (mes a mes)
// ==========================================
// Dólares: histórico diario de ArgentinaDatos (https://api.argentinadatos.com/v1/cotizaciones/dolares/{casa}),
// misma API que ya usa el sitio para riesgo país / plazo fijo (sin key, CORS habilitado).
// IPC: reusa la serie oficial del INDEC (serieIPC / obtenerIPCNivelGeneral, definidos en index.html).
//
// Variación "real" = (1 + var. dólar) / (1 + inflación) − 1
//   > 0  → el dólar subió más que los precios (el peso se depreció en términos reales)
//   < 0  → el dólar subió menos que los precios (atraso / apreciación real del peso)

/* global colorSerie, colorTema, llenarSelectsMeses, corregirRangoMeses, exportarGraficoPNG, serieIPC, obtenerIPCNivelGeneral, calcularVariacionesIPC, formatearMesIPC, formatearPorcentajeIPC, Chart, parametroCompartido, iniciarCarga, terminarCarga, textoReintento, hoyAR, pedirConLimite */

// Cada casa tiene siempre su color (--serie-N del tema, orden validado para daltonismo)
const DVSI_CASAS = {
    mayorista:       { nombre: 'Mayorista',  serie: 5 },
    oficial:         { nombre: 'Oficial',    serie: 1 },
    bolsa:           { nombre: 'MEP',        serie: 3 },
    contadoconliqui: { nombre: 'CCL',        serie: 4 },
    blue:            { nombre: 'Blue',       serie: 2 },
    cripto:          { nombre: 'Cripto',     serie: 6 }
};
const dvsiColor = casa => (typeof colorSerie === 'function' ? colorSerie(DVSI_CASAS[casa].serie) : '#257de0');
const DVSI_STORAGE_KEY = 'pfcalc.dolarVsIpc';

const dvsiMensualPorCasa = {};   // casa -> Map(mes -> { cierre, promedio, ultimaFecha })
const dvsiPromesasCasa = {};     // casa -> Promise (evita pedir dos veces la misma serie)
let dvsiIPC = [];                // [{ mes, indice, variacionMensual }]
let dvsiInicializado = false;
let chartDolarIPCInstance = null;

function dvsiLeerPrefs() {
    try {
        const p = JSON.parse(localStorage.getItem(DVSI_STORAGE_KEY) || '{}');
        return p && typeof p === 'object' ? p : {};
    } catch (e) {
        return {};
    }
}

function dvsiGuardarPrefs() {
    try {
        localStorage.setItem(DVSI_STORAGE_KEY, JSON.stringify({
            casas: dvsiCasasSeleccionadas(),
            precio: document.getElementById('dvsiPrecio').value,
            vista: document.getElementById('dvsiVista').value
        }));
    } catch (e) { /* sin storage: no pasa nada */ }
}

function dvsiMesActual() {
    const hoy = hoyAR();
    return `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}`;
}

function dvsiSumarMeses(mesStr, delta) {
    const [anio, mes] = mesStr.split('-').map(Number);
    const f = new Date(anio, mes - 1 + delta, 1);
    return `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, '0')}`;
}

// Agrupa la serie diaria en meses completos (descarta el mes en curso, que todavía no cerró)
function dvsiAgruparMensual(serieDiaria) {
    const mesActual = dvsiMesActual();
    const porMes = new Map();
    serieDiaria.forEach(p => {
        const fecha = String(p.fecha || '').slice(0, 10);
        const valor = Number(p.venta ?? p.compra);
        if (fecha.length < 7 || !Number.isFinite(valor) || valor <= 0) return;
        const mes = fecha.slice(0, 7);
        if (mes >= mesActual) return;
        const acc = porMes.get(mes) || { suma: 0, n: 0, ultimaFecha: '', cierre: null };
        acc.suma += valor;
        acc.n += 1;
        if (fecha >= acc.ultimaFecha) {
            acc.ultimaFecha = fecha;
            acc.cierre = valor;
        }
        porMes.set(mes, acc);
    });
    const resultado = new Map();
    [...porMes.keys()].sort().forEach(mes => {
        const a = porMes.get(mes);
        resultado.set(mes, { cierre: a.cierre, promedio: a.suma / a.n, ultimaFecha: a.ultimaFecha });
    });
    return resultado;
}

function dvsiCargarCasa(casa) {
    if (dvsiMensualPorCasa[casa]) return Promise.resolve(dvsiMensualPorCasa[casa]);
    if (!dvsiPromesasCasa[casa]) {
        dvsiPromesasCasa[casa] = pedirConLimite(`https://api.argentinadatos.com/v1/cotizaciones/dolares/${casa}`, 30000)
            .then(r => {
                if (!r.ok) throw new Error(`Respuesta no OK (${casa}): ${r.status}`);
                return r.json();
            })
            .then(json => {
                if (!Array.isArray(json)) throw new Error(`Formato inesperado (${casa})`);
                const mensual = dvsiAgruparMensual(json);
                if (mensual.size === 0) throw new Error(`Serie vacía (${casa})`);
                dvsiMensualPorCasa[casa] = mensual;
                return mensual;
            })
            .catch(err => {
                delete dvsiPromesasCasa[casa]; // permite reintentar
                throw err;
            });
    }
    return dvsiPromesasCasa[casa];
}

async function dvsiObtenerIPC() {
    if (Array.isArray(serieIPC) && serieIPC.length > 0) return serieIPC;
    // La pestaña IPC todavía no terminó de cargar: pedimos la serie por nuestra cuenta
    return calcularVariacionesIPC(await obtenerIPCNivelGeneral());
}

function dvsiCasasSeleccionadas() {
    return [...document.querySelectorAll('#dvsiCasas input[type="checkbox"]:checked')].map(i => i.value);
}

function dvsiValorDolar(casa, mes) {
    const mensual = dvsiMensualPorCasa[casa];
    const punto = mensual && mensual.get(mes);
    if (!punto) return null;
    const modo = document.getElementById('dvsiPrecio').value;
    return modo === 'promedio' ? punto.promedio : punto.cierre;
}

function dvsiIndiceIPC(mes) {
    const p = dvsiIPC.find(x => x.mes === mes);
    return p ? p.indice : null;
}

function dvsiVariacion(valor, base) {
    return Number.isFinite(valor) && Number.isFinite(base) && base > 0 ? (valor / base - 1) * 100 : null;
}

function dvsiReal(varDolar, varIPC) {
    if (!Number.isFinite(varDolar) || !Number.isFinite(varIPC)) return null;
    return ((1 + varDolar / 100) / (1 + varIPC / 100) - 1) * 100;
}

// La inflación es la referencia, no una serie más: va en tinta (--serie-ref), nunca en un --serie-N
function dvsiColorIPC() {
    const v = typeof colorTema === 'function' ? colorTema('--serie-ref') : '';
    return v || '#141a26';
}

function dvsiPoblarMeses() {
    const desdeSel = document.getElementById('dvsiDesde');
    const hastaSel = document.getElementById('dvsiHasta');
    const ultimoIPC = dvsiIPC[dvsiIPC.length - 1].mes;
    const ultimoCompleto = dvsiSumarMeses(dvsiMesActual(), -1);
    const fin = ultimoCompleto > ultimoIPC ? ultimoCompleto : ultimoIPC;

    const meses = [];
    // dic-2016 es la base del IPC: la primera variación mensual es ene-2017
    for (let m = '2017-01'; m <= fin; m = dvsiSumarMeses(m, 1)) meses.push(m);

    const desdePrevio = desdeSel.value;
    const hastaPrevio = hastaSel.value;
    // Mismo armado que IPC y Calc. inflación: opciones agrupadas por año
    llenarSelectsMeses([desdeSel, hastaSel], meses, m => `${formatearMesIPC(m)}${m > ultimoIPC ? ' (sin IPC aún)' : ''}`);

    // Por defecto: últimos 12 meses con IPC publicado
    desdeSel.value = meses.includes(desdePrevio) ? desdePrevio : dvsiSumarMeses(ultimoIPC, -11);
    hastaSel.value = meses.includes(hastaPrevio) ? hastaPrevio : ultimoIPC;

    // Rango de un link compartido
    const link = typeof parametroCompartido === 'function' ? parametroCompartido : () => null;
    if (meses.includes(link('dvsiDesde'))) desdeSel.value = link('dvsiDesde');
    if (meses.includes(link('dvsiHasta'))) hastaSel.value = link('dvsiHasta');
}

// Atajos de período: siempre hasta el último IPC publicado
function dvsiRangoRapido(tipo) {
    if (dvsiIPC.length === 0) return null;
    const ultimoIPC = dvsiIPC[dvsiIPC.length - 1].mes;
    const inicio = { '6m': -5, '12m': -11, '24m': -23 };
    let desde;
    if (tipo === 'anio') desde = `${ultimoIPC.slice(0, 4)}-01`;
    else if (tipo in inicio) desde = dvsiSumarMeses(ultimoIPC, inicio[tipo]);
    else return null;
    return { desde: desde < '2017-01' ? '2017-01' : desde, hasta: ultimoIPC };
}

function dvsiAplicarFiltroRapido(tipo) {
    const r = dvsiRangoRapido(tipo);
    if (!r) return;
    document.getElementById('dvsiDesde').value = r.desde;
    document.getElementById('dvsiHasta').value = r.hasta;
    dvsiActualizar();
}

// El atajo marcado se deriva del rango (clic, cambio a mano o link compartido). Solo mueve
// .active: aria-pressed lo refleja ux.js
function dvsiMarcarFiltroRapido() {
    const desde = document.getElementById('dvsiDesde').value;
    const hasta = document.getElementById('dvsiHasta').value;
    document.querySelectorAll('#dvsiFiltros .btn-quick-filter').forEach(b => {
        const r = dvsiRangoRapido(b.dataset.filtro);
        b.classList.toggle('active', Boolean(r && r.desde === desde && r.hasta === hasta));
    });
}

// Desde/Hasta a mano: si quedan cruzados se corre el otro extremo, en vez de dejar
// en pantalla los resultados del rango anterior
function dvsiCambioRango(cual) {
    corregirRangoMeses(document.getElementById('dvsiDesde'), document.getElementById('dvsiHasta'), cual);
    dvsiActualizar();
}

function dvsiRango() {
    const desde = document.getElementById('dvsiDesde').value;
    const hasta = document.getElementById('dvsiHasta').value;
    if (!desde || !hasta || desde > hasta) return null;
    const meses = [];
    for (let m = desde; m <= hasta; m = dvsiSumarMeses(m, 1)) meses.push(m);
    return { desde, hasta, base: dvsiSumarMeses(desde, -1), meses };
}

function dvsiCalcularFilas(rango, casas) {
    return rango.meses.map(mes => {
        const previo = dvsiSumarMeses(mes, -1);
        const ipc = dvsiVariacion(dvsiIndiceIPC(mes), dvsiIndiceIPC(previo));
        const dolares = {};
        casas.forEach(casa => {
            const v = dvsiVariacion(dvsiValorDolar(casa, mes), dvsiValorDolar(casa, previo));
            dolares[casa] = { variacion: v, real: dvsiReal(v, ipc) };
        });
        return { mes, ipc, dolares };
    });
}

function dvsiAcumulados(rango, casas) {
    // Último mes del rango que tiene IPC publicado (para no comparar contra un dato inexistente)
    const ultimoIPC = dvsiIPC[dvsiIPC.length - 1].mes;
    const hastaIPC = rango.hasta <= ultimoIPC ? rango.hasta : ultimoIPC;
    const ipc = hastaIPC >= rango.desde ? dvsiVariacion(dvsiIndiceIPC(hastaIPC), dvsiIndiceIPC(rango.base)) : null;
    const ipcCompleto = hastaIPC === rango.hasta;

    const dolares = {};
    casas.forEach(casa => {
        const v = dvsiVariacion(dvsiValorDolar(casa, rango.hasta), dvsiValorDolar(casa, rango.base));
        // Real: se calcula sobre el mismo período que el IPC disponible
        const vMismoPeriodo = dvsiVariacion(dvsiValorDolar(casa, hastaIPC), dvsiValorDolar(casa, rango.base));
        dolares[casa] = { variacion: v, real: dvsiReal(vMismoPeriodo, ipc) };
    });
    return { ipc, ipcCompleto, hastaIPC, dolares };
}

function dvsiCelda(dato) {
    if (!dato || !Number.isFinite(dato.variacion)) return '<td>—</td>';
    const real = Number.isFinite(dato.real)
        ? `<span class="dvsi-real">real ${formatearPorcentajeIPC(dato.real)}</span>`
        : '';
    return `<td>${formatearPorcentajeIPC(dato.variacion)}${real}</td>`;
}

function dvsiRenderResumen(rango, casas, acum) {
    const cont = document.getElementById('dvsiResumenItems');
    const meta = document.getElementById('dvsiMeta');
    const periodo = `${formatearMesIPC(rango.desde)} – ${formatearMesIPC(rango.hasta)}`;

    let html = `
        <div class="cotizacion-item">
            <span>Inflación (IPC)${acum.ipcCompleto ? '' : ` <small>hasta ${formatearMesIPC(acum.hastaIPC)}</small>`}</span>
            <span class="precio-dolar">${formatearPorcentajeIPC(acum.ipc)}</span>
        </div>`;
    casas.forEach(casa => {
        const d = acum.dolares[casa];
        const real = Number.isFinite(d.real)
            ? ` <span class="dvsi-real-inline">(real ${formatearPorcentajeIPC(d.real)})</span>`
            : '';
        html += `
        <div class="cotizacion-item">
            <span>Dólar ${DVSI_CASAS[casa].nombre}</span>
            <span class="precio-dolar">${formatearPorcentajeIPC(d.variacion)}${real}</span>
        </div>`;
    });
    cont.innerHTML = html;

    const precio = document.getElementById('dvsiPrecio').value === 'promedio' ? 'promedio mensual' : 'cierre de mes';
    // Una frase: la base es el mes anterior al rango, igual que el eje del acumulado.
    // El IPC sin publicar se avisa aparte, con ícono, en #dvsiAviso
    const texto = `${periodo}, base ${formatearMesIPC(rango.base)} · Dólar: ${precio}, venta · Fuentes: ArgentinaDatos (dólares) e INDEC (IPC)`;
    meta.textContent = texto;
}

function dvsiRenderTabla(rango, casas, filas, acum) {
    const thead = document.getElementById('dvsiThead');
    const tbody = document.getElementById('dvsiTbody');
    thead.innerHTML = `<tr><th scope="col">Mes</th><th scope="col">IPC</th>${casas.map(c => `<th scope="col">${DVSI_CASAS[c].nombre}</th>`).join('')}</tr>`;

    const filaAcum = `
        <tr class="dvsi-fila-acum">
            <th scope="row">Acumulado</th>
            <td>${formatearPorcentajeIPC(acum.ipc)}${acum.ipcCompleto ? '' : `<span class="dvsi-real">hasta ${formatearMesIPC(acum.hastaIPC)}</span>`}</td>
            ${casas.map(c => dvsiCelda(acum.dolares[c])).join('')}
        </tr>`;
    const filasHtml = filas.slice().reverse().map(f => `
        <tr>
            <th scope="row">${formatearMesIPC(f.mes)}</th>
            <td>${Number.isFinite(f.ipc) ? formatearPorcentajeIPC(f.ipc) : '<span class="dvsi-sin-dato">sin publicar</span>'}</td>
            ${casas.map(c => dvsiCelda(f.dolares[c])).join('')}
        </tr>`).join('');
    tbody.innerHTML = filaAcum + filasHtml;
}

function dvsiRenderGrafico(rango, casas, filas) {
    const canvas = document.getElementById('chartDolarIPC');
    if (!canvas || typeof Chart === 'undefined') return;
    const vista = document.getElementById('dvsiVista').value;
    const colorIPC = dvsiColorIPC();
    let labels;
    const datasets = [];
    let tituloY;

    if (vista === 'acumulado') {
        // Base 100 en el mes previo al inicio del rango
        const mesesConBase = [rango.base, ...rango.meses];
        labels = mesesConBase.map(formatearMesIPC);
        const baseIPC = dvsiIndiceIPC(rango.base);
        datasets.push({
            label: 'IPC',
            data: mesesConBase.map(m => {
                const idx = dvsiIndiceIPC(m);
                return Number.isFinite(idx) && Number.isFinite(baseIPC) ? (idx / baseIPC) * 100 : null;
            }),
            // Referencia: línea plena en tinta, 2 px, punteada, sin puntos y siempre arriba
            borderColor: colorIPC,
            backgroundColor: colorIPC,
            borderWidth: 2,
            borderDash: [6, 4],
            pointRadius: 0,
            order: 0
        });
        casas.forEach(casa => {
            const base = dvsiValorDolar(casa, rango.base);
            datasets.push({
                label: `Dólar ${DVSI_CASAS[casa].nombre}`,
                data: mesesConBase.map(m => {
                    const v = dvsiValorDolar(casa, m);
                    return Number.isFinite(v) && Number.isFinite(base) ? (v / base) * 100 : null;
                }),
                borderColor: dvsiColor(casa),
                backgroundColor: dvsiColor(casa),
                pointRadius: mesesConBase.length > 24 ? 0 : 3 // serie mensual corta: con puntos
            });
        });
        tituloY = `Índice (${formatearMesIPC(rango.base)} = 100)`;
    } else if (vista === 'real') {
        labels = filas.map(f => formatearMesIPC(f.mes));
        casas.forEach(casa => {
            datasets.push({
                type: 'bar',
                label: `Dólar ${DVSI_CASAS[casa].nombre}`, // el eje ya dice que es la variación real
                data: filas.map(f => f.dolares[casa].real),
                backgroundColor: dvsiColor(casa)
            });
        });
        // La línea del 0 la marca la grilla común; el título dice qué significa
        tituloY = 'Variación real (0 = igual que el IPC)';
    } else {
        labels = filas.map(f => formatearMesIPC(f.mes));
        // La inflación como listón escalonado punteado sobre cada grupo de barras:
        // se lee "¿la barra pasa la línea?" en vez de comparar una barra más
        datasets.push({
            type: 'line',
            label: 'IPC',
            data: filas.map(f => f.ipc),
            borderColor: colorIPC,
            backgroundColor: colorIPC,
            borderWidth: 2,
            borderDash: [6, 4],
            stepped: 'middle',
            pointRadius: 0,
            order: 0
        });
        casas.forEach(casa => {
            datasets.push({
                type: 'bar',
                label: `Dólar ${DVSI_CASAS[casa].nombre}`,
                data: filas.map(f => f.dolares[casa].variacion),
                backgroundColor: dvsiColor(casa)
            });
        });
        tituloY = 'Variación mensual (%)';
    }

    if (chartDolarIPCInstance) chartDolarIPCInstance.destroy();
    chartDolarIPCInstance = new Chart(canvas.getContext('2d'), {
        type: vista === 'acumulado' ? 'line' : 'bar',
        data: { labels, datasets },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },
            spanGaps: false,
            plugins: {
                legend: { display: true },
                tooltip: {
                    callbacks: {
                        label: ctx => {
                            const v = ctx.parsed.y;
                            if (!Number.isFinite(v)) return `${ctx.dataset.label}: —`;
                            return vista === 'acumulado'
                                ? `${ctx.dataset.label}: ${v.toLocaleString('es-AR', { maximumFractionDigits: 1 })} (${formatearPorcentajeIPC(v - 100)})`
                                : `${ctx.dataset.label}: ${formatearPorcentajeIPC(v)}`;
                        }
                    }
                }
            },
            scales: {
                x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 12 } },
                y: { title: { display: true, text: tituloY } }
            }
        }
    });
    // Nombre accesible con la vista, los dólares y el rango que se ven
    const nombres = casas.map(c => DVSI_CASAS[c].nombre).join(', ');
    const delDolar = nombres ? `del dólar (${nombres})` : 'del dólar';
    const queMuestra = {
        acumulado: `Evolución acumulada ${delDolar} y de la inflación, base 100`,
        real: `Variación real ${delDolar} contra la inflación, mes a mes`
    }[vista] || `Variación mensual ${delDolar} y de la inflación`;
    canvas.setAttribute('aria-label', `Gráfico. ${queMuestra}, de ${labels[0]} a ${labels[labels.length - 1]}. Los datos mes a mes están en la tabla de abajo.`);
}

// Llamado también desde ux.js al cambiar de tema
function renderGraficoDolarIPC() {
    dvsiActualizar();
}

function dvsiActualizar() {
    if (dvsiIPC.length === 0) return;
    const aviso = document.getElementById('dvsiAviso');
    const rango = dvsiRango();
    dvsiMarcarFiltroRapido();
    if (!rango) {
        // Respaldo: el cambio a mano ya corrige el otro extremo (dvsiCambioRango)
        aviso.textContent = 'El mes «Desde» tiene que ser anterior o igual al mes «Hasta».';
        return;
    }
    const casas = dvsiCasasSeleccionadas().filter(c => dvsiMensualPorCasa[c]);

    // Avisos junto al resumen: primero el IPC que falta, después las casas sin historia
    const avisos = [];
    const ultimoIPC = dvsiIPC[dvsiIPC.length - 1].mes;
    if (rango.hasta > ultimoIPC) {
        avisos.push(`El INDEC todavía no publicó el IPC de ${formatearMesIPC(dvsiSumarMeses(ultimoIPC, 1))}. La inflación y la variación real llegan hasta ${formatearMesIPC(ultimoIPC)}; la suba del dólar, hasta ${formatearMesIPC(rango.hasta)}.`);
    }
    // Alguna casa sin datos al inicio del rango (p. ej. cripto o CCL antes de que existieran en la fuente)
    const sinHistoria = casas.filter(c => !Number.isFinite(dvsiValorDolar(c, rango.base)));
    if (sinHistoria.length) {
        avisos.push(`Sin cotización de ${sinHistoria.map(c => DVSI_CASAS[c].nombre).join(', ')} para ${formatearMesIPC(rango.base)}: el acumulado de esa serie no se puede calcular desde ese mes. Probá un rango más reciente.`);
    }
    aviso.textContent = avisos.join(' ');

    const filas = dvsiCalcularFilas(rango, casas);
    const acum = dvsiAcumulados(rango, casas);
    dvsiRenderResumen(rango, casas, acum);
    dvsiRenderTabla(rango, casas, filas, acum);
    dvsiRenderGrafico(rango, casas, filas);
}

async function dvsiCambioCasas() {
    dvsiGuardarPrefs();
    const meta = document.getElementById('dvsiMeta');
    const pendientes = dvsiCasasSeleccionadas().filter(c => !dvsiMensualPorCasa[c]);
    let avisoFallo = '';
    if (pendientes.length) {
        meta.textContent = `Cargando el histórico de ${pendientes.map(c => DVSI_CASAS[c].nombre).join(', ')}…`;
        const resultados = await Promise.allSettled(pendientes.map(dvsiCargarCasa));
        const fallidas = pendientes.filter((c, i) => resultados[i].status === 'rejected');
        if (fallidas.length) {
            fallidas.forEach(c => {
                console.error('No se pudo cargar el histórico del dólar', c, resultados[pendientes.indexOf(c)].reason);
                const cb = document.querySelector(`#dvsiCasas input[value="${c}"]`);
                if (cb) cb.checked = false;
            });
            avisoFallo = `No se pudo obtener el histórico de ${fallidas.map(c => DVSI_CASAS[c].nombre).join(', ')}. Reintentá más tarde.`;
            dvsiGuardarPrefs();
        }
    }
    dvsiActualizar();
    if (avisoFallo) {
        const aviso = document.getElementById('dvsiAviso');
        aviso.textContent = [avisoFallo, aviso.textContent].filter(Boolean).join(' ');
    }
}

function dvsiCambioOpciones() {
    dvsiGuardarPrefs();
    dvsiActualizar();
}

function exportarGraficoDolarIPC() {
    if (!chartDolarIPCInstance) return;
    const rango = dvsiRango();
    exportarGraficoPNG(chartDolarIPCInstance, `dolar-vs-ipc-${rango ? `${rango.desde}_a_${rango.hasta}` : 'grafico'}.png`);
}

async function initDolarVsIPC(forzar = false) {
    if (dvsiInicializado && !forzar) return;
    dvsiInicializado = true;

    const box = document.getElementById('dvsiResumenBox');
    const meta = document.getElementById('dvsiMeta');
    const btn = document.getElementById('btnRefreshDvsi');
    if (!box) return;

    if (forzar) {
        Object.keys(dvsiMensualPorCasa).forEach(k => delete dvsiMensualPorCasa[k]);
        Object.keys(dvsiPromesasCasa).forEach(k => delete dvsiPromesasCasa[k]);
    } else {
        // Restaurar preferencias guardadas; un link compartido tiene prioridad
        const prefs = dvsiLeerPrefs();
        const link = typeof parametroCompartido === 'function' ? parametroCompartido : () => null;
        if (link('dvsiCasas')) prefs.casas = link('dvsiCasas').split(',').filter(c => DVSI_CASAS[c]);
        if (link('dvsiPrecio')) prefs.precio = link('dvsiPrecio');
        if (link('dvsiVista')) prefs.vista = link('dvsiVista');
        if (Array.isArray(prefs.casas) && prefs.casas.length) {
            document.querySelectorAll('#dvsiCasas input[type="checkbox"]').forEach(cb => {
                cb.checked = prefs.casas.includes(cb.value);
            });
        }
        if (prefs.precio) document.getElementById('dvsiPrecio').value = prefs.precio;
        if (prefs.vista) document.getElementById('dvsiVista').value = prefs.vista;
    }

    if (!iniciarCarga(box, btn)) return;
    box.classList.remove('cotizacion-error');
    meta.textContent = 'Consultando el IPC y los históricos del dólar…';

    try {
        const casas = dvsiCasasSeleccionadas();
        const [ipc, ...resultados] = await Promise.allSettled([dvsiObtenerIPC(), ...casas.map(dvsiCargarCasa)]);
        if (ipc.status === 'rejected') throw ipc.reason;
        dvsiIPC = ipc.value;
        if (!dvsiIPC.length) throw new Error('Serie IPC vacía');

        const fallidas = casas.filter((c, i) => resultados[i].status === 'rejected');
        fallidas.forEach(c => {
            const cb = document.querySelector(`#dvsiCasas input[value="${c}"]`);
            if (cb) cb.checked = false;
        });
        if (fallidas.length === casas.length && casas.length > 0) throw new Error('No se pudo cargar ningún dólar');

        dvsiPoblarMeses();
        dvsiActualizar();
        if (fallidas.length) {
            document.getElementById('dvsiAviso').textContent =
                `No se pudo obtener el histórico de ${fallidas.map(c => DVSI_CASAS[c].nombre).join(', ')}.`;
        }
    } catch (error) {
        console.error('Error al cargar Dólar vs. inflación:', error);
        dvsiInicializado = false; // permite reintentar al volver a la pestaña
        box.classList.add('cotizacion-error');
        document.getElementById('dvsiResumenItems').innerHTML = '';
        document.getElementById('dvsiAviso').textContent = ''; // sin avisos viejos dentro de la caja de error
        meta.textContent = 'No se pudieron obtener los datos. ' + textoReintento('Actualizar');
    } finally {
        terminarCarga(box, btn);
    }
}
