        // ==========================================
        // COTIZACION DEL DOLAR - DATOS EN VIVO (DolarAPI)
        // ==========================================
        // API pública y gratuita: https://dolarapi.com (sin key, CORS habilitado)
        let cotizacionActual = null; // { compra, venta, fechaActualizacion, casa }

        // Título de la caja de cotización: "Dólar oficial", "Dólar MEP"… (siglas en mayúscula)
        const TITULO_DOLAR = {
            oficial: 'Dólar oficial', blue: 'Dólar blue', bolsa: 'Dólar MEP', contadoconliqui: 'Dólar CCL',
            mayorista: 'Dólar mayorista', tarjeta: 'Dólar tarjeta', cripto: 'Dólar cripto'
        };
        // Aviso para los dólares que no son un precio de billete
        const AVISO_TIPO_DOLAR = {
            tarjeta: 'El dólar tarjeta es el oficial con percepciones para consumos con tarjeta en moneda extranjera; no es un precio al que puedas comprar o vender billetes.',
            mayorista: 'El mayorista es el precio entre bancos; las personas no operan a este valor. Sirve como referencia.'
        };
        // Más de 72 h sin actualizar: no avisa todos los lunes por el cierre del viernes
        const HORAS_COTIZACION_VIEJA = 72;

        const nombresDolar = {
            oficial: 'Oficial',
            blue: 'Blue',
            bolsa: 'MEP (bolsa)',
            contadoconliqui: 'CCL',
            mayorista: 'Mayorista',
            tarjeta: 'Tarjeta',
            cripto: 'Cripto'
        };

        // ---- Estados de carga y reintento ----
        // aria-busy en la caja: la muestra como esqueleto (styles.css) y avisa a los lectores de pantalla.
        // El botón se marca con aria-disabled en vez de disabled para que no pierda el foco al tocarlo;
        // por eso iniciarCarga devuelve false si ya hay una carga en curso (no se duplican pedidos).
        function iniciarCarga(box, btn) {
            if (btn && btn.getAttribute('aria-disabled') === 'true') return false;
            if (box) box.setAttribute('aria-busy', 'true');
            if (btn) btn.setAttribute('aria-disabled', 'true');
            return true;
        }
        function terminarCarga(box, btn) {
            if (box) box.removeAttribute('aria-busy');
            if (btn) btn.removeAttribute('aria-disabled');
        }
        // Única fuente de los textos de reintento. inicio: 'Tocá' (oración nueva) o 'tocar' (dentro de una frase)
        function textoReintento(boton, inicio = 'Tocá') {
            const hora = new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });
            return `${inicio} «${boton}» para volver a intentar (último intento: ${hora}).`;
        }

        // fetch con tiempo máximo: si la fuente no responde, cae en el catch de quien lo llama y la
        // pantalla avisa, en vez de quedar en «Cargando…». Sin AbortSignal.timeout (navegador viejo), va sin límite
        function pedirConLimite(url, ms = 15000) {
            const conLimite = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function';
            return fetch(url, conLimite ? { signal: AbortSignal.timeout(ms) } : undefined);
        }

        // El último pedido manda: un cambio de tipo de dólar reemplaza a la carga en curso
        // (por eso no usa iniciarCarga; el botón «Actualizar» no duplica pedidos: mira aria-disabled)
        let pedidoCotizacion = 0;
        async function cargarCotizacion() {
            const tipoDolar = document.getElementById('tipoDolar').value;
            const box = document.getElementById('cotizacionesBox');
            const compraDisplay = document.getElementById('cotCompraDisplay');
            const ventaDisplay = document.getElementById('cotVentaDisplay');
            const meta = document.getElementById('cotMeta');
            const btnRefresh = document.getElementById('btnRefreshCotizacion');

            const pedido = ++pedidoCotizacion;
            if (box) box.setAttribute('aria-busy', 'true');
            if (btnRefresh) btnRefresh.setAttribute('aria-disabled', 'true');
            // La cotización de otro dólar no sirve para este: hasta que llegue la nueva no hay resultado
            if (cotizacionActual && cotizacionActual.casa !== tipoDolar) cotizacionActual = null;
            // El título y el aviso siguen al selector aunque la carga falle
            const titulo = document.getElementById('cotTitulo');
            if (titulo) titulo.textContent = TITULO_DOLAR[tipoDolar] || `Dólar ${nombresDolar[tipoDolar] || tipoDolar}`;
            const aviso = document.getElementById('tipoDolarAviso');
            if (aviso) {
                aviso.textContent = AVISO_TIPO_DOLAR[tipoDolar] || '';
                aviso.hidden = !AVISO_TIPO_DOLAR[tipoDolar];
            }
            box.classList.remove('cotizacion-error');
            meta.classList.remove('aviso-dato-viejo');
            compraDisplay.textContent = 'Cargando…';
            ventaDisplay.textContent = 'Cargando…';
            meta.textContent = 'Consultando cotización en vivo…';

            try {
                const response = await pedirConLimite(`https://dolarapi.com/v1/dolares/${tipoDolar}`);
                if (!response.ok) throw new Error('Respuesta no OK: ' + response.status);
                const data = await response.json();
                if (pedido !== pedidoCotizacion) return; // llegó tarde: ya se pidió otro tipo de dólar

                cotizacionActual = {
                    compra: data.compra,
                    venta: data.venta,
                    fechaActualizacion: data.fechaActualizacion,
                    casa: tipoDolar
                };

                compraDisplay.textContent = formatCurrency(data.compra);
                ventaDisplay.textContent = formatCurrency(data.venta);

                const fecha = new Date(data.fechaActualizacion);
                const fechaTexto = isNaN(fecha) ? '' : formatearFechaHoraAR(fecha);
                // El título ya dice qué dólar es: la meta solo lleva fecha y fuente
                meta.textContent = fechaTexto ? `Actualizado el ${fechaTexto} · Fuente: DolarAPI` : 'Fuente: DolarAPI';
                const horas = isNaN(fecha) ? 0 : (Date.now() - fecha) / 3600000;
                const vieja = horas > HORAS_COTIZACION_VIEJA;
                meta.classList.toggle('aviso-dato-viejo', vieja);
                if (vieja) meta.textContent = `Última cotización publicada: ${fechaTexto}. Puede no reflejar el precio de hoy · Fuente: DolarAPI`;

                delete document.getElementById('dolaresForm').dataset.mensajeVacio;
                if (window.pfUx) window.pfUx.recalcular('dolaresForm');
            } catch (error) {
                if (pedido !== pedidoCotizacion) return;
                console.error('Error al obtener cotización:', error);
                cotizacionActual = null;
                box.classList.add('cotizacion-error');
                compraDisplay.textContent = '—';
                ventaDisplay.textContent = '—';
                meta.textContent = 'No se pudo obtener la cotización en vivo. ' + textoReintento('Actualizar cotización');
                // El panel vacío no promete un resultado que no puede aparecer
                document.getElementById('dolaresForm').dataset.mensajeVacio = 'Sin cotización no se puede calcular. Tocá «Actualizar cotización» arriba para volver a intentar.';
                if (window.pfUx) window.pfUx.recalcular('dolaresForm');
            } finally {
                if (pedido === pedidoCotizacion) terminarCarga(box, btnRefresh);
            }
        }

        // Cargar cotización apenas se abre la página
        // (Se ejecutará en el DOMContentLoaded del final del script)

        // ==========================================
        // BANDAS CAMBIARIAS (esquema BCRA vigente desde 11/04/2025)
        // ==========================================
        // Fase 1 (11/abr/2025 - 31/dic/2025): piso -1% mensual, techo +1% mensual (interpolado día a día)
        // Fase 2 (desde 1/ene/2026): piso y techo se ajustan mensualmente según IPC con rezago T-2
        // Cálculo estimado a partir de parámetros públicos del BCRA + IPC de ArgentinaDatos/INDEC.
        // Puede diferir levemente del valor que el BCRA publica oficialmente.

        // Lee un JSON generado por los workflows diarios (.github/workflows/) dentro de data/.
        // Devuelve el objeto si trae una serie no vacía; si no existe o falla, null (y se usa la API en vivo).
        const datosLocalesEnCurso = {};
        function leerDatosLocales(ruta) {
            // Si dos cargas piden el mismo JSON a la vez (riesgo país: tarjeta + historial), se baja una sola vez
            if (!datosLocalesEnCurso[ruta]) {
                datosLocalesEnCurso[ruta] = leerDatosLocalesDeRed(ruta)
                    .finally(() => { setTimeout(() => { delete datosLocalesEnCurso[ruta]; }, 0); });
            }
            return datosLocalesEnCurso[ruta];
        }
        async function leerDatosLocalesDeRed(ruta) {
            try {
                const r = await fetch(ruta, { cache: 'no-cache' });
                if (!r.ok) return null;
                const json = await r.json();
                return Array.isArray(json.serie) && json.serie.length ? json : null;
            } catch (e) {
                console.warn('No se pudo leer ' + ruta + ', se usa la API en vivo:', e);
                return null;
            }
        }

        async function obtenerInflacionMensualMap() {
            try {
                const local = await leerDatosLocales('/data/inflacion.json');
                let data;
                if (local) {
                    data = local.serie;
                } else {
                    const response = await pedirConLimite('https://api.argentinadatos.com/v1/finanzas/indices/inflacion', 30000);
                    if (!response.ok) throw new Error('Respuesta no OK: ' + response.status);
                    data = await response.json();
                }
                const lista = Array.isArray(data)
                    ? data
                    : Array.isArray(data?.value)
                        ? data.value
                        : Array.isArray(data?.data)
                            ? data.data
                            : [];

                const mapa = {};
                lista.forEach(item => {
                    const fecha = item.fecha || item.date;
                    const valor = Number(item.valor ?? item.value);
                    if (fecha && Number.isFinite(valor)) {
                        mapa[String(fecha).slice(0, 7)] = valor; // clave "YYYY-MM"
                    }
                });
                return mapa;
            } catch (error) {
                console.error('Error al obtener inflación mensual:', error);
                return null;
            }
        }

        function calcularBandaEnFecha(inflacionMap, fechaObjetivo) {
            const ANCHOR_DATE = new Date('2025-04-11T00:00:00');
            const FIN_FASE1 = new Date('2025-12-31T23:59:59');
            const INICIO_FASE2 = new Date('2026-01-01T00:00:00');

            let piso = 1000;
            let techo = 1400;

            // Fase 1: interpolación diaria del ±1% mensual
            const finInterpolacion = fechaObjetivo < FIN_FASE1 ? fechaObjetivo : FIN_FASE1;
            const diasFase1 = Math.max(0, (finInterpolacion - ANCHOR_DATE) / 86400000);
            const mesesFase1 = diasFase1 / 30.4368;
            piso = piso * Math.pow(0.99, mesesFase1);
            techo = techo * Math.pow(1.01, mesesFase1);

            // Fase 2: ajuste mensual por IPC con rezago T-2, mes a mes desde enero 2026
            if (fechaObjetivo >= INICIO_FASE2 && inflacionMap) {
                const cursor = new Date('2026-01-01T00:00:00');
                while (cursor <= fechaObjetivo) {
                    const mesRef = new Date(cursor);
                    mesRef.setMonth(mesRef.getMonth() - 2);
                    const key = `${mesRef.getFullYear()}-${String(mesRef.getMonth() + 1).padStart(2, '0')}`;
                    const ipc = inflacionMap[key];
                    if (Number.isFinite(ipc)) {
                        piso = piso * (1 - ipc / 100);
                        techo = techo * (1 + ipc / 100);
                    }
                    cursor.setMonth(cursor.getMonth() + 1);
                }
            }

            return { piso, techo };
        }

        async function cargarBandaCambiaria() {
            const pisoDisplay = document.getElementById('bandaPisoDisplay');
            const techoDisplay = document.getElementById('bandaTechoDisplay');
            const posicionDisplay = document.getElementById('bandaPosicionDisplay');
            const meta = document.getElementById('bandaMeta');
            const box = document.getElementById('bandasBox');
            const btnRefresh = document.getElementById('btnRefreshBanda');
            if (!pisoDisplay || !techoDisplay || !posicionDisplay || !meta) return;

            if (!iniciarCarga(box, btnRefresh)) return;
            const medidor = document.getElementById('bandaMedidor');
            if (medidor) medidor.hidden = true;
            pisoDisplay.textContent = 'Calculando…';
            techoDisplay.textContent = 'Calculando…';
            posicionDisplay.textContent = 'Calculando…';
            box.classList.remove('cotizacion-error');

            try {
                const [inflacionMap, mayoristaResponse] = await Promise.all([
                    obtenerInflacionMensualMap(),
                    pedirConLimite('https://dolarapi.com/v1/dolares/mayorista')
                ]);

                const { piso, techo } = calcularBandaEnFecha(inflacionMap, new Date());
                pisoDisplay.textContent = formatCurrency(piso);
                techoDisplay.textContent = formatCurrency(techo);

                if (mayoristaResponse.ok) {
                    const mayoristaData = await mayoristaResponse.json();
                    const valorMayorista = Number(mayoristaData.venta ?? mayoristaData.compra);

                    if (Number.isFinite(valorMayorista)) {
                        const rango = techo - piso;
                        const posicionPct = rango > 0 ? ((valorMayorista - piso) / rango) * 100 : null;

                        if (Number.isFinite(posicionPct)) {
                            const posicionClamp = Math.min(100, Math.max(0, posicionPct));
                            let cercania = 'dentro de la banda';
                            if (posicionPct < 0) cercania = 'por debajo del piso';
                            else if (posicionPct > 100) cercania = 'por encima del techo';
                            else if (posicionClamp < 20) cercania = 'cerca del piso';
                            else if (posicionClamp > 80) cercania = 'cerca del techo';

                            // Precio arriba y la posición como nota; el medidor la dibuja (decorativo)
                            posicionDisplay.textContent = formatCurrency(valorMayorista);
                            const nota = document.createElement('span');
                            nota.className = 'dato-nota';
                            nota.textContent = `${formatPct(posicionClamp, 0)} del rango · ${cercania}`;
                            posicionDisplay.append(nota);
                            if (medidor) {
                                medidor.style.setProperty('--pos', posicionClamp.toFixed(1) + '%');
                                medidor.hidden = false;
                            }
                        } else {
                            posicionDisplay.textContent = formatCurrency(valorMayorista);
                        }
                    } else {
                        posicionDisplay.textContent = '—';
                    }
                } else {
                    posicionDisplay.textContent = '—';
                }

                meta.textContent = inflacionMap
                    ? 'Estimado según fórmula oficial del BCRA (Fase 2: ±IPC con rezago T-2). Puede diferir levemente del valor que publica el BCRA.'
                    : 'No se pudo obtener el IPC más reciente; el cálculo puede estar desactualizado.';
                meta.classList.toggle('nota-aviso', !inflacionMap);
            } catch (error) {
                console.error('Error al calcular banda cambiaria:', error);
                box.classList.add('cotizacion-error');
                if (medidor) medidor.hidden = true;
                pisoDisplay.textContent = '—';
                techoDisplay.textContent = '—';
                posicionDisplay.textContent = '—';
                meta.textContent = 'No se pudo calcular la banda cambiaria. ' + textoReintento('Recalcular banda');
            } finally {
                terminarCarga(box, btnRefresh);
            }
        }

        let tasasBancosPlazoFijo = [];
        // Último cierre de caución por plazo (data/cauciones/index.json). Se declara acá, junto a las
        // tasas de plazo fijo, porque el Comparador las usa al crear filas
        let tasasCaucion = null; // { 1: { tna, fecha }, 7: {...}, ... }
        let infoPlazoFijo = null; // { vigentesDesde, inicioRegistro } cuando los datos vienen del JSON del workflow

        function obtenerTasa30DiasBanco(banco) {
            if (Array.isArray(banco.tasas) && banco.tasas.length > 0) {
                const tasa30 = banco.tasas.find(t => {
                    const plazoMin = Number(t.plazoMinDias);
                    const plazoMax = Number(t.plazoMaxDias);
                    return Number.isFinite(plazoMin) && Number.isFinite(plazoMax) && plazoMin <= 30 && plazoMax >= 30;
                });

                if (tasa30 && Number.isFinite(Number(tasa30.tna))) {
                    return Number(tasa30.tna) * 100;
                }
            }

            const tasaFallback = Number(banco.tnaClientes ?? banco.tnaNoClientes);
            return Number.isFinite(tasaFallback) ? tasaFallback * 100 : null;
        }

        async function cargarTasasPlazoFijo() {
            const selectBanco = document.getElementById('bancoTasaPlazoFijo');
            const fuenteTasa = document.getElementById('fuenteTasa');
            if (!selectBanco || !fuenteTasa) return;

            selectBanco.innerHTML = '<option value="">Cargando bancos…</option>';
            const btnTasasPf = document.getElementById('btnRefreshTasasPf');
            if (!iniciarCarga(document.getElementById('mejorTasaBox'), btnTasasPf)) return;
            const peorBoxPf = document.getElementById('peorTasaBox');
            if (peorBoxPf) peorBoxPf.setAttribute('aria-busy', 'true');
            const opcionBancoPf = fuenteTasa.querySelector('option[value="banco"]');
            if (opcionBancoPf) opcionBancoPf.disabled = false;

            try {
                // 1) JSON del workflow diario (.github/workflows/plazo-fijo.yml), con vigencia de cada tasa
                infoPlazoFijo = null;
                let lista = null;
                try {
                    const r = await fetch('/data/plazo-fijo/actual.json', { cache: 'no-cache' });
                    if (r.ok) {
                        const json = await r.json();
                        if (Array.isArray(json.bancos) && json.bancos.length) {
                            infoPlazoFijo = { vigentesDesde: json.vigentesDesde, inicioRegistro: json.inicioRegistro };
                            lista = json.bancos
                                .filter(b => b && b.entidad && Number.isFinite(Number(b.tna)) && Number(b.tna) > 0)
                                .map(b => ({ nombre: b.entidad, tasa: Number(b.tna), desde: b.desde || null, anterior: b.anterior || null }));
                        }
                    }
                } catch (e) {
                    console.warn('No se pudo leer data/plazo-fijo/actual.json, se usa la API en vivo:', e);
                }

                // 2) API en vivo (sin datos de vigencia)
                if (!lista || !lista.length) {
                    const response = await pedirConLimite('https://api.argentinadatos.com/v1/finanzas/tasas/plazoFijo', 30000);
                    if (!response.ok) throw new Error('Respuesta no OK: ' + response.status);

                    const data = await response.json();
                    const bancos = Array.isArray(data)
                        ? data
                        : Array.isArray(data?.value)
                            ? data.value
                            : Array.isArray(data?.data)
                                ? data.data
                                : [];

                    lista = bancos
                        .map(banco => {
                            const tasa = obtenerTasa30DiasBanco(banco);
                            if (!Number.isFinite(tasa) || tasa <= 0) return null;
                            return { nombre: banco.entidad || 'Banco', tasa, desde: null, anterior: null };
                        })
                        .filter(Boolean);
                }

                tasasBancosPlazoFijo = lista.sort((a, b) => b.tasa - a.tasa);

                actualizarMejorTasaBox();
                actualizarPeorTasaBox();

                // Lista vacía: mismo camino que un error (pasa a «Otra tasa» y avisa)
                if (tasasBancosPlazoFijo.length === 0) throw new Error('Sin tasas de bancos');

                // Con new Option el nombre entra como texto: nunca se interpreta como HTML
                selectBanco.replaceChildren(new Option('Seleccioná un banco', ''), ...tasasBancosPlazoFijo.map(({ nombre, tasa }) => {
                    const opcion = new Option(`${nombreBancoLegible(nombre)} · ${formatPct(tasa, 2)}`, nombre);
                    opcion.dataset.tasa = tasa;
                    return opcion;
                }));

                // Por defecto queda elegido el banco que mejor paga (si hay un banco guardado
                // o compartido en el link, ux.js lo aplica después y tiene prioridad)
                if (fuenteTasa.value === 'banco' && !selectBanco.value) {
                    selectBanco.selectedIndex = 1;
                }
                if (fuenteTasa.value === 'banco') {
                    actualizarTasaDesdeBanco();
                }
                completarTasasComparador();
            } catch (error) {
                console.error('Error al obtener tasas de bancos:', error);
                selectBanco.innerHTML = '<option value="">No se pudieron cargar las tasas</option>';
                tasasBancosPlazoFijo = [];
                // Sin tasas de bancos la Tasa quedaría de solo lectura y vacía: se pasa a
                // «Otra tasa» para que se pueda calcular igual
                const opcionBanco = fuenteTasa.querySelector('option[value="banco"]');
                if (opcionBanco) opcionBanco.disabled = true;
                if (fuenteTasa.value === 'banco') {
                    fuenteTasa.value = 'personalizada';
                    toggleFuenteTasaPlazoFijo();
                }
                infoPlazoFijo = null;
                actualizarMejorTasaBox();
                actualizarPeorTasaBox();
                actualizarCambioBanco();
            } finally {
                terminarCarga(null, btnTasasPf);
            }
        }

        // ---- Vigencia y último cambio de cada tasa (solo con data/plazo-fijo/actual.json) ----

        function fechaPlazoFijo(iso) {
            return String(iso || '').slice(0, 10).split('-').reverse().join('/');
        }

        function diasDesde(iso) {
            const [a, m, d] = String(iso).split('-').map(Number);
            const inicio = new Date(a, m - 1, d);
            return Math.max(0, Math.round((hoyAR() - inicio) / 86400000));
        }

        function haceDias(iso) {
            const n = diasDesde(iso);
            return n === 0 ? 'hoy' : n === 1 ? 'ayer' : `hace ${n} días`;
        }

        // "Bajó de 30,00% a 29,00% el 05/11/2026 (hace 1 día)" / "Sin cambios desde el ..." / null
        function textoCambioBanco(banco) {
            if (!banco || !banco.desde) return null;
            if (banco.anterior && Number.isFinite(Number(banco.anterior.tna))) {
                const previa = Number(banco.anterior.tna);
                const verbo = banco.tasa > previa ? 'Subió' : 'Bajó';
                return `${verbo} de ${formatPct(previa, 2)} a ${formatPct(banco.tasa, 2)} el ${fechaPlazoFijo(banco.desde)} (${haceDias(banco.desde)}).`;
            }
            const inicio = infoPlazoFijo && infoPlazoFijo.inicioRegistro;
            return inicio && banco.desde <= inicio
                ? `Sin cambios desde el ${fechaPlazoFijo(inicio)} (inicio del registro).`
                : `Vigente desde el ${fechaPlazoFijo(banco.desde)}.`;
        }

        // Marca corta para las tarjetas si la tasa cambió en los últimos 30 días
        function marcaCambioReciente(banco) {
            if (!banco || !banco.anterior || !banco.desde || diasDesde(banco.desde) > 30) return '';
            const previa = Number(banco.anterior.tna);
            if (!Number.isFinite(previa)) return '';
            const dif = banco.tasa - previa;
            return `${dif > 0 ? '▲ Subió' : '▼ Bajó'} ${formatPct(Math.abs(dif), 2).replace('%', ' pp')} el ${fechaPlazoFijo(banco.desde).slice(0, 5)}`;
        }

        function actualizarCambioBanco() {
            const aviso = document.getElementById('bancoTasaCambio');
            const select = document.getElementById('bancoTasaPlazoFijo');
            if (!aviso || !select) return;
            const banco = tasasBancosPlazoFijo.find(b => b.nombre === select.value);
            const texto = textoCambioBanco(banco);
            aviso.textContent = texto || '';
            aviso.hidden = !texto;
        }

        function metaTasas() {
            const vigencia = infoPlazoFijo && infoPlazoFijo.vigentesDesde
                ? ` · vigentes desde el ${fechaPlazoFijo(infoPlazoFijo.vigentesDesde)}`
                : '';
            return `Entre ${tasasBancosPlazoFijo.length} bancos relevados${vigencia} · Fuente: BCRA, vía ArgentinaDatos`;
        }

        function actualizarMejorTasaBox() {
            const bancoDisplay = document.getElementById('mejorTasaBanco');
            const valorDisplay = document.getElementById('mejorTasaValor');
            const meta = document.getElementById('mejorTasaMeta');
            const box = document.getElementById('mejorTasaBox');
            if (!bancoDisplay || !valorDisplay || !meta) return;

            const btnPf = document.getElementById('btnRefreshTasasPf');
            if (tasasBancosPlazoFijo.length === 0) {
                bancoDisplay.textContent = '—';
                valorDisplay.textContent = '—';
                meta.textContent = 'No se pudieron cargar las tasas de los bancos. Podés calcular igual si cargás vos la tasa, o '
                    + textoReintento('Actualizar', 'tocar');
                if (box) { box.classList.add('cotizacion-error'); box.removeAttribute('aria-busy'); }
                if (btnPf) btnPf.hidden = false;
                return;
            }
            if (box) box.removeAttribute('aria-busy');
            if (btnPf && !btnPf.hidden) {
                // Reintento exitoso con el foco en «Actualizar»: el foco pasa a "Fuente de tasa"
                const conFoco = document.activeElement === btnPf;
                btnPf.hidden = true;
                if (conFoco) document.getElementById('fuenteTasa').focus();
            }

            // La lista ya viene ordenada de mayor a menor tasa
            const mejor = tasasBancosPlazoFijo[0];
            bancoDisplay.textContent = nombreBancoLegible(mejor.nombre);
            valorDisplay.textContent = `${formatPct(mejor.tasa, 2)}`;
            meta.textContent = [marcaCambioReciente(mejor), metaTasas()].filter(Boolean).join(' · ');
            if (box) box.classList.remove('cotizacion-error');
        }

        function actualizarPeorTasaBox() {
            const bancoDisplay = document.getElementById('peorTasaBanco');
            const valorDisplay = document.getElementById('peorTasaValor');
            const meta = document.getElementById('peorTasaMeta');
            const box = document.getElementById('peorTasaBox');
            if (!bancoDisplay || !valorDisplay || !meta) return;

            if (tasasBancosPlazoFijo.length === 0) {
                // El aviso va una sola vez, en "Mejor tasa" (esta caja se oculta por CSS)
                bancoDisplay.textContent = '—';
                valorDisplay.textContent = '—';
                meta.textContent = '';
                if (box) { box.classList.add('cotizacion-error'); box.removeAttribute('aria-busy'); }
                return;
            }
            if (box) box.removeAttribute('aria-busy');

            // La lista ya viene ordenada de mayor a menor tasa: el último es el peor
            const peor = tasasBancosPlazoFijo[tasasBancosPlazoFijo.length - 1];
            bancoDisplay.textContent = nombreBancoLegible(peor.nombre);
            valorDisplay.textContent = `${formatPct(peor.tasa, 2)}`;
            meta.textContent = [marcaCambioReciente(peor), metaTasas()].filter(Boolean).join(' · ');
            if (box) box.classList.remove('cotizacion-error');
        }

        // "BANCO DE LA NACION ARGENTINA" -> "Banco de la Nacion Argentina". Solo para mostrar:
        // el value de cada opción sigue siendo el nombre original (lo guardado y los links no cambian)
        const MARCAS_BANCO = { 'UALA': 'Ualá', 'BIBANK': 'BiBank', 'VOII': 'VOII' };
        function nombreBancoLegible(nombre) {
            const n = String(nombre || '');
            if (n !== n.toUpperCase()) return n; // "Cocos" y similares quedan igual
            const menores = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'e', 'and', 'of']);
            return n.toLowerCase().split(' ').map((p, i) => {
                const marca = MARCAS_BANCO[p.toUpperCase()];
                if (marca) return marca;
                if (/^(s\.a\.u?\.?|sa|bbva|icbc|hsbc|bica|cmf|bacs)$/i.test(p)) return p.toUpperCase();
                if (i > 0 && menores.has(p)) return p;
                // Mayúscula también después de "(": "(argentina)" -> "(Argentina)"
                return p.replace(/^(\(?)(\p{L})/u, (m, par, letra) => par + letra.toUpperCase());
            }).join(' ');
        }

        // Aviso de plazo: no bloquea el cálculo. El ícono, solo con menos de 30 días
        function avisoPlazoPlazoFijo() {
            const aviso = document.getElementById('pfAvisoPlazo');
            // leerNumero llega con ux.js (defer): en la primera pasada todavía no está
            if (!aviso || typeof leerNumero !== 'function') return;
            const dias = Math.trunc(leerNumero(document.getElementById('plazo')));
            const conBanco = document.getElementById('fuenteTasa').value === 'banco';
            let texto = '';
            if (dias > 0 && dias < 30) texto = 'El plazo fijo tradicional es a 30 días como mínimo. Con menos días el resultado es solo orientativo.';
            else if (dias > 30 && conBanco) texto = 'La tasa del banco es la publicada para 30 días; a más plazo puede ser otra.';
            if (aviso.textContent !== texto) aviso.textContent = texto;
            aviso.hidden = !texto;
            aviso.classList.toggle('nota-aviso', dias > 0 && dias < 30);
        }

        function toggleFuenteTasaPlazoFijo() {
            const fuente = document.getElementById('fuenteTasa').value;
            const grupoBanco = document.getElementById('grupoBancoTasa');
            const tasaInput = document.getElementById('tasa');
            const tasaAyuda = document.getElementById('tasaAyuda');

            if (!grupoBanco || !tasaInput) return;

            // Sin tasas de bancos (opción deshabilitada) no se puede quedar en "Tasa de un banco"
            const opcionBanco = document.querySelector('#fuenteTasa option[value="banco"]');
            if (fuente === 'banco' && opcionBanco && opcionBanco.disabled) {
                document.getElementById('fuenteTasa').value = 'personalizada';
                toggleFuenteTasaPlazoFijo();
                return;
            }

            if (fuente === 'banco') {
                grupoBanco.style.display = 'block';
                // Solo lectura (no disabled): sigue en el orden de foco y el lector de pantalla la lee
                tasaInput.readOnly = true;
                if (tasaAyuda) tasaAyuda.hidden = false;
                actualizarTasaDesdeBanco();
            } else {
                grupoBanco.style.display = 'none';
                tasaInput.readOnly = false;
                if (tasaAyuda) tasaAyuda.hidden = true;
                tasaInput.placeholder = 'Ej: 35,5';
            }
            actualizarCambioBanco();
            avisoPlazoPlazoFijo();
        }

        function actualizarTasaDesdeBanco() {
            const fuente = document.getElementById('fuenteTasa').value;
            const selectBanco = document.getElementById('bancoTasaPlazoFijo');
            const tasaInput = document.getElementById('tasa');

            if (!selectBanco || !tasaInput || fuente !== 'banco') return;

            const option = selectBanco.options[selectBanco.selectedIndex];
            const tasa = option && option.dataset.tasa ? Number(option.dataset.tasa) : null;
            actualizarCambioBanco();

            if (Number.isFinite(tasa)) {
                tasaInput.value = tasa.toFixed(2).replace('.', ',');
                if (window.pfUx) window.pfUx.recalcular('calculatorForm');
            }
        }

        // ==========================================
        // RIESGO PAÍS (ArgentinaDatos, fuente: Ámbito)
        // ==========================================
        // dd/mm/aaaa, igual que el resto del sitio
        // Fechas de mercado siempre en hora de Buenos Aires y con reloj de 24 h,
        // sea cual sea la zona del navegador
        const ZONA_AR = 'America/Argentina/Buenos_Aires';
        function formatearFechaHoraAR(d) {   // "22/12/2026 14:59 h"
            return d.toLocaleString('es-AR', { timeZone: ZONA_AR, day: '2-digit', month: '2-digit', year: 'numeric',
                hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).replace(',', '') + ' h';
        }
        function formatearFechaAR(d) {       // "22/12/2026"
            return d.toLocaleDateString('es-AR', { timeZone: ZONA_AR, day: '2-digit', month: '2-digit', year: 'numeric' });
        }
        // El día de hoy en Buenos Aires (a las 0 h del navegador, para sumar y restar días)
        function hoyAR() {
            const [d, m, a] = formatearFechaAR(new Date()).split('/').map(Number);
            return new Date(a, m - 1, d);
        }

        function formatearFechaCorta(fechaStr) {
            const partes = String(fechaStr).slice(0, 10).split('-');
            if (partes.length !== 3) return fechaStr;
            const [anio, mes, dia] = partes;
            return `${dia}/${mes}/${anio}`;
        }

        async function cargarRiesgoPais() {
            const card = document.getElementById('riesgoPaisCard');
            const valorDisplay = document.getElementById('riesgoPaisValor');
            const fechaDisplay = document.getElementById('riesgoPaisFecha');
            if (!valorDisplay || !fechaDisplay) return;

            try {
                // Se piden las dos fuentes a la vez y se muestra la más reciente:
                // el JSON del workflow (siempre disponible) y la API en vivo (puede tener el dato del día antes de las 18 h)
                const [local, vivo] = await Promise.all([
                    leerDatosLocales('/data/riesgo-pais.json').then(j => j ? j.serie[j.serie.length - 1] : null),
                    pedirConLimite('https://api.argentinadatos.com/v1/finanzas/indices/riesgo-pais/ultimo', 30000)
                        .then(r => (r.ok ? r.json() : null))
                        .catch(() => null)
                ]);
                const candidatos = [local, vivo]
                    .filter(d => d && Number.isFinite(Number(d.valor)))
                    .sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));
                if (!candidatos.length) throw new Error('Sin datos de riesgo país');
                const data = candidatos[0];
                const valor = Number(data.valor);

                valorDisplay.textContent = `${valor.toLocaleString('es-AR')} pb`;
                // Dato atrasado: el umbral es en días hábiles; el texto, en días corridos
                const atrasoHabiles = data.fecha ? diasHabilesDesde(data.fecha) : null;
                const viejo = atrasoHabiles !== null && atrasoHabiles > DIAS_HABILES_DATO_VIEJO;
                const corridos = viejo ? diasCorridosDesde(data.fecha) : null;
                fechaDisplay.textContent = data.fecha
                    ? `Al ${formatearFechaCorta(data.fecha)}${viejo ? ` · hace ${corridos} ${corridos === 1 ? 'día' : 'días'}` : ''}`
                    : '';
                if (card) {
                    card.classList.remove('stat-error');
                    card.classList.toggle('stat-viejo', viejo);
                }
            } catch (error) {
                console.error('Error al obtener riesgo país:', error);
                valorDisplay.textContent = '—';
                fechaDisplay.textContent = 'No disponible';
                if (card) {
                    card.classList.add('stat-error');
                    card.classList.remove('stat-viejo');
                }
            } finally {
                if (card) card.removeAttribute('aria-busy');
            }
        }

        // ==========================================
        // DÓLAR OFICIAL (venta) - tarjeta fija del sidebar
        // Fetch independiente del selector de tipo de dólar de la pestaña #dolares,
        // para que el sidebar siempre muestre el oficial sin importar qué esté elegido ahí.
        // ==========================================
        async function cargarDolarOficialCard() {
            const card = document.getElementById('dolarOficialCard');
            const valorDisplay = document.getElementById('dolarOficialValor');
            const fechaDisplay = document.getElementById('dolarOficialFecha');
            if (!valorDisplay || !fechaDisplay) return;

            try {
                const response = await pedirConLimite('https://dolarapi.com/v1/dolares/oficial');
                if (!response.ok) throw new Error('Respuesta no OK: ' + response.status);
                const data = await response.json();
                const venta = Number(data.venta);
                if (!Number.isFinite(venta)) throw new Error('Valor inválido');

                valorDisplay.textContent = formatCurrency(venta);
                const fecha = data.fechaActualizacion ? new Date(data.fechaActualizacion) : null;
                fechaDisplay.textContent = fecha && !isNaN(fecha) ? `Al ${formatearFechaAR(fecha)}` : '';
                if (card) card.classList.remove('stat-error');
            } catch (error) {
                console.error('Error al obtener dólar oficial:', error);
                valorDisplay.textContent = '—';
                fechaDisplay.textContent = 'No disponible';
                if (card) card.classList.add('stat-error');
            } finally {
                if (card) card.removeAttribute('aria-busy');
            }
        }

        // ==========================================
        // INDICADOR DÓLAR BARATO / CARO - tarjeta fija del sidebar
        // Compara el oficial minorista (venta) contra el mayorista, el blue y el MEP.
        //
        //   Barato: minorista <= (mayorista + 15)  Y  minorista < blue  Y  minorista < MEP
        //   Caro:   minorista > (mayorista + 15)  Y  minorista > blue
        //   (cualquier otro caso queda como "Neutro")
        // ==========================================
        async function cargarIndicadorDolar() {
            const card = document.getElementById('dolarIndicadorCard');
            const valorDisplay = document.getElementById('dolarIndicadorValor');
            const metaDisplay = document.getElementById('dolarIndicadorMeta');
            if (!valorDisplay || !metaDisplay) return;

            card.classList.remove('stat-good', 'stat-bad', 'stat-neutral', 'stat-error');
            card.setAttribute('aria-busy', 'true');
            valorDisplay.textContent = 'Cargando…';
            metaDisplay.textContent = 'Consultando cotizaciones…';

            try {
                const [oficialRes, mayoristaRes, blueRes, mepRes] = await Promise.all([
                    pedirConLimite('https://dolarapi.com/v1/dolares/oficial'),
                    pedirConLimite('https://dolarapi.com/v1/dolares/mayorista'),
                    pedirConLimite('https://dolarapi.com/v1/dolares/blue'),
                    pedirConLimite('https://dolarapi.com/v1/dolares/bolsa')
                ]);
                if (!oficialRes.ok || !mayoristaRes.ok || !blueRes.ok || !mepRes.ok) {
                    throw new Error('Respuesta no OK de alguna cotización');
                }

                const [oficial, mayorista, blue, mep] = await Promise.all([
                    oficialRes.json(), mayoristaRes.json(), blueRes.json(), mepRes.json()
                ]);

                const minorista = Number(oficial.venta);
                const mayoristaVenta = Number(mayorista.venta);
                const blueVenta = Number(blue.venta);
                const mepVenta = Number(mep.venta);

                if (![minorista, mayoristaVenta, blueVenta, mepVenta].every(Number.isFinite)) {
                    throw new Error('Valor inválido en alguna cotización');
                }

                const esBarato = minorista <= (mayoristaVenta + 15) && minorista < blueVenta && minorista < mepVenta;
                const esCaro = minorista > (mayoristaVenta + 15) && minorista > blueVenta;

                card.classList.remove('stat-good', 'stat-bad', 'stat-neutral');
                if (esBarato) {
                    valorDisplay.textContent = 'Barato';
                    card.classList.add('stat-good');
                } else if (esCaro) {
                    valorDisplay.textContent = 'Caro';
                    card.classList.add('stat-bad');
                } else {
                    valorDisplay.textContent = 'Neutro';
                    card.classList.add('stat-neutral');
                }

                metaDisplay.textContent =
                    `Oficial ${formatCurrency(minorista)} vs. mayorista + $15, blue y MEP · Fuente: DolarAPI`;
            } catch (error) {
                console.error('Error al calcular indicador de dólar barato/caro:', error);
                valorDisplay.textContent = '—';
                metaDisplay.textContent = 'No disponible';
                card.classList.add('stat-error');
            } finally {
                card.removeAttribute('aria-busy');
            }
        }

        // ==========================================
        // RIESGO PAIS - HISTORIAL (pestaña propia)
        // ==========================================
        let serieRiesgoPais = []; // [{ fecha, valor, variacionAbs, variacionPct }]

        async function obtenerRiesgoPaisHistorial() {
            // Mismo criterio que la tarjeta del costado: JSON del workflow + último dato
            // en vivo, si es más nuevo. Se copia la serie (.slice()): no se toca el JSON compartido.
            const [local, vivo] = await Promise.all([
                leerDatosLocales('/data/riesgo-pais.json'),
                pedirConLimite('https://api.argentinadatos.com/v1/finanzas/indices/riesgo-pais/ultimo', 30000)
                    .then(r => (r.ok ? r.json() : null))
                    .catch(() => null)
            ]);
            let data;
            if (local) {
                data = local.serie.slice();
                const ultimaLocal = String(data.length ? data[data.length - 1].fecha : '').slice(0, 10);
                if (vivo && Number.isFinite(Number(vivo.valor)) && String(vivo.fecha || '').slice(0, 10) > ultimaLocal) {
                    data.push(vivo);
                }
            } else {
                const response = await pedirConLimite('https://api.argentinadatos.com/v1/finanzas/indices/riesgo-pais', 30000);
                if (!response.ok) throw new Error('Respuesta no OK: ' + response.status);
                data = await response.json();
            }
            if (!Array.isArray(data)) throw new Error('Formato de respuesta inesperado');

            return data
                .map(p => ({ fecha: String(p.fecha).slice(0, 10), valor: Number(p.valor) }))
                .filter(p => Number.isFinite(p.valor) && p.fecha)
                .sort((a, b) => a.fecha.localeCompare(b.fecha));
        }

        function calcularVariacionesRiesgoPais(serie) {
            return serie.map((punto, i) => {
                const anterior = serie[i - 1];
                const variacionAbs = anterior ? punto.valor - anterior.valor : null;
                const variacionPct = anterior && anterior.valor !== 0
                    ? (punto.valor / anterior.valor - 1) * 100
                    : null;
                return { ...punto, variacionAbs, variacionPct };
            });
        }

        // Formateadores cacheados: toLocaleString con opciones arma un formateador por
        // llamada y, con la serie completa (~7.800 filas), eran ~2 s solo en formatear números
        const RP_FMT_ENTERO = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 });
        const RP_FMT_PCT1 = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
        const rpPct = v => (Number.isFinite(v) ? `${v > 0 ? '+' : ''}${conMenos(RP_FMT_PCT1.format(v))}%` : '—');

        // Variación en pb con signo (+ / − tipográfico); sin unidad la usa la tabla, que la tiene en el encabezado
        function rpVariacionPb(valor) {
            if (!Number.isFinite(valor)) return '—';
            return `${valor > 0 ? '+' : ''}${conMenos(String(Math.round(valor)))}`;
        }

        function formatearVariacionAbsPb(valor) {
            if (!Number.isFinite(valor)) return '—';
            return `${rpVariacionPb(valor)} pb`;
        }

        // Días hábiles (lunes a viernes, sin contar feriados) entre una fecha ISO y hoy, sin contar el día de la fecha
        function diasHabilesDesde(fechaIso) {
            const [a, m, d] = String(fechaIso || '').slice(0, 10).split('-').map(Number);
            if (!a || !m || !d) return null;
            const dia = new Date(a, m - 1, d);
            const hoy = hoyAR();
            let n = 0;
            for (dia.setDate(dia.getDate() + 1); dia <= hoy; dia.setDate(dia.getDate() + 1)) {
                if (dia.getDay() !== 0 && dia.getDay() !== 6) n++;
            }
            return n;
        }

        // Días corridos entre una fecha ISO y hoy (para el texto "hace N días" del sidebar)
        function diasCorridosDesde(fechaIso) {
            const [a, m, d] = String(fechaIso || '').slice(0, 10).split('-').map(Number);
            if (!a || !m || !d) return null;
            const hoy = hoyAR();
            const desde = Date.UTC(a, m - 1, d);
            const hasta = Date.UTC(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
            return Math.round((hasta - desde) / 86400000);
        }

        // Un dato es viejo cuando tiene más de 3 días hábiles: lo usan las cauciones
        // (Rava a veces deja de publicar cierres de algunos plazos durante días) y el riesgo país del sidebar
        const DIAS_HABILES_DATO_VIEJO = 3;
        // El umbral sigue en días hábiles (no cambia cuándo aparece), pero el texto dice días
        // corridos, que siempre son exactos (el conteo de hábiles no descuenta feriados).
        // corto: versión de la calculadora, que no repite la fecha (ya está en la línea de arriba)
        function avisoCaucionVieja(fechaIso, corto = false) {
            const n = diasHabilesDesde(fechaIso);
            if (n === null || n <= DIAS_HABILES_DATO_VIEJO) return '';
            const corridos = diasCorridosDesde(fechaIso);
            if (corto) return `Dato de hace ${corridos} días: Rava no publicó cierres más nuevos para este plazo. Revisá la TNA antes de operar.`;
            const [anio, mes, dia] = fechaIso.slice(0, 10).split('-');
            return `Último dato del ${dia}/${mes}/${anio} (hace ${corridos} días): la fuente no publicó cierres recientes para este plazo.`;
        }

        function mostrarAvisoCaucion(id, fechaIso) {
            const el = document.getElementById(id);
            if (!el) return;
            const texto = fechaIso ? avisoCaucionVieja(fechaIso, id === 'tasaCaucionAviso') : '';
            el.textContent = texto;
            el.hidden = !texto;
        }

        // Valor de un parámetro del link compartido (#pestaña?campo=valor), o null
        function parametroCompartido(nombre) {
            const hash = window.location.hash.substring(1);
            const i = hash.indexOf('?');
            return i < 0 ? null : new URLSearchParams(hash.slice(i + 1)).get(nombre);
        }

        function poblarFechasRiesgoPais() {
            const inputDesde = document.getElementById('riesgoPaisDesde');
            const inputHasta = document.getElementById('riesgoPaisHasta');
            if (!inputDesde || !inputHasta || serieRiesgoPais.length === 0) return;

            const primeraFecha = serieRiesgoPais[0].fecha;
            const ultimaFecha = serieRiesgoPais[serieRiesgoPais.length - 1].fecha;

            inputDesde.min = primeraFecha;
            inputDesde.max = ultimaFecha;
            inputHasta.min = primeraFecha;
            inputHasta.max = ultimaFecha;

            // Por defecto: el rango del botón "3 meses", en hora local
            const porDefecto = rpRangoRapido(3);
            inputDesde.value = porDefecto.desde;
            inputHasta.value = porDefecto.hasta;

            // Rango de un link compartido, si cae dentro de la serie
            const enRango = f => /^\d{4}-\d{2}-\d{2}$/.test(f || '') && f >= primeraFecha && f <= ultimaFecha;
            const desdeLink = parametroCompartido('riesgoPaisDesde');
            const hastaLink = parametroCompartido('riesgoPaisHasta');
            if (enRango(desdeLink)) inputDesde.value = desdeLink;
            if (enRango(hastaLink)) inputHasta.value = hastaLink;
        }

        // Con "Todo" son ~7.800 filas: pintarlas de una congelaba la página varios segundos.
        // Se pintan por tandas (500 en escritorio; 120 en celular, donde la tabla no tiene scroll
        // propio) y un botón agrega el resto a pedido. Gráfico, Exportar y Compartir usan todo el rango.
        const rpFilasPorTanda = () => (window.matchMedia && window.matchMedia('(max-width: 768px)').matches ? 120 : 500);
        let rpFilasVisibles = rpFilasPorTanda();

        function renderTablaRiesgoPais(mantenerTanda = false) {
            if (!mantenerTanda) rpFilasVisibles = rpFilasPorTanda();
            const cuerpo = document.getElementById('cuerpoTablaRiesgoPais');
            const inputDesde = document.getElementById('riesgoPaisDesde');
            const inputHasta = document.getElementById('riesgoPaisHasta');
            const btnMas = document.getElementById('rpMostrarMas');
            if (!cuerpo || !inputDesde || !inputHasta) return;

            const desde = inputDesde.value;
            const hasta = inputHasta.value;
            if (!desde || !hasta) return;

            const filas = serieRiesgoPais
                .filter(p => p.fecha >= desde && p.fecha <= hasta)
                .slice()
                .reverse(); // más reciente primero

            const resto = filas.length - rpFilasVisibles;
            if (btnMas) {
                btnMas.hidden = resto <= 0;
                btnMas.textContent = resto === 1 ? 'Mostrar la fila restante' : `Mostrar las ${RP_FMT_ENTERO.format(Math.max(resto, 0))} filas restantes`;
            }

            // Rango invertido o sin datos: una fila que lo dice, en vez de una tabla vacía
            if (!filas.length) {
                cuerpo.innerHTML = `<tr><td colspan="4" class="tabla-vacia">${desde > hasta ? '«Desde» es posterior a «Hasta»: invertí las fechas.' : 'No hay datos publicados en ese rango.'}</td></tr>`;
                return;
            }

            // Fecha como encabezado de fila, el valor al frente y la variación sin "pb" (ya está en el encabezado)
            cuerpo.innerHTML = filas.slice(0, rpFilasVisibles).map(p => {
                const claseVariacion = !Number.isFinite(p.variacionAbs) ? '' : (p.variacionAbs > 0 ? 'valor-positivo' : (p.variacionAbs < 0 ? 'valor-negativo' : ''));
                return `
                <tr>
                    <th scope="row">${p.fecha.split('-').reverse().join('/')}</th>
                    <td class="dato-principal">${RP_FMT_ENTERO.format(p.valor)}</td>
                    <td class="${claseVariacion}">${rpVariacionPb(p.variacionAbs)}</td>
                    <td class="${claseVariacion}">${rpPct(p.variacionPct)}</td>
                </tr>`;
            }).join('');
        }

        // "Mostrar las N filas restantes": el botón desaparece; el foco pasa a la primera fila nueva
        function rpMostrarTodasLasFilas() {
            const yaVisibles = rpFilasVisibles;
            rpFilasVisibles = Infinity;
            renderTablaRiesgoPais(true);
            const fila = document.querySelectorAll('#cuerpoTablaRiesgoPais tr')[yaVisibles];
            const celda = fila && fila.querySelector('th');
            if (celda) {
                celda.tabIndex = -1;
                celda.focus({ preventScroll: true });
            }
        }

        function obtenerFilasFiltradasRiesgoPais() {
            const inputDesde = document.getElementById('riesgoPaisDesde');
            const inputHasta = document.getElementById('riesgoPaisHasta');
            if (!inputDesde || !inputHasta) return [];
            const desde = inputDesde.value;
            const hasta = inputHasta.value;
            if (!desde || !hasta) return [];
            return serieRiesgoPais.filter(p => p.fecha >= desde && p.fecha <= hasta); // orden cronológico ascendente
        }

        let chartRiesgoPaisInstance = null;

        function calcularRegresionLineal(valores) {
            const n = valores.length;
            if (n < 2) return null;

            let sumX = 0, sumY = 0, sumXY = 0, sumX2 = 0;
            for (let i = 0; i < n; i++) {
                sumX += i;
                sumY += valores[i];
                sumXY += i * valores[i];
                sumX2 += i * i;
            }

            const denominador = n * sumX2 - sumX * sumX;
            if (denominador === 0) return null; // todos los x iguales (no debería pasar con índices 0..n-1)

            const pendiente = (n * sumXY - sumX * sumY) / denominador;
            const intercepto = (sumY - pendiente * sumX) / n;
            return { pendiente, intercepto };
        }

        // Hasta cuántos datos se superponen las etiquetas de variación (~3 meses de ruedas)
        const RP_MAX_ETIQUETAS = 70;

        function renderGraficoRiesgoPais() {
            const canvas = document.getElementById('chartRiesgoPais');
            const aviso = document.getElementById('riesgoPaisChartAviso');
            const tendenciaInfo = document.getElementById('riesgoPaisTendenciaInfo');
            if (!canvas || typeof Chart === 'undefined') return;

            const filas = obtenerFilasFiltradasRiesgoPais();
            const inputDesde = document.getElementById('riesgoPaisDesde');
            const inputHasta = document.getElementById('riesgoPaisHasta');
            const invertido = Boolean(inputDesde && inputHasta && inputDesde.value && inputHasta.value && inputDesde.value > inputHasta.value);
            const checkboxVariacion = document.getElementById('mostrarVariacionRiesgoPais');
            const selectUnidad = document.getElementById('unidadVariacionRiesgoPais');
            const checkboxTendencia = document.getElementById('mostrarTendenciaRiesgoPais');
            const mostrarVariacion = checkboxVariacion ? checkboxVariacion.checked : false;
            const unidad = selectUnidad ? selectUnidad.value : 'pb';
            const mostrarTendencia = checkboxTendencia ? checkboxTendencia.checked : false;
            const muchos = filas.length > RP_MAX_ETIQUETAS;
            const usarEtiquetas = mostrarVariacion && !muchos && typeof ChartDataLabels !== 'undefined';
            // Con miles de puntos, la animación de entrada tardaba segundos: se apaga
            const pesado = filas.length > 400;
            // La unidad solo aplica a la variación superpuesta: se deshabilita (no se oculta, así
            // el checkbox de tendencia no se mueve bajo el cursor)
            if (selectUnidad) selectUnidad.disabled = !mostrarVariacion;

            if (aviso) {
                let textoAviso = '';
                if (invertido) {
                    textoAviso = '«Desde» es posterior a «Hasta»: invertí las fechas.';
                } else if (mostrarVariacion && muchos) {
                    textoAviso = `Las etiquetas de variación se muestran con hasta ${RP_MAX_ETIQUETAS} datos (hay ${RP_FMT_ENTERO.format(filas.length)}). Elegí «1 mes» o «3 meses», o pasá el mouse por el gráfico para ver la variación de cada día.`;
                }
                aviso.textContent = textoAviso;
            }

            const labels = filas.map(p => p.fecha.split('-').reverse().join('/'));
            // Línea en la serie 1, sin área (el eje Y no arranca en 0: un área exagera las subas),
            // sin puntos y sin suavizado: salen de los defaults
            const datasets = [{
                type: 'line',
                label: 'Riesgo país (pb)',
                data: filas.map(p => p.valor),
                borderColor: colorSerie(1),
                backgroundColor: colorSerie(1),
                fill: false
            }];

            let regresion = null;
            if (mostrarTendencia) {
                regresion = calcularRegresionLineal(filas.map(p => p.valor));
                if (regresion) {
                    datasets.push({
                        type: 'line',
                        label: 'Tendencia (regresión lineal)',
                        data: filas.map((_, i) => regresion.intercepto + regresion.pendiente * i),
                        borderColor: getComputedStyle(document.documentElement).getPropertyValue('--text-body').trim() || '#3a4354',
                        backgroundColor: getComputedStyle(document.documentElement).getPropertyValue('--text-body').trim() || '#3a4354',
                        borderDash: [6, 4],
                        fill: false,
                        datalabels: { display: false } // nunca mostrar etiquetas de variación sobre la línea de tendencia
                    });
                }
            }

            if (tendenciaInfo) {
                if (mostrarTendencia && regresion) {
                    const signo = regresion.pendiente >= 0 ? '+' : '';
                    tendenciaInfo.textContent = `Tendencia: ${signo}${conMenos(regresion.pendiente.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))} pb/día hábil en este rango (${filas.length} datos, regresión lineal por mínimos cuadrados)`;
                } else if (mostrarTendencia && filas.length) {
                    tendenciaInfo.textContent = 'No hay suficientes datos en el rango para calcular una tendencia.';
                } else {
                    tendenciaInfo.textContent = '';
                }
                tendenciaInfo.classList.toggle('nota-aviso', Boolean(mostrarTendencia && !regresion && filas.length));
            }

            if (chartRiesgoPaisInstance) {
                chartRiesgoPaisInstance.destroy();
            }

            chartRiesgoPaisInstance = new Chart(canvas.getContext('2d'), {
                type: 'line',
                data: { labels, datasets },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    ...(pesado ? { animation: false } : {}),
                    normalized: true,
                    // Aire arriba y a la derecha para que la etiqueta del máximo y la del último dato no se corten
                    ...(usarEtiquetas ? { layout: { padding: { top: 18, right: 14 } } } : {}),
                    interaction: { mode: 'index', intersect: false },
                    plugins: {
                        legend: { display: datasets.length > 1 },
                        // Valor en pb entero y, debajo, la variación del día
                        tooltip: {
                            callbacks: {
                                label: ctx => (ctx.datasetIndex === 0
                                    ? `Riesgo país: ${RP_FMT_ENTERO.format(ctx.parsed.y)} pb`
                                    : `Tendencia: ${RP_FMT_ENTERO.format(ctx.parsed.y)} pb`),
                                afterLabel: ctx => {
                                    const p = filas[ctx.dataIndex];
                                    if (ctx.datasetIndex !== 0 || !p || !Number.isFinite(p.variacionAbs)) return '';
                                    return `Var. diaria: ${formatearVariacionAbsPb(p.variacionAbs)} (${rpPct(p.variacionPct)})`;
                                }
                            }
                        },
                        // Variación superpuesta: neutra (el signo dice si subió o bajó, como en la
                        // tabla), 11 px, y 'auto' oculta las que se pisarían
                        datalabels: usarEtiquetas ? {
                            align: 'top',
                            anchor: 'end',
                            // Halo del color de la tarjeta: ni la serie ni la tendencia tachan el número
                            offset: 6,
                            textStrokeColor: colorTema('--surface-raised'),
                            textStrokeWidth: 4,
                            font: { size: 11, weight: '600' },
                            color: colorTema('--text-muted'),
                            display: ctx => (ctx.datasetIndex === 0 ? 'auto' : false),
                            formatter: (value, ctx) => {
                                const p = filas[ctx.dataIndex];
                                if (!p) return '';
                                const variacion = unidad === 'pb' ? p.variacionAbs : p.variacionPct;
                                if (!Number.isFinite(variacion)) return '';
                                return unidad === 'pb' ? rpVariacionPb(variacion) : rpPct(variacion);
                            }
                        } : false
                    },
                    scales: {
                        x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 8, callback: window.tickFechaCorta } },
                        y: { title: { display: true, text: 'Puntos básicos (pb)' }, ...(usarEtiquetas ? { grace: '6%' } : {}) }
                    }
                },
                plugins: usarEtiquetas ? [ChartDataLabels] : []
            });
            // Nombre accesible con lo que se ve
            const extras = [mostrarVariacion && usarEtiquetas ? 'con la variación diaria' : '', regresion ? 'con línea de tendencia' : ''].filter(Boolean).join(' y ');
            canvas.setAttribute('aria-label', labels.length
                ? `Gráfico del riesgo país en puntos básicos, del ${labels[0]} al ${labels[labels.length - 1]}${extras ? `, ${extras}` : ''}. Los mismos datos están en la tabla de abajo.`
                : 'Gráfico del riesgo país, sin datos en el rango elegido.');
        }

        function exportarGraficoRiesgoPais() {
            if (!chartRiesgoPaisInstance) return;
            const inputDesde = document.getElementById('riesgoPaisDesde');
            const inputHasta = document.getElementById('riesgoPaisHasta');
            const desde = inputDesde ? inputDesde.value : '';
            const hasta = inputHasta ? inputHasta.value : '';
            exportarGraficoPNG(chartRiesgoPaisInstance, `riesgo-pais-${desde}_a_${hasta}.png`);
        }

        // Rangos rápidos: meses hacia atrás desde el último dato, en hora local; 0 = toda la serie
        function rpRangoRapido(meses) {
            const primera = serieRiesgoPais[0].fecha;
            const ultima = serieRiesgoPais[serieRiesgoPais.length - 1].fecha;
            let desde = primera;
            if (meses > 0) {
                const [a, m, d] = ultima.split('-').map(Number);
                const diasDelMes = new Date(a, m - 1 - meses + 1, 0).getDate(); // 31/05 - 3 meses = 28/02, no 03/03
                const f = new Date(a, m - 1 - meses, Math.min(d, diasDelMes));
                const iso = `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, '0')}-${String(f.getDate()).padStart(2, '0')}`;
                if (iso > primera) desde = iso;
            }
            return { desde, hasta: ultima };
        }

        function rpFiltroRapido(meses) {
            if (!serieRiesgoPais.length) return;
            const rango = rpRangoRapido(meses);
            document.getElementById('riesgoPaisDesde').value = rango.desde;
            document.getElementById('riesgoPaisHasta').value = rango.hasta;
            actualizarVistaRiesgoPais();
        }

        // El rango rápido activo se deriva del rango elegido (clic, fechas a mano o link compartido):
        // queda marcado el que coincide, o ninguno. Solo mueve .active; aria-pressed lo refleja ux.js.
        function rpMarcarFiltro() {
            const desde = document.getElementById('riesgoPaisDesde').value;
            const hasta = document.getElementById('riesgoPaisHasta').value;
            let marcado = false;
            document.querySelectorAll('#rpFiltros .btn-quick-filter').forEach(b => {
                const rango = serieRiesgoPais.length ? rpRangoRapido(Number(b.dataset.meses)) : null;
                const activo = !marcado && Boolean(rango) && rango.desde === desde && rango.hasta === hasta;
                if (activo) marcado = true;
                b.classList.toggle('active', activo);
            });
        }

        function actualizarVistaRiesgoPais() {
            rpMarcarFiltro();
            renderTablaRiesgoPais();
            renderGraficoRiesgoPais();
        }

        async function cargarRiesgoPaisHistorial() {
            const box = document.getElementById('riesgoPaisResumenBox');
            const fechaDisplay = document.getElementById('riesgoPaisTabFecha');
            const valorDisplay = document.getElementById('riesgoPaisTabValor');
            const variacionDisplay = document.getElementById('riesgoPaisTabVariacion');
            const meta = document.getElementById('riesgoPaisTabMeta');
            const btnRefresh = document.getElementById('btnRefreshRiesgoPaisTab');
            if (!fechaDisplay || !valorDisplay || !variacionDisplay || !meta) return;

            if (!iniciarCarga(box, btnRefresh)) return;
            box.classList.remove('cotizacion-error');
            fechaDisplay.textContent = '';
            valorDisplay.textContent = 'Cargando…';
            variacionDisplay.textContent = 'Cargando…';
            variacionDisplay.classList.remove('valor-positivo', 'valor-negativo');
            meta.textContent = 'Consultando el historial…';

            try {
                const serieCruda = await obtenerRiesgoPaisHistorial();
                serieRiesgoPais = calcularVariacionesRiesgoPais(serieCruda);

                if (serieRiesgoPais.length === 0) throw new Error('Serie vacía');

                const ultimo = serieRiesgoPais[serieRiesgoPais.length - 1];
                fechaDisplay.textContent = `al ${formatearFechaCorta(ultimo.fecha)}`;
                valorDisplay.textContent = `${Math.round(ultimo.valor).toLocaleString('es-AR')} pb`;
                variacionDisplay.textContent = `${formatearVariacionAbsPb(ultimo.variacionAbs)} (${rpPct(ultimo.variacionPct)})`;
                // Variación de mercado: neutra, la flecha (gris) lleva el sentido
                variacionDisplay.classList.toggle('valor-positivo', ultimo.variacionAbs > 0);
                variacionDisplay.classList.toggle('valor-negativo', ultimo.variacionAbs < 0);
                // Cuánto tiene el dato y desde cuándo es la serie, sin la cantidad de registros
                const habiles = diasHabilesDesde(ultimo.fecha);
                const frescura = habiles === null ? ''
                    : (habiles === 0 ? 'Dato de hoy · ' : (habiles === 1 ? 'Hace 1 día hábil · ' : `Hace ${habiles} días hábiles · `));
                meta.textContent = `${frescura}Serie diaria desde el ${formatearFechaCorta(serieRiesgoPais[0].fecha)} · Fuente: Ámbito, vía ArgentinaDatos`;

                poblarFechasRiesgoPais();
                actualizarVistaRiesgoPais();
            } catch (error) {
                console.error('Error al obtener el historial de riesgo país:', error);
                box.classList.add('cotizacion-error');
                fechaDisplay.textContent = '';
                valorDisplay.textContent = '—';
                variacionDisplay.textContent = '—';
                variacionDisplay.classList.remove('valor-positivo', 'valor-negativo');
                meta.textContent = 'No se pudo obtener el historial. ' + textoReintento('Actualizar');
            } finally {
                terminarCarga(box, btnRefresh);
            }
        }

        // ==========================================
        // IPC NIVEL GENERAL (INDEC vía API de Series de Tiempo - datos.gob.ar)
        // ==========================================
        const IPC_SERIES_ID = '148.3_INIVELNAL_DICI_M_26'; // IPC Nivel General, Nacional, base dic-2016=100
        let serieIPC = []; // [{ mes, indice, variacionMensual, variacionInteranual }]

        async function obtenerIPCNivelGeneral() {
            const local = await leerDatosLocales('/data/ipc.json');
            if (local) {
                return local.serie
                    .map(p => ({ mes: String(p.mes).slice(0, 7), indice: Number(p.indice) }))
                    .filter(p => Number.isFinite(p.indice))
                    .sort((a, b) => a.mes.localeCompare(b.mes));
            }
            const url = `https://apis.datos.gob.ar/series/api/series/?ids=${IPC_SERIES_ID}&start_date=2016-12&format=json&limit=1000`;
            const response = await pedirConLimite(url, 30000);
            if (!response.ok) throw new Error('Respuesta no OK: ' + response.status);
            const json = await response.json();
            if (!Array.isArray(json.data)) throw new Error('Formato de respuesta inesperado');

            return json.data
                .map(([fecha, indice]) => ({ mes: String(fecha).slice(0, 7), indice: Number(indice) }))
                .filter(p => Number.isFinite(p.indice))
                .sort((a, b) => a.mes.localeCompare(b.mes));
        }

        function calcularVariacionesIPC(serie) {
            // serie: [{mes, indice}] ordenada cronológicamente ascendente
            return serie.map((punto, i) => {
                const mesAnterior = serie[i - 1];
                const mismoMesAnioAnterior = serie[i - 12];

                const variacionMensual = mesAnterior
                    ? (punto.indice / mesAnterior.indice - 1) * 100
                    : null; // dic-2016 es la base: no hay mes anterior

                const variacionInteranual = mismoMesAnioAnterior
                    ? (punto.indice / mismoMesAnioAnterior.indice - 1) * 100
                    : null; // recién calculable desde 12 meses después del inicio de la serie

                return { ...punto, variacionMensual, variacionInteranual };
            });
        }

        function calcularInflacionAcumuladaIPC(serie, meses) {
            // Inflación acumulada compuesta de los últimos N meses (no es la simple suma de las
            // variaciones mensuales, sino el producto de los factores mes a mes menos 1).
            if (!Array.isArray(serie) || serie.length < meses) return null;
            const ultimosN = serie.slice(-meses);
            if (ultimosN.some(p => !Number.isFinite(p.variacionMensual))) return null;
            const factorAcumulado = ultimosN.reduce((factor, p) => factor * (1 + p.variacionMensual / 100), 1);
            return (factorAcumulado - 1) * 100;
        }

        function formatearMesIPC(mesStr) {
            const [anio, mes] = mesStr.split('-').map(Number);
            const nombres = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
            return `${nombres[mes - 1]} ${anio}`;
        }

        function formatearPorcentajeIPC(valor) {
            if (!Number.isFinite(valor)) return '—';
            const signo = valor > 0 ? '+' : '';
            return `${signo}${formatPct(valor, 1)}`;
        }

        // Pares Desde/Hasta de meses (IPC, Dólar vs. inflación y Calc. inflación): un solo armado,
        // con las opciones agrupadas por año en orden cronológico. El texto de cada
        // opción conserva el año ("Mar 2020"), que es lo que se ve con el select cerrado.
        function llenarSelectsMeses(selects, meses, etiqueta = formatearMesIPC) {
            const porAnio = new Map();
            meses.forEach(m => {
                const anio = m.slice(0, 4);
                if (!porAnio.has(anio)) porAnio.set(anio, []);
                porAnio.get(anio).push(m);
            });
            const html = [...porAnio].map(([anio, lista]) =>
                `<optgroup label="${anio}">${lista.map(m => `<option value="${m}">${etiqueta(m)}</option>`).join('')}</optgroup>`
            ).join('');
            selects.forEach(sel => { if (sel) sel.innerHTML = html; });
        }

        // Desde/Hasta elegidos a mano (criterio único): si quedan cruzados, se corre el
        // otro extremo, así nunca quedan en pantalla resultados de un rango anterior
        function corregirRangoMeses(selectDesde, selectHasta, origen) {
            if (!selectDesde || !selectHasta || !selectDesde.value || !selectHasta.value) return;
            if (selectDesde.value <= selectHasta.value) return;
            if (origen === 'hasta') selectDesde.value = selectHasta.value;
            else selectHasta.value = selectDesde.value;
        }

        function poblarSelectsIPC() {
            const selectDesde = document.getElementById('ipcDesde');
            const selectHasta = document.getElementById('ipcHasta');
            if (!selectDesde || !selectHasta || serieIPC.length === 0) return;

            llenarSelectsMeses([selectDesde, selectHasta], serieIPC.map(p => p.mes));

            const desdeDefault = serieIPC.some(p => p.mes === '2026-01') ? '2026-01' : serieIPC[0].mes;
            selectDesde.value = desdeDefault;
            selectHasta.value = serieIPC[serieIPC.length - 1].mes;
        }

        function renderTablaIPC() {
            const cuerpo = document.getElementById('cuerpoTablaIPC');
            const selectDesde = document.getElementById('ipcDesde');
            const selectHasta = document.getElementById('ipcHasta');
            if (!cuerpo || !selectDesde || !selectHasta) return;

            const desde = selectDesde.value;
            const hasta = selectHasta.value;
            if (!desde || !hasta) return;

            const filas = serieIPC
                .filter(p => p.mes >= desde && p.mes <= hasta)
                .slice()
                .reverse(); // más reciente primero, como un historial

            cuerpo.innerHTML = filas.map(p => `
                <tr>
                    <th scope="row">${formatearMesIPC(p.mes)}</th>
                    <td>${p.indice.toLocaleString('es-AR', { maximumFractionDigits: 2 })}</td>
                    <td>${formatearPorcentajeIPC(p.variacionMensual)}</td>
                    <td>${formatearPorcentajeIPC(p.variacionInteranual)}</td>
                </tr>
            `).join('');
        }

        function obtenerFilasFiltradasIPC() {
            const selectDesde = document.getElementById('ipcDesde');
            const selectHasta = document.getElementById('ipcHasta');
            if (!selectDesde || !selectHasta) return [];
            const desde = selectDesde.value;
            const hasta = selectHasta.value;
            if (!desde || !hasta) return [];
            return serieIPC.filter(p => p.mes >= desde && p.mes <= hasta); // orden cronológico ascendente
        }

        // ==========================================
        // CALCULADORA DE INFLACION ENTRE FECHAS (reusa serieIPC)
        // ==========================================
        // Sin serie del IPC la calculadora no puede funcionar: se dice, en vez de quedar en "Cargando…"
        function marcarCalcInflacionSinDatos() {
            const box = document.getElementById('calcInfResumenBox');
            const meta = document.getElementById('calcInfMeta');
            ['calcInfDesde', 'calcInfHasta'].forEach(id => {
                const sel = document.getElementById(id);
                if (sel) sel.innerHTML = '<option value="">Sin datos del IPC</option>';
            });
            if (box) box.classList.add('cotizacion-error');
            if (meta) meta.textContent = 'No se pudo obtener la serie del IPC, que hace falta para calcular. ' + textoReintento('Actualizar');
            const btn = document.getElementById('btnRefreshCalcInf');
            if (btn) btn.hidden = false;
        }

        function poblarSelectsCalcInflacion() {
            const boxCalc = document.getElementById('calcInfResumenBox');
            if (boxCalc) boxCalc.classList.remove('cotizacion-error');
            const btnCalc = document.getElementById('btnRefreshCalcInf');
            if (btnCalc && !btnCalc.hidden) {
                // Si el reintento salió bien con el foco en «Actualizar», el foco pasa al primer mes
                const conFoco = document.activeElement === btnCalc;
                btnCalc.hidden = true;
                if (conFoco) { const desde = document.getElementById('calcInfDesde'); if (desde) desde.focus(); }
            }
            const selectDesde = document.getElementById('calcInfDesde');
            const selectHasta = document.getElementById('calcInfHasta');
            if (!selectDesde || !selectHasta || serieIPC.length === 0) return;

            llenarSelectsMeses([selectDesde, selectHasta], serieIPC.map(p => p.mes));

            selectDesde.value = serieIPC[0].mes;
            selectHasta.value = serieIPC[serieIPC.length - 1].mes;

            calcularInflacionEntreFechasUI();
        }

        // Rangos rápidos, por índice: "12 meses" = interanual (Oct 2025 → Oct 2026);
        // "En el año" = Dic del año anterior → último dato (cuenta enero). Hasta = último dato.
        function rangosCalcInflacion() {
            const ultimo = serieIPC[serieIPC.length - 1].mes;
            const primero = serieIPC[0].mes;
            const desde = {
                '12m': sumarMesesIPC(ultimo, -12),
                '5a': sumarMesesIPC(ultimo, -60),
                anio: `${Number(ultimo.slice(0, 4)) - 1}-12`,
                todo: primero
            };
            Object.keys(desde).forEach(k => { if (desde[k] < primero) desde[k] = primero; });
            return desde;
        }

        function aplicarRangoCalcInflacion(rango) {
            if (serieIPC.length === 0) return;
            const desde = rangosCalcInflacion()[rango];
            if (!desde) return;
            const selectDesde = document.getElementById('calcInfDesde');
            selectDesde.value = desde;
            document.getElementById('calcInfHasta').value = serieIPC[serieIPC.length - 1].mes;
            // Recalcula y lo guarda (ux.js escucha el change)
            selectDesde.dispatchEvent(new Event('change', { bubbles: true }));
        }

        function calcularInflacionEntreFechas(mesDesde, mesHasta) {
            // Usa el índice directamente (no encadena variaciones mensuales redondeadas),
            // así el resultado coincide exactamente con la serie oficial.
            const puntoDesde = serieIPC.find(p => p.mes === mesDesde);
            const puntoHasta = serieIPC.find(p => p.mes === mesHasta);
            if (!puntoDesde || !puntoHasta) return null;
            return (puntoHasta.indice / puntoDesde.indice - 1) * 100;
        }

        // origen: 'desde' | 'hasta' cuando la persona cambia un mes; vacío al recalcular
        function calcularInflacionEntreFechasUI(origen) {
            const selectDesde = document.getElementById('calcInfDesde');
            const selectHasta = document.getElementById('calcInfHasta');
            const caja = document.getElementById('calcInfResumenBox');
            const etiqueta = document.getElementById('calcInfEtiqueta');
            const acumuladaDisplay = document.getElementById('calcInfAcumulada');
            const lectura = document.getElementById('calcInfLectura');
            const promedioDisplay = document.getElementById('calcInfPromedio');
            const ayuda = document.getElementById('calcInfAyuda');
            const montoAyuda = document.getElementById('calcInfMontoAyuda');
            const meta = document.getElementById('calcInfMeta');
            const montoInput = document.getElementById('calcInfMonto');
            const montoRow = document.getElementById('calcInfMontoResultRow');
            const montoEtiqueta = document.getElementById('calcInfMontoEtiqueta');
            const montoResult = document.getElementById('calcInfMontoResult');
            if (!selectDesde || !selectHasta || !acumuladaDisplay || !meta) return;
            if (!selectDesde.value || !selectHasta.value || serieIPC.length === 0) return;

            const primero = serieIPC[0].mes;
            const ultimo = serieIPC[serieIPC.length - 1].mes;
            // Rango imposible: si "Desde" queda igual o después de "Hasta", "Hasta" salta
            // al último dato; si es "Hasta" el que se cruza, "Desde" pasa al mes anterior
            if (selectDesde.value >= selectHasta.value) {
                if (origen === 'desde' && selectDesde.value < ultimo) selectHasta.value = ultimo;
                else if (origen === 'hasta' && selectHasta.value > primero) selectDesde.value = sumarMesesIPC(selectHasta.value, -1);
            }
            // En "Hasta" solo meses posteriores a "Desde"; "Desde" no puede ser el último dato
            [...selectHasta.options].forEach(o => { o.disabled = o.value <= selectDesde.value; });
            [...selectDesde.options].forEach(o => { o.disabled = o.value >= ultimo; });

            const desde = selectDesde.value;
            const hasta = selectHasta.value;

            // Rango rápido marcado según el rango que se ve (aria-pressed lo pone ux.js)
            const rangos = rangosCalcInflacion();
            document.querySelectorAll('#calcInfRangos .btn-quick-filter').forEach(b =>
                b.classList.toggle('active', hasta === ultimo && rangos[b.dataset.rango] === desde));

            // Red de seguridad (links viejos con el rango invertido): sin número ni Compartir
            const sinResultado = texto => {
                if (caja) caja.classList.add('sin-resultado');
                if (etiqueta) etiqueta.textContent = 'Inflación acumulada';
                acumuladaDisplay.textContent = '—';
                if (lectura) lectura.textContent = '';
                if (promedioDisplay) promedioDisplay.textContent = '—';
                if (ayuda) ayuda.textContent = '';
                if (montoRow) montoRow.style.display = 'none';
                meta.textContent = texto;
                meta.classList.add('nota-aviso');
            };
            if (desde >= hasta) return sinResultado('El mes «Desde» tiene que ser anterior al mes «Hasta».');

            const variacion = calcularInflacionEntreFechas(desde, hasta);
            if (!Number.isFinite(variacion)) return sinResultado('No se pudo calcular con los meses elegidos.');
            if (caja) caja.classList.remove('sin-resultado');

            // Lectura del mismo número: no cambia el cálculo, que sigue siendo por índice
            const [a1, m1] = desde.split('-').map(Number), [a2, m2] = hasta.split('-').map(Number);
            const meses = (a2 - a1) * 12 + (m2 - m1);
            const factor = 1 + variacion / 100;
            const promedio = (Math.pow(factor, 1 / meses) - 1) * 100; // misma fórmula que la tarjeta de Compartir
            const fmtFactor = factor.toLocaleString('es-AR', { maximumFractionDigits: factor >= 10 ? 0 : 1 });

            if (etiqueta) etiqueta.textContent = `Inflación entre ${formatearMesIPC(desde)} y ${formatearMesIPC(hasta)}`;
            acumuladaDisplay.textContent = formatearPorcentajeIPC(variacion);
            if (lectura) {
                // "×N" solo si los precios al menos se duplicaron: "se multiplicaron por 1,02" no dice nada
                lectura.textContent = factor >= 2
                    ? `Los precios se multiplicaron por ${fmtFactor}: lo que costaba $\u00a0100 pasó a costar ${formatCurrency(100 * factor)}.`
                    : `Lo que costaba $\u00a0100 pasó a costar ${formatCurrency(100 * factor)}.`;
            }
            if (promedioDisplay) promedioDisplay.textContent = formatearPorcentajeIPC(promedio);
            // Qué meses cuenta: se comparan los índices de los dos meses, así que la
            // inflación del mes "Desde" no entra
            if (ayuda) {
                const siguiente = formatearMesIPC(sumarMesesIPC(desde, 1));
                ayuda.textContent = meses === 1
                    ? `Cuenta la inflación de ${siguiente}: 1 mes.`
                    : `Cuenta la inflación de ${siguiente} a ${formatearMesIPC(hasta)}: ${meses} meses.`;
            }
            if (montoAyuda) montoAyuda.textContent = `En pesos de ${formatearMesIPC(desde)}.`;
            meta.textContent = `Fuente: INDEC, IPC Nivel General Nacional. Último dato: ${formatearMesIPC(ultimo)}.`;
            meta.classList.remove('nota-aviso');

            const monto = montoInput ? leerNumero(montoInput) : NaN;
            if (montoRow && montoResult) {
                if (Number.isFinite(monto) && monto > 0) {
                    const equivalente = monto * (1 + variacion / 100);
                    if (montoEtiqueta) montoEtiqueta.textContent = `Equivale en ${formatearMesIPC(hasta)} a`;
                    montoResult.textContent = formatCurrency(equivalente);
                    montoRow.style.display = 'flex';
                } else {
                    montoRow.style.display = 'none';
                }
            }
        }

        let chartIPCInstance = null;

        function renderGraficoIPC() {
            const canvas = document.getElementById('chartIPC');
            if (!canvas || typeof Chart === 'undefined') return;

            const filas = obtenerFilasFiltradasIPC();
            const modoSelect = document.getElementById('seriesIPC');
            const modo = modoSelect ? modoSelect.value : 'ambas';
            // Serie de más de 24 meses: sin puntos, barras más juntas y eje X por años
            const largo = filas.length > 24;
            // Un solo formateador de ticks para los dos paneles
            const tickPct = v => `${conMenos(v.toLocaleString('es-AR', { maximumFractionDigits: 1 }))}%`;

            const labels = filas.map(p => formatearMesIPC(p.mes));
            const datasets = [];

            // Mensual e interanual en el mismo color: es el mismo indicador en otro panel, y la
            // leyenda ya distingue barra de línea
            if (modo === 'ambas' || modo === 'mensual') {
                datasets.push({
                    type: 'bar',
                    label: 'Mensual',
                    data: filas.map(p => p.variacionMensual),
                    backgroundColor: colorSerie(1),
                    yAxisID: 'yMensual',
                    ...(largo ? { categoryPercentage: 0.9, barPercentage: 1 } : {}),
                    order: 2
                });
            }

            if (modo === 'ambas' || modo === 'interanual') {
                datasets.push({
                    type: 'line',
                    label: 'Interanual',
                    data: filas.map(p => p.variacionInteranual),
                    borderColor: colorSerie(1),
                    backgroundColor: colorSerie(1),
                    pointRadius: largo ? 0 : 3, // serie mensual corta: con puntos
                    yAxisID: modo === 'ambas' ? 'yInteranual' : 'yMensual',
                    order: 1
                });
            }

            const scales = {
                x: largo
                    ? {
                        grid: { display: false },
                        ticks: {
                            maxRotation: 0,
                            autoSkip: false,
                            // Solo enero, con el año; en pantallas angostas, año por medio
                            callback(valor, i) {
                                const mes = filas[i] && filas[i].mes;
                                if (!mes || !mes.endsWith('-01')) return null;
                                const anio = Number(mes.slice(0, 4));
                                const paso = this.chart.width < 520 ? 2 : 1;
                                return anio % paso === 0 ? String(anio) : null;
                            }
                        }
                    }
                    : { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 12 } }
            };

            if (modo === 'ambas') {
                // Dos paneles apilados con el mismo eje X (stack + stackWeight): cada serie con su
                // escala, sin el doble eje que las hacía cruzarse. El que se declara primero va abajo.
                scales.yInteranual = { type: 'linear', position: 'left', stack: 'ipc', stackWeight: 1, offset: true, beginAtZero: true,
                    title: { display: true, text: 'Interanual' }, ticks: { maxTicksLimit: 4, callback: tickPct } };
                scales.yMensual = { type: 'linear', position: 'left', stack: 'ipc', stackWeight: 1.4, offset: true, beginAtZero: true,
                    title: { display: true, text: 'Mensual' }, ticks: { maxTicksLimit: 5, callback: tickPct } };
            } else {
                scales.yMensual = { type: 'linear', position: 'left', beginAtZero: true,
                    title: { display: true, text: modo === 'mensual' ? 'Mensual' : 'Interanual' }, ticks: { callback: tickPct } };
            }

            if (chartIPCInstance) {
                chartIPCInstance.destroy();
            }
            // Dos paneles necesitan más alto que uno
            canvas.parentElement.classList.toggle('chart-canvas-wrap--paneles', modo === 'ambas');

            chartIPCInstance = new Chart(canvas.getContext('2d'), {
                type: 'bar',
                data: { labels, datasets },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    interaction: { mode: 'index', intersect: false },
                    plugins: {
                        // La leyenda sigue el orden de los paneles: arriba la mensual
                        legend: { display: true, reverse: true },
                        tooltip: { callbacks: { label: c => `${c.dataset.label}: ${formatearPorcentajeIPC(c.parsed.y)}` } }
                    },
                    scales
                }
            });
            // Nombre accesible con la serie y el rango que se ven
            canvas.setAttribute('aria-label', labels.length
                ? `Gráfico de inflación ${modo === 'ambas' ? 'mensual e interanual' : modo}, de ${labels[0]} a ${labels[labels.length - 1]}. Los mismos datos están en la tabla de abajo.`
                : 'Gráfico de inflación, sin datos en el rango elegido.');
        }

        function exportarGraficoIPC() {
            if (!chartIPCInstance) return;
            const selectDesde = document.getElementById('ipcDesde');
            const selectHasta = document.getElementById('ipcHasta');
            const desde = selectDesde ? selectDesde.value : '';
            const hasta = selectHasta ? selectHasta.value : '';
            exportarGraficoPNG(chartIPCInstance, `ipc-${desde}_a_${hasta}.png`);
        }

        // Acumulada del rango elegido. Misma fórmula que la tarjeta de Compartir: índice
        // del último mes sobre el del mes anterior al rango (no encadena redondeos)
        function renderResumenRangoIPC() {
            const el = document.getElementById('ipcRangoResumen');
            if (!el) return;
            const desde = document.getElementById('ipcDesde').value;
            const hasta = document.getElementById('ipcHasta').value;
            el.classList.remove('nota-aviso');
            if (!desde || !hasta || serieIPC.length === 0) { el.textContent = ''; return; }
            if (desde > hasta) {
                // Respaldo: el cambio a mano ya corrige el otro extremo (ipcCambioRango)
                el.textContent = 'El mes «Desde» tiene que ser anterior o igual al mes «Hasta».';
                el.classList.add('nota-aviso');
                return;
            }
            const filas = obtenerFilasFiltradasIPC();
            const iBase = serieIPC.findIndex(p => p.mes === desde) - 1; // mes previo al rango
            if (!filas.length || iBase < 0) {
                el.textContent = `Desde ${formatearMesIPC(desde)} no hay mes anterior para calcular la acumulada (${formatearMesIPC(serieIPC[0].mes)} es la base de la serie).`;
                return;
            }
            const acumulada = (filas[filas.length - 1].indice / serieIPC[iBase].indice - 1) * 100;
            const conMensual = filas.filter(p => Number.isFinite(p.variacionMensual));
            const max = conMensual.reduce((a, p) => (!a || p.variacionMensual > a.variacionMensual ? p : a), null);
            const periodo = desde === hasta ? formatearMesIPC(desde) : `${formatearMesIPC(desde)} – ${formatearMesIPC(hasta)}`;
            // Solo textos propios (meses y números ya formateados): nada que escriba la persona
            el.innerHTML = `Acumulada ${periodo}: <strong>${formatearPorcentajeIPC(acumulada)}</strong>`
                + (max && filas.length > 1 ? ` <span class="ipc-rango-sep" aria-hidden="true">·</span> Mes más alto: ${formatearMesIPC(max.mes)} (${formatearPorcentajeIPC(max.variacionMensual)})` : '');
        }

        // Rangos rápidos del IPC: hasta el último dato publicado
        function rangoRapidoIPC(tipo) {
            if (serieIPC.length === 0) return null;
            const ultimoMes = serieIPC[serieIPC.length - 1].mes;
            const primerMes = serieIPC[0].mes;
            const desde = tipo === 'anio' ? `${ultimoMes.slice(0, 4)}-01`
                : tipo === '12m' ? sumarMesesIPC(ultimoMes, -11)
                : tipo === '6m' ? sumarMesesIPC(ultimoMes, -5)
                : tipo === 'todo' ? primerMes : null;
            if (!desde) return null;
            return { desde: desde >= primerMes ? desde : primerMes, hasta: ultimoMes };
        }

        // El botón marcado se deriva del rango que se ve (clic, cambio a mano o link compartido).
        // Solo mueve .active: aria-pressed lo refleja ux.js
        function sincronizarFiltrosRapidosIPC() {
            const desde = document.getElementById('ipcDesde').value;
            const hasta = document.getElementById('ipcHasta').value;
            document.querySelectorAll('#ipcFiltros .btn-quick-filter').forEach(btn => {
                const r = rangoRapidoIPC(btn.dataset.rango);
                btn.classList.toggle('active', Boolean(r && r.desde === desde && r.hasta === hasta));
            });
        }

        function actualizarVistaIPC() {
            renderResumenRangoIPC();
            renderTablaIPC();
            renderGraficoIPC();
            sincronizarFiltrosRapidosIPC();
        }

        // Desde/Hasta a mano: si quedan cruzados se corre el otro extremo
        function ipcCambioRango(origen) {
            corregirRangoMeses(document.getElementById('ipcDesde'), document.getElementById('ipcHasta'), origen);
            actualizarVistaIPC();
        }

        function sumarMesesIPC(mesStr, delta) {
            const [anio, mes] = mesStr.split('-').map(Number);
            const fecha = new Date(anio, mes - 1 + delta, 1);
            return `${fecha.getFullYear()}-${String(fecha.getMonth() + 1).padStart(2, '0')}`;
        }

        function aplicarFiltroRapidoIPC(tipo) {
            const selectDesde = document.getElementById('ipcDesde');
            const selectHasta = document.getElementById('ipcHasta');
            const r = rangoRapidoIPC(tipo);
            if (!selectDesde || !selectHasta || !r) return;
            selectDesde.value = r.desde;
            selectHasta.value = r.hasta;
            actualizarVistaIPC();
        }

        async function cargarIPC() {
            const box = document.getElementById('ipcResumenBox');
            const mesDisplay = document.getElementById('ipcUltimoMes');
            const mensualDisplay = document.getElementById('ipcUltimaMensual');
            const interanualDisplay = document.getElementById('ipcUltimaInteranual');
            const acumulada6mDisplay = document.getElementById('ipcAcumulada6m');
            const meta = document.getElementById('ipcMeta');
            const btnRefresh = document.getElementById('btnRefreshIPC');
            const inflacionCard = document.getElementById('inflacionCard');
            const inflacionCardValor = document.getElementById('inflacionCardValor');
            const inflacionCardFecha = document.getElementById('inflacionCardFecha');
            if (!mesDisplay || !mensualDisplay || !interanualDisplay || !meta) return;

            if (!iniciarCarga(box, btnRefresh)) return;
            const btnCalcInf = document.getElementById('btnRefreshCalcInf');
            if (btnCalcInf) btnCalcInf.setAttribute('aria-disabled', 'true');
            if (inflacionCard) inflacionCard.setAttribute('aria-busy', 'true');
            box.classList.remove('cotizacion-error');
            mesDisplay.textContent = '';
            mensualDisplay.textContent = 'Cargando…';
            interanualDisplay.textContent = 'Cargando…';
            if (acumulada6mDisplay) acumulada6mDisplay.textContent = 'Cargando…';
            meta.textContent = 'Consultando la serie del INDEC…';
            if (inflacionCardValor) inflacionCardValor.textContent = 'Cargando…';
            if (inflacionCardFecha) inflacionCardFecha.textContent = '';

            try {
                const serieCruda = await obtenerIPCNivelGeneral();
                serieIPC = calcularVariacionesIPC(serieCruda);

                if (serieIPC.length === 0) throw new Error('Serie vacía');

                const ultimo = serieIPC[serieIPC.length - 1];
                mesDisplay.textContent = formatearMesIPC(ultimo.mes);
                mensualDisplay.textContent = formatearPorcentajeIPC(ultimo.variacionMensual);
                interanualDisplay.textContent = formatearPorcentajeIPC(ultimo.variacionInteranual);
                if (acumulada6mDisplay) {
                    acumulada6mDisplay.textContent = formatearPorcentajeIPC(calcularInflacionAcumuladaIPC(serieIPC, 6));
                }
                // Qué meses suma "Acumulada en 6 meses"
                const periodo6m = document.getElementById('ipcAcumulada6mPeriodo');
                if (periodo6m) {
                    periodo6m.textContent = serieIPC.length >= 6
                        ? `${formatearMesIPC(serieIPC[serieIPC.length - 6].mes)} – ${formatearMesIPC(ultimo.mes)}`
                        : '';
                }
                meta.textContent = 'Serie: IPC Nivel General Nacional (base dic-2016 = 100) · Fuente: INDEC, vía datos.gob.ar';

                // Mismo dato que la pestaña IPC, para que el sidebar y la pestaña nunca queden desincronizados
                if (inflacionCardValor) inflacionCardValor.textContent = formatearPorcentajeIPC(ultimo.variacionMensual);
                if (inflacionCardFecha) inflacionCardFecha.textContent = formatearMesIPC(ultimo.mes);
                if (inflacionCard) {
                    inflacionCard.classList.remove('stat-error');
                    // Atrasada si entre el mes actual y el último publicado hay más de 2 meses
                    const [anioUlt, mesUlt] = ultimo.mes.split('-').map(Number);
                    const hoy = hoyAR();
                    const mesesAtraso = (hoy.getFullYear() - anioUlt) * 12 + (hoy.getMonth() + 1 - mesUlt);
                    inflacionCard.classList.toggle('stat-viejo', mesesAtraso > 2);
                }

                poblarSelectsIPC();
                actualizarVistaIPC();
                poblarSelectsCalcInflacion();
                // ux.js suma la comparación con la inflación al resultado que ya está en pantalla
                document.dispatchEvent(new Event('pf:ipc'));
            } catch (error) {
                console.error('Error al obtener el IPC:', error);
                box.classList.add('cotizacion-error');
                mesDisplay.textContent = '';
                const periodo6mError = document.getElementById('ipcAcumulada6mPeriodo');
                if (periodo6mError) periodo6mError.textContent = '';
                mensualDisplay.textContent = '—';
                interanualDisplay.textContent = '—';
                if (acumulada6mDisplay) acumulada6mDisplay.textContent = '—';
                meta.textContent = 'No se pudo obtener la serie del IPC. ' + textoReintento('Actualizar');
                marcarCalcInflacionSinDatos();
                if (inflacionCardValor) inflacionCardValor.textContent = '—';
                if (inflacionCardFecha) inflacionCardFecha.textContent = 'No disponible';
                if (inflacionCard) {
                    inflacionCard.classList.add('stat-error');
                    inflacionCard.classList.remove('stat-viejo');
                }
            } finally {
                terminarCarga(box, btnRefresh);
                terminarCarga(null, btnCalcInf);
                if (inflacionCard) inflacionCard.removeAttribute('aria-busy');
            }
        }

        cargarTasasPlazoFijo();
        toggleFuenteTasaPlazoFijo();
        // El aviso de plazo sigue al campo aunque el formulario todavía no tenga resultado
        document.getElementById('calculatorForm').addEventListener('input', avisoPlazoPlazoFijo);
        document.getElementById('calculatorForm').addEventListener('change', avisoPlazoPlazoFijo);

        document.getElementById('calculatorForm').addEventListener('submit', function(e) {
            e.preventDefault();
            
            const capital = leerNumero(document.getElementById('capital'));
            const tasaAnual = leerNumero(document.getElementById('tasa')) / 100;
            const plazo = Math.trunc(leerNumero(document.getElementById('plazo')));
            const capitalizacion = document.getElementById('capitalizacion').value;
            
            let capitalFinal;
            let intereses;
            
            if (capitalizacion === 'simple') {
                // Interés simple: I = C * r * t
                intereses = capital * tasaAnual * (plazo / 365);
                capitalFinal = capital + intereses;
            } else if (capitalizacion === 'compuesta') {
                // Interés compuesto diario: A = P(1 + r/n)^(n*t)
                const tasaDiaria = tasaAnual / 365;
                capitalFinal = capital * Math.pow(1 + tasaDiaria, plazo);
                intereses = capitalFinal - capital;
            } else if (capitalizacion === 'mensual') {
                // Interés compuesto mensual: A = P(1 + r/12)^(12*t)
                const tasaMensual = tasaAnual / 12;
                const meses = plazo / 30.44; // Promedio de días por mes
                capitalFinal = capital * Math.pow(1 + tasaMensual, meses);
                intereses = capitalFinal - capital;
            }
            
            const rendimientoTotal = ((capitalFinal - capital) / capital) * 100;
            const meses = plazo / 30.44;
            const rendimientoMensual = meses > 0 ? rendimientoTotal / meses : 0;
            
            // Mostrar resultados
            document.getElementById('capitalInicial').textContent = formatCurrency(capital);
            document.getElementById('intereses').textContent = formatCurrency(intereses);
            document.getElementById('capitalFinal').textContent = formatCurrency(capitalFinal);
            document.getElementById('rendimientoTotal').textContent = formatPct(rendimientoTotal, 2);
            document.getElementById('rendimientoMensual').textContent = formatPct(rendimientoMensual, 2);

            // Fecha de vencimiento (hoy en Buenos Aires + plazo): solo informativa, no cambia la cuenta.
            // No conoce feriados: solo avisa si cae sábado o domingo
            const vto = hoyAR();
            vto.setHours(12, 0, 0, 0);
            vto.setDate(vto.getDate() + plazo);
            document.getElementById('pfVencimiento').textContent =
                isNaN(vto) ? '—' : vto.toLocaleDateString('es-AR', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
            document.getElementById('pfNotaVto').hidden = vto.getDay() !== 0 && vto.getDay() !== 6;
            avisoPlazoPlazoFijo();

            document.getElementById('results').style.display = 'grid';
        });

        // Calculadora de Cauciones
        document.getElementById('caucionesForm').addEventListener('submit', function(e) {
            e.preventDefault();
            
            const capital = leerNumero(document.getElementById('capitalCaucion'));
            const tnaAnual = leerNumero(document.getElementById('tasaCaucion')) / 100;
            const dias = getDiasCaucion();
            if (!dias) {
                this.dataset.mensaje = 'Ingresá una cantidad de días válida (entre 1 y 365).';
                return;
            }
            const tipoComision = document.getElementById('tipoComision').value;
            
            // Calcular interés bruto (interés simple)
            const interesesBrutos = capital * tnaAnual * (dias / 365);
            
            let totalCostos = 0;
            let costoArancel = 0;
            let costoDerechoMercado = 0;
            let costoIVA = 0;
            
            if (tipoComision === 'fija') {
                const comisionPorcentaje = leerNumero(document.getElementById('comision')) / 100;
                totalCostos = interesesBrutos * comisionPorcentaje;
                
                // Ocultar desgloses de las otras opciones
                document.getElementById('detallePersonalizado').style.display = 'none';
                document.getElementById('detalleP2').style.display = 'none';
                document.getElementById('detalleP3').style.display = 'none';
                document.getElementById('detalleP4').style.display = 'none';
            } else if (tipoComision === 'personalizada') {
                // Comisión personalizada
                const arancelPorcentaje = leerNumero(document.getElementById('arancel')) / 100;
                const derechoMercadoPorcentaje = leerNumero(document.getElementById('derechoMercado')) / 100;
                
                // Calcular cada componente sobre los intereses brutos
                costoArancel = interesesBrutos * arancelPorcentaje;
                costoDerechoMercado = interesesBrutos * derechoMercadoPorcentaje;
                
                // IVA del 21% sobre arancel + derecho de mercado
                costoIVA = (costoArancel + costoDerechoMercado) * 0.21;
                
                totalCostos = costoArancel + costoDerechoMercado + costoIVA;
                
                // Mostrar desglose personalizado
                document.getElementById('detallePersonalizado').style.display = 'block';
                document.getElementById('detalleP2').style.display = 'none';
                document.getElementById('detalleP3').style.display = 'none';
                document.getElementById('detalleP4').style.display = 'none';
                document.getElementById('costoArancel').textContent = formatCurrency(costoArancel);
                document.getElementById('costoDerechoMercado').textContent = formatCurrency(costoDerechoMercado);
                document.getElementById('costoIVA').textContent = formatCurrency(costoIVA);
            } else if (tipoComision === 'personalizada2') {
                // Comisión + derecho sobre el capital: comisión y derecho de mercado se calculan sobre el CAPITAL (no sobre los intereses),
                // y el IVA (21%) se calcula por separado para cada uno de los dos conceptos.
                const comisionP2Porcentaje = leerNumero(document.getElementById('comisionP2Pct')) / 100;
                const derechoP2Porcentaje = leerNumero(document.getElementById('derechoP2Pct')) / 100;
                
                const costoComisionP2 = capital * comisionP2Porcentaje;
                const costoIvaComisionP2 = costoComisionP2 * 0.21;
                const costoDerechoP2 = capital * derechoP2Porcentaje;
                const costoIvaDerechoP2 = costoDerechoP2 * 0.21;
                
                totalCostos = costoComisionP2 + costoIvaComisionP2 + costoDerechoP2 + costoIvaDerechoP2;
                
                // Mostrar su desglose
                document.getElementById('detallePersonalizado').style.display = 'none';
                document.getElementById('detalleP2').style.display = 'block';
                document.getElementById('detalleP3').style.display = 'none';
                document.getElementById('detalleP4').style.display = 'none';
                document.getElementById('costoComisionP2').textContent = formatCurrency(costoComisionP2);
                document.getElementById('costoIvaComisionP2').textContent = formatCurrency(costoIvaComisionP2);
                document.getElementById('costoDerechoP2').textContent = formatCurrency(costoDerechoP2);
                document.getElementById('costoIvaDerechoP2').textContent = formatCurrency(costoIvaDerechoP2);
            } else if (tipoComision === 'personalizada3') {
                const arancel = interesesBrutos * (leerNumero(document.getElementById('arancelP3')) / 100);
                const derecho = leerNumero(document.getElementById('derechoFijoP3'));
                const iva = (arancel + derecho) * 0.21;
                totalCostos = arancel + derecho + iva;
                
                document.getElementById('detallePersonalizado').style.display = 'none';
                document.getElementById('detalleP2').style.display = 'none';
                document.getElementById('detalleP3').style.display = 'block';
                document.getElementById('detalleP4').style.display = 'none';
                document.getElementById('costoArancelP3').textContent = formatCurrency(arancel);
                document.getElementById('costoDerechoP3').textContent = formatCurrency(derecho);
                document.getElementById('costoIvaP3').textContent = formatCurrency(iva);
            } else if (tipoComision === 'personalizada4') {
                // Comisión + derechos por plazo, con el IVA de cada uno por separado
                const tasaComision = leerNumero(document.getElementById('comisionP4Tasa'));
                const tasaDerechos = leerNumero(document.getElementById('derechoP4Tasa'));
                
                const costoComisionP4 = (tasaComision / 30 * dias) * capital;
                const derechosBase = (tasaDerechos / 90 * dias * capital);
                const costoIvaComisionP4 = costoComisionP4 * 0.21;
                const costoIvaDerechosP4 = derechosBase * 0.21;
                const costoDerechosP4 = derechosBase;
                
                totalCostos = costoComisionP4 + costoDerechosP4 + costoIvaComisionP4 + costoIvaDerechosP4;
                
                document.getElementById('detallePersonalizado').style.display = 'none';
                document.getElementById('detalleP2').style.display = 'none';
                document.getElementById('detalleP3').style.display = 'none';
                document.getElementById('detalleP4').style.display = 'block';
                document.getElementById('costoComisionP4').textContent = formatCurrency(costoComisionP4);
                document.getElementById('costoDerechosP4').textContent = formatCurrency(costoDerechosP4);
                document.getElementById('costoIvaComisionP4').textContent = formatCurrency(costoIvaComisionP4);
                document.getElementById('costoIvaDerechosP4').textContent = formatCurrency(costoIvaDerechosP4);
            }
            
            // Intereses netos después de todos los costos
            const interesesNetos = interesesBrutos - totalCostos;
            
            // Capital final
            const capitalFinal = capital + interesesNetos;
            
            // Rendimiento neto
            const rendimientoNeto = (interesesNetos / capital) * 100;
            
            // TNA neta (después de costos)
            const tnaEfectiva = (interesesNetos / capital) * (365 / dias) * 100;
            
            // Ganancia diaria promedio
            const gananciaDiaria = dias > 0 ? interesesNetos / dias : 0;
            
            // Mostrar resultados
            document.getElementById('capitalInicialCaucion').textContent = formatCurrency(capital);
            document.getElementById('interesesBrutos').textContent = formatCurrency(interesesBrutos);
            document.getElementById('totalCostos').textContent = formatCurrency(totalCostos);
            document.getElementById('interesesNetos').textContent = formatCurrency(interesesNetos);
            document.getElementById('capitalFinalCaucion').textContent = formatCurrency(capitalFinal);
            document.getElementById('rendimientoNetoCaucion').textContent = formatPct(rendimientoNeto, 3);
            document.getElementById('tnaEfectiva').textContent = formatPct(tnaEfectiva, 2);
            document.getElementById('gananciaDiaria').textContent = formatCurrency(gananciaDiaria);
            
            document.getElementById('resultsCaucion').style.display = 'grid';
        });

        // Calculadora de Acciones
        document.getElementById('accionesForm').addEventListener('submit', function(e) {
            e.preventDefault();
            
            const cantidadAcciones = Math.trunc(leerNumero(document.getElementById('cantidadAccionesCompra')));
            const precioAccion = leerNumero(document.getElementById('precioAccion'));
            const tipoComision = document.getElementById('tipoComisionAccion').value;
            
            // Valor bruto de las acciones (cantidad × precio)
            const valorBrutoAcciones = cantidadAcciones * precioAccion;
            
            let totalCostos = 0;
            let costoArancel = 0;
            let costoDerechoMercado = 0;
            let costoIVA = 0;
            
            if (tipoComision === 'fija') {
                const comisionPorcentaje = leerNumero(document.getElementById('comisionAccion')) / 100;
                totalCostos = valorBrutoAcciones * comisionPorcentaje;
                
                // Ocultar desglose personalizado
                document.getElementById('detallePersonalizadoAcciones').style.display = 'none';
            } else {
                // Comisión personalizada
                const arancelPorcentaje = leerNumero(document.getElementById('arancelAccion')) / 100;
                const derechoMercadoPorcentaje = leerNumero(document.getElementById('derechoMercadoAccion')) / 100;
                
                // Calcular cada componente sobre el valor bruto de las acciones
                costoArancel = valorBrutoAcciones * arancelPorcentaje;
                costoDerechoMercado = valorBrutoAcciones * derechoMercadoPorcentaje;
                
                // IVA del 21% sobre arancel + derecho de mercado
                costoIVA = (costoArancel + costoDerechoMercado) * 0.21;
                
                totalCostos = costoArancel + costoDerechoMercado + costoIVA;
                
                // Mostrar desglose personalizado
                document.getElementById('detallePersonalizadoAcciones').style.display = 'block';
                document.getElementById('costoArancelAccion').textContent = formatCurrency(costoArancel);
                document.getElementById('costoDerechoMercadoAccion').textContent = formatCurrency(costoDerechoMercado);
                document.getElementById('costoIVAAccion').textContent = formatCurrency(costoIVA);
            }
            
            // Costo total de la operación (valor de acciones + costos)
            const costoTotalOperacion = valorBrutoAcciones + totalCostos;
            
            // Porcentaje de costos sobre el valor de las acciones
            const porcentajeCostos = (totalCostos / valorBrutoAcciones) * 100;
            
            // Costo promedio por acción incluyendo todos los gastos
            const costoPromedioAccion = costoTotalOperacion / cantidadAcciones;
            
            // Mostrar resultados
            document.getElementById('cantidadAccionesResult').textContent = cantidadAcciones.toLocaleString('es-AR');
            document.getElementById('precioAccionResult').textContent = formatCurrency(precioAccion);
            document.getElementById('valorBrutoAcciones').textContent = formatCurrency(valorBrutoAcciones);
            document.getElementById('totalCostosAcciones').textContent = formatCurrency(totalCostos);
            document.getElementById('costoTotalOperacion').textContent = formatCurrency(costoTotalOperacion);
            document.getElementById('porcentajeCostos').textContent = formatPct(porcentajeCostos, 3);
            document.getElementById('costoPromedioAccion').textContent = formatCurrency(costoPromedioAccion);
            
            document.getElementById('resultsAcciones').style.display = 'grid';
        });

        // Función para alternar campos de comisión
        function toggleComisionFields() {
            const tipoComision = document.getElementById('tipoComision').value;
            const comisionFija = document.getElementById('comisionFija');
            const comisionPersonalizada = document.getElementById('comisionPersonalizada');
            const comisionP2 = document.getElementById('comisionP2');
            const comisionP3 = document.getElementById('comisionP3');
            const comisionP4 = document.getElementById('comisionP4');

            comisionFija.style.display = 'none';
            comisionPersonalizada.style.display = 'none';
            comisionP2.style.display = 'none';
            comisionP3.style.display = 'none';
            comisionP4.style.display = 'none';

            if (tipoComision === 'fija') {
                comisionFija.style.display = 'block';
            } else if (tipoComision === 'personalizada') {
                comisionPersonalizada.style.display = 'block';
            } else if (tipoComision === 'personalizada2') {
                comisionP2.style.display = 'block';
            } else if (tipoComision === 'personalizada3') {
                comisionP3.style.display = 'block';
            } else if (tipoComision === 'personalizada4') {
                comisionP4.style.display = 'block';
            }
        }

        // Calculadora de Dólares
        document.getElementById('dolaresForm').addEventListener('submit', function(e) {
            e.preventDefault();

            if (!cotizacionActual) {
                this.dataset.mensaje = this.dataset.mensajeVacio || 'Esperando la cotización. Si no carga, tocá «Actualizar cotización».';
                return;
            }
            
            const operacionTipo = document.getElementById('operacionTipo').value;
            
            if (operacionTipo === 'comprar') {
                // Comprar dólares: entrego pesos, recibo USD
                const pesosDisponibles = leerNumero(document.getElementById('pesosAInvertir'));
                const cotizacionVenta = cotizacionActual.venta; // Uso cotización de venta
                const dolaresRecibidos = pesosDisponibles / cotizacionVenta;
                
                // Mostrar resultados de compra
                document.getElementById('resultadoCompra').style.display = 'grid';
                document.getElementById('resultadoCompraObjetivo').style.display = 'none';
                document.getElementById('resultadoVenta').style.display = 'none';
                
                document.getElementById('pesosEntregados').textContent = formatCurrency(pesosDisponibles);
                document.getElementById('cotizacionAplicada').textContent = formatCurrency(cotizacionVenta);
                document.getElementById('dolaresRecibidos').textContent = formatUSD(dolaresRecibidos);
                document.getElementById('tipoOperacionResult').textContent = nombresDolar[cotizacionActual.casa] || cotizacionActual.casa;

            } else if (operacionTipo === 'comprar-objetivo') {
                // Comprar una cantidad específica de USD: ¿cuántos pesos necesito?
                const dolaresObjetivo = leerNumero(document.getElementById('dolaresObjetivo'));
                const cotizacionVenta = cotizacionActual.venta; // Uso cotización de venta
                const pesosNecesarios = dolaresObjetivo * cotizacionVenta;

                // Mostrar resultados de compra por objetivo
                document.getElementById('resultadoCompra').style.display = 'none';
                document.getElementById('resultadoCompraObjetivo').style.display = 'grid';
                document.getElementById('resultadoVenta').style.display = 'none';

                document.getElementById('dolaresObjetivoResult').textContent = formatUSD(dolaresObjetivo);
                document.getElementById('cotizacionAplicadaObjetivo').textContent = formatCurrency(cotizacionVenta);
                document.getElementById('pesosNecesarios').textContent = formatCurrency(pesosNecesarios);
                document.getElementById('tipoOperacionResult').textContent = nombresDolar[cotizacionActual.casa] || cotizacionActual.casa;

            } else {
                // Vender dólares: entrego USD, recibo pesos
                const dolaresAVender = leerNumero(document.getElementById('dolaresAVender'));
                const cotizacionCompra = cotizacionActual.compra; // Uso cotización de compra
                const pesosRecibidos = dolaresAVender * cotizacionCompra;
                
                // Mostrar resultados de venta
                document.getElementById('resultadoCompra').style.display = 'none';
                document.getElementById('resultadoCompraObjetivo').style.display = 'none';
                document.getElementById('resultadoVenta').style.display = 'grid';
                
                document.getElementById('dolaresEntregados').textContent = formatUSD(dolaresAVender);
                document.getElementById('cotizacionAplicadaVenta').textContent = formatCurrency(cotizacionCompra);
                document.getElementById('pesosRecibidos').textContent = formatCurrency(pesosRecibidos);
                document.getElementById('tipoOperacionResult').textContent = nombresDolar[cotizacionActual.casa] || cotizacionActual.casa;
            }
            
            // Calcular spread bancario
            const spread = cotizacionActual.venta - cotizacionActual.compra;
            const spreadPorcentaje = (spread / cotizacionActual.compra) * 100;
            document.getElementById('spreadBancario').textContent = `${formatCurrency(spread)} (${formatPct(spreadPorcentaje, 2)})`;
            
            document.getElementById('resultsDolares').style.display = 'grid';
        });

        // Función para alternar campos de comisión en acciones
        function toggleComisionFieldsAcciones() {
            const tipoComision = document.getElementById('tipoComisionAccion').value;
            const comisionFija = document.getElementById('comisionFijaAccion');
            const comisionPersonalizada = document.getElementById('comisionPersonalizadaAccion');
            
            if (tipoComision === 'fija') {
                comisionFija.style.display = 'block';
                comisionPersonalizada.style.display = 'none';
            } else {
                comisionFija.style.display = 'none';
                comisionPersonalizada.style.display = 'block';
            }
        }

        // Función para alternar campos según tipo de operación
        function toggleOperacionFields() {
            const operacionTipo = document.getElementById('operacionTipo').value;
            const comprarSection = document.getElementById('comprarDolares');
            const comprarObjetivoSection = document.getElementById('comprarObjetivoDolares');
            const venderSection = document.getElementById('venderDolares');

            comprarSection.style.display = 'none';
            comprarObjetivoSection.style.display = 'none';
            venderSection.style.display = 'none';

            document.getElementById('pesosAInvertir').value = '';
            document.getElementById('dolaresObjetivo').value = '';
            document.getElementById('dolaresAVender').value = '';

            if (operacionTipo === 'comprar') {
                comprarSection.style.display = 'block';
            } else if (operacionTipo === 'comprar-objetivo') {
                comprarObjetivoSection.style.display = 'block';
            } else {
                venderSection.style.display = 'block';
            }
        }

        // Función para alternar campos según el método elegido en TNA
        function toggleMetodoTNA() {
            const metodo = document.getElementById('metodoTNA').value;
            // El control segmentado refleja el select (también al restaurar o abrir un link)
            document.querySelectorAll('input[name="metodoTNARadio"]').forEach(r => { r.checked = r.value === metodo; });

            // Al cambiar de modo, el dato nuevo se deduce del que ya estaba cargado (misma resta
            // y suma que el cálculo). Al restaurar, los campos todavía están vacíos: no se deduce nada
            const inicial = leerNumero('saldoInicialTNA');
            const fmtMonto = n => n.toLocaleString('es-AR', { maximumFractionDigits: 2 });
            if (Number.isFinite(inicial) && inicial > 0) {
                if (metodo === 'rendimiento') {
                    const final = leerNumero('saldoFinalTNA');
                    // Si el saldo bajó no hay intereses que mostrar (este modo no admite pérdidas)
                    if (Number.isFinite(final)) document.getElementById('rendimientoTNA').value = final >= inicial ? fmtMonto(final - inicial) : '';
                } else {
                    const intereses = leerNumero('rendimientoTNA');
                    if (Number.isFinite(intereses)) document.getElementById('saldoFinalTNA').value = fmtMonto(inicial + intereses);
                }
            }

            const campoSaldoFinal = document.getElementById('campoSaldoFinalTNA');
            const campoRendimiento = document.getElementById('campoRendimientoTNA');

            if (metodo === 'saldos') {
                campoSaldoFinal.style.display = 'block';
                campoRendimiento.style.display = 'none';
                document.getElementById('saldoFinalTNA').required = true;
                document.getElementById('rendimientoTNA').required = false;
            } else {
                campoSaldoFinal.style.display = 'none';
                campoRendimiento.style.display = 'block';
                document.getElementById('saldoFinalTNA').required = false;
                document.getElementById('rendimientoTNA').required = true;
            }
        }

        // Los radios escriben en el select oculto, que dispara el cambio de modo y el recálculo
        document.querySelectorAll('input[name="metodoTNARadio"]').forEach(radio => {
            radio.addEventListener('change', () => {
                const select = document.getElementById('metodoTNA');
                select.value = radio.value;
                select.dispatchEvent(new Event('change', { bubbles: true }));
            });
        });

        // Calculadora de Tasa Nominal (TNA)
        document.getElementById('tnaForm').addEventListener('submit', function(e) {
            e.preventDefault();

            const metodo = document.getElementById('metodoTNA').value;
            const saldoInicial = leerNumero(document.getElementById('saldoInicialTNA'));
            const dias = Math.trunc(leerNumero(document.getElementById('diasTNA')));

            let saldoFinal;
            let intereses;

            if (metodo === 'saldos') {
                saldoFinal = leerNumero(document.getElementById('saldoFinalTNA'));
                intereses = saldoFinal - saldoInicial;
            } else {
                intereses = leerNumero(document.getElementById('rendimientoTNA'));
                saldoFinal = saldoInicial + intereses;
            }

            // Rendimiento del período (interés simple sobre el período)
            const rendimientoPeriodo = (intereses / saldoInicial) * 100;

            // TNA: se anualiza linealmente (interés simple) según los días transcurridos
            const tna = rendimientoPeriodo * (365 / dias);

            // TEA: tasa efectiva anual, asumiendo reinversión del mismo rendimiento periódico
            const periodosPorAnio = 365 / dias;
            const tea = (Math.pow(1 + (rendimientoPeriodo / 100), periodosPorAnio) - 1) * 100;

            // Mostrar resultados
            document.getElementById('saldoInicialResultTNA').textContent = formatCurrency(saldoInicial);
            document.getElementById('saldoFinalResultTNA').textContent = formatCurrency(saldoFinal);
            // Una pérdida se nombra como tal, con el monto sin signo
            document.getElementById('interesesLabelTNA').textContent = intereses < 0 ? 'Pérdida' : 'Intereses ganados';
            document.getElementById('interesesResultTNA').textContent = formatCurrency(Math.abs(intereses));
            document.getElementById('rendimientoPeriodoTNA').textContent = formatPct(rendimientoPeriodo, 3);
            document.getElementById('tnaResult').textContent = formatPct(tna, 2);
            // Con plazos cortos y rendimientos altos la TEA crece sin límite: se acota para que se pueda leer
            document.getElementById('teaResult').textContent = Number.isFinite(tea) && tea < 1e6 ? formatPct(tea, 2) : 'más de 1.000.000%';

            document.getElementById('resultsTNA').style.display = 'grid';
        });

        // ==========================================
        // COMPARADOR DE INVERSIONES
        // ==========================================
        let filaComparadorContador = 0;

        // Tasa inicial de una fila: solo un dato real ya cargado, nunca un número inventado.
        // Plazo fijo: la mejor TNA a 30 días; caución: el último cierre a 1 día; si no hay dato, null.
        function tasaRealComparador(tipo) {
            if (tipo === 'plazoFijo' && tasasBancosPlazoFijo.length) {
                const mejor = tasasBancosPlazoFijo[0];
                return { tna: mejor.tasa, origen: `Mejor TNA a 30 días: ${nombreBancoLegible(mejor.nombre)} · Fuente: BCRA, vía ArgentinaDatos` };
            }
            if (tipo === 'caucion' && tasasCaucion && tasasCaucion[1]) {
                const d = tasasCaucion[1];
                return { tna: d.tna, origen: `Último cierre a 1 día · ${formatearFechaCorta(d.fecha)} · Fuente: Rava Bursátil` };
            }
            return null;
        }

        // Pone en la fila la tasa real de su tipo (o la deja vacía) con su procedencia debajo.
        // Solo si la persona no la tocó: lo que escribió, lo guardado y lo del link mandan.
        function aplicarTasaInicialComp(id, { soloVacia = false, avisar = false } = {}) {
            const input = document.getElementById(`tnaComp${id}`);
            const origen = document.getElementById(`tnaOrigenComp${id}`);
            const tipo = document.getElementById(`tipoInstrumentoComp${id}`);
            if (!input || !origen || !tipo || input.dataset.manual) return;
            if (soloVacia && input.value.trim() !== '') return;
            const real = tasaRealComparador(tipo.value);
            const valor = real ? String(Number(real.tna.toFixed(2))).replace('.', ',') : '';
            input.dataset.tasaReal = real ? String(Number(real.tna.toFixed(2))) : '';
            origen.textContent = real ? real.origen : '';
            origen.hidden = !real;
            if (input.value !== valor) {
                input.value = valor;
                // Llegó el dato con la pestaña abierta: recálculo de ux.js (evento del sitio, no de la persona)
                if (avisar) input.dispatchEvent(new Event('input', { bubbles: true }));
            }
        }

        // Llegaron las tasas de plazo fijo o de caución: completa las filas vacías que nadie tocó
        function completarTasasComparador() {
            document.querySelectorAll('#filasComparador .fila-opcion').forEach(fila => {
                aplicarTasaInicialComp(fila.id.replace('filaComparador', ''), { soloVacia: true, avisar: true });
            });
        }

        // Si el valor deja de ser el dato real, la procedencia ya no corresponde: se oculta
        function vigilarTasaComp(id) {
            const input = document.getElementById(`tnaComp${id}`);
            const origen = document.getElementById(`tnaOrigenComp${id}`);
            input.addEventListener('input', () => {
                const real = input.dataset.tasaReal;
                const n = window.leerNumero ? window.leerNumero(input) : NaN;
                if (real !== '' && real !== undefined && Number.isFinite(n) && Math.abs(n - Number(real)) < 0.005) return;
                if (real === '' && input.value.trim() === '') return;
                input.dataset.manual = '1';
                origen.hidden = true;
            });
        }

        function cambioTipoComp(id) {
            renderCamposEspecificosComp(id);
            aplicarTasaInicialComp(id);
        }

        // tasaGuardada: la fila viene de localStorage con una TNA que eligió la persona (manda esa)
        function agregarFilaComparador(tipoInicial = 'caucion', { tasaGuardada = false } = {}) {
            filaComparadorContador++;
            const id = filaComparadorContador;
            const nombresPorTipo = { plazoFijo: 'Plazo fijo', caucion: 'Caución', personalizada: 'Otra opción' };
            // Lo restaurado de localStorage o de un link solo puede ser uno de los tres tipos
            if (!Object.prototype.hasOwnProperty.call(nombresPorTipo, tipoInicial)) tipoInicial = 'caucion';

            const fila = document.createElement('div');
            fila.className = 'fila-opcion';
            fila.id = `filaComparador${id}`;
            // Cada opción se anuncia como grupo con su número
            fila.setAttribute('role', 'group');
            fila.setAttribute('aria-labelledby', `tituloComp${id}`);
            fila.innerHTML = `
                <div class="fila-opcion-header">
                    <strong id="tituloComp${id}" class="fila-opcion-titulo">Opción</strong>
                    <button type="button" class="btn-quitar-fila" onclick="quitarFilaComparador(${id})">Quitar</button>
                </div>
                <div class="form-group">
                    <label>Nombre de la opción</label>
                    <input type="text" id="nombreComp${id}" value="${nombresPorTipo[tipoInicial]}" required>
                </div>
                <div class="form-group">
                    <label>Tipo de instrumento</label>
                    <select id="tipoInstrumentoComp${id}" onchange="cambioTipoComp(${id})">
                        <option value="plazoFijo" ${tipoInicial === 'plazoFijo' ? 'selected' : ''}>Plazo fijo</option>
                        <option value="caucion" ${tipoInicial === 'caucion' ? 'selected' : ''}>Caución</option>
                        <option value="personalizada" ${tipoInicial === 'personalizada' ? 'selected' : ''}>Otra inversión</option>
                    </select>
                </div>
                <div class="form-group">
                    <label>TNA (tasa nominal anual)</label>
                    <input type="text" inputmode="decimal" autocomplete="off" id="tnaComp${id}" data-min="0.01" value="" placeholder="Ej: 30" required data-fmt="pct" data-suffix="%" aria-describedby="tnaOrigenComp${id}">
                    <p class="ayuda-campo" id="tnaOrigenComp${id}" hidden></p>
                </div>
                <div id="camposEspecificosComp${id}"></div>
            `;
            document.getElementById('filasComparador').appendChild(fila);
            renderCamposEspecificosComp(id);
            vigilarTasaComp(id);
            // TNA guardada por la persona: manda esa y no se completa sola. Si no (fila nueva, o
            // guardada con el dato real sin tocar), va el dato real de hoy o el campo vacío
            if (tasaGuardada) document.getElementById(`tnaComp${id}`).dataset.manual = '1';
            else aplicarTasaInicialComp(id);
            numerarFilasComparador();
        }

        // Numera las opciones por posición (1, 2, 3…) aunque se quiten filas del medio
        function numerarFilasComparador() {
            document.querySelectorAll('#filasComparador .fila-opcion').forEach((fila, i) => {
                const n = i + 1;
                fila.querySelector('.fila-opcion-titulo').textContent = `Opción ${n}`;
                fila.querySelector('.btn-quitar-fila').setAttribute('aria-label', `Quitar opción ${n}`);
            });
        }

        // Botón "Agregar": suma la fila y lleva el foco a su primer campo
        function agregarFilaComparadorDesdeBoton() {
            agregarFilaComparador();
            const nombre = document.getElementById(`nombreComp${filaComparadorContador}`);
            nombre.focus({ preventScroll: true });
            nombre.closest('.fila-opcion').scrollIntoView({ block: 'nearest' });
        }

        function quitarFilaComparador(id) {
            const fila = document.getElementById(`filaComparador${id}`);
            if (!fila) return;
            // El foco no se pierde: pasa al "Quitar" de la fila siguiente, o de la anterior, o a "Agregar"
            const vecina = fila.nextElementSibling || fila.previousElementSibling;
            fila.remove();
            numerarFilasComparador();
            (vecina ? vecina.querySelector('.btn-quitar-fila') : document.querySelector('#comparadorForm .btn-agregar-fila')).focus();
        }

        // Renderiza los campos propios de cada tipo de instrumento (misma lógica que sus pestañas)
        function renderCamposEspecificosComp(id) {
            const tipo = document.getElementById(`tipoInstrumentoComp${id}`).value;
            const contenedor = document.getElementById(`camposEspecificosComp${id}`);

            if (tipo === 'plazoFijo') {
                contenedor.innerHTML = `
                    <div class="form-group">
                        <label>Cómo se pagan los intereses</label>
                        <select id="capitalizacionComp${id}">
                            <option value="simple">Simple: todo al vencimiento</option>
                            <option value="mensual">Renovando cada mes</option>
                            <option value="compuesta">Compuesto diario</option>
                        </select>
                    </div>
                `;
            } else if (tipo === 'caucion') {
                contenedor.innerHTML = `
                    <div class="form-group">
                        <label>Cómo te cobra el broker</label>
                        <select id="tipoComisionComp${id}" onchange="renderComisionCaucionComp(${id})">
                            <option value="fija">Porcentaje sobre los intereses</option>
                            <option value="personalizada">Arancel + derecho + IVA</option>
                            <option value="personalizada2">Comisión sobre el capital</option>
                            <option value="personalizada3">Arancel + derecho fijo + IVA</option>
                            <option value="personalizada4">Comisión + derechos por plazo</option>
                        </select>
                    </div>
                    <div id="camposComisionCaucionComp${id}"></div>
                `;
                renderComisionCaucionComp(id);
            } else {
                contenedor.innerHTML = `
                    <div class="form-group">
                        <label>Comisión sobre el interés (%)</label>
                        <input type="text" inputmode="decimal" autocomplete="off" id="comisionSimpleComp${id}" data-max="100" required data-min="0" value="0" data-fmt="pct" data-suffix="%">
                    </div>
                `;
            }
        }

        // Renderiza los sub-campos de comisión de Caución, iguales a los de la pestaña Cauciones
        function renderComisionCaucionComp(id) {
            const tipoComision = document.getElementById(`tipoComisionComp${id}`).value;
            const contenedor = document.getElementById(`camposComisionCaucionComp${id}`);

            if (tipoComision === 'fija') {
                contenedor.innerHTML = `
                    <div class="form-group">
                        <label>Comisión del broker (% sobre los intereses)</label>
                        <input type="text" inputmode="decimal" autocomplete="off" id="comisionFijaComp${id}" required data-min="0" data-max="10" value="0" data-fmt="pct" data-suffix="%">
                    </div>
                `;
            } else if (tipoComision === 'personalizada') {
                contenedor.innerHTML = `
                    <div class="comision-personalizada">
                        <div class="form-group">
                            <label>Arancel (%)</label>
                            <input type="text" inputmode="decimal" autocomplete="off" id="arancelComp${id}" required data-min="0" data-max="5" value="2.705" data-fmt="pct" data-suffix="%">
                        </div>
                        <div class="form-group">
                            <label>Derecho de mercado (%)</label>
                            <input type="text" inputmode="decimal" autocomplete="off" id="derechoMercadoComp${id}" required data-min="0" data-max="5" value="0.501" data-fmt="pct" data-suffix="%">
                        </div>
                        <div class="info-iva"><strong>IVA:</strong> se suma solo, 21% sobre el arancel más el derecho de mercado.</div>
                    </div>
                `;
            } else if (tipoComision === 'personalizada2') {
                contenedor.innerHTML = `
                    <div class="comision-personalizada">
                        <div class="form-group">
                            <label>Comisión de compra (% sobre el capital)</label>
                            <input type="text" inputmode="decimal" autocomplete="off" id="comisionP2PctComp${id}" required data-min="0" data-max="5" value="0.00493" data-fmt="pct" data-suffix="%">
                        </div>
                        <div class="form-group">
                            <label>Derechos de mercado (% sobre el capital)</label>
                            <input type="text" inputmode="decimal" autocomplete="off" id="derechoP2PctComp${id}" required data-min="0" data-max="5" value="0.0005" data-fmt="pct" data-suffix="%">
                        </div>
                        <div class="info-iva"><strong>IVA aparte:</strong> 21% por separado sobre la comisión y sobre los derechos de mercado, ambos calculados sobre el capital.</div>
                    </div>
                `;
            } else if (tipoComision === 'personalizada3') {
                contenedor.innerHTML = `
                    <div class="comision-personalizada">
                        <div class="form-group">
                            <label>Arancel (% sobre intereses)</label>
                            <input type="text" inputmode="decimal" autocomplete="off" id="arancelP3Comp${id}" data-min="0" data-max="100" required value="9.73" data-fmt="pct" data-suffix="%">
                        </div>
                        <div class="form-group">
                            <label>Derecho fijo ($)</label>
                            <input type="text" inputmode="decimal" autocomplete="off" id="derechoFijoP3Comp${id}" required value="75" data-fmt="money" data-prefix="$">
                        </div>
                        <div class="info-iva"><strong>Esquema tipo IOL:</strong> el IVA se suma solo, 21% sobre el arancel más el derecho fijo.</div>
                    </div>
                `;
            } else if (tipoComision === 'personalizada4') {
                contenedor.innerHTML = `
                    <div class="comision-personalizada">
                        <div class="form-group">
                            <label>Tasa de comisión cada 30 días (tanto por uno)</label>
                            <input type="text" inputmode="decimal" autocomplete="off" id="comisionP4TasaComp${id}" data-min="0" data-max="5" required value="0.00148" data-fmt="pct" aria-describedby="ayudaP4Comp${id}">
                        </div>
                        <div class="form-group">
                            <label>Tasa de derechos cada 90 días (tanto por uno)</label>
                            <input type="text" inputmode="decimal" autocomplete="off" id="derechoP4TasaComp${id}" data-min="0" data-max="5" required value="0.00045" data-fmt="pct" aria-describedby="ayudaP4Comp${id}">
                        </div>
                        <div class="info-iva" id="ayudaP4Comp${id}"><strong>Las dos tasas van en tanto por uno, no en porcentaje:</strong> 0,00148 es 0,148% del capital cada 30 días. Si tu broker te da un porcentaje, dividilo por 100.</div>
                    </div>
                `;
            }
        }

        // Precargar el comparador con plazo fijo y caución al entrar por primera vez
        let comparadorInicializado = false;
        function inicializarComparadorSiHaceFalta() {
            if (comparadorInicializado) return;
            comparadorInicializado = true;
            // Si hay opciones guardadas de una visita anterior, se restauran esas
            if (window.pfUx && window.pfUx.restaurarComparador()) return;
            agregarFilaComparador('plazoFijo');
            agregarFilaComparador('caucion');
        }

        // Calcula el interés neto de una fila de Caución con la misma fórmula exacta de la pestaña Cauciones
        function calcularNetoCaucionComp(id, capital, interesBruto) {
            const tipoComision = document.getElementById(`tipoComisionComp${id}`).value;
            let totalCostos = 0;

            if (tipoComision === 'fija') {
                const comisionPorcentaje = leerNumero(document.getElementById(`comisionFijaComp${id}`)) / 100;
                totalCostos = interesBruto * comisionPorcentaje;
            } else if (tipoComision === 'personalizada') {
                const arancelPorcentaje = leerNumero(document.getElementById(`arancelComp${id}`)) / 100;
                const derechoMercadoPorcentaje = leerNumero(document.getElementById(`derechoMercadoComp${id}`)) / 100;
                const costoArancel = interesBruto * arancelPorcentaje;
                const costoDerechoMercado = interesBruto * derechoMercadoPorcentaje;
                const costoIVA = (costoArancel + costoDerechoMercado) * 0.21;
                totalCostos = costoArancel + costoDerechoMercado + costoIVA;
            } else if (tipoComision === 'personalizada2') {
                const comisionP2Porcentaje = leerNumero(document.getElementById(`comisionP2PctComp${id}`)) / 100;
                const derechoP2Porcentaje = leerNumero(document.getElementById(`derechoP2PctComp${id}`)) / 100;
                const costoComisionP2 = capital * comisionP2Porcentaje;
                const costoIvaComisionP2 = costoComisionP2 * 0.21;
                const costoDerechoP2 = capital * derechoP2Porcentaje;
                const costoIvaDerechoP2 = costoDerechoP2 * 0.21;
                totalCostos = costoComisionP2 + costoIvaComisionP2 + costoDerechoP2 + costoIvaDerechoP2;
            } else if (tipoComision === 'personalizada3') {
                const arancel = interesBruto * (leerNumero(document.getElementById(`arancelP3Comp${id}`)) / 100);
                const derecho = leerNumero(document.getElementById(`derechoFijoP3Comp${id}`));
                const iva = (arancel + derecho) * 0.21;
                totalCostos = arancel + derecho + iva;
            } else if (tipoComision === 'personalizada4') {
                const dias = Math.trunc(leerNumero(document.getElementById('diasComparador')));
                const tasaComision = leerNumero(document.getElementById(`comisionP4TasaComp${id}`));
                const tasaDerechos = leerNumero(document.getElementById(`derechoP4TasaComp${id}`));
                
                const costoComisionP4 = (tasaComision / 30 * dias) * capital;
                const derechosBase = (tasaDerechos / 90 * dias * capital);
                const costoIvaComisionP4 = costoComisionP4 * 0.21;
                const costoIvaDerechosP4 = derechosBase * 0.21;
                const costoDerechosP4 = derechosBase;
                
                totalCostos = costoComisionP4 + costoDerechosP4 + costoIvaComisionP4 + costoIvaDerechosP4;
            }

            return interesBruto - totalCostos;
        }

        document.getElementById('comparadorForm').addEventListener('submit', function(e) {
            e.preventDefault();

            const capital = leerNumero(document.getElementById('capitalComparador'));
            const dias = Math.trunc(leerNumero(document.getElementById('diasComparador')));

            const filas = document.querySelectorAll('#filasComparador .fila-opcion');
            if (filas.length === 0) {
                this.dataset.mensaje = 'Agregá al menos una opción para comparar.';
                return;
            }

            const resultados = [];

            filas.forEach((fila, posicion) => {
                const id = fila.id.replace('filaComparador', '');
                // Sin nombre: el mismo número que muestra el título de la fila (posición, no id interno)
                const nombre = document.getElementById(`nombreComp${id}`).value || `Opción ${posicion + 1}`;
                const tipoInstrumento = document.getElementById(`tipoInstrumentoComp${id}`).value;
                const tna = leerNumero(document.getElementById(`tnaComp${id}`)) / 100;

                let interesNeto;

                if (tipoInstrumento === 'plazoFijo') {
                    const capitalizacion = document.getElementById(`capitalizacionComp${id}`).value;
                    if (capitalizacion === 'simple') {
                        interesNeto = capital * tna * (dias / 365);
                    } else if (capitalizacion === 'compuesta') {
                        const tasaDiaria = tna / 365;
                        interesNeto = capital * Math.pow(1 + tasaDiaria, dias) - capital;
                    } else {
                        const tasaMensual = tna / 12;
                        const meses = dias / 30.44;
                        interesNeto = capital * Math.pow(1 + tasaMensual, meses) - capital;
                    }
                } else if (tipoInstrumento === 'caucion') {
                    const interesBruto = capital * tna * (dias / 365);
                    interesNeto = calcularNetoCaucionComp(id, capital, interesBruto);
                } else {
                    const interesBruto = capital * tna * (dias / 365);
                    const comisionPct = leerNumero(document.getElementById(`comisionSimpleComp${id}`)) / 100;
                    interesNeto = interesBruto * (1 - comisionPct);
                }

                const rendimiento = (interesNeto / capital) * 100;
                const tnaEfectiva = (interesNeto / capital) * (365 / dias) * 100;

                resultados.push({ nombre, interesNeto, rendimiento, tnaEfectiva });
            });

            // Ordenar de mayor a menor interés neto
            resultados.sort((a, b) => b.interesNeto - a.interesNeto);

            // Gana la(s) opción(es) con el mayor interés neto, si es una ganancia.
            // Empate = misma cifra al centavo (lo que se ve en pantalla).
            const mejor = resultados[0].interesNeto;
            const centavos = v => Math.round(v * 100);
            const hayGanancia = centavos(mejor) > 0;
            const esGanadora = r => hayGanancia && centavos(r.interesNeto) === centavos(mejor);
            const ganadoras = resultados.filter(esGanadora);

            // La tabla se arma con nodos y textContent: el nombre lo escribe la persona
            // (y vuelve de localStorage), nunca puede interpretarse como HTML
            const cuerpo = document.getElementById('cuerpoTablaComparacion');
            cuerpo.replaceChildren();

            const celda = (tag, texto, etiqueta) => {
                const c = document.createElement(tag);
                c.textContent = texto;
                if (etiqueta) c.dataset.label = etiqueta;
                return c;
            };

            resultados.forEach(r => {
                const tr = document.createElement('tr');
                const nombre = celda('th', r.nombre);
                nombre.scope = 'row';
                if (esGanadora(r)) {
                    tr.classList.add('fila-ganadora');
                    const badge = document.createElement('span');
                    badge.className = 'badge-ganador';
                    badge.textContent = ganadoras.length > 1 ? 'Empate' : 'Mejor opción';
                    nombre.append(badge);
                } else if (hayGanancia) {
                    // Cuánto se pierde frente a la mejor
                    const dif = document.createElement('span');
                    dif.className = 'comp-diferencia';
                    dif.textContent = `${formatCurrency(mejor - r.interesNeto)} menos`;
                    nombre.append(dif);
                }
                tr.append(
                    nombre,
                    celda('td', formatCurrency(r.interesNeto), 'Interés neto'),
                    celda('td', formatPct(r.rendimiento, 3), 'Rendimiento'),
                    celda('td', formatPct(r.tnaEfectiva, 2), 'TNA neta')
                );
                // Roles explícitos: en el celular la tabla se apila con display: grid y Safari
                // pierde la semántica de tabla
                tr.setAttribute('role', 'row');
                nombre.setAttribute('role', 'rowheader');
                tr.querySelectorAll('td').forEach(td => td.setAttribute('role', 'cell'));
                cuerpo.appendChild(tr);
            });

            // Número principal y barra fija del celular
            window.resumenComparador = { ganadoras, hayGanancia, mejor, dias, segunda: resultados.find(r => !esGanadora(r)) };

            document.getElementById('resultsComparador').style.display = 'grid';
        });

        // Función para cambiar tabs
        function switchTab(tabName, opciones) {
            // Ocultar todos los contenidos
            document.querySelectorAll('.tab-content').forEach(content => {
                content.classList.remove('active');
            });
            
            // Remover clase active de todos los botones
            document.querySelectorAll('.tab-btn').forEach(btn => {
                btn.classList.remove('active');
            });
            
            // Mostrar contenido seleccionado
            const contenido = document.getElementById(tabName);
            if (contenido) {
                contenido.classList.add('active');
            }
            
            // Activar botón correspondiente (por tabName, sin depender del event global implícito,
            // que rompía la carga automática al iniciar la página)
            const boton = document.querySelector(`button[onclick="switchTab('${tabName}')"]`);
            if (boton) {
                boton.classList.add('active');
            }
            
            if (tabName === 'comparador') {
                inicializarComparadorSiHaceFalta();
            }

            if (tabName === 'cauciones-historico' && typeof initCaucionesHistorico === 'function') {
                initCaucionesHistorico();
            }

            if (tabName === 'dolar-vs-ipc' && typeof initDolarVsIPC === 'function') {
                initDolarVsIPC();
            }
            
            // Actualizar URL con hash, solo si cambia y no es la carga inicial:
            // un pushState con fragmento mueve el punto de partida del Tab (saltea el skip link)
            // y repetirlo al volver con "Atrás" duplica entradas del historial.
            const hashActual = window.location.hash.substring(1).split('?')[0];
            if (!(opciones && opciones.sinUrl) && hashActual !== tabName) {
                if (history.pushState) {
                    history.pushState(null, null, '#' + tabName);
                } else {
                    window.location.hash = tabName;
                }
            }
        }
        
        // Manejar cambios de hash y cargar la sección correcta al iniciar o actualizar
        function handleHashChange() {
            // El hash puede traer parámetros compartidos: #plazo-fijo?capital=100000&plazo=30
            const hash = window.location.hash.substring(1).split('?')[0];
            const seccion = hash && document.getElementById(hash);
            if (seccion && seccion.classList.contains('tab-content')) {
                switchTab(hash);
            } else if (hash && seccion) {
                // Ancla interna (p. ej. #contenido del skip link): no es una pestaña, no cambiar nada
                return;
            } else {
                // Si no hay hash, cargar la primera sección por defecto sin tocar la URL
                switchTab('plazo-fijo', { sinUrl: true });
            }
        }
        
        // Escuchar cambios de hash
        window.addEventListener('hashchange', handleHashChange);
        
        // Cargar la sección correcta cuando la página se carga
        document.addEventListener('DOMContentLoaded', function() {
            handleHashChange();
            cargarCotizacion();
            cargarBandaCambiaria();
            cargarIPC();
            cargarRiesgoPais();
            cargarRiesgoPaisHistorial();
            cargarDolarOficialCard();
            cargarIndicadorDolar();
            initTasaCaucionDefault();
        });
        
        // ==========================================
        // CAUCIÓN - TNA por defecto según el plazo elegido
        // ==========================================
        // data/cauciones/index.json lo genera a diario el workflow .github/workflows/caucion.yml
        // (scripts/update-caucion.mjs) con el último cierre de cada plazo publicado por Rava.
        async function cargarTasaCaucionDefault() {
            const meta = document.getElementById('tasaCaucionMeta');
            try {
                const r = await fetch('/data/cauciones/index.json', { cache: 'no-cache' });
                if (!r.ok) throw new Error('Respuesta no OK: ' + r.status);
                const data = await r.json();
                tasasCaucion = {};
                (data.plazos || []).forEach(p => {
                    const tna = Number(p.cierre);
                    if (Number.isFinite(tna) && tna > 0) tasasCaucion[p.plazo_dias] = { tna, fecha: p.fecha };
                });
                if (Object.keys(tasasCaucion).length === 0) throw new Error('index.json sin plazos');
                aplicarTasaCaucionDefault();
                completarTasasComparador();
            } catch (e) {
                console.error('No se pudo cargar la tasa de caución:', e);
                tasasCaucion = null;
                meta.textContent = 'No se pudo cargar el último cierre. Escribí la TNA que te ofrece tu broker.';
                meta.classList.add('nota-aviso');
            }
        }

        // Línea de ayuda de la TNA: dice de dónde sale la tasa que usa el cálculo y, si no
        // coincide con el último cierre del plazo elegido, ofrece usarlo. La tasa solo cambia si la
        // persona toca «Usar …»; no se toca el cálculo ni lo guardado.
        function aplicarTasaCaucionDefault() {
            const input = document.getElementById('tasaCaucion');
            const meta = document.getElementById('tasaCaucionMeta');
            const dias = getDiasCaucion();
            actualizarLinkHistoricoCaucion(dias);
            if (!tasasCaucion) return;
            meta.classList.remove('nota-aviso');
            meta.textContent = '';

            if (!dias) {
                meta.textContent = 'Elegí un plazo de 1 a 365 días para ver su último cierre.';
                mostrarAvisoCaucion('tasaCaucionAviso', null);
                return;
            }
            const d = tasasCaucion[dias];
            const valor = leerNumero(input);
            // Un valor restaurado o escrito que coincide con el cierre deja de contar como manual
            if (d && input.dataset.manual && Math.abs(valor - d.tna) < 0.005) delete input.dataset.manual;

            if (!d) {
                // Sin cierre para ese plazo: se ofrece el del plazo con dato más cercano, con su plazo a la vista
                const cercano = Object.keys(tasasCaucion).map(Number)
                    .sort((a, b) => Math.abs(a - dias) - Math.abs(b - dias) || a - b)[0];
                meta.classList.add('nota-aviso');
                meta.append(`Sin cierre publicado a ${fmtDiasCaucion(dias)}: revisá la TNA. El plazo con dato más cercano es ${fmtDiasCaucion(cercano)} (${formatPct(tasasCaucion[cercano].tna, 2)}). `);
                if (!(Math.abs(valor - tasasCaucion[cercano].tna) < 0.005)) meta.append(botonUsarTasaCaucion(tasasCaucion[cercano].tna));
                mostrarAvisoCaucion('tasaCaucionAviso', null);
                return;
            }
            if (!input.dataset.manual) {
                input.value = d.tna.toFixed(2).replace('.', ',');
                if (window.pfUx) window.pfUx.recalcular('caucionesForm');
            }
            const fecha = fechaCortaCaucion(d.fecha);
            if (input.dataset.manual && Number.isFinite(valor)) {
                meta.append(`Estás usando ${formatPct(valor, 2)}. Último cierre a ${fmtDiasCaucion(dias)}: ${formatPct(d.tna, 2)} (${fecha}). `);
                meta.append(botonUsarTasaCaucion(d.tna));
            } else {
                meta.textContent = `Último cierre a ${fmtDiasCaucion(dias)} · ${fecha} · Fuente: Rava Bursátil`;
            }
            mostrarAvisoCaucion('tasaCaucionAviso', d.fecha);
        }

        function fmtDiasCaucion(n) { return n === 1 ? '1 día' : `${n} días`; }
        function fechaCortaCaucion(iso) {
            const [anio, mes, dia] = String(iso || '').split('-');
            return dia ? `${dia}/${mes}/${anio}` : '';
        }

        function botonUsarTasaCaucion(tna) {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'btn-texto';
            b.textContent = `Usar ${formatPct(tna, 2)}`;
            b.addEventListener('click', () => {
                const input = document.getElementById('tasaCaucion');
                input.value = tna.toFixed(2).replace('.', ',');
                delete input.dataset.manual;
                if (window.pfUx) window.pfUx.recalcular('caucionesForm');
                aplicarTasaCaucionDefault();
                // El botón desaparece con el texto: el foco pasa al campo de la tasa
                input.focus();
            });
            return b;
        }

        // El link al histórico abre el resumen en el plazo que se está calculando
        function actualizarLinkHistoricoCaucion(dias) {
            const link = document.querySelector('#cauciones .ch-link-historico');
            if (!link) return;
            const conDato = dias && document.querySelector(`#chPlazoResumen option[value="${dias}"]`);
            link.href = conDato ? `#cauciones-historico?chPlazoResumen=${dias}` : '#cauciones-historico';
            link.textContent = conDato ? `Ver histórico de ${fmtDiasCaucion(dias)} →` : 'Ver tasas de caución por plazo →';
        }

        function irAlHistoricoCaucion(e) {
            // Ctrl/Cmd/Shift + clic: el navegador abre el link (ya lleva el plazo) en otra pestaña
            if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
            e.preventDefault();
            const dias = getDiasCaucion();
            const sel = document.getElementById('chPlazoResumen');
            const conDato = dias && sel.querySelector(`option[value="${dias}"]`);
            if (conDato && typeof chInicializado !== 'undefined' && chInicializado) {
                sel.value = String(dias);
                chCambioPlazoResumen();
            } else if (conDato) {
                // Primera visita: el histórico lee el plazo del link al inicializarse
                history.pushState(null, '', `#cauciones-historico?chPlazoResumen=${dias}`);
            }
            switchTab('cauciones-historico');
            window.scrollTo(0, 0);
            // El link queda oculto con la pestaña: el foco va al título, como desde el menú
            const titulo = document.querySelector('#cauciones-historico > h1');
            if (titulo) titulo.focus({ preventScroll: true });
        }

        // Devuelve la cantidad de días del plazo de caución: la opción elegida en el
        // select, o el valor ingresado a mano si se eligió «Otro plazo…».
        // Devuelve null si el valor personalizado no es un entero válido entre 1 y 365.
        function getDiasCaucion() {
            const sel = document.getElementById('plazoCaucion').value;
            if (sel !== 'custom') return parseInt(sel);
            const dias = Math.trunc(leerNumero(document.getElementById('diasCustomCaucion')));
            return Number.isInteger(dias) && dias >= 1 && dias <= 365 ? dias : null;
        }

        function toggleDiasCustomCaucion() {
            const esCustom = document.getElementById('plazoCaucion').value === 'custom';
            const grupo = document.getElementById('diasCustomCaucionGroup');
            const input = document.getElementById('diasCustomCaucion');
            grupo.style.display = esCustom ? 'block' : 'none';
            input.required = esCustom;
            if (esCustom) input.focus();
        }

        function initTasaCaucionDefault() {
            document.getElementById('tasaCaucion').addEventListener('input', function(e) {
                e.target.dataset.manual = '1';
            });
            document.getElementById('plazoCaucion').addEventListener('change', function() {
                toggleDiasCustomCaucion();
                aplicarTasaCaucionDefault();
            });
            document.getElementById('diasCustomCaucion').addEventListener('input', aplicarTasaCaucionDefault);
            // Al terminar de escribir la TNA, la línea de ayuda la compara con el último cierre
            document.getElementById('tasaCaucion').addEventListener('change', aplicarTasaCaucionDefault);
            document.querySelector('#cauciones .ch-link-historico').addEventListener('click', irAlHistoricoCaucion);
            // «Otro plazo…» restaurado de la visita anterior o de un link: el campo de días tiene que verse (sin robar el foco)
            const plazoCustom = document.getElementById('plazoCaucion').value === 'custom';
            document.getElementById('diasCustomCaucionGroup').style.display = plazoCustom ? 'block' : 'none';
            document.getElementById('diasCustomCaucion').required = plazoCustom;
            cargarTasaCaucionDefault();
        }

        // Signo menos tipográfico (−, mismo ancho que + y que las cifras) en vez del guion.
        // Solo formato: quien relea un número mostrado normaliza U+2212 antes de parsear.
        function conMenos(texto) {
            return String(texto).replace(/^-/, '\u2212');
        }

        // Porcentaje con coma decimal (es-AR): formatPct(36.5, 2) -> "36,50%"
        function formatPct(valor, decimales = 2) {
            if (!Number.isFinite(valor)) return '—';
            return conMenos(valor.toLocaleString('es-AR', {
                minimumFractionDigits: decimales,
                maximumFractionDigits: decimales
            })) + '%';
        }

        function formatUSD(amount) {
            return (amount < 0 ? '\u2212' : '') + 'US$\u00A0' + Math.abs(amount).toLocaleString('es-AR', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2
            });
        }

        function formatCurrency(amount) {
            return new Intl.NumberFormat('es-AR', {
                style: 'currency',
                currency: 'ARS',
                minimumFractionDigits: 2,
                maximumFractionDigits: 2
            }).format(amount).replace(/^-/, '\u2212');
        }
