// ==========================================
// CAPA DE UX
// ==========================================
// - Inputs de dinero con formato es-AR mientras se escribe ($ 1.234.567,89)
// - Prefijos / sufijos visuales ($, US$, %, días) y chips de plazos típicos
// - Cálculo en vivo (sin botón "Calcular") y validación inline
// - Resultado al costado del formulario en desktop, con el número principal destacado
// - Valores recordados en localStorage y parámetros compartibles en la URL
//
// Los cálculos siguen viviendo en los handlers "submit" de index.html: esta capa
// solo decide cuándo dispararlos y cómo mostrar el estado.

(function () {
    'use strict';
    /* global agregarFilaComparador, filaComparadorContador, serieIPC, formatearMesIPC */

    const STORAGE_KEY = 'pfcalc:v1';

    // Formulario -> contenedor de resultados
    const FORMULARIOS = {
        calculatorForm: 'results',
        caucionesForm: 'resultsCaucion',
        accionesForm: 'resultsAcciones',
        dolaresForm: 'resultsDolares',
        tnaForm: 'resultsTNA',
        comparadorForm: 'resultsComparador'
    };

    // Formularios que se muestran con el resultado al costado (en pantallas anchas)
    const LADO_A_LADO = ['calculatorForm', 'caucionesForm', 'accionesForm', 'dolaresForm', 'tnaForm'];

    // Campos sueltos (fuera de un <form>) que también se recuerdan
    const CAMPOS_SUELTOS = ['calcInfDesde', 'calcInfHasta', 'calcInfMonto'];

    const texto = id => {
        const el = document.getElementById(id);
        return el ? el.textContent.trim() : '';
    };

    // Mismo formato que formatCurrency de index.html ("$ 71.917,81", espacio irrompible)
    const formatoPesos = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const formatearPesos = v => formatoPesos.format(v);

    // Número principal de cada calculadora
    const DESTACADOS = {
        calculatorForm: () => ({
            etiqueta: 'Ganás',
            tono: 'up',
            valor: texto('intereses'),
            // Plazo fuera de calendario: sin fecha
            detalle: `Cobrás ${texto('capitalFinal')}${texto('pfVencimiento') === '—' ? '' : ` el ${texto('pfVencimiento')}`}`,
            contexto: contextoInflacion('rendimientoMensual', 'mensual')
        }),
        caucionesForm: () => ({
            // Con costos mayores que los intereses no se gana: ahí se nombra el dato
            etiqueta: /^[-\u2212]/.test(texto('interesesNetos')) ? 'Interés neto' : 'Ganás (neto)',
            tono: 'up',
            valor: texto('interesesNetos'),
            // Espacios irrompibles: el único corte posible es " · " (no entre "Capital" y "final")
            detalle: `TNA\u00a0neta\u00a0${texto('tnaEfectiva')} · Capital\u00a0final\u00a0${texto('capitalFinalCaucion')}`
        }),
        accionesForm: () => ({
            etiqueta: 'Pagás en total',
            valor: texto('costoTotalOperacion'),
            detalle: `Costos ${texto('totalCostosAcciones')} (${texto('porcentajeCostos')} del valor)`
        }),
        dolaresForm: () => {
            const op = document.getElementById('operacionTipo').value;
            if (op === 'comprar') {
                return { etiqueta: 'Recibís', valor: texto('dolaresRecibidos'), detalle: `A ${texto('cotizacionAplicada')} por dólar` };
            }
            if (op === 'comprar-objetivo') {
                return { etiqueta: 'Necesitás', valor: texto('pesosNecesarios'), detalle: `A ${texto('cotizacionAplicadaObjetivo')} por dólar` };
            }
            return { etiqueta: 'Recibís', valor: texto('pesosRecibidos'), detalle: `A ${texto('cotizacionAplicadaVenta')} por dólar` };
        },
        // Único destacado del Comparador. Nombres de la persona: siempre como texto
        comparadorForm: () => {
            const r = window.resumenComparador;
            if (!r || !r.hayGanancia) {
                return { etiqueta: 'Mejor opción', valor: 'Ninguna gana', detalle: 'Con estos datos ninguna opción deja interés neto positivo.' };
            }
            const nombres = new Intl.ListFormat('es', { type: 'conjunction' }).format(r.ganadoras.map(g => g.nombre));
            const pct = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 3, maximumFractionDigits: 3 }).format(r.ganadoras[0].rendimiento);
            const contra = r.segunda ? ` · ${formatearPesos(r.mejor - r.segunda.interesNeto)} más que ${r.segunda.nombre}` : '';
            return {
                etiqueta: r.ganadoras.length > 1 ? `Empatan ${nombres}` : `Mejor opción: ${nombres}`,
                tono: 'up',
                valor: formatearPesos(r.mejor),
                detalle: `${pct}% en ${r.dias} ${r.dias === 1 ? 'día' : 'días'}${contra}`
            };
        },
        tnaForm: () => ({
            etiqueta: 'TNA',
            valor: texto('tnaResult'),
            detalle: `TEA ${texto('teaResult')} · Rendimiento del período ${texto('rendimientoPeriodoTNA')}`,
            // Con menos de 30 días la TEA extrapola un rendimiento de pocos días: no se compara
            contexto: diasTNA() >= 30 ? contextoInflacion('teaResult', 'interanual') : ''
        })
    };

    function diasTNA() {
        const el = document.getElementById('diasTNA');
        return el ? leerNumero(el) : NaN;
    }

    // Compara un rendimiento ya calculado y en pantalla con el último dato del IPC (INDEC).
    // Mensual contra mensual o anual contra interanual: nunca mezcla bases. Neutro (sin verde
    // ni rojo): es la última inflación publicada, no la futura. Sin IPC, no hay línea.
    function contextoInflacion(idRendimiento, base) {
        if (typeof serieIPC === 'undefined' || !Array.isArray(serieIPC) || !serieIPC.length) return '';
        if (typeof formatearMesIPC !== 'function') return '';
        const ultimo = serieIPC[serieIPC.length - 1];
        const ipc = base === 'mensual' ? ultimo.variacionMensual : ultimo.variacionInteranual;
        // El número mostrado puede traer el signo menos tipográfico (U+2212)
        const rinde = parsearNumero(texto(idRendimiento).replace(/\u2212/g, '-'), 'pct');
        if (!Number.isFinite(ipc) || !Number.isFinite(rinde)) return '';
        const ipcTxt = ipc.toLocaleString('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + '%';
        const mes = formatearMesIPC(ultimo.mes);
        const dato = base === 'mensual'
            ? `inflación de ${mes} (${ipcTxt} mensual, INDEC)`
            : `inflación interanual a ${mes} (${ipcTxt}, INDEC)`;
        if (Math.abs(rinde - ipc) < 0.05) return `Similar a la ${dato}`;
        return `${rinde > ipc ? 'Por encima' : 'Por debajo'} de la ${dato}`;
    }

    // ------------------------------------------
    // Números
    // ------------------------------------------

    // Interpreta un texto según el formato del campo.
    // money: es-AR ("1.234.567,89"). Sin coma, "1.500" se toma como mil quinientos
    //        y "12.5" / "12.50" como decimales.
    // pct:   sin separador de miles; "2.705" y "2,705" valen lo mismo.
    function parsearNumero(valor, fmt) {
        if (valor === null || valor === undefined) return NaN;
        let s = String(valor).replace(/US\$|\$|%|\s/g, '');
        if (!s) return NaN;

        // Enteros (días, cantidades): se leen como dinero, "1.500" = mil quinientos;
        // "2,5" y "2.5" dan 2,5 y los rechaza la validación de entero
        if (fmt === 'money' || fmt === 'int') {
            if (s.includes(',')) {
                s = s.replace(/\./g, '').replace(',', '.');
            } else if (!/^-?\d+\.\d{1,2}$/.test(s)) {
                // Sin coma: un único punto con 1 o 2 decimales es decimal ("12.5");
                // cualquier otro punto es separador de miles ("1.500", "1.234.567")
                s = s.replace(/\./g, '');
            }
        } else {
            s = s.replace(',', '.');
        }
        return s === '' || s === '-' ? NaN : Number(s);
    }

    // Lee el valor numérico de un input (por id o elemento). Lo usan los cálculos de index.html.
    function leerNumero(campo) {
        const el = typeof campo === 'string' ? document.getElementById(campo) : campo;
        if (!el) return NaN;
        if (el.dataset && el.dataset.fmt) return parsearNumero(el.value, el.dataset.fmt);
        return parseFloat(el.value);
    }

    function formatearMonto(n) {
        return n.toLocaleString('es-AR', { maximumFractionDigits: 2 });
    }

    function formatearPorcentaje(n) {
        return n.toLocaleString('es-AR', { maximumFractionDigits: 6, useGrouping: false });
    }

    // Reformatea un campo de dinero mientras se escribe, manteniendo el cursor
    // en el mismo dígito.
    function formatearMientrasEscribe(el, evento) {
        let s = el.value;
        let cursor = el.selectionStart ?? s.length;

        // En el teclado numérico el punto es el decimal: lo convertimos en coma
        if (evento && evento.inputType === 'insertText' && evento.data === '.') {
            const antes = s.slice(0, cursor - 1);
            const despues = s.slice(cursor);
            if (s.slice(0, cursor - 1).includes(',') || despues.includes(',')) {
                s = antes + despues;
                cursor -= 1;
            } else {
                s = antes + ',' + despues;
            }
        }

        const esSignificativo = c => /[\d,]/.test(c);
        let significativosAntes = 0;
        for (let i = 0; i < cursor; i++) if (esSignificativo(s[i])) significativosAntes++;

        const limpio = s.replace(/[^\d,]/g, '');
        const coma = limpio.indexOf(',');
        let entero = coma >= 0 ? limpio.slice(0, coma) : limpio;
        const decimales = coma >= 0 ? limpio.slice(coma + 1).replace(/,/g, '').slice(0, 2) : null;

        entero = entero.replace(/^0+(?=\d)/, '');
        if (entero === '' && decimales !== null) {
            entero = '0';
            significativosAntes++;
        }
        const salida = entero.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (decimales !== null ? ',' + decimales : '');

        if (salida === el.value) return;
        el.value = salida;

        let pos = 0;
        let vistos = 0;
        while (pos < salida.length && vistos < significativosAntes) {
            if (esSignificativo(salida[pos])) vistos++;
            pos++;
        }
        if (document.activeElement === el) el.setSelectionRange(pos, pos);
    }

    function asignarValor(el, valor) {
        if (el.dataset.fmt === 'money') {
            const n = parsearNumero(valor, 'money');
            el.value = Number.isFinite(n) ? formatearMonto(n) : '';
        } else if (el.dataset.fmt === 'pct') {
            const n = parsearNumero(valor, 'pct');
            el.value = Number.isFinite(n) ? formatearPorcentaje(n) : '';
        } else {
            el.value = valor;
        }
    }

    // ------------------------------------------
    // Mejoras de cada input: prefijo/sufijo, chips, formato
    // ------------------------------------------

    function mejorarInput(el) {
        if (el.dataset.uxListo) return;
        el.dataset.uxListo = '1';

        if (el.dataset.prefix || el.dataset.suffix) {
            const envoltorio = document.createElement('div');
            envoltorio.className = 'input-affix';
            el.parentNode.insertBefore(envoltorio, el);
            if (el.dataset.prefix) {
                const pre = document.createElement('span');
                pre.className = 'affix affix-pre';
                pre.setAttribute('aria-hidden', 'true');
                pre.textContent = el.dataset.prefix;
                envoltorio.appendChild(pre);
                envoltorio.classList.add('con-prefijo');
                envoltorio.style.setProperty('--affix-pre-ch', String(el.dataset.prefix.length));
            }
            envoltorio.appendChild(el);
            if (el.dataset.suffix) {
                const suf = document.createElement('span');
                suf.className = 'affix affix-suf';
                suf.setAttribute('aria-hidden', 'true');
                suf.textContent = el.dataset.suffix;
                envoltorio.appendChild(suf);
                envoltorio.classList.add('con-sufijo');
                envoltorio.style.setProperty('--affix-suf-ch', String(el.dataset.suffix.length));
            }
        }

        if (el.dataset.chips) {
            const fila = document.createElement('div');
            fila.className = 'chips';
            fila.setAttribute('role', 'group');
            fila.setAttribute('aria-label', 'Plazos típicos');
            el.dataset.chips.split(',').forEach(v => {
                const chip = document.createElement('button');
                chip.type = 'button';
                chip.className = 'chip';
                chip.textContent = v;
                chip.dataset.valor = v;
                // El número solo no dice la unidad ni si está elegido: "1 día", "30 días"
                chip.setAttribute('aria-label', textoLimite(el, Number(v)));
                chip.setAttribute('aria-pressed', 'false');
                chip.addEventListener('click', () => {
                    el.value = v;
                    el.dispatchEvent(new Event('input', { bubbles: true }));
                });
                fila.appendChild(chip);
            });
            const ancla = el.closest('.input-affix') || el;
            ancla.insertAdjacentElement('afterend', fila);
            el.addEventListener('input', () => marcarChipActivo(el));
        }

        if (el.dataset.fmt === 'money') {
            if (el.value) asignarValor(el, el.value);
            el.addEventListener('input', e => formatearMientrasEscribe(el, e));
            el.addEventListener('paste', e => {
                const pegado = (e.clipboardData || window.clipboardData).getData('text');
                const n = parsearNumero(pegado, 'money');
                if (!Number.isFinite(n)) return;
                e.preventDefault();
                el.value = formatearMonto(n);
                el.dispatchEvent(new Event('input', { bubbles: true }));
            });
        } else if (el.dataset.fmt === 'pct') {
            if (el.value) asignarValor(el, el.value);
            el.addEventListener('blur', () => {
                if (el.value.trim() && Number.isFinite(leerNumero(el))) asignarValor(el, el.value);
            });
        }

        el.addEventListener('blur', () => {
            el.dataset.tocado = '1';
            validarCampo(el);
        });
    }

    function marcarChipActivo(el) {
        // Se busca en el grupo: entre el campo y los chips puede haber un mensaje de error
        const grupo = el.closest('.form-group');
        const fila = grupo && grupo.querySelector(':scope > .chips');
        if (!fila) return;
        fila.querySelectorAll('.chip').forEach(c => {
            const activo = c.dataset.valor === el.value.trim();
            c.classList.toggle('active', activo);
            c.setAttribute('aria-pressed', String(activo));
        });
    }

    function mejorarTodo(raiz) {
        raiz.querySelectorAll('input[data-fmt], input[data-prefix], input[data-suffix], input[data-chips]').forEach(mejorarInput);
    }

    // ------------------------------------------
    // Validación inline
    // ------------------------------------------

    // Un campo está "oculto" si alguna sección entre él y su formulario está con display:none
    // (las secciones condicionales se alternan con style.display). La pestaña inactiva no cuenta.
    function estaOculto(el, form) {
        for (let n = el; n && n !== form; n = n.parentElement) {
            if (n.style && n.style.display === 'none') return true;
            if (n.hidden) return true;
        }
        return false;
    }

    // Un límite escrito como lo ve la persona: "$ 1", "US$ 0,01", "10%", "1 día", "365 días"
    // (el dinero con espacio irrompible, igual que en el resultado)
    function textoLimite(el, n) {
        if (el.dataset.fmt === 'money') return (el.dataset.prefix ? el.dataset.prefix + '\u00a0' : '') + formatearMonto(n);
        const suf = el.dataset.suffix || '';
        if (suf === '%') return formatearPorcentaje(n) + '%';
        if (suf === 'días') return formatearPorcentaje(n) + (n === 1 ? ' día' : ' días');
        return formatearPorcentaje(n);
    }

    function errorDeCampo(el) {
        const v = el.value.trim();
        if (!v) return el.required ? 'vacio' : null;
        if (el.type === 'text' && !el.dataset.fmt) return null;
        if (el.tagName === 'SELECT' || el.type === 'radio' || el.type === 'checkbox') return null;

        const n = leerNumero(el);
        if (!Number.isFinite(n)) return 'Ingresá solo números.';
        if (el.dataset.fmt === 'int' && !Number.isInteger(n)) return 'Ingresá un número entero, sin decimales.';
        const min = el.dataset.min ?? el.getAttribute('min');
        const max = el.dataset.max ?? el.getAttribute('max');
        if (min !== null && min !== undefined && n < Number(min)) {
            const m = Number(min);
            if (m === 0) return 'No puede ser negativo.';
            if (m < 1) return 'Tiene que ser mayor a 0.';
            return `El mínimo es ${textoLimite(el, m)}.`;
        }
        if (max !== null && max !== undefined && n > Number(max)) {
            return `El máximo es ${textoLimite(el, Number(max))}.`;
        }
        return null;
    }

    function validarCampo(el) {
        const form = el.form;
        const error = form && estaOculto(el, form) ? null : errorDeCampo(el);
        const mostrar = error && error !== 'vacio' && el.dataset.tocado ? error : null;

        // Las ayudas propias del campo (aria-describedby del HTML) se conservan
        if (el.dataset.ayudas === undefined) el.dataset.ayudas = el.getAttribute('aria-describedby') || '';
        const ayudas = el.dataset.ayudas;

        const grupo = el.closest('.form-group') || el.parentElement;
        let msg = grupo.querySelector(':scope > .field-error');
        if (mostrar) {
            if (!msg) {
                msg = document.createElement('div');
                msg.className = 'field-error';
                msg.id = (el.id || 'campo') + '-error';
                // Pegado al campo: antes de los chips y de las ayudas
                const ancla = el.closest('.input-affix') || el;
                if (ancla.parentElement === grupo) ancla.insertAdjacentElement('afterend', msg);
                else grupo.appendChild(msg);
            }
            msg.textContent = mostrar;
            el.setAttribute('aria-invalid', 'true');
            el.setAttribute('aria-describedby', (msg.id + ' ' + ayudas).trim());
        } else {
            if (msg) msg.remove();
            el.removeAttribute('aria-invalid');
            if (ayudas) el.setAttribute('aria-describedby', ayudas);
            else el.removeAttribute('aria-describedby');
        }
        return !error;
    }

    function formularioListo(form) {
        let listo = true;
        form.querySelectorAll('input, select').forEach(el => {
            if (el.type === 'button' || el.type === 'submit') return;
            if (!validarCampo(el)) listo = false;
        });
        return listo;
    }

    // ------------------------------------------
    // Cálculo en vivo
    // ------------------------------------------

    const pendientes = {};

    function programarRecalculo(formId, demora) {
        clearTimeout(pendientes[formId]);
        pendientes[formId] = setTimeout(() => recalcular(formId), demora);
    }

    function recalcular(formId) {
        const form = document.getElementById(formId);
        const resultados = document.getElementById(FORMULARIOS[formId]);
        if (!form || !resultados) return;

        form.dataset.mensaje = '';
        resultados.style.display = 'none';

        if (formularioListo(form)) {
            form.dispatchEvent(new Event('submit', { cancelable: true }));
        }

        const hayResultado = resultados.style.display !== 'none';
        if (hayResultado) actualizarDestacado(formId, resultados);
        resumenes[formId] = hayResultado && DESTACADOS[formId] ? DESTACADOS[formId]() : null;
        refrescarBarraResumen();

        const columna = resultados.closest('.calc-result-col') || resultados.parentElement;
        const vacio = columna.querySelector('.results-empty');
        // Solo el paso de vacío a resultado se anima; los recálculos, no. Con temporizador
        // y no animationend: el bloque puede volver a ocultarse antes de que termine.
        if (hayResultado && vacio && !vacio.hidden) {
            resultados.classList.add('results--entra');
            setTimeout(() => resultados.classList.remove('results--entra'), 220);
        }
        if (vacio) {
            vacio.hidden = hayResultado;
            const texto = vacio.querySelector('.results-empty-texto');
            // Solo se toca (y se anuncia) si el mensaje cambió
            const nuevo = form.dataset.mensaje || form.dataset.mensajeVacio || MENSAJE_VACIO;
            if (texto && texto.textContent !== nuevo) texto.textContent = nuevo;
        }
        const acciones = columna.querySelector('.results-actions');
        if (acciones) acciones.hidden = !hayResultado;
    }

    function actualizarDestacado(formId, resultados) {
        const generador = DESTACADOS[formId];
        if (!generador) return;
        let hero = resultados.querySelector(':scope > .result-hero');
        if (!hero) {
            hero = document.createElement('div');
            hero.className = 'result-hero';
            // Solo el número principal se anuncia en lectores de pantalla (no toda la tabla)
            hero.setAttribute('aria-live', 'polite');
            hero.setAttribute('aria-atomic', 'true');
            hero.innerHTML = '<span class="result-hero-label"></span><span class="result-hero-value"></span><span class="result-hero-detail"></span><span class="result-hero-contexto" hidden></span>';
            resultados.prepend(hero);
            // Compartir arriba a la derecha, al lado del hero pero FUERA de la región viva:
            // así no se relee «Compartir» en cada recálculo
            const acciones = resultados.parentElement.querySelector(':scope > .results-actions');
            if (acciones) hero.after(acciones);
        }
        const { etiqueta, valor, detalle, tono, contexto = '' } = generador();
        // Verde solo cuando el número principal es una ganancia
        hero.classList.toggle('result-hero--up', tono === 'up' && !/^-|^−/.test(valor));
        hero.querySelector('.result-hero-label').textContent = etiqueta;
        // El signo de moneda va más chico y apagado: el número es lo que se lee.
        // El espacio queda dentro del signo, así el texto (y lo que lee un lector de pantalla) no cambia.
        const valorEl = hero.querySelector('.result-hero-value');
        const partes = /^([-\u2212]?)(US\$|\$)(\s?)(.*)$/.exec(valor);
        if (partes) {
            const moneda = document.createElement('span');
            moneda.className = 'result-hero-moneda';
            moneda.textContent = partes[2] + partes[3];
            valorEl.replaceChildren(partes[1], moneda, partes[4]);
        } else {
            valorEl.textContent = valor;
        }
        hero.querySelector('.result-hero-detail').textContent = detalle;
        const ctx = hero.querySelector('.result-hero-contexto');
        if (ctx.textContent !== contexto) ctx.textContent = contexto;
        ctx.hidden = !contexto;
    }

    // Cuando llega el IPC (index.html dispara pf:ipc), se suma la comparación
    // al resultado que ya está en pantalla
    document.addEventListener('pf:ipc', () => {
        ['calculatorForm', 'tnaForm'].forEach(id => {
            const r = document.getElementById(FORMULARIOS[id]);
            if (r && r.style.display !== 'none') actualizarDestacado(id, r);
        });
    });

    // ------------------------------------------
    // Barra de resultado fija (solo celular)
    // ------------------------------------------
    // En el celular el resultado queda debajo del formulario: mientras la persona
    // completa los campos, una barra abajo muestra el número principal y lleva al detalle.

    const resumenes = {};
    const resultadoVisible = {};
    let barraResumen = null;
    const observador = 'IntersectionObserver' in window
        ? new IntersectionObserver(entradas => {
            entradas.forEach(e => { resultadoVisible[e.target.dataset.formId] = e.isIntersecting; });
            refrescarBarraResumen();
        })
        : null;

    function crearBarraResumen() {
        barraResumen = document.createElement('button');
        barraResumen.type = 'button';
        barraResumen.className = 'resumen-movil';
        barraResumen.hidden = true;
        barraResumen.innerHTML = '<span class="resumen-movil-texto"><span class="resumen-movil-label"></span><span class="resumen-movil-valor"></span></span><span class="resumen-movil-ir">Ver detalle ↓</span>';
        barraResumen.addEventListener('click', () => irAlResultado(barraResumen.dataset.formId));
        document.body.appendChild(barraResumen);
    }

    // Lleva al resultado y le pasa el foco (la barra se oculta al llegar y el foco no
    // puede quedar en ella). Respeta "reducir movimiento": el scroll de JS no lo anula el CSS.
    function irAlResultado(formId) {
        const columna = document.querySelector(`.calc-result-col[data-form-id="${formId}"]`);
        if (!columna) return;
        const sinMovimiento = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        columna.scrollIntoView({ behavior: sinMovimiento ? 'auto' : 'smooth', block: 'start' });
        const hero = columna.querySelector('.result-hero');
        const destino = hero && hero.offsetParent ? hero : columna;
        if (!destino.hasAttribute('tabindex')) destino.setAttribute('tabindex', '-1');
        destino.focus({ preventScroll: true });
    }

    function hayResultado(formId) {
        const r = document.getElementById(FORMULARIOS[formId]);
        return Boolean(r && r.style.display !== 'none');
    }

    // ------------------------------------------
    // Tecla Enter del teclado del celular: "Siguiente" y, en el último campo, "Listo"
    // ------------------------------------------
    // Los <select> se saltean: darles foco no abre el selector nativo. Los de solo
    // lectura también (la tasa que pone el banco).
    function camposDeTexto(form) {
        return Array.from(form.querySelectorAll('input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"])'))
            .filter(c => !c.disabled && !c.readOnly && !estaOculto(c, form));
    }

    function campoDeCalculadora(el) {
        return el && el.matches && el.matches('input') && el.form && (el.form.id in FORMULARIOS);
    }

    function prepararTeclaEnter() {
        // La pista de la tecla se pone siempre (la usan los teclados virtuales)
        document.addEventListener('focusin', e => {
            const el = e.target;
            if (!campoDeCalculadora(el)) return;
            const campos = camposDeTexto(el.form);
            if (!campos.includes(el)) return;
            el.enterKeyHint = campos.indexOf(el) < campos.length - 1 ? 'next' : 'done';
        });
        // El comportamiento, solo con pantalla táctil: en escritorio Enter no hace nada
        // (así no saltea los select ni saca el foco del formulario)
        const tactil = window.matchMedia ? window.matchMedia('(pointer: coarse)') : null;
        document.addEventListener('keydown', e => {
            if (e.key !== 'Enter' || e.isComposing || !tactil || !tactil.matches) return;
            const el = e.target;
            if (!campoDeCalculadora(el)) return;
            const campos = camposDeTexto(el.form);
            const i = campos.indexOf(el);
            if (i < 0) return;
            e.preventDefault();
            if (i < campos.length - 1) {
                campos[i + 1].focus();
                return;
            }
            // "Listo": se calcula ya (sin esperar la demora del cálculo en vivo) y se decide
            const formId = el.form.id;
            clearTimeout(pendientes[formId]);
            recalcular(formId);
            // Sin resultado el foco se queda en el campo (no cae en <body>)
            if (hayResultado(formId)) irAlResultado(formId);
        });
    }

    function refrescarBarraResumen() {
        if (!barraResumen || !observador) return;
        const activa = document.querySelector('.tab-content.active');
        const form = activa && Object.keys(resumenes).map(id => document.getElementById(id))
            .find(f => f && activa.contains(f));
        const resumen = form && resumenes[form.id];
        const mostrar = Boolean(resumen && resumen.valor && resultadoVisible[form.id] === false);
        barraResumen.hidden = !mostrar;
        document.body.classList.toggle('con-resumen-movil', mostrar);
        // El aire al pie y el scroll-padding no dependen de que la barra esté a la vista: si aparecen
        // recién con ella, el navegador ya llevó el foco al borde inferior y la barra lo tapa
        document.body.classList.toggle('hay-resumen-movil', Boolean(resumen && resumen.valor));
        if (!mostrar) return;
        barraResumen.dataset.formId = form.id;
        barraResumen.querySelector('.resumen-movil-label').textContent = resumen.etiqueta;
        barraResumen.querySelector('.resumen-movil-valor').textContent = resumen.valor;
        barraResumen.classList.toggle('resumen-movil--up', resumen.tono === 'up' && !/^-|^−/.test(resumen.valor));
        barraResumen.setAttribute('aria-label', `${resumen.etiqueta} ${resumen.valor}. Ver detalle del resultado`);
    }

    // ------------------------------------------
    // Layout: formulario + resultado
    // ------------------------------------------

    const MENSAJE_VACIO = 'Completá los datos y el resultado aparece acá al instante.';

    function armarLayout(formId) {
        const form = document.getElementById(formId);
        const resultados = document.getElementById(FORMULARIOS[formId]);
        if (!form || !resultados) return;

        const columna = document.createElement('section');
        columna.className = 'calc-result-col';
        columna.setAttribute('aria-label', 'Resultado');
        columna.dataset.formId = formId;
        if (observador && DESTACADOS[formId]) observador.observe(columna);

        const vacio = document.createElement('div');
        vacio.className = 'results-empty';
        vacio.setAttribute('aria-live', 'polite');
        // Título + ayuda + silueta de las filas que van a aparecer
        vacio.innerHTML = '<p class="results-empty-titulo">Resultado</p><p class="results-empty-texto"></p>'
            + '<div class="results-empty-filas" aria-hidden="true"><span></span><span></span><span></span></div>';
        vacio.querySelector('.results-empty-texto').textContent = MENSAJE_VACIO;

        const acciones = document.createElement('div');
        acciones.className = 'results-actions';
        acciones.hidden = true;
        if (window.pfCompartir && window.pfCompartir.soporta(formId)) {
            // Menú Compartir (imagen, link y texto) de compartir.js
            const compartir = document.createElement('button');
            compartir.type = 'button';
            compartir.className = 'btn-refresh btn-compartir';
            compartir.setAttribute('aria-haspopup', 'menu');
            compartir.setAttribute('aria-expanded', 'false');
            compartir.textContent = 'Compartir';
            compartir.addEventListener('click', () => window.pfCompartir.abrir(formId, compartir));
            acciones.appendChild(compartir);
        } else if (formId !== 'comparadorForm') {
            const compartir = document.createElement('button');
            compartir.type = 'button';
            compartir.className = 'btn-refresh';
            compartir.textContent = 'Copiar link';
            compartir.addEventListener('click', () => copiarLink(formId, compartir));
            acciones.appendChild(compartir);
        }

        if (LADO_A_LADO.includes(formId)) {
            const layout = document.createElement('div');
            layout.className = 'calc-layout';
            form.parentNode.insertBefore(layout, form);
            layout.appendChild(form);
            layout.appendChild(columna);
        } else {
            resultados.parentNode.insertBefore(columna, resultados);
        }
        columna.appendChild(vacio);
        columna.appendChild(resultados);
        if (acciones.childElementCount) columna.appendChild(acciones);
        if (!DESTACADOS[formId]) resultados.setAttribute('aria-live', 'polite');
    }

    // ------------------------------------------
    // Persistencia (localStorage) y links compartibles (#tab?campo=valor)
    // ------------------------------------------

    function leerGuardado() {
        try {
            return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
        } catch (e) {
            return {};
        }
    }

    function escribirGuardado(datos) {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(datos));
        } catch (e) {
            // Modo privado o almacenamiento bloqueado: se sigue funcionando sin recordar valores
        }
    }

    function camposPersistibles() {
        const campos = [];
        Object.keys(FORMULARIOS).forEach(formId => {
            const form = document.getElementById(formId);
            if (!form) return;
            form.querySelectorAll('input[id], select[id]').forEach(el => {
                if (!el.closest('#filasComparador')) campos.push(el);
            });
        });
        CAMPOS_SUELTOS.forEach(id => {
            const el = document.getElementById(id);
            if (el) campos.push(el);
        });
        return campos;
    }

    function leerFilasComparador() {
        return Array.from(document.querySelectorAll('#filasComparador .fila-opcion')).map(fila => {
            const id = fila.id.replace('filaComparador', '');
            const valores = {};
            fila.querySelectorAll('input[id], select[id]').forEach(el => {
                // La TNA que puso el sitio con el dato real (sin tocar) no se guarda: en la próxima
                // visita se vuelve a poner la del día, con su procedencia
                if (el.dataset.tasaReal !== undefined && !el.dataset.manual) return;
                valores[el.id.slice(0, -id.length)] = el.value;
            });
            return valores;
        });
    }

    // Un link compartido (#pestaña?capital=…) deja sus parámetros en la URL. Al primer cambio
    // que hace la persona se quitan, para que recargar no vuelva a los valores del link.
    // Solo con eventos reales: los cambios que dispara el propio sitio al restaurar no cuentan
    // (Riesgo país lee su rango del link recién cuando llega el JSON).
    let parametrosLimpios = false;
    function limpiarParametrosUrl() {
        if (parametrosLimpios) return;
        parametrosLimpios = true;
        const hash = window.location.hash;
        const i = hash.indexOf('?');
        if (i < 0 || !history.replaceState) return;
        history.replaceState(history.state, '', window.location.pathname + window.location.search + hash.slice(0, i));
    }

    let guardadoPendiente = null;
    function programarGuardado(e) {
        if (e && e.isTrusted) limpiarParametrosUrl();
        clearTimeout(guardadoPendiente);
        guardadoPendiente = setTimeout(() => {
            const datos = { campos: {} };
            camposPersistibles().forEach(el => {
                if (el.value !== '') datos.campos[el.id] = el.value;
            });
            if (document.querySelector('#filasComparador .fila-opcion')) {
                datos.comparador = leerFilasComparador();
            } else {
                const anterior = leerGuardado();
                if (anterior.comparador) datos.comparador = anterior.comparador;
            }
            escribirGuardado(datos);
        }, 300);
    }

    // Selects que se llenan después (bancos, meses del IPC): el valor guardado
    // se aplica cuando aparecen las opciones.
    const seleccionPendiente = {};

    function aplicarValor(el, valor) {
        if (el.tagName === 'SELECT') {
            const existe = Array.from(el.options).some(o => o.value === valor);
            if (!existe) {
                seleccionPendiente[el.id] = valor;
                return;
            }
            if (el.value === valor) return;
            el.value = valor;
            el.dispatchEvent(new Event('change', { bubbles: true }));
        } else {
            asignarValor(el, valor);
            if (el.id === 'tasaCaucion') el.dataset.manual = '1';
            marcarChipActivo(el);
        }
    }

    // Primero los selects (sus onchange muestran u ocultan secciones y algunos limpian
    // inputs), después los inputs.
    function aplicarValores(valores) {
        const ids = Object.keys(valores);
        const elementos = ids.map(id => document.getElementById(id)).filter(Boolean);
        elementos.filter(el => el.tagName === 'SELECT').forEach(el => aplicarValor(el, valores[el.id]));
        elementos.filter(el => el.tagName !== 'SELECT').forEach(el => aplicarValor(el, valores[el.id]));
    }

    function observarSelectsPendientes() {
        const observador = new MutationObserver(registros => {
            registros.forEach(r => {
                const el = r.target;
                if (el.tagName !== 'SELECT' || !(el.id in seleccionPendiente)) return;
                const valor = seleccionPendiente[el.id];
                if (Array.from(el.options).some(o => o.value === valor)) {
                    delete seleccionPendiente[el.id];
                    // Se aplica después de que el código que llenó el select termine su propio flujo
                    setTimeout(() => {
                        el.value = valor;
                        el.dispatchEvent(new Event('change', { bubbles: true }));
                    }, 0);
                }
            });
        });
        observador.observe(document.body, { childList: true, subtree: true });
    }

    function leerParametrosUrl() {
        const hash = window.location.hash.substring(1);
        const i = hash.indexOf('?');
        if (i < 0) return null;
        return { tab: hash.slice(0, i), params: new URLSearchParams(hash.slice(i + 1)) };
    }

    // Link que reproduce el cálculo actual. Con sinMontos se omiten los campos de dinero
    // (quien lo abre ve las tasas y plazos, y completa su propio capital).
    function construirLink(formId, { sinMontos = false } = {}) {
        const form = document.getElementById(formId);
        const tab = form.closest('.tab-content').id;
        const params = new URLSearchParams();
        form.querySelectorAll('input[id], select[id]').forEach(el => {
            if (estaOculto(el, form) || el.value === '' || el.disabled || el.readOnly) return;
            if (sinMontos && el.dataset.fmt === 'money') return;
            params.set(el.id, el.dataset.fmt ? String(leerNumero(el)) : el.value);
        });
        return `${location.origin}${location.pathname}#${tab}?${params.toString()}`;
    }

    function copiarLink(formId, boton) {
        const url = construirLink(formId);

        const listo = () => {
            const original = boton.textContent;
            boton.textContent = 'Link copiado';
            setTimeout(() => { boton.textContent = original; }, 2000);
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(url).then(listo, () => window.prompt('Copiá este link:', url));
        } else {
            window.prompt('Copiá este link:', url);
        }
    }

    function restaurarComparador() {
        const guardado = leerGuardado().comparador;
        if (!Array.isArray(guardado) || guardado.length === 0) return false;

        guardado.forEach(fila => {
            agregarFilaComparador(fila.tipoInstrumentoComp || 'caucion', {
                tasaGuardada: Object.prototype.hasOwnProperty.call(fila, 'tnaComp')
            });
            // filaComparadorContador es un "let" global de index.html (no cuelga de window)
            const id = filaComparadorContador;
            const sufijo = base => document.getElementById(base + id);
            ['capitalizacionComp', 'tipoComisionComp'].forEach(base => {
                const el = sufijo(base);
                if (el && fila[base] !== undefined && el.value !== fila[base]) {
                    el.value = fila[base];
                    el.dispatchEvent(new Event('change', { bubbles: true }));
                }
            });
            Object.keys(fila).forEach(base => {
                const el = sufijo(base);
                if (el && el.tagName !== 'SELECT') asignarValor(el, fila[base]);
            });
        });
        return true;
    }

    // ------------------------------------------
    // Inicio
    // ------------------------------------------

    function iniciar() {
        mejorarTodo(document);
        prepararTeclaEnter();

        // Inputs agregados después (filas del comparador). Cualquier fila que entra o
        // sale (incluida la carga inicial al abrir la pestaña) dispara un recálculo.
        new MutationObserver(registros => {
            registros.forEach(r => r.addedNodes.forEach(n => {
                if (n.nodeType === 1) {
                    mejorarTodo(n);
                    asociarLabels(n);
                }
            }));
            programarRecalculo('comparadorForm', 0);
        }).observe(document.getElementById('filasComparador'), { childList: true, subtree: true });

        Object.keys(FORMULARIOS).forEach(armarLayout);
        observarSelectsPendientes();

        // Valores de la visita anterior, y encima los del link compartido
        const guardado = leerGuardado();
        if (guardado.campos) aplicarValores(guardado.campos);
        const compartido = leerParametrosUrl();
        if (compartido) {
            const valores = {};
            compartido.params.forEach((v, k) => { valores[k] = v; });
            aplicarValores(valores);
        }

        Object.keys(FORMULARIOS).forEach(formId => {
            const form = document.getElementById(formId);
            if (!form) return;
            form.addEventListener('input', e => {
                programarRecalculo(formId, 200);
                programarGuardado(e);
            });
            form.addEventListener('change', e => {
                programarRecalculo(formId, 0);
                programarGuardado(e);
            });
            if (formId === 'comparadorForm') {
                form.addEventListener('click', e => {
                    if (e.target.closest('.btn-agregar-fila, .btn-quitar-fila')) {
                        programarRecalculo(formId, 0);
                        programarGuardado(e);
                    }
                });
            }
        });
        CAMPOS_SUELTOS.forEach(id => {
            const el = document.getElementById(id);
            if (el) {
                el.addEventListener('input', programarGuardado);
                el.addEventListener('change', programarGuardado);
            }
        });

        // El hash (#plazo-fijo) coincide con el id de la pestaña y el navegador salta
        // hasta ahí al cargar. En mobile eso escondía los indicadores y la navegación:
        // si la persona todavía no tocó nada, volvemos arriba.
        let interactuo = false;
        ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach(tipo =>
            window.addEventListener(tipo, () => { interactuo = true; }, { once: true, passive: true }));
        window.addEventListener('load', () => {
            if (!interactuo && window.scrollY > 0) window.scrollTo(0, 0);
        });

        // Primer cálculo, después de que index.html termine su propio arranque
        document.addEventListener('DOMContentLoaded', () => {
            Object.keys(FORMULARIOS).forEach(formId => recalcular(formId));
        });
    }

    window.leerNumero = leerNumero;
    // ------------------------------------------
    // Tema claro / oscuro
    // ------------------------------------------

    const TEMA_KEY = 'pfcalc:tema';
    const TEMAS = ['auto', 'dark', 'light'];

    function temaGuardado() {
        try {
            const v = localStorage.getItem(TEMA_KEY);
            return TEMAS.includes(v) ? v : 'auto';
        } catch (e) {
            return 'auto';
        }
    }

    // Color de una serie de gráfico (--serie-1 … --serie-8), según el tema actual
    window.colorSerie = n => getComputedStyle(document.documentElement).getPropertyValue(`--serie-${n}`).trim() || '#257de0';
    window.colorTema = nombre => getComputedStyle(document.documentElement).getPropertyValue(nombre).trim();

    // Chart.js no lee CSS: le pasamos los colores del tema y redibujamos los gráficos
    function actualizarColoresGraficos() {
        if (typeof Chart === 'undefined') {
            document.documentElement.classList.add('sin-graficos'); // styles.css avisa dentro de cada recuadro
            return;
        }
        const css = getComputedStyle(document.documentElement);
        Chart.defaults.color = css.getPropertyValue('--text-muted').trim();
        Chart.defaults.borderColor = css.getPropertyValue('--border-light').trim();
        configurarGraficos(css);
        /* global chartIPCInstance, chartRiesgoPaisInstance, chartDolarIPCInstance, chartCaucionesInstance, chartCaucionesRealInstance, renderGraficoIPC, renderGraficoRiesgoPais, renderGraficoDolarIPC, chRenderGrafico, chRenderReal */
        if (typeof chartIPCInstance !== 'undefined' && chartIPCInstance) renderGraficoIPC();
        if (typeof chartRiesgoPaisInstance !== 'undefined' && chartRiesgoPaisInstance) renderGraficoRiesgoPais();
        if (typeof chartDolarIPCInstance !== 'undefined' && chartDolarIPCInstance) renderGraficoDolarIPC();
        if (typeof chartCaucionesInstance !== 'undefined' && chartCaucionesInstance && typeof chRenderGrafico === 'function') chRenderGrafico();
        if (typeof chartCaucionesRealInstance !== 'undefined' && chartCaucionesRealInstance && typeof chRenderReal === 'function') chRenderReal();
    }

    // Mismos criterios en todos los gráficos: números en formato argentino, tipografía del
    // sitio, leyenda que distingue línea de barra y tooltip con los colores del tema.
    let leyendaOriginal = null;
    function configurarGraficos(css) {
        const d = Chart.defaults;
        const token = nombre => css.getPropertyValue(nombre).trim();
        d.locale = 'es-AR';
        d.font.family = token('--font-sans') || d.font.family;
        d.font.size = 12;
        if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) d.animation = false;
        else d.animation.duration = 250;

        const leyenda = d.plugins.legend;
        leyenda.align = 'start';
        leyenda.labels.usePointStyle = true;
        leyenda.labels.boxWidth = 10;
        leyenda.labels.boxHeight = 10;
        leyenda.labels.pointStyleWidth = 20;
        leyenda.labels.padding = 14;
        leyenda.labels.color = token('--text-body');
        if (!leyendaOriginal) leyendaOriginal = leyenda.labels.generateLabels;
        leyenda.labels.generateLabels = chart => leyendaOriginal(chart).map(item => {
            const ds = chart.data.datasets[item.datasetIndex] || {};
            const esLinea = (ds.type || chart.config.type) === 'line';
            if (esLinea) {
                item.pointStyle = 'line';
                item.strokeStyle = ds.borderColor;
                item.lineWidth = Math.max(2, Math.min(Number(ds.borderWidth) || 2, 4));
                // Una referencia punteada (la inflación) se ve punteada también en la leyenda
                item.lineDash = Array.isArray(ds.borderDash) ? ds.borderDash : [];
            } else {
                item.pointStyle = 'rectRounded';
                item.lineWidth = 0;
            }
            return item;
        });

        const tip = d.plugins.tooltip;
        tip.backgroundColor = token('--tooltip-bg');
        tip.titleColor = token('--tooltip-text');
        tip.bodyColor = token('--tooltip-text');
        tip.borderColor = token('--tooltip-border');
        tip.borderWidth = 1;
        tip.padding = 10;
        tip.cornerRadius = 8;
        tip.boxPadding = 4;
        tip.usePointStyle = true;
        tip.titleFont = { weight: '600', size: 12 };
        tip.bodyFont = { size: 12 };

        // Misma gramática en todos los gráficos: grilla solo horizontal (cada eje X
        // la apaga), la línea del 0 marcada cuando el eje tiene negativos, barras a color pleno
        // sin borde, líneas rectas entre datos (sin suavizado que invente picos) y sin puntos
        // salvo al pasar el mouse. Ojo: grid.color queda como función; no leerla como color.
        const grilla = token('--chart-grid');
        const cero = token('--text-muted');
        d.scale.grid.color = ctx => (ctx.tick && ctx.tick.value === 0 && ctx.scale && ctx.scale.min < 0 ? cero : grilla);
        d.elements.line.borderWidth = 2;
        d.elements.line.tension = 0;
        d.elements.point.radius = 0;
        d.elements.point.hoverRadius = 4;
        d.elements.point.hoverBorderWidth = 2;
        d.elements.point.hoverBorderColor = token('--surface-raised'); // anillo del color de la tarjeta
        d.elements.bar.borderRadius = 3;
        d.elements.bar.borderWidth = 0;
        if (d.datasets && d.datasets.bar) d.datasets.bar.maxBarThickness = 48;
        d.scale.border = Object.assign(d.scale.border || {}, { display: false });
        d.scale.ticks.color = token('--text-muted');
        d.scale.title.color = token('--text-muted');
        d.scale.title.font = { size: 12, weight: '500' };
    }

    // Eje X: nunca más etiquetas de las que entran sin encimarse (fechas en el celular)
    const ticksQueEntran = {
        id: 'ticksQueEntran',
        beforeUpdate(chart) {
            const x = chart.options.scales && chart.options.scales.x;
            if (!x || !x.ticks || !chart.width) return;
            if (chart.$maxTicksPedido === undefined) chart.$maxTicksPedido = x.ticks.maxTicksLimit || 11;
            // Con fechas cortas ("21 sep 2026") se estima con el largo de la etiqueta corta
            const largo = x.ticks.callback === window.tickFechaCorta ? 11 : (chart.data.labels || []).reduce((m, l) => Math.max(m, String(l).length), 0);
            const entran = Math.floor((chart.width - 60) / (largo * 6 + 12));
            x.ticks.maxTicksLimit = Math.max(2, Math.min(chart.$maxTicksPedido, entran));
        }
    };
    if (typeof Chart !== 'undefined') Chart.register(ticksQueEntran);

    // Eje X de las series diarias: "21/09/2026" -> "21 sep", con el año en la primera
    // marca y cuando cambia. La etiqueta del dato no cambia: tooltip y tabla siguen con la fecha
    // completa. Es function (no flecha) porque usa this = la escala.
    const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
    window.tickFechaCorta = function (valor, i, ticks) {
        const etiqueta = String(this.getLabelForValue(valor));
        const m = etiqueta.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
        if (!m) return etiqueta;
        const anioDe = t => String(this.getLabelForValue(t.value)).slice(-4);
        const cambiaAnio = i === 0 || anioDe(ticks[i - 1]) !== m[3];
        return `${Number(m[1])} ${MESES_CORTOS[Number(m[2]) - 1]}${cambiaAnio ? ` ${m[3]}` : ''}`;
    };

    // PNG de un gráfico con fondo: el lienzo de Chart.js es transparente y, en oscuro,
    // el texto claro queda ilegible al abrir el archivo sobre blanco. Se copia a un lienzo con
    // el fondo del tema. A propósito no es un plugin global: pintaría también la tarjeta de Compartir.
    window.exportarGraficoPNG = function (chart, nombre) {
        if (!chart || !chart.canvas) return;
        const lienzo = document.createElement('canvas');
        lienzo.width = chart.canvas.width;
        lienzo.height = chart.canvas.height;
        const ctx = lienzo.getContext('2d');
        ctx.fillStyle = window.colorTema('--surface') || '#ffffff';
        ctx.fillRect(0, 0, lienzo.width, lienzo.height);
        ctx.drawImage(chart.canvas, 0, 0);
        const a = document.createElement('a');
        a.href = lienzo.toDataURL('image/png');
        a.download = nombre;
        a.click();
    };

    // Un gráfico creado con su pestaña oculta queda sin dibujar: al mostrarla se redibuja
    function redibujarGraficosVisibles() {
        if (typeof Chart === 'undefined') return;
        document.querySelectorAll('.tab-content.active canvas').forEach(canvas => {
            const grafico = Chart.getChart(canvas);
            if (!grafico) return;
            grafico.resize();
            grafico.update('none');
        });
    }

    // La pestaña activa tiene que quedar a la vista: en el celular dentro de la tira horizontal,
    // en escritorio dentro del sidebar fijo (que puede tener scroll propio en pantallas bajas)
    function mostrarPestanaActiva(suave) {
        const nav = document.querySelector('.tabs');
        const activa = nav && nav.querySelector('.tab-btn.active');
        if (!activa) return;
        const sidebar = document.querySelector('.sidebar');
        if (sidebar && sidebar.scrollHeight > sidebar.clientHeight + 1) {
            const a = activa.getBoundingClientRect();
            const s = sidebar.getBoundingClientRect();
            if (a.top < s.top || a.bottom > s.bottom) {
                sidebar.scrollTop += a.top - s.top - (s.height - a.height) / 2;
            }
        }
        if (nav.scrollWidth <= nav.clientWidth) return;
        const caja = activa.getBoundingClientRect();
        const cajaNav = nav.getBoundingClientRect();
        const destino = nav.scrollLeft + caja.left - cajaNav.left - (nav.clientWidth - caja.width) / 2;
        const sinMovimiento = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        nav.scrollTo({ left: Math.max(0, destino), behavior: suave && !sinMovimiento ? 'smooth' : 'auto' });
    }

    function aplicarTema(tema) {
        const raiz = document.documentElement;
        const oscuroSistema = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
        // Sin transiciones durante el cambio: todo cambia de color en el mismo frame
        raiz.classList.add('sin-transiciones');
        // "Auto" se resuelve según el sistema: data-theme siempre queda en "light" o "dark"
        raiz.dataset.theme = tema === 'auto' ? (oscuroSistema ? 'dark' : 'light') : tema;

        document.querySelectorAll('.theme-switch [data-tema]').forEach(boton => {
            boton.setAttribute('aria-pressed', String(boton.dataset.tema === tema));
        });
        const meta = document.querySelector('meta[name="theme-color"]');
        if (meta) meta.content = raiz.dataset.theme === 'dark' ? '#0f141c' : '#141a26';
        actualizarColoresGraficos();

        // Un frame con el estilo ya aplicado y se reactivan las transiciones
        void raiz.offsetHeight;
        requestAnimationFrame(() => raiz.classList.remove('sin-transiciones'));
    }

    function iniciarTema() {
        aplicarTema(temaGuardado());
        document.querySelectorAll('.theme-switch [data-tema]').forEach(boton => {
            boton.addEventListener('click', () => {
                const elegido = boton.dataset.tema;
                try { localStorage.setItem(TEMA_KEY, elegido); } catch (e) { /* sin persistencia */ }
                aplicarTema(elegido);
            });
        });
        if (window.matchMedia) {
            window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
                if (temaGuardado() === 'auto') aplicarTema('auto');
            });
        }
    }

    // ------------------------------------------
    // Accesibilidad de la navegación
    // ------------------------------------------

    function sincronizarNavegacion() {
        document.querySelectorAll('.tab-btn').forEach(boton => {
            if (boton.classList.contains('active')) {
                boton.setAttribute('aria-current', 'page');
                // El título del documento nombra la sección (historial, marcadores, lector de pantalla)
                const nombre = boton.querySelector('.tab-label');
                if (nombre) document.title = `${nombre.textContent} · FinanceAR`;
            } else boton.removeAttribute('aria-current');
        });
    }

    // Al elegir una sección, el foco pasa a su título: el lector anuncia dónde estás
    // y el siguiente Tab entra al formulario
    function enfocarTituloActivo() {
        const titulo = document.querySelector('.tab-content.active > h1');
        if (titulo) titulo.focus({ preventScroll: true });
    }

    // Celular: "Secciones" despliega el menú completo, agrupado, en lugar de la tira horizontal
    function cerrarSecciones() {
        const boton = document.querySelector('.secciones-toggle');
        const nav = document.getElementById('menuSecciones');
        if (!boton || !nav || boton.getAttribute('aria-expanded') !== 'true') return;
        boton.setAttribute('aria-expanded', 'false');
        nav.classList.remove('tabs--abierto');
    }

    function iniciarSecciones() {
        const boton = document.querySelector('.secciones-toggle');
        const nav = document.getElementById('menuSecciones');
        if (!boton || !nav) return;
        boton.addEventListener('click', () => {
            const abrir = boton.getAttribute('aria-expanded') !== 'true';
            if (!abrir) { cerrarSecciones(); mostrarPestanaActiva(false); return; }
            boton.setAttribute('aria-expanded', 'true');
            nav.classList.add('tabs--abierto');
        });
        // Esc cierra el menú; si el foco estaba adentro, vuelve al botón
        document.addEventListener('keydown', e => {
            if (e.key !== 'Escape' || boton.getAttribute('aria-expanded') !== 'true') return;
            const adentro = nav.contains(document.activeElement);
            cerrarSecciones();
            mostrarPestanaActiva(false);
            if (adentro) boton.focus();
        });
    }

    function iniciarNavegacion() {
        // switchTab es global en index.html; lo envolvemos para mantener aria-current al día
        /* global switchTab */
        const original = switchTab;
        window.switchTab = function (tabName, opciones) {
            original(tabName, opciones);
            sincronizarNavegacion();
            refrescarBarraResumen();
            cerrarSecciones();
            mostrarPestanaActiva(true);
            requestAnimationFrame(redibujarGraficosVisibles);
        };
        sincronizarNavegacion();

        // Skip link: enfocar el contenido sin cambiar el hash (el hash identifica la pestaña
        // y es lo que se comparte; #contenido lo pisaría)
        const salto = document.querySelector('.skip-link');
        const contenido = document.getElementById('contenido');
        if (salto && contenido) {
            salto.addEventListener('click', e => {
                e.preventDefault();
                contenido.focus({ preventScroll: true });
                contenido.scrollIntoView({ block: 'start' });
            });
        }

        mostrarPestanaActiva(false);
        window.addEventListener('load', () => mostrarPestanaActiva(false));
        window.addEventListener('resize', () => mostrarPestanaActiva(false));
        iniciarSecciones();

        const nav = document.querySelector('.tabs');

        // En el primer pintado la pestaña no se anima; desde el primer cambio, sí.
        // Con captura, para que la clase esté puesta antes de que el onclick llame a switchTab.
        const marcarListas = () => document.documentElement.classList.add('tabs-listas');
        nav.addEventListener('click', marcarListas, { capture: true });
        window.addEventListener('hashchange', marcarListas);

        // Elegir una sección en el menú lleva el foco a su h1 (el onclick ya la activó)
        nav.addEventListener('click', e => {
            if (e.target.closest('.tab-btn')) enfocarTituloActivo();
        });

        // Atrás / Adelante: la sección enfocada se oculta y el foco cae en <body>; pasa al h1 nuevo.
        // (La carga inicial no dispara hashchange: ahí el foco no se mueve.)
        window.addEventListener('hashchange', () => {
            // Chromium todavía informa como activo al elemento de la sección recién ocultada
            // (recién lo pasa a <body> en el próximo cuadro): se mira también eso
            const a = document.activeElement;
            const enOculta = a && a.closest('.tab-content') && !a.closest('.tab-content.active');
            if (!a || a === document.body || enOculta) enfocarTituloActivo();
        });

        // Tiras horizontales del celular: Chromium no desplaza un elemento enfocado si ya asoma 32 px
        document.querySelectorAll('.stats-strip, .tabs').forEach(tira => {
            tira.addEventListener('focusin', e => {
                if (e.target.matches(':focus-visible')) e.target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            });
        });

        // Los indicadores del sidebar llevan a su pestaña sin que el navegador salte al ancla;
        // Ctrl/Cmd/Shift + clic siguen abriendo el enlace como siempre
        document.querySelectorAll('.sidebar-stat-card[data-ir]').forEach(enlace => {
            enlace.addEventListener('click', e => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                e.preventDefault();
                document.documentElement.classList.add('tabs-listas');
                window.switchTab(enlace.dataset.ir);
                enfocarTituloActivo();
                window.scrollTo(0, 0);
            });
        });

        // Flechas, Inicio y Fin para moverse entre las secciones
        nav.addEventListener('keydown', e => {
            const botones = Array.from(nav.querySelectorAll('.tab-btn'));
            const i = botones.indexOf(document.activeElement);
            if (i < 0) return;
            let destino = null;
            if (e.key === 'ArrowDown' || e.key === 'ArrowRight') destino = botones[(i + 1) % botones.length];
            else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') destino = botones[(i - 1 + botones.length) % botones.length];
            else if (e.key === 'Home') destino = botones[0];
            else if (e.key === 'End') destino = botones[botones.length - 1];
            if (!destino) return;
            e.preventDefault();
            destino.focus();
            destino.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        });
    }

    // Labels sin "for" (filas del comparador): se asocian al control de su grupo
    function asociarLabels(raiz) {
        raiz.querySelectorAll('.form-group > label:not([for])').forEach(label => {
            const control = label.parentElement.querySelector('input[id], select[id]');
            if (control) label.htmlFor = control.id;
        });
    }

    // Filtros rápidos: el que tiene .active se anuncia como presionado (un solo mecanismo
    // para todas las pestañas; cada una sigue moviendo solo .active)
    function sincronizarFiltros(grupo) {
        grupo.querySelectorAll('.btn-quick-filter').forEach(b =>
            b.setAttribute('aria-pressed', String(b.classList.contains('active'))));
    }
    document.querySelectorAll('.quick-filters').forEach(grupo => {
        sincronizarFiltros(grupo);
        new MutationObserver(() => sincronizarFiltros(grupo))
            .observe(grupo, { subtree: true, attributes: true, attributeFilter: ['class'] });
    });

    // Tablas: el contenedor entra en el orden de Tab solo cuando de verdad desplaza
    // (axe: scrollable-region-focusable); con overflow: clip (celular) no desplaza nunca.
    // .desplaza-x fija la primera columna. Vigila solo .tabla-wrap: la tira de
    // indicadores no lleva tabindex. Observa también la tabla: cambia con filtros, plazos y casas,
    // y al mostrarse una pestaña oculta.
    function vigilarTablasDesplazables() {
        if (typeof ResizeObserver === 'undefined') return;
        const actualizar = wrap => {
            const estilo = getComputedStyle(wrap);
            const desplazable = v => v === 'auto' || v === 'scroll';
            const x = desplazable(estilo.overflowX) && wrap.scrollWidth > wrap.clientWidth + 1;
            const y = desplazable(estilo.overflowY) && wrap.scrollHeight > wrap.clientHeight + 1;
            wrap.classList.toggle('desplaza-x', x);
            if (x || y) wrap.tabIndex = 0;
            else wrap.removeAttribute('tabindex');
        };
        const ro = new ResizeObserver(entradas => {
            entradas.forEach(e => {
                const wrap = e.target.closest('.tabla-wrap');
                if (wrap) actualizar(wrap);
            });
        });
        document.querySelectorAll('.tabla-wrap').forEach(wrap => {
            ro.observe(wrap);
            const tabla = wrap.querySelector('table');
            if (tabla) ro.observe(tabla);
        });
    }
    vigilarTablasDesplazables();

    crearBarraResumen();

    window.pfUx = { recalcular, restaurarComparador, parsearNumero, construirLink };

    iniciar();
    iniciarTema();
    iniciarNavegacion();
    asociarLabels(document);
})();
