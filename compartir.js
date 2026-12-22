// ==========================================
// COMPARTIR CÁLCULOS (imagen, link y texto)
// ==========================================
// Cada calculadora compatible muestra un botón "Compartir" (lo crea ux.js) que abre un menú con:
//   - Imagen: tarjeta PNG 1080x1080 dibujada con Canvas (sin dependencias). En el celular abre el
//     menú nativo de compartir; en la PC se puede descargar o copiar.
//   - Link: URL que reproduce el cálculo (la arma ux.js con los campos del formulario).
//   - Texto: resumen corto + link, para pegar en un chat.
// La opción "Ocultar montos" saca los pesos de la tarjeta, el texto y el link (quedan % y plazos).
//
// Para sumar una calculadora: agregar su entrada en COMPARTIBLES con una función que devuelva
// { archivo, tarjeta: {...}, texto, link? } a partir de lo que hay en pantalla.
// - Formularios (calculatorForm, caucionesForm, accionesForm, tnaForm, dolaresForm): ux.js crea el
//   botón y arma el link.
// - Pestañas sin formulario (riesgopais, ipc, dolar-vs-ipc, calc-inflacion): este archivo crea el
//   botón (ver BOTONES_PESTANAS) y el link sale de los campos que liste cada una.
// - tarjeta.grafico puede ser una función async que devuelve la imagen del gráfico en pantalla,
//   redibujado con el tamaño y los colores de la tarjeta (ver graficoParaTarjeta).
// - Color: un solo acento, el celeste de la marca. tarjeta.tono = 'up' | 'down' solo cuando el dato
//   principal es la ganancia o la pérdida de una inversión (Plazo fijo, Caución, Caución vs. inflación).

(function () {
    'use strict';
    /* global chSeleccionados, chSeries, chPromedio30, chFiltrar, chRango, chAcumuladoReal, chFilasReal, chMes */
    /* global getDiasCaucion, Chart, serieIPC, serieRiesgoPais, obtenerFilasFiltradasRiesgoPais, obtenerFilasFiltradasIPC,
       chartRiesgoPaisInstance, chartIPCInstance, chartDolarIPCInstance, formatearMesIPC, DVSI_CASAS,
       dvsiRango, dvsiCasasSeleccionadas, dvsiAcumulados, dvsiIPC */

    // ------------------------------------------
    // Utilidades
    // ------------------------------------------

    const $ = id => document.getElementById(id);
    const texto = id => ($(id) ? $(id).textContent.trim() : '');
    const valorCampo = id => ($(id) ? $(id).value : '');
    const numero = (v, fmt) => (window.pfUx ? window.pfUx.parsearNumero(v, fmt) : NaN);
    const leer = (id, fmt) => numero(valorCampo(id), fmt);
    // Números ya formateados en es-AR ("+12.685,9%", "$ 1.589,04", "−2,5%"): el punto siempre es
    // de miles; el signo menos tipográfico (U+2212) se normaliza antes de parsear
    const leerMostrado = id => numero(texto(id).replace(/\u2212/g, '-'), 'money');

    const fmtNum = (v, dec = 2) => v.toLocaleString('es-AR', { minimumFractionDigits: dec, maximumFractionDigits: dec }).replace(/^-/, '\u2212'); // signo menos tipográfico, como en pantalla
    const fmtPct = (v, dec = 2) => `${fmtNum(v, dec)}%`;
    const fmtPctSigno = (v, dec = 2) => `${v > 0 ? '+' : ''}${fmtPct(v, dec)}`;
    const fmtPesos = (v, dec = 2) => `$\u00a0${fmtNum(v, dec)}`;
    const fmtDias = d => `${d} día${d === 1 ? '' : 's'}`;

    function hoy() {
        return formatearFechaAR(new Date()); // app.js: hora de Buenos Aires
    }

    function temaActual() {
        return getComputedStyle(document.documentElement).colorScheme === 'dark' ? 'oscuro' : 'claro';
    }

    const tactil = () => window.matchMedia && window.matchMedia('(pointer: coarse)').matches;

    // "2026-11-04" -> "04/11/2026"
    const fechaLarga = iso => String(iso || '').slice(0, 10).split('-').reverse().join('/');
    const mesTexto = mes => (typeof formatearMesIPC === 'function' ? formatearMesIPC(mes) : mes);
    const mesCorto = mes => mesTexto(mes).replace(/ 20(\d\d)$/, ' $1'); // "Ago 2026" -> "Ago 26"
    const global = nombre => {
        // Variables "let" de otros <script> clásicos: se leen por nombre, sin window
        try { return Function(`return typeof ${nombre} !== 'undefined' ? ${nombre} : undefined`)(); } catch (e) { return undefined; }
    };

    // Link para pestañas sin formulario: #pestaña?campo=valor...
    function linkDeCampos(tab, campos, extra = {}) {
        const params = new URLSearchParams();
        campos.forEach(({ id, dinero }) => {
            const el = $(id);
            if (!el || el.value === '') return;
            params.set(id, el.dataset && el.dataset.fmt ? String(leer(id, el.dataset.fmt)) : el.value);
            if (dinero && !Number.isFinite(leer(id, 'money'))) params.delete(id);
        });
        Object.entries(extra).forEach(([k, v]) => { if (v !== undefined && v !== '') params.set(k, v); });
        const q = params.toString();
        return `${location.origin}${location.pathname}#${tab}${q ? `?${q}` : ''}`;
    }

    class SinDatos extends Error {}

    // ------------------------------------------
    // Tarjeta (Canvas 1080x1080)
    // ------------------------------------------

    // Respaldo si falta algún token. marca = --brand-1, marcaTexto = --brand-text, up/down = --up/--down
    const TEMAS = {
        claro: { fondo: '#eceef2', panel: '#ffffff', titulo: '#141a26', cuerpo: '#3a4354', tenue: '#5c6578', chip: '#f5f6f9',
                 anillo: 'rgba(20,26,38,.08)', marca: '#1f6fb5', marcaTexto: '#175c99', up: '#137a4f', down: '#b4232c' },
        oscuro: { fondo: '#0b0e14', panel: '#19202a', titulo: '#eef1f6', cuerpo: '#c2c8d4', tenue: '#949cad', chip: '#1f2632',
                  anillo: 'rgba(255,255,255,.10)', marca: '#5aa9ea', marcaTexto: '#7dbcf0', up: '#4cc38a', down: '#ff8a8a' }
    };

    // La tarjeta se dibuja con el tema en pantalla: se leen los tokens de styles.css para que no
    // se desfasen. TEMAS queda como respaldo si falta alguno.
    function token(nombre, alternativa) {
        return getComputedStyle(document.documentElement).getPropertyValue(nombre).trim() || alternativa;
    }

    function paletaTarjeta(tema) {
        const base = TEMAS[tema] || TEMAS.claro;
        if (tema !== temaActual()) return base;
        // --ring es una sombra ("0 0 0 1px rgba(…)"): se toma solo su color
        const anillo = (token('--ring', '').match(/rgba?\([^)]*\)/) || [])[0];
        return {
            fondo: token('--page-bg', base.fondo),
            panel: token('--surface-raised', base.panel),
            titulo: token('--text-title', base.titulo),
            cuerpo: token('--text-body', base.cuerpo),
            tenue: token('--text-muted', base.tenue),
            chip: token('--surface-tint', base.chip),
            anillo: anillo || base.anillo,
            marca: token('--brand-1', base.marca),
            marcaTexto: token('--brand-text', base.marcaTexto),
            up: token('--up', base.up),
            down: token('--down', base.down)
        };
    }

    const FUENTE = "'IBM Plex Sans', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";

    function redondeado(ctx, x, y, w, h, r) {
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.arcTo(x + w, y, x + w, y + h, r);
        ctx.arcTo(x + w, y + h, x, y + h, r);
        ctx.arcTo(x, y + h, x, y, r);
        ctx.arcTo(x, y, x + w, y, r);
        ctx.closePath();
    }

    // Achica la letra hasta que el texto entre en el ancho disponible; devuelve el tamaño usado
    function ajustarTexto(ctx, txt, peso, tamMax, anchoMax) {
        let tam = tamMax;
        do {
            ctx.font = `${peso} ${tam}px ${FUENTE}`;
            if (ctx.measureText(txt).width <= anchoMax) break;
            tam -= 2;
        } while (tam > 18);
        return tam;
    }

    // La marca como en la barra lateral: solo el wordmark "Finance" + "AR" (sin monograma)
    function dibujarMarca(ctx, x, y) {
        ctx.save();
        ctx.textBaseline = 'middle';
        ctx.font = `700 44px ${FUENTE}`;
        ctx.fillStyle = '#fff';
        ctx.fillText('Finance', x, y);
        ctx.fillStyle = '#7dbcf0'; // --brand-on-ink
        ctx.fillText('AR', x + ctx.measureText('Finance').width, y);
        ctx.restore();
    }

    // spec = { seccion, tema, tono?: 'up'|'down', principal: {etiqueta, valor, sub},
    //          datos: [{etiqueta, valor}], destacado?: {etiqueta, valor}, grafico?: Image, fuente, fecha }
    function dibujarTarjeta(spec) {
        const W = 1080, H = 1080, M = 64;
        const canvas = document.createElement('canvas');
        canvas.width = W;
        canvas.height = H;
        const ctx = canvas.getContext('2d');
        const t = paletaTarjeta(spec.tema);
        // Un solo acento (el de la marca); verde o rojo solo si el dato es ganancia o pérdida
        const acento = spec.tono === 'up' ? t.up : spec.tono === 'down' ? t.down : t.marcaTexto;
        const conGrafico = !!spec.grafico;

        ctx.fillStyle = t.fondo;
        ctx.fillRect(0, 0, W, H);

        // Banda superior en el color tinta de la marca
        ctx.fillStyle = '#141a26';
        ctx.fillRect(0, 0, W, 180);
        dibujarMarca(ctx, M, 92);
        ctx.textBaseline = 'middle';

        ctx.font = `600 28px ${FUENTE}`;
        const anchoChip = ctx.measureText(spec.seccion).width + 48;
        ctx.fillStyle = 'rgba(255,255,255,.12)';
        redondeado(ctx, W - M - anchoChip, 66, anchoChip, 52, 26);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.textAlign = 'center';
        ctx.fillText(spec.seccion, W - M - anchoChip / 2, 93);
        ctx.textAlign = 'left';

        // Panel
        const py = 150, ph = H - py - 120;
        // Sombra corta en capas + anillo de 1px (en oscuro el anillo separa el panel de la banda)
        ctx.save();
        ctx.fillStyle = t.panel;
        if (spec.tema !== 'oscuro') {
            ctx.shadowColor = 'rgba(20,26,38,.06)'; ctx.shadowBlur = 24; ctx.shadowOffsetY = 8;
            redondeado(ctx, 40, py, W - 80, ph, 36); ctx.fill();
            ctx.shadowColor = 'rgba(20,26,38,.05)'; ctx.shadowBlur = 3; ctx.shadowOffsetY = 1;
        }
        redondeado(ctx, 40, py, W - 80, ph, 36);
        ctx.fill();
        ctx.restore();
        ctx.strokeStyle = t.anillo;
        ctx.lineWidth = 2;
        redondeado(ctx, 41, py + 1, W - 82, ph - 2, 35);
        ctx.stroke();

        const x0 = 96, ancho = W - 80 - 112;
        let y = py + 70;

        // Dato principal
        ctx.textBaseline = 'alphabetic';
        ctx.fillStyle = t.cuerpo;
        ctx.font = `600 32px ${FUENTE}`;
        ctx.fillText(spec.principal.etiqueta, x0, y);
        y += conGrafico ? 108 : 150;
        const tamValor = ajustarTexto(ctx, spec.principal.valor, 800, conGrafico ? 104 : 148, ancho);
        ctx.fillStyle = t.titulo;
        ctx.font = `800 ${tamValor}px ${FUENTE}`;
        ctx.fillText(spec.principal.valor, x0 - 4, y);
        if (spec.principal.sub) {
            y += conGrafico ? 54 : 66;
            ctx.fillStyle = acento;
            ajustarTexto(ctx, spec.principal.sub, 700, conGrafico ? 32 : 38, ancho);
            ctx.fillText(spec.principal.sub, x0, y);
        }

        const datos = spec.datos || [];
        if (conGrafico) {
            // Fila de chips + gráfico
            y += 44;
            let x = x0;
            datos.slice(0, 3).forEach(d => {
                ctx.font = `600 24px ${FUENTE}`;
                const etiqueta = `${d.etiqueta}: `;
                const w1 = ctx.measureText(etiqueta).width;
                ctx.font = `700 24px ${FUENTE}`;
                const w = w1 + ctx.measureText(d.valor).width + 36;
                if (x + w > x0 + ancho) return; // no entra: se omite
                ctx.fillStyle = t.chip;
                redondeado(ctx, x, y, w, 50, 25);
                ctx.fill();
                ctx.textBaseline = 'middle';
                ctx.fillStyle = t.tenue;
                ctx.font = `600 24px ${FUENTE}`;
                ctx.fillText(etiqueta, x + 18, y + 26);
                ctx.fillStyle = t.titulo;
                ctx.font = `700 24px ${FUENTE}`;
                ctx.fillText(d.valor, x + 18 + w1, y + 26);
                ctx.textBaseline = 'alphabetic';
                x += w + 14;
            });
            y += 78;
            ctx.drawImage(spec.grafico, x0 - 8, y, ancho + 16, py + ph - 40 - y);
        } else {
            // Grilla 2x2
            y += 64;
            const col = (ancho - 24) / 2, fila = 132;
            datos.slice(0, 4).forEach((d, i) => {
                const cx = x0 + (i % 2) * (col + 24);
                const cy = y + Math.floor(i / 2) * (fila + 24);
                ctx.fillStyle = t.chip;
                redondeado(ctx, cx, cy, col, fila, 24);
                ctx.fill();
                ctx.fillStyle = t.tenue;
                ctx.font = `600 26px ${FUENTE}`;
                ctx.fillText(d.etiqueta, cx + 28, cy + 48);
                const tam = ajustarTexto(ctx, d.valor, 750, 44, col - 56);
                ctx.fillStyle = t.titulo;
                ctx.font = `750 ${tam}px ${FUENTE}`;
                ctx.fillText(d.valor, cx + 28, cy + 104);
            });

            if (spec.destacado) {
                const bh = 112, by = py + ph - 36 - bh;
                ctx.save();
                ctx.globalAlpha = spec.tema === 'oscuro' ? 0.18 : 0.1;
                ctx.fillStyle = t.marca;
                redondeado(ctx, x0, by, ancho, bh, 24);
                ctx.fill();
                ctx.restore();
                ctx.textBaseline = 'middle';
                ctx.fillStyle = t.cuerpo;
                ctx.font = `600 30px ${FUENTE}`;
                ctx.fillText(spec.destacado.etiqueta, x0 + 32, by + bh / 2);
                ctx.textAlign = 'right';
                ctx.fillStyle = spec.tono ? acento : t.titulo;
                const tam = ajustarTexto(ctx, spec.destacado.valor, 800, 48, ancho * 0.6);
                ctx.font = `800 ${tam}px ${FUENTE}`;
                ctx.fillText(spec.destacado.valor, x0 + ancho - 32, by + bh / 2);
                ctx.textAlign = 'left';
                ctx.textBaseline = 'alphabetic';
            }
        }

        // Pie
        ctx.textBaseline = 'middle';
        ctx.fillStyle = t.tenue;
        const pie = `${spec.fuente} · ${spec.fecha}`;
        ajustarTexto(ctx, pie, 500, 24, W - 2 * M - 300);
        ctx.fillText(pie, M, H - 58);
        ctx.textAlign = 'right';
        ctx.fillStyle = t.marcaTexto;
        ctx.font = `700 26px ${FUENTE}`;
        ctx.fillText('financear.netlify.app', W - M, H - 58);
        ctx.textAlign = 'left';

        return canvas;
    }

    // ------------------------------------------
    // Qué comparte cada calculadora
    // ------------------------------------------

    const CAPITALIZACION = { simple: 'Interés simple', compuesta: 'Compuesto diario', mensual: 'Renovando cada mes' };

    const COMPARTIBLES = {
        calculatorForm(sinMontos) {
            const capital = leer('capital', 'money');
            const tna = leer('tasa', 'pct');
            const dias = Math.trunc(numero(valorCampo('plazo'), 'int'));
            const rend = leerMostrado('rendimientoTotal');
            const rendMensual = leerMostrado('rendimientoMensual');
            const capitalizacion = CAPITALIZACION[valorCampo('capitalizacion')] || '';
            const banco = valorCampo('fuenteTasa') === 'banco' && $('bancoTasaPlazoFijo')
                ? $('bancoTasaPlazoFijo').selectedOptions[0]?.textContent.trim()
                : '';
            // "Banco de Comercio S.A. · 24,15%" -> "Banco de Comercio S.A." (se recorta solo el final:
            // un "(Argentina)" dentro del nombre se conserva)
            const fuente = banco ? `TNA a 30 días de ${banco.replace(/\s+·\s[^·]*$/, '')} (BCRA)` : 'TNA cargada por el usuario';

            const tarjeta = sinMontos
                ? {
                    principal: { etiqueta: `Rendimiento en ${fmtDias(dias)}`, valor: fmtPctSigno(rend), sub: 'Sobre el capital invertido' },
                    datos: [
                        { etiqueta: 'TNA', valor: fmtPct(tna) },
                        { etiqueta: 'Plazo', valor: fmtDias(dias) },
                        { etiqueta: 'Capitalización', valor: capitalizacion },
                        { etiqueta: 'Rend. mensual', valor: fmtPct(rendMensual) }
                    ],
                    destacado: { etiqueta: 'Cada $100 invertidos', valor: fmtPesos(100 + rend) }
                }
                : {
                    principal: { etiqueta: `Ganancia en ${fmtDias(dias)}`, valor: texto('intereses'), sub: `${fmtPctSigno(rend)} sobre el capital` },
                    datos: [
                        { etiqueta: 'Capital', valor: fmtPesos(capital, 0) },
                        { etiqueta: 'TNA', valor: fmtPct(tna) },
                        { etiqueta: 'Plazo', valor: fmtDias(dias) },
                        { etiqueta: 'Capitalización', valor: capitalizacion }
                    ],
                    destacado: { etiqueta: 'Cobrás al vencimiento', valor: texto('capitalFinal') }
                };

            return {
                archivo: 'plazo-fijo',
                tarjeta: { ...tarjeta, seccion: 'Plazo fijo', tono: rend > 0 ? 'up' : rend < 0 ? 'down' : undefined, fuente },
                texto: sinMontos
                    ? `Plazo fijo a ${fmtDias(dias)} con TNA ${fmtPct(tna)} (${capitalizacion.toLowerCase()}): rinde ${fmtPctSigno(rend)}.`
                    : `Plazo fijo de ${fmtPesos(capital, 0)} a ${fmtDias(dias)} con TNA ${fmtPct(tna)}: ganás ${texto('intereses')} (${fmtPctSigno(rend)}). Cobrás al vencimiento: ${texto('capitalFinal')}.`
            };
        },

        caucionesForm(sinMontos) {
            const capital = leer('capitalCaucion', 'money');
            const tna = leer('tasaCaucion', 'pct');
            const dias = typeof getDiasCaucion === 'function' ? getDiasCaucion() : parseInt(valorCampo('plazoCaucion'), 10);
            const rend = leerMostrado('rendimientoNetoCaucion');
            const tnaEfectiva = leerMostrado('tnaEfectiva');
            const costos = leerMostrado('totalCostos');

            // Si la TNA vino del cierre de Rava (no la escribió el usuario), se cita con su fecha
            let fuente = 'TNA cargada por el usuario';
            if ($('tasaCaucion') && !$('tasaCaucion').dataset.manual) {
                const fecha = (texto('tasaCaucionMeta').match(/(\d{2}\/\d{2})\/\d{4}/) || [])[1];
                fuente = fecha ? `TNA: cierre de Rava del ${fecha}` : 'TNA: último cierre de Rava';
            }

            const tarjeta = sinMontos
                ? {
                    principal: { etiqueta: `Rendimiento neto en ${fmtDias(dias)}`, valor: fmtPctSigno(rend, 3), sub: 'Neto de costos de la operación' },
                    datos: [
                        { etiqueta: 'TNA', valor: fmtPct(tna) },
                        { etiqueta: 'Plazo', valor: fmtDias(dias) },
                        { etiqueta: 'TNA neta', valor: fmtPct(tnaEfectiva) },
                        { etiqueta: 'Costos', valor: Number.isFinite(costos) && capital > 0 ? `${fmtPct((costos / capital) * 100, 3)} del capital` : '—' }
                    ],
                    destacado: { etiqueta: 'Cada $100 invertidos', valor: fmtPesos(100 + rend) }
                }
                : {
                    principal: { etiqueta: `Interés neto en ${fmtDias(dias)}`, valor: texto('interesesNetos'), sub: `${fmtPctSigno(rend, 3)} neto · TNA neta ${fmtPct(tnaEfectiva)}` },
                    datos: [
                        { etiqueta: 'Capital', valor: fmtPesos(capital, 0) },
                        { etiqueta: 'TNA', valor: fmtPct(tna) },
                        { etiqueta: 'Plazo', valor: fmtDias(dias) },
                        { etiqueta: 'Costos', valor: texto('totalCostos') }
                    ],
                    destacado: { etiqueta: 'Capital final', valor: texto('capitalFinalCaucion') }
                };

            return {
                archivo: 'caucion',
                tarjeta: { ...tarjeta, seccion: 'Cauciones bursátiles', tono: rend > 0 ? 'up' : rend < 0 ? 'down' : undefined, fuente },
                texto: sinMontos
                    ? `Caución a ${fmtDias(dias)} con TNA ${fmtPct(tna)}: rinde ${fmtPctSigno(rend, 3)} neto de costos (TNA neta ${fmtPct(tnaEfectiva)}).`
                    : `Caución de ${fmtPesos(capital, 0)} a ${fmtDias(dias)} con TNA ${fmtPct(tna)}: ganás ${texto('interesesNetos')} neto de costos (${fmtPctSigno(rend, 3)}). Capital final: ${texto('capitalFinalCaucion')}.`
            };
        },

        // Compra de acciones: lee lo que ya está en pantalla, no recalcula. Tarjeta neutra (sin tono)
        accionesForm(sinMontos) {
            const cantidad = texto('cantidadAccionesResult');
            const acciones = `${cantidad} ${cantidad === '1' ? 'acción' : 'acciones'}`;
            const precio = texto('precioAccionResult');
            const pct = texto('porcentajeCostos');
            const pctNum = leerMostrado('porcentajeCostos');
            if (!Number.isFinite(pctNum)) throw new SinDatos();
            // 0,5% y 0,08% con dos decimales; 0,075% con tres
            const fmtTasa = id => {
                const v = leer(id, 'pct');
                return fmtPct(v, Math.abs(v * 100 - Math.round(v * 100)) < 1e-9 ? 2 : 3);
            };
            const fija = valorCampo('tipoComisionAccion') === 'fija';
            const comision = fija
                ? [{ etiqueta: 'Comisión total', valor: fmtTasa('comisionAccion') }, { etiqueta: 'IVA', valor: 'Incluido en la comisión' }]
                : [{ etiqueta: 'Arancel', valor: fmtTasa('arancelAccion') }, { etiqueta: 'Derecho de mercado', valor: fmtTasa('derechoMercadoAccion') }];

            const tarjeta = sinMontos
                ? {
                    principal: { etiqueta: 'Costos de la compra', valor: pct, sub: fija ? 'Sobre el valor de las acciones' : 'Sobre el valor de las acciones, con IVA' },
                    datos: fija ? comision : [...comision, { etiqueta: 'IVA', valor: '21% sobre ambos' }],
                    destacado: { etiqueta: 'Cada $100 en acciones', valor: fmtPesos(100 + pctNum) }
                }
                : {
                    principal: { etiqueta: 'Total a pagar', valor: texto('costoTotalOperacion'), sub: `${acciones} a ${precio} · costos ${pct} del valor` },
                    datos: [
                        { etiqueta: 'Valor de las acciones', valor: texto('valorBrutoAcciones') },
                        { etiqueta: fija ? 'Costos' : 'Costos con IVA', valor: texto('totalCostosAcciones') },
                        ...comision
                    ],
                    destacado: { etiqueta: 'Precio por acción con costos', valor: texto('costoPromedioAccion') }
                };

            return {
                archivo: 'compra-acciones',
                tarjeta: { ...tarjeta, seccion: 'Compra de acciones', fuente: 'Aranceles cargados por el usuario' },
                texto: sinMontos
                    ? `Comprar acciones con estos aranceles cuesta ${pct} extra sobre el valor de las acciones.`
                    : `Compra de ${acciones} a ${precio}: pagás en total ${texto('costoTotalOperacion')}, con ${texto('totalCostosAcciones')} de costos (${pct} del valor).`
            };
        },

        // Tasa nominal: tarjeta neutra. Con "Ocultar montos" quedan solo tasas y plazo, y el link va
        // a #tna sin parámetros (todos los datos de esta calculadora son montos)
        tnaForm(sinMontos) {
            const dias = Math.trunc(numero(valorCampo('diasTNA'), 'int'));
            if (!Number.isFinite(dias) || dias < 1) throw new SinDatos();
            const tna = texto('tnaResult'), tea = texto('teaResult'), rend = texto('rendimientoPeriodoTNA');
            const tarjeta = {
                principal: { etiqueta: `TNA en ${fmtDias(dias)}`, valor: tna, sub: `TEA ${tea} reinvirtiendo` },
                datos: sinMontos
                    ? [{ etiqueta: 'Plazo', valor: fmtDias(dias) }, { etiqueta: 'Rendimiento del período', valor: rend }]
                    : [
                        { etiqueta: 'Saldo inicial', valor: texto('saldoInicialResultTNA') },
                        { etiqueta: 'Saldo final', valor: texto('saldoFinalResultTNA') },
                        { etiqueta: 'Plazo', valor: fmtDias(dias) },
                        { etiqueta: 'Rendimiento del período', valor: rend }
                    ]
            };
            return {
                archivo: 'tasa-nominal',
                tarjeta: { ...tarjeta, seccion: 'Tasa nominal (TNA)', fuente: 'Calculado con los saldos cargados' },
                texto: `Rendimiento de ${rend} en ${fmtDias(dias)}: equivale a una TNA de ${tna} (TEA ${tea}).`,
                ...(sinMontos ? { link: `${location.origin}${location.pathname}#tna` } : {})
            };
        }
    };

    // ------------------------------------------
    // Gráficos: se redibuja el Chart.js de la pestaña con el tamaño y colores de la tarjeta
    // ------------------------------------------

    const ANCHO_GRAFICO = 920, ALTO_GRAFICO = 416; // área que deja dibujarTarjeta para el gráfico

    function graficoParaTarjeta(nombreInstancia, tema) {
        return () => new Promise((resolve, reject) => {
            const original = global(nombreInstancia);
            if (!original || typeof Chart === 'undefined') return reject(new SinDatos());
            const oscuro = tema === 'oscuro';
            const texto = token('--text-muted', oscuro ? '#949cad' : '#5c6578');
            const grilla = token('--chart-grid', oscuro ? '#262e3a' : '#eef0f4');
            const cfg = original.config;
            const puntos = (cfg.data.labels || []).length;

            const datasets = cfg.data.datasets.map(d => {
                const copia = { ...d, data: [...d.data], datalabels: { display: false } };
                const tipo = d.type || cfg.type;
                if (tipo === 'line') {
                    copia.borderWidth = (d.borderWidth || 2) * 2;
                    // Si el dataset fija pointRadius: 0 (p. ej. la línea punteada del IPC), se respeta
                    copia.pointRadius = d.pointRadius === 0 || puntos > 40 ? 0 : 4;
                    copia.pointHoverRadius = 0;
                }
                if (tipo === 'bar') copia.borderRadius = 6;
                return copia;
            });

            const escalas = {};
            Object.entries(cfg.options.scales || {}).forEach(([id, e]) => {
                escalas[id] = {
                    ...e,
                    title: e.title && e.title.display ? { ...e.title, color: texto, font: { size: 18, weight: '600' } } : { display: false },
                    ticks: {
                        ...(e.ticks || {}), color: texto, font: { size: 20 }, maxRotation: 0, autoSkip: true, maxTicksLimit: id === 'x' ? 7 : 6,
                        // Eje x: "21/09/2026" -> "21/09/26", entran más marcas sin pisarse (otro formato queda igual)
                        ...(id === 'x' ? {
                            callback(v, i, marcas) {
                                const propio = e.ticks && typeof e.ticks.callback === 'function' ? e.ticks.callback.call(this, v, i, marcas) : this.getLabelForValue(v);
                                const l = String(propio);
                                return /^\d{2}\/\d{2}\/\d{4}$/.test(l) ? l.slice(0, 6) + l.slice(8) : propio;
                            }
                        } : {})
                    },
                    grid: { ...(e.grid || {}), color: grilla, display: id !== 'x' && !(e.grid && e.grid.drawOnChartArea === false) },
                    border: { display: false }
                };
            });

            const lienzo = document.createElement('canvas');
            lienzo.width = ANCHO_GRAFICO;
            lienzo.height = ALTO_GRAFICO;
            const chart = new Chart(lienzo, {
                type: cfg.type,
                data: { labels: [...cfg.data.labels], datasets },
                options: {
                    responsive: false,
                    animation: false,
                    devicePixelRatio: 1,
                    events: [],
                    plugins: {
                        legend: {
                            display: datasets.length > 1,
                            // Mismo orden que en pantalla (IPC: arriba la mensual, como los paneles)
                            reverse: Boolean(cfg.options.plugins && cfg.options.plugins.legend && cfg.options.plugins.legend.reverse),
                            labels: { color: texto, font: { size: 20 }, boxWidth: 22, padding: 18, filter: cfg.options.plugins && cfg.options.plugins.legend && cfg.options.plugins.legend.labels && cfg.options.plugins.legend.labels.filter }
                        },
                        tooltip: { enabled: false },
                        datalabels: false
                    },
                    scales: escalas
                },
                // 16 px entre la leyenda y el primer valor del eje
                plugins: [{
                    id: 'aireLeyenda',
                    beforeInit(c) {
                        if (!c.legend) return;
                        const fit = c.legend.fit;
                        c.legend.fit = function () { fit.call(this); this.height += 16; };
                    }
                }]
            });
            const img = new Image();
            img.onload = () => { chart.destroy(); resolve(img); };
            img.onerror = reject;
            img.src = lienzo.toDataURL('image/png');
        });
    }

    // ------------------------------------------
    // Pestañas sin formulario + Compra y venta de dólares
    // ------------------------------------------

    const NOMBRE_DOLAR = {
        oficial: 'oficial', blue: 'blue', bolsa: 'MEP', contadoconliqui: 'CCL',
        mayorista: 'mayorista', tarjeta: 'tarjeta', cripto: 'cripto'
    };

    Object.assign(COMPARTIBLES, {
        dolaresForm(sinMontos) {
            const op = valorCampo('operacionTipo');
            const tipo = valorCampo('tipoDolar');
            const nombre = `Dólar ${NOMBRE_DOLAR[tipo] || tipo}`;
            const config = {
                comprar: { cotizacion: 'cotizacionAplicada', entrega: ['Entregás', 'pesosEntregados'], recibe: ['Recibís', 'dolaresRecibidos'], verbo: 'Comprar' },
                'comprar-objetivo': { cotizacion: 'cotizacionAplicadaObjetivo', entrega: ['Querés', 'dolaresObjetivoResult'], recibe: ['Necesitás', 'pesosNecesarios'], verbo: 'Comprar' },
                vender: { cotizacion: 'cotizacionAplicadaVenta', entrega: ['Entregás', 'dolaresEntregados'], recibe: ['Recibís', 'pesosRecibidos'], verbo: 'Vender' }
            }[op] || null;
            if (!config) throw new SinDatos();
            const cotizacion = texto(config.cotizacion);
            // Nota bajo el mayorista: "54% del rango · dentro de la banda" -> "Dentro (54%)"
            const notaBanda = document.querySelector('#bandaPosicionDisplay .dato-nota');
            const m = notaBanda ? notaBanda.textContent.trim().match(/^([\d.,]+\s?%) del rango · (.+)$/) : null;
            const banda = m ? `${m[2].replace(/ de la banda$/i, '').replace(/^./, c => c.toUpperCase())} (${m[1]})` : '';
            const bandaOk = !!banda;
            const spread = texto('spreadBancario');

            const tarjeta = sinMontos
                ? {
                    principal: { etiqueta: `${config.verbo} · ${nombre}`, valor: cotizacion, sub: 'Cotización aplicada por dólar' },
                    datos: [
                        { etiqueta: 'Tipo de dólar', valor: nombre.replace('Dólar ', '').replace(/^./, c => c.toUpperCase()) },
                        { etiqueta: 'Operación', valor: config.verbo },
                        { etiqueta: 'Spread', valor: spread.replace(/^.*\((.*)\).*$/, '$1') || '—' },
                        { etiqueta: 'Mayorista vs. banda', valor: bandaOk ? banda : '—' }
                    ]
                }
                : {
                    principal: { etiqueta: `${config.recibe[0]} · ${nombre}`, valor: texto(config.recibe[1]), sub: `A ${cotizacion} por dólar` },
                    datos: [
                        { etiqueta: 'Tipo de dólar', valor: nombre.replace('Dólar ', '').replace(/^./, c => c.toUpperCase()) },
                        { etiqueta: 'Cotización', valor: cotizacion },
                        { etiqueta: 'Spread', valor: spread || '—' },
                        { etiqueta: 'Mayorista vs. banda', valor: bandaOk ? banda : '—' }
                    ],
                    destacado: { etiqueta: config.entrega[0], valor: texto(config.entrega[1]) }
                };

            const textos = {
                comprar: `Con ${texto('pesosEntregados')} comprás ${texto('dolaresRecibidos')} al ${nombre.toLowerCase()} (${cotizacion} por dólar).`,
                'comprar-objetivo': `Para comprar ${texto('dolaresObjetivoResult')} al ${nombre.toLowerCase()} necesitás ${texto('pesosNecesarios')} (${cotizacion} por dólar).`,
                vender: `Vendiendo ${texto('dolaresEntregados')} al ${nombre.toLowerCase()} recibís ${texto('pesosRecibidos')} (${cotizacion} por dólar).`
            };
            return {
                archivo: `dolar-${tipo}`,
                tarjeta: { ...tarjeta, seccion: 'Compra y venta de dólares', fuente: 'Fuente: DolarAPI' },
                texto: sinMontos ? `${nombre}: ${cotizacion} por dólar para ${config.verbo.toLowerCase()}.` : textos[op]
            };
        },

        riesgopais() {
            const filas = typeof obtenerFilasFiltradasRiesgoPais === 'function' ? obtenerFilasFiltradasRiesgoPais() : [];
            if (filas.length < 1) throw new SinDatos();
            const ini = filas[0], fin = filas[filas.length - 1];
            const valores = filas.map(p => p.valor);
            const delta = fin.valor - ini.valor;
            const deltaPct = ini.valor ? (fin.valor / ini.valor - 1) * 100 : 0;
            const dias = Math.round((new Date(fin.fecha) - new Date(ini.fecha)) / 86400000);
            const pb = v => `${Math.round(v).toLocaleString('es-AR').replace(/^-/, '\u2212')} pb`;
            const tema = temaActual();
            return {
                archivo: 'riesgo-pais',
                tarjeta: {
                    seccion: 'Riesgo país',
                    fuente: 'Fuente: Ámbito, vía ArgentinaDatos',
                    principal: { etiqueta: `Riesgo país al ${fechaLarga(fin.fecha)}`, valor: pb(fin.valor), sub: `${delta > 0 ? '+' : ''}${pb(delta)} (${fmtPctSigno(deltaPct, 1)}) desde el ${fechaLarga(ini.fecha)}` },
                    datos: [
                        { etiqueta: 'Mín.', valor: pb(Math.min(...valores)) },
                        { etiqueta: 'Máx.', valor: pb(Math.max(...valores)) },
                        { etiqueta: 'Período', valor: fmtDias(dias) }
                    ],
                    grafico: graficoParaTarjeta('chartRiesgoPaisInstance', tema)
                },
                texto: `Riesgo país: ${pb(fin.valor)} al ${fechaLarga(fin.fecha)} (${delta > 0 ? '+' : ''}${pb(delta)} desde el ${fechaLarga(ini.fecha)}). Mín. ${pb(Math.min(...valores))} · Máx. ${pb(Math.max(...valores))}.`,
                link: linkDeCampos('riesgopais', [{ id: 'riesgoPaisDesde' }, { id: 'riesgoPaisHasta' }])
            };
        },

        ipc() {
            const filas = typeof obtenerFilasFiltradasIPC === 'function' ? obtenerFilasFiltradasIPC() : [];
            if (filas.length < 1) throw new SinDatos();
            const ini = filas[0], fin = filas[filas.length - 1];
            const serie = global('serieIPC') || [];
            const iBase = serie.findIndex(p => p.mes === ini.mes) - 1;
            const acumulada = iBase >= 0 ? (fin.indice / serie[iBase].indice - 1) * 100 : null;
            const tema = temaActual();
            const datos = [
                { etiqueta: 'Interanual', valor: Number.isFinite(fin.variacionInteranual) ? fmtPctSigno(fin.variacionInteranual, 1) : '—' },
                { etiqueta: `Acum. ${mesCorto(ini.mes)}–${mesCorto(fin.mes)}`, valor: Number.isFinite(acumulada) ? fmtPctSigno(acumulada, 1) : '—' },
                { etiqueta: 'Meses', valor: String(filas.length) }
            ];
            return {
                archivo: 'inflacion',
                tarjeta: {
                    seccion: 'Inflación (IPC)',
                    fuente: 'Fuente: INDEC',
                    principal: { etiqueta: `Inflación de ${mesTexto(fin.mes)}`, valor: fmtPctSigno(fin.variacionMensual, 1), sub: 'Mensual · IPC Nivel General Nacional' },
                    datos,
                    grafico: graficoParaTarjeta('chartIPCInstance', tema)
                },
                texto: `Inflación de ${mesTexto(fin.mes)}: ${fmtPctSigno(fin.variacionMensual, 1)} mensual${Number.isFinite(fin.variacionInteranual) ? `, ${fmtPctSigno(fin.variacionInteranual, 1)} interanual` : ''}.`
                    + (Number.isFinite(acumulada) ? ` Acumulada ${mesTexto(ini.mes)}–${mesTexto(fin.mes)}: ${fmtPctSigno(acumulada, 1)}.` : ''),
                link: linkDeCampos('ipc', [{ id: 'ipcDesde' }, { id: 'ipcHasta' }, { id: 'seriesIPC' }])
            };
        },

        'dolar-vs-ipc'() {
            const rango = typeof dvsiRango === 'function' ? dvsiRango() : null;
            const ipcCargado = (global('dvsiIPC') || []).length > 0;
            if (!rango || !ipcCargado || !global('chartDolarIPCInstance')) throw new SinDatos();
            const casas = dvsiCasasSeleccionadas().filter(c => DVSI_CASAS[c]);
            if (!casas.length) throw new SinDatos();
            const acum = dvsiAcumulados(rango, casas);
            const principal = casas[0];
            const dP = acum.dolares[principal];
            const nombreCasa = c => `Dólar ${DVSI_CASAS[c].nombre}`;
            const periodo = `${mesCorto(rango.desde)} – ${mesCorto(rango.hasta)}`;
            const tema = temaActual();
            const conReal = Number.isFinite(dP.real);
            const casasTexto = casas.map(c => {
                const d = acum.dolares[c];
                if (!Number.isFinite(d.variacion)) return null;
                return `${nombreCasa(c).toLowerCase()} ${fmtPctSigno(d.variacion, 1)}${Number.isFinite(d.real) ? ` (real ${fmtPctSigno(d.real, 1)})` : ''}`;
            }).filter(Boolean).join('; ');
            return {
                archivo: 'dolar-vs-inflacion',
                tarjeta: {
                    seccion: 'Dólar vs. inflación',
                    fuente: 'Fuentes: ArgentinaDatos e INDEC',
                    principal: conReal
                        ? { etiqueta: `${nombreCasa(principal)} vs. inflación · ${periodo}`, valor: `${fmtPctSigno(dP.real, 1)} real`, sub: `Dólar ${fmtPctSigno(dP.variacion, 1)} vs. IPC ${fmtPctSigno(acum.ipc, 1)}${acum.ipcCompleto ? '' : ` (IPC hasta ${mesCorto(acum.hastaIPC)})`}` }
                        : { etiqueta: `${nombreCasa(principal)} · ${periodo}`, valor: Number.isFinite(dP.variacion) ? fmtPctSigno(dP.variacion, 1) : '—', sub: 'Variación acumulada del dólar' },
                    datos: [
                        { etiqueta: 'IPC', valor: Number.isFinite(acum.ipc) ? fmtPctSigno(acum.ipc, 1) : '—' },
                        ...casas.slice(0, 2).map(c => ({ etiqueta: DVSI_CASAS[c].nombre, valor: Number.isFinite(acum.dolares[c].variacion) ? fmtPctSigno(acum.dolares[c].variacion, 1) : '—' }))
                    ],
                    grafico: graficoParaTarjeta('chartDolarIPCInstance', tema)
                },
                texto: `${mesTexto(rango.desde)} – ${mesTexto(rango.hasta)}: inflación ${Number.isFinite(acum.ipc) ? fmtPctSigno(acum.ipc, 1) : '—'}${acum.ipcCompleto ? '' : ` (hasta ${mesTexto(acum.hastaIPC)})`}; ${casasTexto}.`,
                link: linkDeCampos('dolar-vs-ipc', [{ id: 'dvsiDesde' }, { id: 'dvsiHasta' }, { id: 'dvsiVista' }, { id: 'dvsiPrecio' }], { dvsiCasas: casas.join(',') })
            };
        },

        'cauciones-historico'() {
            const vista = valorCampo('chVista');
            const plazos = typeof chSeleccionados === 'function' ? chSeleccionados().filter(d => chSeries[d]) : [];
            if (!global('chartCaucionesInstance')) throw new SinDatos();
            const dias = Number(valorCampo('chPlazoResumen'));
            const serie = chSeries[dias] || [];
            if (!serie.length) throw new SinDatos();
            const ultimo = serie[serie.length - 1];
            const p30 = chPromedio30(serie);
            const periodo = chFiltrar(dias).map(p => p.cierre);
            const tema = temaActual();
            const nombreVista = { diaria: 'diaria', mensual: 'promedio mensual', curva: 'curva por plazo' }[vista] || vista;
            const r = chRango();
            const sub = vista === 'curva'
                ? 'Último cierre por plazo y promedio de 30 días'
                : `Promedio 30 días: ${fmtPct(p30.prom)} · plazos: ${plazos.map(d => `${d}d`).join(', ')}`;
            return {
                archivo: 'cauciones-historico',
                tarjeta: {
                    seccion: 'Tasas de caución',
                    fuente: 'Fuente: Rava Bursátil (cierre diario)',
                    principal: { etiqueta: `Caución a ${fmtDias(dias)} · cierre del ${fechaLarga(ultimo.fecha)}`, valor: `${fmtPct(ultimo.cierre)} TNA`, sub },
                    datos: [
                        { etiqueta: 'Vista', valor: nombreVista },
                        { etiqueta: 'Mín.', valor: periodo.length ? fmtPct(Math.min(...periodo)) : '—' },
                        { etiqueta: 'Máx.', valor: periodo.length ? fmtPct(Math.max(...periodo)) : '—' }
                    ],
                    grafico: graficoParaTarjeta('chartCaucionesInstance', tema)
                },
                texto: `Caución a ${fmtDias(dias)}: ${fmtPct(ultimo.cierre)} TNA al ${fechaLarga(ultimo.fecha)} (promedio 30 días ${fmtPct(p30.prom)}).`
                    + (periodo.length && r ? ` Entre el ${fechaLarga(r.desde)} y el ${fechaLarga(r.hasta)}: mín. ${fmtPct(Math.min(...periodo))}, máx. ${fmtPct(Math.max(...periodo))}.` : ''),
                link: linkDeCampos('cauciones-historico', [{ id: 'chDesde' }, { id: 'chHasta' }, { id: 'chVista' }, { id: 'chPlazoResumen' }, { id: 'chPlazoReal' }], {
                    chPlazos: plazos.join(','),
                    chMediaMovil: $('chMediaMovil').checked ? '1' : '0',
                    chFranja: $('chFranja').checked ? '1' : '0'
                })
            };
        },

        'cauciones-real'() {
            const dias = Number(valorCampo('chPlazoReal'));
            if (!global('chartCaucionesRealInstance') || !chSeries[dias]) throw new SinDatos();
            const acum = chAcumuladoReal(chFilasReal(dias));
            if (!acum) throw new SinDatos();
            const tema = temaActual();
            const periodo = `${chMes(acum.desde)} – ${chMes(acum.hasta)}`;
            return {
                archivo: 'caucion-vs-inflacion',
                tarjeta: {
                    seccion: 'Caución vs. inflación',
                    tono: acum.real < 0 ? 'down' : acum.real > 0 ? 'up' : undefined,
                    fuente: 'Fuentes: Rava Bursátil e INDEC',
                    principal: { etiqueta: `Caución a ${fmtDias(dias)} vs. inflación · ${periodo}`, valor: `${fmtPctSigno(acum.real)} real`, sub: `Caución ${fmtPctSigno(acum.caucion)} vs. IPC ${fmtPctSigno(acum.ipc)}` },
                    datos: [
                        { etiqueta: 'Plazo', valor: fmtDias(dias) },
                        { etiqueta: 'Renovación', valor: 'al vencimiento' },
                        { etiqueta: 'Meses', valor: String(acum.meses) }
                    ],
                    grafico: graficoParaTarjeta('chartCaucionesRealInstance', tema)
                },
                texto: `Caución a ${fmtDias(dias)} renovada al vencimiento, ${periodo}: ${fmtPctSigno(acum.caucion)} contra una inflación de ${fmtPctSigno(acum.ipc)} → ${fmtPctSigno(acum.real)} real.`,
                link: linkDeCampos('cauciones-historico', [{ id: 'chPlazoReal' }])
            };
        },

        'calc-inflacion'(sinMontos) {
            const desde = valorCampo('calcInfDesde'), hasta = valorCampo('calcInfHasta');
            const acumulada = leerMostrado('calcInfAcumulada');
            if (!desde || !hasta || !Number.isFinite(acumulada)) throw new SinDatos();
            const [a1, m1] = desde.split('-').map(Number), [a2, m2] = hasta.split('-').map(Number);
            const meses = (a2 - a1) * 12 + (m2 - m1);
            const promedio = meses > 0 ? (Math.pow(1 + acumulada / 100, 1 / meses) - 1) * 100 : null;
            const monto = leer('calcInfMonto', 'money');
            const conMonto = !sinMontos && Number.isFinite(monto) && monto > 0;
            return {
                archivo: 'inflacion-entre-fechas',
                tarjeta: {
                    seccion: 'Inflación entre fechas',
                    fuente: 'Fuente: INDEC (IPC Nivel General)',
                    principal: { etiqueta: `Inflación entre ${mesTexto(desde)} y ${mesTexto(hasta)}`, valor: fmtPctSigno(acumulada, 1), sub: `Acumulada en ${meses} ${meses === 1 ? 'mes' : 'meses'}` },
                    datos: [
                        { etiqueta: 'Desde', valor: mesTexto(desde) },
                        { etiqueta: 'Hasta', valor: mesTexto(hasta) },
                        { etiqueta: 'Promedio mensual', valor: Number.isFinite(promedio) ? fmtPct(promedio) : '—' },
                        conMonto ? { etiqueta: 'Monto inicial', valor: fmtPesos(monto) } : { etiqueta: 'Meses', valor: String(meses) }
                    ],
                    destacado: conMonto
                        ? { etiqueta: `Equivale en ${mesTexto(hasta)} a`, valor: texto('calcInfMontoResult') }
                        : { etiqueta: `$100 de ${mesTexto(desde)} equivalen a`, valor: fmtPesos(100 + acumulada) }
                },
                texto: `Inflación entre ${mesTexto(desde)} y ${mesTexto(hasta)}: ${fmtPctSigno(acumulada, 1)} (${meses} meses).`
                    + (conMonto ? ` ${fmtPesos(monto)} de ${mesTexto(desde)} equivalen a ${texto('calcInfMontoResult')} en ${mesTexto(hasta)}.` : ''),
                link: linkDeCampos('calc-inflacion', [{ id: 'calcInfDesde' }, { id: 'calcInfHasta' }, ...(sinMontos ? [] : [{ id: 'calcInfMonto', dinero: true }])])
            };
        }
    });

    // Sin pesos que ocultar: el menú no muestra "Ocultar montos"
    const TIENE_MONTOS = {
        'cauciones-historico': () => false,
        'cauciones-real': () => false,
        riesgopais: () => false,
        ipc: () => false,
        'dolar-vs-ipc': () => false,
        'calc-inflacion': () => Number.isFinite(leer('calcInfMonto', 'money')) && leer('calcInfMonto', 'money') > 0
    };
    const tieneMontos = id => (TIENE_MONTOS[id] ? TIENE_MONTOS[id]() : true);

    function armar(formId, sinMontos) {
        const datos = COMPARTIBLES[formId](sinMontos && tieneMontos(formId));
        datos.tarjeta.tema = temaActual();
        datos.tarjeta.fecha = hoy();
        datos.formId = formId;
        // Calculadoras: "Calculado en FinanceAR"; datos publicados (series): "Visto en FinanceAR"
        datos.esCalculo = /Form$|^calc-/.test(formId);
        if (!datos.link) datos.link = window.pfUx ? window.pfUx.construirLink(formId, { sinMontos }) : location.href;
        return datos;
    }

    // Si todavía no cargaron los datos de la pestaña, se avisa en vez de fallar
    function conDatos(accion) {
        return async (formId, sinMontos) => {
            try {
                await accion(formId, sinMontos);
            } catch (e) {
                if (e instanceof SinDatos) avisar(/Form$|^calc-/.test(formId)
                    ? 'Todavía no hay nada para compartir: completá el cálculo.'
                    : 'Todavía no hay datos para compartir.');
                else {
                    console.error('Error al compartir:', e);
                    avisar('No se pudo generar lo que querés compartir.');
                }
            }
        };
    }

    // ------------------------------------------
    // Acciones
    // ------------------------------------------

    let toastTimer = null;
    // La región viva existe desde el inicio: si se crea junto con el mensaje, los lectores de pantalla no lo leen
    function regionAviso() {
        let toast = $('compartirToast');
        if (!toast) {
            toast = document.createElement('div');
            toast.id = 'compartirToast';
            toast.className = 'compartir-toast';
            toast.setAttribute('role', 'status');
            document.body.appendChild(toast);
        }
        return toast;
    }

    // tipo 'ok' | 'error': cambia el ícono (no solo el color) y cuánto dura
    function avisar(mensaje, tipo = 'error') {
        const toast = regionAviso();
        toast.dataset.tipo = tipo;
        toast.textContent = mensaje;
        toast.classList.add('visible');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => toast.classList.remove('visible'), tipo === 'ok' ? 2400 : 4000);
    }

    async function copiarTexto(txt, mensaje) {
        try {
            await navigator.clipboard.writeText(txt);
            avisar(mensaje, 'ok');
        } catch (e) {
            window.prompt('Copiá este texto:', txt);
        }
    }

    // En el celular, el menú nativo; en la PC, al portapapeles
    async function compartirOCopiar(payload, txtCopia, mensaje) {
        if (tactil() && navigator.share) {
            try {
                await navigator.share(payload);
                return;
            } catch (e) {
                if (e && e.name === 'AbortError') return; // el usuario cerró el menú
            }
        }
        copiarTexto(txtCopia, mensaje);
    }

    function compartirLink(formId, sinMontos) {
        const d = armar(formId, sinMontos);
        compartirOCopiar({ title: `FinanceAR · ${d.tarjeta.seccion}`, url: d.link }, d.link, 'Link copiado');
    }

    function compartirTexto(formId, sinMontos) {
        const d = armar(formId, sinMontos);
        const txt = `${d.texto}\n${d.esCalculo ? 'Calculado' : 'Visto'} en FinanceAR: ${d.link}`;
        compartirOCopiar({ text: txt }, txt, 'Texto copiado');
    }

    function aBlob(canvas) {
        return new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    }

    async function compartirImagen(formId, sinMontos) {
        const d = armar(formId, sinMontos);
        if (typeof d.tarjeta.grafico === 'function') d.tarjeta.grafico = await d.tarjeta.grafico();
        // La tarjeta usa la fuente del sitio: esperar a que esté cargada antes de dibujar
        if (document.fonts && document.fonts.load) {
            try { await Promise.all(['400', '600', '700'].map(p => document.fonts.load(`${p} 32px 'IBM Plex Sans'`))); } catch { /* se dibuja con la de respaldo */ }
        }
        const canvas = dibujarTarjeta(d.tarjeta);
        const blob = await aBlob(canvas);
        const nombre = `financear-${d.archivo}-${hoy().split('/').reverse().join('-')}.png`;
        const archivo = new File([blob], nombre, { type: 'image/png' });
        abrirVistaPrevia(canvas, blob, archivo, d);
    }

    // ------------------------------------------
    // Vista previa de la imagen
    // ------------------------------------------

    let urlPrevia = null;

    function abrirVistaPrevia(canvas, blob, archivo, d) {
        let dialogo = $('compartirDialogo');
        if (!dialogo) {
            dialogo = document.createElement('dialog');
            dialogo.id = 'compartirDialogo';
            dialogo.className = 'compartir-dialogo';
            dialogo.setAttribute('aria-labelledby', 'compartirDialogoTitulo');
            dialogo.innerHTML = `
                <div class="compartir-dialogo-cabecera">
                    <h2 id="compartirDialogoTitulo">Imagen para compartir</h2>
                    <button type="button" class="compartir-cerrar" aria-label="Cerrar"></button>
                </div>
                <img class="compartir-previa" alt="">
                <label class="compartir-dialogo-ocultar"><input type="checkbox"> Ocultar montos</label>
                <div class="compartir-dialogo-acciones"></div>`;
            dialogo.querySelector('.compartir-cerrar').addEventListener('click', () => dialogo.close());
            // Click en el fondo cierra
            dialogo.addEventListener('click', e => { if (e.target === dialogo) dialogo.close(); });
            dialogo.addEventListener('close', () => {
                if (urlPrevia) URL.revokeObjectURL(urlPrevia);
                urlPrevia = null;
                // El foco vuelve al botón Compartir (si no, queda en <body>)
                if (botonActivo && botonActivo.isConnected) botonActivo.focus();
            });
            // "Ocultar montos" también acá: redibuja la tarjeta en el mismo diálogo
            dialogo.querySelector('.compartir-dialogo-ocultar input').addEventListener('change', e => {
                fijarSinMontos(e.target.checked);
                conDatos(compartirImagen)(dialogo.dataset.form, sinMontos);
            });
            document.body.appendChild(dialogo);
        }

        dialogo.dataset.form = d.formId;
        const ocultar = dialogo.querySelector('.compartir-dialogo-ocultar');
        ocultar.hidden = !tieneMontos(d.formId);
        ocultar.querySelector('input').checked = sinMontos;
        // El lector de pantalla recibe lo mismo que muestra la tarjeta
        dialogo.querySelector('.compartir-previa').alt = `Tarjeta de FinanceAR · ${d.tarjeta.seccion}. ${d.texto}`;

        if (urlPrevia) URL.revokeObjectURL(urlPrevia);
        urlPrevia = URL.createObjectURL(blob);
        dialogo.querySelector('.compartir-previa').src = urlPrevia;

        const acciones = dialogo.querySelector('.compartir-dialogo-acciones');
        acciones.innerHTML = '';
        const boton = (etiqueta, principal, accion) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = principal ? 'compartir-btn compartir-btn-principal' : 'compartir-btn';
            b.textContent = etiqueta;
            b.addEventListener('click', accion);
            acciones.appendChild(b);
        };

        const puedeCompartir = navigator.canShare && navigator.canShare({ files: [archivo] });
        if (puedeCompartir) {
            boton('Compartir', true, async () => {
                try {
                    await navigator.share({ files: [archivo], title: `FinanceAR · ${d.tarjeta.seccion}`, text: d.link });
                } catch (e) { /* cancelado */ }
            });
        }
        boton('Descargar', !puedeCompartir, () => {
            const a = document.createElement('a');
            a.href = urlPrevia;
            a.download = archivo.name;
            a.click();
        });
        if (navigator.clipboard && window.ClipboardItem) {
            boton('Copiar imagen', false, async () => {
                try {
                    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
                    avisar('Imagen copiada', 'ok');
                } catch (e) {
                    avisar('No se pudo copiar la imagen. Usá «Descargar».');
                }
            });
        }

        if (!dialogo.open) dialogo.showModal();
    }

    // ------------------------------------------
    // Menú
    // ------------------------------------------

    let menu = null;
    let botonActivo = null;
    let sinMontos = false;

    // Un solo estado de "Ocultar montos" para el menú y la vista previa
    function fijarSinMontos(valor) {
        sinMontos = valor;
        if (!menu) return;
        menu.querySelector('.compartir-ocultar').setAttribute('aria-checked', String(valor));
    }

    function cerrarMenu() {
        if (!menu || menu.hidden) return;
        menu.hidden = true;
        if (botonActivo) botonActivo.setAttribute('aria-expanded', 'false');
        document.removeEventListener('click', clickAfuera, true);
        document.removeEventListener('keydown', teclaMenu, true);
    }

    function clickAfuera(e) {
        if (menu.contains(e.target) || e.target === botonActivo) return;
        cerrarMenu();
    }

    function teclaMenu(e) {
        if (e.key === 'Tab') {
            // Tab cierra el menú y sigue al control siguiente (o al anterior con Mayús): el foco pasa
            // primero al botón y el navegador avanza desde ahí (sin preventDefault)
            cerrarMenu();
            if (botonActivo) botonActivo.focus();
            return;
        }
        if (e.key === 'Escape') {
            cerrarMenu();
            if (botonActivo) botonActivo.focus();
            return;
        }
        // Foco itinerante: flechas, Inicio y Fin; se saltean los ítems ocultos ("Ocultar montos")
        const items = Array.from(menu.querySelectorAll('[role^="menuitem"]'))
            .filter(el => !el.hidden && !el.closest('[hidden]'));
        const i = items.indexOf(document.activeElement);
        let siguiente = -1;
        if (e.key === 'ArrowDown') siguiente = (i + 1) % items.length;
        else if (e.key === 'ArrowUp') siguiente = (i - 1 + items.length) % items.length;
        else if (e.key === 'Home') siguiente = 0;
        else if (e.key === 'End') siguiente = items.length - 1;
        if (siguiente < 0) return;
        e.preventDefault();
        items[siguiente].focus();
    }

    function crearMenu() {
        menu = document.createElement('div');
        menu.className = 'compartir-menu';
        menu.setAttribute('role', 'menu');
        menu.hidden = true;
        menu.innerHTML = `
            <button type="button" role="menuitem" tabindex="-1" data-accion="imagen">Imagen<small>Tarjeta para redes y chats</small></button>
            <button type="button" role="menuitem" tabindex="-1" data-accion="link">Link<small>Abre este mismo cálculo</small></button>
            <button type="button" role="menuitem" tabindex="-1" data-accion="texto">Texto<small>Resumen corto con el link</small></button>
            <button type="button" class="compartir-ocultar" role="menuitemcheckbox" aria-checked="false" tabindex="-1"><span class="compartir-check" aria-hidden="true"></span>Ocultar montos</button>`;
        // Botón con aria-checked (sin <input> adentro): Enter y Espacio ya disparan click; el menú queda abierto
        menu.querySelector('.compartir-ocultar').addEventListener('click', () => fijarSinMontos(!sinMontos));
        menu.addEventListener('click', e => {
            const item = e.target.closest('button[data-accion]');
            if (!item) return;
            const formId = menu.dataset.form;
            cerrarMenu();
            if (botonActivo) botonActivo.focus(); // el ítem se oculta: el foco no puede quedar en <body>
            const accion = { imagen: compartirImagen, link: compartirLink, texto: compartirTexto }[item.dataset.accion];
            conDatos(accion)(formId, sinMontos);
        });
        // Dentro de <main>: todo el contenido queda en un landmark (axe "region")
        (document.getElementById('contenido') || document.body).appendChild(menu);
    }

    // Las series muestran datos, no un cálculo: cambia la bajada del ítem «Link»
    const SERIES = ['ipc', 'riesgopais', 'dolar-vs-ipc', 'cauciones-historico', 'cauciones-real'];

    function abrir(formId, boton) {
        if (!menu) crearMenu();
        if (!menu.hidden && botonActivo === boton) {
            cerrarMenu();
            return;
        }
        cerrarMenu();
        botonActivo = boton;
        menu.dataset.form = formId;
        menu.querySelector('.compartir-ocultar').hidden = !tieneMontos(formId);
        menu.querySelector('[data-accion="link"] small').textContent = SERIES.includes(formId) ? 'Abre esta misma vista' : 'Abre este mismo cálculo';
        menu.hidden = false;
        boton.setAttribute('aria-expanded', 'true');

        // Debajo del botón; si no entra, arriba
        const r = boton.getBoundingClientRect();
        const ancho = menu.offsetWidth, alto = menu.offsetHeight;
        // Alineado con el borde izquierdo del botón; si se saldría de la tarjeta, con el derecho
        const marco = boton.closest('.results, .chart-card, .cotizaciones-box, .app-shell');
        const tope = Math.min(marco ? marco.getBoundingClientRect().right : Infinity, window.innerWidth - 12);
        const left = r.left + ancho > tope ? r.right - ancho : r.left;
        let top = r.bottom + 6;
        let origen = 'top';
        if (top + alto > window.innerHeight - 12) { top = r.top - alto - 6; origen = 'bottom'; }
        // Crece desde la esquina que toca el botón
        menu.style.setProperty('--menu-origen', `${origen} ${left < r.left ? 'right' : 'left'}`);
        // Coordenadas relativas al contenedor posicionado del menú (ahora vive dentro de <main>)
        const ref = menu.offsetParent || document.documentElement;
        const o = ref.getBoundingClientRect();
        menu.style.left = `${Math.max(12, left) - o.left - ref.clientLeft + ref.scrollLeft}px`;
        menu.style.top = `${Math.max(12, top) - o.top - ref.clientTop + ref.scrollTop}px`;

        document.addEventListener('click', clickAfuera, true);
        document.addEventListener('keydown', teclaMenu, true);
        const primero = menu.querySelector('[role="menuitem"]');
        if (primero) primero.focus();
    }

    // ------------------------------------------
    // Botones en las pestañas sin formulario
    // ------------------------------------------

    // Pestaña -> dónde va el botón (junto a «Descargar gráfico» o al pie del resultado)
    const BOTONES_PESTANAS = {
        riesgopais: '#riesgopais .chart-toolbar',
        ipc: '#ipc .chart-toolbar',
        'dolar-vs-ipc': '#dolar-vs-ipc .chart-toolbar',
        'calc-inflacion': '#calcInfResumenBox',
        'cauciones-historico': '#chGraficoCard .chart-toolbar',
        'cauciones-real': '#chRealCard .chart-toolbar'
    };

    function crearBotonesPestanas() {
        Object.entries(BOTONES_PESTANAS).forEach(([id, selector]) => {
            const destino = document.querySelector(selector);
            if (!destino || destino.querySelector('.btn-compartir')) return;
            const boton = document.createElement('button');
            boton.type = 'button';
            boton.className = 'btn-refresh btn-compartir';
            boton.setAttribute('aria-haspopup', 'menu');
            boton.setAttribute('aria-expanded', 'false');
            boton.textContent = 'Compartir';
            boton.addEventListener('click', () => abrir(id, boton));
            if (destino.classList.contains('chart-toolbar')) {
                // Descargar y Compartir juntos, a la derecha de las opciones del gráfico
                const grupo = document.createElement('div');
                grupo.className = 'chart-toolbar-acciones';
                const exportar = destino.querySelector(':scope > button');
                destino.appendChild(grupo);
                if (exportar) grupo.appendChild(exportar);
                grupo.appendChild(boton);
            } else {
                // Arriba a la derecha, junto al título de la caja (como en las otras calculadoras)
                destino.querySelector('h2').after(boton);
            }
        });
    }

    function iniciar() {
        crearBotonesPestanas();
        regionAviso();
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
    else iniciar();

    window.pfCompartir = {
        soporta: formId => Object.prototype.hasOwnProperty.call(COMPARTIBLES, formId),
        abrir,
        dibujarTarjeta // expuesto para pruebas y para las próximas pestañas
    };
})();
