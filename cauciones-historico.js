// ==========================================
// CAUCIONES (HISTÓRICO)
// ==========================================
// Usa los JSON que actualiza a diario el workflow de cauciones (data/cauciones/{plazo}d.json, cierre
// diario de Rava) y la inflación mensual (data/inflacion.json). Cada plazo se descarga recién cuando
// hace falta (al tildarlo, al elegirlo en un selector o al abrir la curva por plazo).
//
// Partes de la pestaña:
//   1. Resumen del plazo elegido (último cierre, variación, promedio 30 días, mín./máx. del período)
//   2. Gráfico: diaria (con media de los últimos 5 cierres y franja mín.–máx.), promedio mensual o curva por plazo
//   3. Caución vs inflación: tasa del mes (TNA promedio capitalizada a diario) contra el IPC, y tasa real
//   4. Tabla mensual por plazo (promedio, mín.–máx. y días con dato)

/* global Chart, colorSerie, colorTema, exportarGraficoPNG, parametroCompartido, leerDatosLocales, mostrarAvisoCaucion, textoReintento */

const CH_PLAZOS = [1, 2, 3, 4, 5, 7, 14, 30];
// Cada plazo tiene siempre su color (--serie-N del tema); los que se ven por defecto (1 y 7 días) van primero
const CH_SLOT = { 1: 1, 7: 2, 30: 3, 14: 4, 2: 5, 3: 6, 4: 7, 5: 8 };
const chColor = d => (typeof colorSerie === 'function' ? colorSerie(CH_SLOT[d]) : '#257de0');
const CH_STORAGE_KEY = 'pfcalc.caucionesHistorico';
const CH_DEFECTO = [1, 7];

const chSeries = {};          // plazo -> [{ fecha, apertura, maximo, minimo, cierre }]
const chPromesas = {};        // plazo -> Promise (evita pedir dos veces el mismo archivo)
let chInflacion = null;       // Map('YYYY-MM' -> % mensual)
let chInicializado = false;
let chartCaucionesInstance = null;
let chartCaucionesRealInstance = null;

// ------------------------------------------
// Formato
// ------------------------------------------

const chNum = (v, d = 2) => v.toLocaleString('es-AR', { minimumFractionDigits: d, maximumFractionDigits: d }).replace(/^-/, '\u2212');
const chPct = (v, d = 2) => (Number.isFinite(v) ? `${chNum(v, d)}%` : '—');
const chPctS = (v, d = 2) => (Number.isFinite(v) ? `${v > 0 ? '+' : ''}${chPct(v, d)}` : '—');
const chFecha = f => String(f).slice(0, 10).split('-').reverse().join('/');
const chMes = m => `${['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'][Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const chDias = d => `${d} día${d === 1 ? '' : 's'}`;
const chMesActual = () => {
    const h = hoyAR();
    return `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, '0')}`;
};

function chAlpha(hex, a) {
    const n = parseInt(hex.replace('#', ''), 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

// Fecha ISO de hace n días respecto de otra fecha ISO
function chRestarDias(fechaIso, n) {
    const d = new Date(`${fechaIso}T00:00:00`);
    d.setDate(d.getDate() - n);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function chColorTexto() {
    return getComputedStyle(document.documentElement).getPropertyValue('--text-title').trim() || '#141a26';
}

// ------------------------------------------
// Datos
// ------------------------------------------

function chCargarPlazo(dias) {
    if (chSeries[dias]) return Promise.resolve(chSeries[dias]);
    if (!chPromesas[dias]) {
        chPromesas[dias] = fetch(`/data/cauciones/${dias}d.json`, { cache: 'no-cache' })
            .then(r => {
                if (!r.ok) throw new Error(`Respuesta no OK (${dias}d): ${r.status}`);
                return r.json();
            })
            .then(json => {
                const serie = (Array.isArray(json.serie) ? json.serie : [])
                    .filter(p => p && /^\d{4}-\d{2}-\d{2}$/.test(p.fecha) && Number.isFinite(p.cierre) && p.cierre > 0)
                    .sort((a, b) => a.fecha.localeCompare(b.fecha));
                if (!serie.length) throw new Error(`Serie vacía (${dias}d)`);
                chSeries[dias] = serie;
                return serie;
            })
            .catch(err => {
                delete chPromesas[dias]; // permite reintentar
                throw err;
            });
    }
    return chPromesas[dias];
}

async function chCargarInflacion() {
    if (chInflacion) return chInflacion;
    let lista = null;
    const local = typeof leerDatosLocales === 'function' ? await leerDatosLocales('/data/inflacion.json') : null;
    if (local) {
        lista = local.serie;
    } else {
        const r = await pedirConLimite('https://api.argentinadatos.com/v1/finanzas/indices/inflacion', 30000);
        if (!r.ok) throw new Error('Respuesta no OK (inflación): ' + r.status);
        lista = await r.json();
    }
    chInflacion = new Map((Array.isArray(lista) ? lista : [])
        .filter(p => p && p.fecha && Number.isFinite(Number(p.valor)))
        .map(p => [String(p.fecha).slice(0, 7), Number(p.valor)]));
    return chInflacion;
}

// Carga en paralelo los plazos pedidos; devuelve los que fallaron
async function chAsegurar(plazos) {
    const pendientes = plazos.filter(d => !chSeries[d]);
    const res = await Promise.allSettled(pendientes.map(chCargarPlazo));
    return pendientes.filter((d, i) => res[i].status === 'rejected');
}

// ------------------------------------------
// Estado de los controles
// ------------------------------------------

const chEl = id => document.getElementById(id);
const chSeleccionados = () => [...document.querySelectorAll('#chPlazos input[type="checkbox"]:checked')].map(i => Number(i.value));

function chRango() {
    const desde = chEl('chDesde').value, hasta = chEl('chHasta').value;
    return desde && hasta && desde <= hasta ? { desde, hasta } : null;
}

function chFiltrar(dias) {
    const r = chRango();
    const s = chSeries[dias] || [];
    return r ? s.filter(p => p.fecha >= r.desde && p.fecha <= r.hasta) : s;
}

function chLeerPrefs() {
    try {
        const p = JSON.parse(localStorage.getItem(CH_STORAGE_KEY) || '{}');
        return p && typeof p === 'object' ? p : {};
    } catch (e) {
        return {};
    }
}

function chGuardarPrefs() {
    try {
        localStorage.setItem(CH_STORAGE_KEY, JSON.stringify({
            plazos: chSeleccionados(),
            vista: chEl('chVista').value,
            mediaMovil: chEl('chMediaMovil').checked,
            resumen: chEl('chPlazoResumen').value,
            real: chEl('chPlazoReal').value
        }));
    } catch (e) { /* sin storage: no pasa nada */ }
}

// Primero un link compartido, después lo que el usuario dejó la última vez
function chAplicarPreferencias() {
    const link = typeof parametroCompartido === 'function' ? parametroCompartido : () => null;
    const prefs = chLeerPrefs();
    const valido = v => CH_PLAZOS.includes(Number(v));

    let plazos = link('chPlazos') ? link('chPlazos').split(',').map(Number).filter(valido) : prefs.plazos;
    if (!Array.isArray(plazos) || !plazos.length) plazos = CH_DEFECTO;
    document.querySelectorAll('#chPlazos input[type="checkbox"]').forEach(cb => {
        cb.checked = plazos.includes(Number(cb.value));
    });

    const vista = link('chVista') || prefs.vista;
    if (['diaria', 'mensual', 'curva'].includes(vista)) chEl('chVista').value = vista;

    const mm = link('chMediaMovil') ?? (prefs.mediaMovil === undefined ? null : String(prefs.mediaMovil ? 1 : 0));
    if (mm !== null) chEl('chMediaMovil').checked = mm === '1' || mm === 'true';
    if (link('chFranja')) chEl('chFranja').checked = link('chFranja') === '1';

    const resumen = link('chPlazoResumen') || prefs.resumen;
    if (valido(resumen)) chEl('chPlazoResumen').value = String(resumen);
    const real = link('chPlazoReal') || prefs.real;
    if (valido(real)) chEl('chPlazoReal').value = String(real);
}

// Rango por defecto: toda la serie cargada (o el del link compartido)
function chPoblarFechas() {
    const fechas = Object.values(chSeries).flat().map(p => p.fecha).sort();
    if (!fechas.length) return;
    const primera = fechas[0], ultima = fechas[fechas.length - 1];
    const desde = chEl('chDesde'), hasta = chEl('chHasta');
    [desde, hasta].forEach(el => { el.min = primera; el.max = ultima; });
    desde.value = primera;
    hasta.value = ultima;

    const link = typeof parametroCompartido === 'function' ? parametroCompartido : () => null;
    const enRango = f => /^\d{4}-\d{2}-\d{2}$/.test(f || '') && f >= primera && f <= ultima;
    if (enRango(link('chDesde'))) desde.value = link('chDesde');
    if (enRango(link('chHasta'))) hasta.value = link('chHasta');
}

// ------------------------------------------
// Cálculos
// ------------------------------------------

// Media de los últimos n cierres con dato (en los plazos que operan poco pueden abarcar semanas)
function chMediaMovil(serie, n = 5) {
    return serie.map((_, i) => {
        const ventana = serie.slice(Math.max(0, i - n + 1), i + 1);
        return ventana.reduce((s, p) => s + p.cierre, 0) / ventana.length;
    });
}

function chMensual(serie) {
    const meses = new Map();
    serie.forEach(p => {
        const m = p.fecha.slice(0, 7);
        const a = meses.get(m) || { suma: 0, n: 0, min: Infinity, max: -Infinity, primera: p.fecha };
        a.suma += p.cierre;
        a.n += 1;
        a.min = Math.min(a.min, p.cierre);
        a.max = Math.max(a.max, p.cierre);
        meses.set(m, a);
    });
    return new Map([...meses].map(([m, a]) => [m, { prom: a.suma / a.n, min: a.min, max: a.max, n: a.n, primera: a.primera }]));
}

// Promedio de los cierres de los 30 días corridos que terminan en el último dato
function chPromedio30(serie) {
    if (!serie.length) return { prom: null, n: 0 };
    const limite = chRestarDias(serie[serie.length - 1].fecha, 30);
    const ult = serie.filter(p => p.fecha > limite);
    return { prom: ult.reduce((s, p) => s + p.cierre, 0) / ult.length, n: ult.length };
}

// Mes parcial: el mes en curso, o el primer mes de la serie si arranca después del día 7
function chEsParcial(mes, serie) {
    if (mes >= chMesActual()) return true;
    return !!serie.length && serie[0].fecha.slice(0, 7) === mes && Number(serie[0].fecha.slice(8, 10)) > 7;
}

// Tasa del mes: lo que rinde renovar la caución al vencimiento durante todo el mes, a la TNA
// promedio del mes (cada renovación capitaliza el interés de un plazo: TNA x plazo / 365)
function chTasaMes(tnaPromedio, mes, plazo = 1) {
    const [anio, m] = mes.split('-').map(Number);
    const dias = new Date(anio, m, 0).getDate();
    return (Math.pow(1 + (tnaPromedio / 100) * plazo / 365, dias / plazo) - 1) * 100;
}

function chFilasReal(dias) {
    const serie = chSeries[dias] || [];
    const mensual = chMensual(serie);
    return [...mensual.keys()].sort().map(mes => {
        const caucion = chTasaMes(mensual.get(mes).prom, mes, dias);
        const ipc = chInflacion ? chInflacion.get(mes) : undefined;
        const real = Number.isFinite(ipc) ? ((1 + caucion / 100) / (1 + ipc / 100) - 1) * 100 : null;
        return { mes, caucion, ipc: Number.isFinite(ipc) ? ipc : null, real, parcial: chEsParcial(mes, serie), tna: mensual.get(mes).prom };
    });
}

// Acumulado sobre los meses completos que tienen IPC publicado
function chAcumuladoReal(filas) {
    const validas = filas.filter(f => Number.isFinite(f.real) && !f.parcial);
    if (!validas.length) return null;
    const caucion = validas.reduce((a, f) => a * (1 + f.caucion / 100), 1);
    const ipc = validas.reduce((a, f) => a * (1 + f.ipc / 100), 1);
    return {
        desde: validas[0].mes,
        hasta: validas[validas.length - 1].mes,
        meses: validas.length,
        caucion: (caucion - 1) * 100,
        ipc: (ipc - 1) * 100,
        real: (caucion / ipc - 1) * 100
    };
}

// ------------------------------------------
// Render
// ------------------------------------------

function chRenderResumen() {
    const dias = Number(chEl('chPlazoResumen').value);
    const todo = chSeries[dias] || [];
    const set = (id, txt) => { chEl(id).textContent = txt; };
    // Valor principal + aclaración chica debajo (así no se parte en dos renglones en el celular)
    const setDoble = (id, valor, nota) => {
        const el = chEl(id);
        el.textContent = '';
        const v = document.createElement('span');
        v.textContent = valor;
        const n = document.createElement('small');
        n.className = 'dato-nota';
        n.textContent = nota;
        el.append(v, ' ', n);
    };
    if (!todo.length) {
        ['chUltimo', 'chVariacion', 'chPromedio30', 'chMinMax'].forEach(id => set(id, '—'));
        set('chMeta', `Sin datos para ${chDias(dias)}.`);
        if (typeof mostrarAvisoCaucion === 'function') mostrarAvisoCaucion('chAvisoDatoViejo', null);
        return;
    }
    const ultimo = todo[todo.length - 1];
    const previo = todo[todo.length - 2];
    const p30 = chPromedio30(todo);
    const periodo = chFiltrar(dias).map(p => p.cierre);

    setDoble('chUltimo', `${chPct(ultimo.cierre)} TNA`, chFecha(ultimo.fecha));
    if (previo) {
        const dif = ultimo.cierre - previo.cierre;
        setDoble('chVariacion', `${dif > 0 ? '+' : ''}${chNum(dif)} pp`, `vs. ${chFecha(previo.fecha)}`);
    } else {
        set('chVariacion', '—');
    }
    setDoble('chPromedio30', chPct(p30.prom), `${chDias(p30.n)} con dato`);
    // El rango va como nota: dice a qué período se refieren el mínimo y el máximo
    const rango = chRango();
    if (periodo.length && rango) setDoble('chMinMax', `${chPct(Math.min(...periodo))} / ${chPct(Math.max(...periodo))}`, `${chFecha(rango.desde)} – ${chFecha(rango.hasta)}`);
    else set('chMinMax', periodo.length ? `${chPct(Math.min(...periodo))} / ${chPct(Math.max(...periodo))}` : '—');
    set('chMeta', `${chDias(todo.length)} con dato desde el ${chFecha(todo[0].fecha)} · Fuente: Rava Bursátil (cierre diario)`);
    if (typeof mostrarAvisoCaucion === 'function') mostrarAvisoCaucion('chAvisoDatoViejo', ultimo.fecha);
}

function chOpciones(tituloY) {
    return {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: { legend: { display: true } },
        scales: {
            // Grilla solo horizontal; fechas cortas en la vista diaria:
            // las etiquetas que no son fechas (meses, plazos) quedan tal cual
            x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 10, callback: window.tickFechaCorta } },
            y: { title: { display: true, text: tituloY } }
        }
    };
}

// Nombre accesible del gráfico con lo que se ve
function chNombrarGrafico(texto) {
    chEl('chartCauciones').setAttribute('aria-label', `${texto} El promedio mensual está en la tabla de abajo.`);
}

function chRenderGrafico() {
    const canvas = chEl('chartCauciones');
    if (!canvas || typeof Chart === 'undefined') return;
    const vista = chEl('chVista').value;
    const plazos = chSeleccionados().filter(d => chSeries[d]);
    const aviso = chEl('chAviso');

    // Opciones que solo aplican a la vista diaria; la franja, con un solo plazo
    chEl('chOpcionesDiaria').hidden = vista !== 'diaria';
    const franjaPosible = plazos.length === 1;
    chEl('chFranja').disabled = !franjaPosible;
    chEl('chFranjaLabel').title = franjaPosible ? '' : 'Disponible con un solo plazo tildado';

    if (chartCaucionesInstance) chartCaucionesInstance.destroy();
    chartCaucionesInstance = null;
    aviso.textContent = '';
    // El ícono de advertencia solo va con problemas reales; las notas informativas, sin ícono
    aviso.classList.remove('nota-aviso');
    const ctx = canvas.getContext('2d');

    if (vista === 'curva') {
        const disponibles = CH_PLAZOS.filter(d => chSeries[d]);
        const ultimos = disponibles.map(d => chSeries[d][chSeries[d].length - 1]);
        const fechaMax = ultimos.map(u => u.fecha).sort().pop();
        // Una sola serie, un solo color: las barras de cierres anteriores al último día, atenuadas
        const colorCurva = chColor(1);
        chartCaucionesInstance = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: disponibles.map(chDias),
                datasets: [
                    {
                        type: 'line',
                        label: 'Promedio últimos 30 días',
                        data: disponibles.map(d => chPromedio30(chSeries[d]).prom),
                        borderColor: colorTema('--text-title'),
                        backgroundColor: colorTema('--text-title'),
                        pointRadius: 3, // pocos puntos (un dato por plazo): con marca
                        order: 1
                    },
                    {
                        type: 'bar',
                        label: 'Último cierre',
                        data: ultimos.map(p => p.cierre),
                        backgroundColor: ultimos.map(p => (p.fecha < fechaMax ? chAlpha(colorCurva, 0.35) : colorCurva)),
                        order: 2
                    }
                ]
            },
            options: {
                ...chOpciones('TNA (%)'),
                plugins: {
                    // La muestra de la leyenda va siempre plena, aunque la primera barra esté atenuada
                    legend: {
                        display: true,
                        labels: {
                            generateLabels: ch => Chart.defaults.plugins.legend.labels.generateLabels(ch)
                                .map(l => (l.datasetIndex === 1 ? { ...l, fillStyle: colorCurva } : l))
                        }
                    },
                    tooltip: {
                        callbacks: {
                            label: c => `${c.dataset.label}: ${chPct(c.parsed.y)}`,
                            afterLabel: c => (c.dataset.type === 'bar' ? `Cierre del ${chFecha(ultimos[c.dataIndex].fecha)}` : '')
                        }
                    }
                }
            }
        });
        chNombrarGrafico(`Gráfico de la curva de tasas de caución: último cierre y promedio de 30 días por plazo, de ${chDias(disponibles[0])} a ${chDias(disponibles[disponibles.length - 1])}.`);
        // Aviso concreto: qué plazos tienen el último cierre de un día anterior
        const viejos = disponibles.filter((d, i) => ultimos[i].fecha < fechaMax);
        if (viejos.length) {
            aviso.textContent = `Barras atenuadas: el último cierre es anterior al ${chFecha(fechaMax)} (`
                + viejos.map(d => `${chDias(d)}: ${chFecha(chSeries[d][chSeries[d].length - 1].fecha).slice(0, 5)}`).join(', ') + ').';
        }
        return;
    }

    if (!plazos.length) {
        aviso.textContent = 'Tildá al menos un plazo para ver el gráfico.';
        aviso.classList.add('nota-aviso');
        return;
    }

    if (vista === 'mensual') {
        const mensual = Object.fromEntries(plazos.map(d => [d, chMensual(chFiltrar(d))]));
        const meses = [...new Set(plazos.flatMap(d => [...mensual[d].keys()]))].sort();
        const etiqueta = m => chMes(m) + (plazos.some(d => chEsParcial(m, chSeries[d])) ? '*' : '');
        chartCaucionesInstance = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: meses.map(etiqueta),
                datasets: plazos.map(d => ({
                    label: chDias(d),
                    data: meses.map(m => (mensual[d].get(m) ? mensual[d].get(m).prom : null)),
                    backgroundColor: chColor(d)
                }))
            },
            options: {
                ...chOpciones('TNA promedio (%)'),
                plugins: { legend: { display: true }, tooltip: { callbacks: { label: c => `${c.dataset.label}: ${chPct(c.parsed.y)}` } } }
            }
        });
        if (meses.length) chNombrarGrafico(`Gráfico de la TNA promedio mensual de caución a ${plazos.map(chDias).join(', ')}, de ${chMes(meses[0])} a ${chMes(meses[meses.length - 1])}.`);
        if (meses.some(m => etiqueta(m).endsWith('*'))) aviso.textContent = '* Mes parcial (la serie arranca a mitad de mes o el mes sigue en curso).';
        return;
    }

    // Diaria
    const mediaMovil = chEl('chMediaMovil').checked;
    const franja = franjaPosible && chEl('chFranja').checked;
    const fechas = [...new Set(plazos.flatMap(d => chFiltrar(d).map(p => p.fecha)))].sort();
    const datasets = [];
    plazos.forEach(d => {
        const serie = chFiltrar(d);
        const porFecha = new Map(serie.map(p => [p.fecha, p]));
        const mm = new Map(chMediaMovil(serie).map((v, i) => [serie[i].fecha, v]));
        const color = chColor(d);
        if (franja) {
            datasets.push({
                label: 'Máximo del día', esFranja: true,
                data: fechas.map(f => (porFecha.get(f) ? porFecha.get(f).maximo : null)),
                borderWidth: 0, pointRadius: 0, fill: '+1', backgroundColor: chAlpha(color, 0.14), spanGaps: true
            });
            datasets.push({
                label: 'Mínimo del día', esFranja: true,
                data: fechas.map(f => (porFecha.get(f) ? porFecha.get(f).minimo : null)),
                borderWidth: 0, pointRadius: 0, fill: false, spanGaps: true
            });
        }
        datasets.push({
            label: `${chDias(d)} (cierre)`,
            data: fechas.map(f => (porFecha.get(f) ? porFecha.get(f).cierre : null)),
            // Con la media móvil activa, el cierre diario queda atenuado (único alfa deliberado de esta vista)
            borderColor: mediaMovil ? chAlpha(color, 0.35) : color,
            backgroundColor: color,
            ...(mediaMovil ? { borderWidth: 1.5 } : {}),
            spanGaps: false
        });
        if (mediaMovil) {
            datasets.push({
                label: `${chDias(d)} (media 5 cierres)`,
                data: fechas.map(f => (mm.has(f) ? mm.get(f) : null)),
                borderColor: color,
                backgroundColor: color,
                spanGaps: true
            });
        }
    });
    const opciones = chOpciones('TNA (%)');
    opciones.plugins.legend.labels = { filter: item => !datasets[item.datasetIndex].esFranja };
    opciones.plugins.tooltip = {
        filter: item => !item.dataset.esFranja || franja,
        callbacks: { label: c => `${c.dataset.label}: ${chPct(c.parsed.y)}` }
    };
    chartCaucionesInstance = new Chart(ctx, { type: 'line', data: { labels: fechas.map(chFecha), datasets }, options: opciones });
    if (fechas.length) chNombrarGrafico(`Gráfico de la TNA diaria de caución a ${plazos.map(chDias).join(', ')}${mediaMovil ? ', con media de 5 cierres' : ''}${franja ? ' y franja de mínimo y máximo' : ''}, del ${chFecha(fechas[0])} al ${chFecha(fechas[fechas.length - 1])}.`);
    // Nota de huecos solo si hay huecos (con un solo plazo, el eje tiene solo sus fechas)
    const hayHuecos = datasets.some(ds => !ds.esFranja && ds.data.some(v => v === null));
    aviso.textContent = hayHuecos ? 'Los huecos son días en que ese plazo no operó (en 1 día, por ejemplo, los viernes).' : '';
}

function chRenderReal() {
    const dias = Number(chEl('chPlazoReal').value);
    const resumen = chEl('chRealResumen');
    const meta = chEl('chRealMeta');
    if (chartCaucionesRealInstance) chartCaucionesRealInstance.destroy();
    chartCaucionesRealInstance = null;

    if (!chSeries[dias] || !chInflacion) {
        resumen.innerHTML = '';
        meta.textContent = chInflacion ? `Sin datos para ${chDias(dias)}.` : 'No se pudo obtener la inflación mensual.';
        meta.classList.add('nota-aviso');
        return;
    }
    meta.classList.remove('nota-aviso');

    const filas = chFilasReal(dias);
    const acum = chAcumuladoReal(filas);
    if (acum) {
        // Ganancia o pérdida real de la persona: el único lugar con verde o rojo
        const claseReal = acum.real < 0 ? 'valor-down' : (acum.real > 0 ? 'valor-up' : '');
        resumen.innerHTML = `
            <h3>Resultado real · ${chDias(dias)}</h3>
            <div class="cotizacion-item"><span>Caución acumulada (${chMes(acum.desde)} – ${chMes(acum.hasta)})</span><span class="precio-dolar">${chPctS(acum.caucion)}</span></div>
            <div class="cotizacion-item"><span>Inflación acumulada</span><span class="precio-dolar">${chPctS(acum.ipc)}</span></div>
            <div class="cotizacion-item cotizacion-item--principal"><span>Resultado real</span><span class="precio-dolar ${claseReal}">${chPctS(acum.real)}</span></div>`;
    } else {
        resumen.innerHTML = `<h3>Resultado real · ${chDias(dias)}</h3><div class="cotizacion-meta">Todavía no hay meses completos con IPC publicado para este plazo.</div>`;
    }

    const etiqueta = f => chMes(f.mes) + (f.parcial ? '*' : '');
    const textoTitulo = chColorTexto();
    // Mes parcial: punto hueco (relleno del color de la tarjeta) y tramo punteado
    const fondoTarjeta = colorTema('--surface-raised') || '#ffffff';
    if (typeof Chart === 'undefined') return; // sin la librería: quedan la caja y la tabla
    chartCaucionesRealInstance = new Chart(chEl('chartCaucionesReal').getContext('2d'), {
        type: 'bar',
        data: {
            labels: filas.map(etiqueta),
            datasets: [
                {
                    type: 'line',
                    label: 'Tasa real',
                    data: filas.map(f => f.real),
                    borderColor: textoTitulo,
                    backgroundColor: textoTitulo,
                    pointRadius: 3, // serie mensual corta: con puntos
                    pointBackgroundColor: filas.map(f => (f.parcial ? fondoTarjeta : textoTitulo)),
                    pointBorderColor: textoTitulo,
                    pointBorderWidth: 2,
                    segment: { borderDash: sg => (filas[sg.p0DataIndex].parcial || filas[sg.p1DataIndex].parcial ? [4, 4] : undefined) },
                    order: 0
                },
                {
                    label: `Caución ${chDias(dias)} (tasa del mes)`,
                    data: filas.map(f => f.caucion),
                    backgroundColor: chColor(dias),
                    order: 1
                },
                {
                    label: 'Inflación (IPC)',
                    data: filas.map(f => f.ipc),
                    // Referencia: tinta del tema al 0,5, sin borde (3,36:1 sobre blanco)
                    backgroundColor: chAlpha(colorTema('--serie-ref') || '#141a26', 0.5),
                    order: 2
                }
            ]
        },
        options: {
            ...chOpciones('% en el mes'),
            plugins: {
                legend: { display: true },
                tooltip: {
                    callbacks: {
                        label: c => `${c.dataset.label}: ${chPctS(c.parsed.y)}`,
                        afterBody: items => {
                            const f = filas[items[0].dataIndex];
                            return f ? `TNA promedio del mes: ${chPct(f.tna)}` : '';
                        }
                    }
                }
            }
        }
    });

    // Nombre accesible con el plazo y el acumulado que ya muestra la caja
    chEl('chartCaucionesReal').setAttribute('aria-label', acum
        ? `Gráfico de caución a ${chDias(dias)} contra inflación, mes a mes, de ${chMes(acum.desde)} a ${chMes(acum.hasta)}. Resultado real acumulado: ${chPctS(acum.real)}.`
        : `Gráfico de caución a ${chDias(dias)} contra inflación, mes a mes.`);

    const sinIpc = filas.filter(f => f.ipc === null).map(f => chMes(f.mes));
    meta.textContent = `Tasa del mes = lo que rinde la TNA promedio del mes renovando la caución al vencimiento (cada ${chDias(dias)}). `
        + 'Tasa real = (1 + tasa del mes) ÷ (1 + inflación) − 1. '
        + (sinIpc.length ? `Sin IPC publicado todavía: ${sinIpc.join(', ')}. ` : '')
        + '* Mes parcial: no entra en el acumulado.';
}

function chRenderTabla() {
    const plazos = chSeleccionados().filter(d => chSeries[d]);
    const thead = chEl('chThead'), tbody = chEl('chTbody');
    if (!plazos.length) {
        thead.innerHTML = '';
        tbody.innerHTML = '';
        return;
    }
    const mensual = Object.fromEntries(plazos.map(d => [d, chMensual(chFiltrar(d))]));
    const meses = [...new Set(plazos.flatMap(d => [...mensual[d].keys()]))].sort().reverse();
    thead.innerHTML = `<tr><th scope="col">Mes</th>${plazos.map(d => `<th scope="col">${chDias(d)}</th>`).join('')}</tr>`;
    tbody.innerHTML = meses.map(m => {
        const parcial = plazos.some(d => chEsParcial(m, chSeries[d]));
        const celdas = plazos.map(d => {
            const x = mensual[d].get(m);
            return x
                ? `<td>${chPct(x.prom)}<span class="dvsi-real">${chPct(x.min, 1)} – ${chPct(x.max, 1)} · ${x.n} d</span></td>`
                : '<td>—</td>';
        }).join('');
        return `<tr><th scope="row">${chMes(m)}${parcial ? '*' : ''}</th>${celdas}</tr>`;
    }).join('');
}

function chRenderTodo() {
    chMarcarFiltro();
    chRenderResumen();
    chRenderGrafico();
    chRenderReal();
    chRenderTabla();
}

// ------------------------------------------
// Eventos
// ------------------------------------------

async function chCambioPlazos() {
    chGuardarPrefs();
    const fallidos = await chAsegurar(chSeleccionados());
    fallidos.forEach(d => {
        const cb = document.querySelector(`#chPlazos input[value="${d}"]`);
        if (cb) cb.checked = false;
    });
    chMarcarFiltro(); // un plazo nuevo puede correr el primer o el último cierre cargado
    chRenderGrafico();
    chRenderTabla();
    chRenderResumen();
    if (fallidos.length) {
        chEl('chAviso').textContent = `No se pudo cargar: ${fallidos.map(chDias).join(', ')}.`;
        chEl('chAviso').classList.add('nota-aviso');
    }
}

async function chCambioVista() {
    chGuardarPrefs();
    if (chEl('chVista').value === 'curva') await chAsegurar(CH_PLAZOS);
    chMarcarFiltro();
    chRenderGrafico();
}

function chCambioOpciones() {
    chGuardarPrefs();
    chRenderGrafico();
}

function chCambioRango() {
    chMarcarFiltro();
    chRenderResumen();
    chRenderGrafico();
    chRenderTabla();
}

async function chCambioPlazoResumen() {
    chGuardarPrefs();
    await chAsegurar([Number(chEl('chPlazoResumen').value)]);
    chRenderResumen();
}

async function chCambioPlazoReal() {
    chGuardarPrefs();
    await chAsegurar([Number(chEl('chPlazoReal').value)]);
    chRenderReal();
}

// Rangos rápidos (1 mes · 3 meses · 6 meses · Todo), hasta el último cierre cargado
function chRangoRapido(tipo) {
    const fechas = Object.values(chSeries).flat().map(p => p.fecha).sort();
    if (!fechas.length) return null;
    const primera = fechas[0], ultima = fechas[fechas.length - 1];
    const meses = { '1m': 1, '3m': 3, '6m': 6 }[tipo];
    if (!meses && tipo !== 'todo') return null;
    let desde = primera;
    if (meses) {
        const d = new Date(`${ultima}T00:00:00`);
        d.setMonth(d.getMonth() - meses);
        const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        desde = iso > primera ? iso : primera;
    }
    return { desde, hasta: ultima };
}

// El filtro marcado se deriva del rango (clic, cambio a mano o link compartido). Solo mueve
// .active: aria-pressed lo refleja ux.js
function chMarcarFiltro() {
    const desde = chEl('chDesde').value, hasta = chEl('chHasta').value;
    document.querySelectorAll('#chFiltros .btn-quick-filter').forEach(b => {
        const r = chRangoRapido(b.dataset.rango);
        b.classList.toggle('active', Boolean(r && r.desde === desde && r.hasta === hasta));
    });
}

function chFiltroRapido(tipo) {
    const r = chRangoRapido(tipo);
    if (!r) return;
    chEl('chDesde').value = r.desde;
    chEl('chHasta').value = r.hasta;
    chMarcarFiltro();
    chRenderResumen();
    chRenderGrafico();
    chRenderTabla();
}

function exportarGraficoCauciones() {
    if (!chartCaucionesInstance) return;
    const r = chRango();
    exportarGraficoPNG(chartCaucionesInstance, `cauciones-${chEl('chVista').value}${r ? `-${r.desde}_a_${r.hasta}` : ''}.png`);
}

async function initCaucionesHistorico(forzar = false) {
    if (chInicializado && !forzar) return;
    chInicializado = true;
    const box = chEl('chResumenBox');
    const meta = chEl('chMeta');
    if (!box) return;

    if (forzar) {
        CH_PLAZOS.forEach(d => { delete chSeries[d]; delete chPromesas[d]; });
        chInflacion = null;
    } else {
        chAplicarPreferencias();
    }

    box.classList.remove('cotizacion-error');
    box.setAttribute('aria-busy', 'true');
    meta.textContent = 'Cargando el histórico de cauciones…';
    const necesarios = [...new Set([
        ...chSeleccionados(),
        Number(chEl('chPlazoResumen').value),
        Number(chEl('chPlazoReal').value),
        ...(chEl('chVista').value === 'curva' ? CH_PLAZOS : [])
    ])];

    const [fallidos] = await Promise.all([
        chAsegurar(necesarios),
        chCargarInflacion().catch(e => { console.error('No se pudo cargar la inflación:', e); })
    ]);

    if (fallidos.length === necesarios.length) {
        chInicializado = false; // permite reintentar al volver a la pestaña
        box.classList.add('cotizacion-error');
        ['chUltimo', 'chVariacion', 'chPromedio30', 'chMinMax'].forEach(id => { if (chEl(id)) chEl(id).textContent = '—'; });
        meta.textContent = 'No se pudo cargar el histórico de cauciones. ' + textoReintento('Actualizar');
        box.removeAttribute('aria-busy');
        return;
    }
    fallidos.forEach(d => {
        const cb = document.querySelector(`#chPlazos input[value="${d}"]`);
        if (cb) cb.checked = false;
    });

    box.removeAttribute('aria-busy');
    chPoblarFechas();
    chRenderTodo();
}
