const express = require('express');
const crypto = require('crypto');
const db = require('../db/pool');
const { requireAuth } = require('../middleware/auth');
const { generarNumero } = require('../utils/numerador');
const AlertasService = require('../services/alertasService');
const AuditService = require('../services/auditService');
const { emitirEventoDeposito } = require('../socket');
const WebhookService = require('../services/webhookService');
const PushService = require('../services/pushService');
const { geocodeAddress, geocodificarYGuardarEnFondo, extraerLocalidad, sleep } = require('../utils/geocoding');

// Retorna la fecha de hoy 'YYYY-MM-DD' en la zona horaria de Argentina (America/Argentina/Buenos_Aires)
function getFechaHoyBuenosAires() {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Argentina/Buenos_Aires',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).format(new Date());
}

const router = express.Router();
router.use(requireAuth);

router.get('/', async (req, res, next) => {
    try {
        res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
        const { cliente_id, desde, hasta, estado, estado_pago } = req.query;
        const repartidorFiltro = req.query.repartidor_asignado_id ?? req.query.assignedDriverId ?? req.query.assigned_driver_id;
        let sql = `
            SELECT r.id, r.numero, r.cliente_id, r.fecha, r.direccion_entrega, r.estado,
                   r.stock_descontado, r.descuento_porcentaje, r.descuento_monto,
                   r.transportista, r.bultos, r.peso_kg, r.valor_declarado, r.observaciones,
                   r.total, r.usuario_id, r.operario_asignado_id, r.repartidor_asignado_id,
                   r.fecha_entrega_programada, r.franja_horaria, r.horario_entrega,
                   r.zona_entrega, r.orden_entrega, r.ruta_predeterminada_id,
                   rp.nombre as ruta_nombre,
                   r.tracking_token, r.created_at,
                   CASE
                       WHEN r.datos_despacho ? 'entrega'
                           THEN jsonb_set(r.datos_despacho, '{entrega}', (r.datos_despacho->'entrega') - 'foto_entrega')
                       ELSE r.datos_despacho
                   END as datos_despacho,
                   ((r.datos_despacho->'entrega'->>'foto_entrega') IS NOT NULL
                       AND (r.datos_despacho->'entrega'->>'foto_entrega') <> '') as tiene_foto_entrega,
                   c.razon_social as cliente_nombre, c.telefono as cliente_telefono,
                   c.direccion as cliente_direccion, c.localidad as cliente_localidad,
                   c.saldo_cuenta as cliente_saldo_cuenta,
                   c.lat as cliente_lat, c.lng as cliente_lng,
                   COALESCE(r.lat, c.lat) as lat,
                   COALESCE(r.lng, c.lng) as lng,
                   rep.nombre as repartidor_nombre, rep.email as repartidor_email,
                   (SELECT COUNT(*) FROM remito_items ri WHERE ri.remito_id = r.id)::int as items_cantidad,
                   COALESCE(r.estado_pago, 'pendiente') as estado_pago,
                   (r.estado_pago = 'pagado' OR EXISTS (
                       SELECT 1 FROM conciliaciones_bancarias cb 
                       WHERE cb.remito_id = r.id AND cb.estado = 'conciliado'
                   )) as pago_validado
            FROM remitos r
            JOIN clientes c ON c.id = r.cliente_id
            LEFT JOIN usuarios rep ON rep.id = r.repartidor_asignado_id
            LEFT JOIN rutas_predeterminadas rp ON rp.id = r.ruta_predeterminada_id
            WHERE 1=1
        `;
        const params = [];
        if (cliente_id) { params.push(cliente_id); sql += ` AND r.cliente_id = $${params.length}`; }
        if (desde) { params.push(desde); sql += ` AND r.fecha >= $${params.length}`; }
        if (hasta) { params.push(hasta); sql += ` AND r.fecha <= $${params.length}`; }
        if (estado) { params.push(estado); sql += ` AND r.estado = $${params.length}`; }
        if (estado_pago) { params.push(estado_pago); sql += ` AND r.estado_pago = $${params.length}`; }
        if (repartidorFiltro !== undefined && repartidorFiltro !== '' && repartidorFiltro !== 'todos') {
            if (repartidorFiltro === 'sin_asignar' || repartidorFiltro === 'null') {
                sql += ' AND r.repartidor_asignado_id IS NULL';
            } else if (repartidorFiltro === 'mio') {
                params.push(req.usuario.id);
                sql += ` AND r.repartidor_asignado_id = $${params.length}`;
            } else {
                const repId = Number(repartidorFiltro);
                if (Number.isFinite(repId)) {
                    params.push(repId);
                    sql += ` AND r.repartidor_asignado_id = $${params.length}`;
                }
            }
        }
        sql += ' ORDER BY r.fecha DESC, r.id DESC';

        res.json(await db.all(sql, params));
    } catch (err) { next(err); }
});

router.get('/:id', async (req, res, next) => {
    try {
        res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
        const remito = await db.one(`
            SELECT r.*, c.razon_social as cliente_nombre, c.cuit as cliente_cuit,
                   c.condicion_iva as cliente_condicion_iva, c.direccion as cliente_direccion,
                   c.localidad as cliente_localidad, c.telefono as cliente_telefono, c.email as cliente_email,
                   c.lat as cliente_lat, c.lng as cliente_lng,
                   COALESCE(r.lat, c.lat) as lat,
                   COALESCE(r.lng, c.lng) as lng,
                   rep.nombre as repartidor_nombre, rep.email as repartidor_email,
                   rp.nombre as ruta_nombre,
                   COALESCE(r.estado_pago, 'pendiente') as estado_pago,
                   (r.estado_pago = 'pagado' OR EXISTS (
                       SELECT 1 FROM conciliaciones_bancarias cb 
                       WHERE cb.remito_id = r.id AND cb.estado = 'conciliado'
                   )) as pago_validado
            FROM remitos r
            JOIN clientes c ON c.id = r.cliente_id
            LEFT JOIN usuarios rep ON rep.id = r.repartidor_asignado_id
            LEFT JOIN rutas_predeterminadas rp ON rp.id = r.ruta_predeterminada_id
            WHERE r.id = $1
        `, [req.params.id]);
        if (!remito) return res.status(404).json({ error: 'Remito no encontrado.' });

        const items = await db.all(`
            SELECT ri.*, p.nombre as producto_nombre, p.codigo as producto_codigo, p.unidad_medida,
                   l.numero_lote, l.fecha_vencimiento
            FROM remito_items ri
            JOIN productos p ON p.id = ri.producto_id
            LEFT JOIN lotes l ON l.id = ri.lote_id
            WHERE ri.remito_id = $1
            ORDER BY ri.id ASC
        `, [req.params.id]);

        res.json({ ...remito, items });
    } catch (err) { next(err); }
});

/**
 * Crear remito. Si se crea como 'entregado', descuenta stock por FEFO y carga la cuenta corriente.
 * Si se crea en estados previos (pendiente, en_preparacion, etc.), guarda la orden sin descontar aún.
 */
router.post('/', async (req, res, next) => {
    try {
        const {
            cliente_id, fecha, direccion_entrega, transportista, observaciones,
            items, permitir_sin_stock, estado = 'pendiente', descuento_porcentaje = 0, descuento_monto = 0,
            bultos = 1, peso_kg, valor_declarado, datos_despacho,
            repartidor_asignado_id, assignedDriverId, lat, lng,
            fecha_entrega_programada, franja_horaria, horario_entrega, zona_entrega, orden_entrega, ruta_predeterminada_id
        } = req.body;

        if (!cliente_id) return res.status(400).json({ error: 'cliente_id es requerido.' });
        if (!items || !items.length) return res.status(400).json({ error: 'Debe incluir al menos un ítem.' });

        const clienteInfo = await db.one('SELECT id, direccion, localidad, lat, lng FROM clientes WHERE id = $1', [cliente_id]);
        const repartidorIdFinal = (repartidor_asignado_id ?? assignedDriverId) ? Number(repartidor_asignado_id ?? assignedDriverId) : null;

        let latFinal = (lat !== undefined && lat !== null && lat !== '' && Number.isFinite(Number(lat))) ? Number(lat) : null;
        let lngFinal = (lng !== undefined && lng !== null && lng !== '' && Number.isFinite(Number(lng))) ? Number(lng) : null;
        const dirParaGeo = (direccion_entrega && String(direccion_entrega).trim()) ? String(direccion_entrega).trim() : (clienteInfo?.direccion || '');
        const locParaGeo = clienteInfo?.localidad || '';

        // Si el remito usa la dirección del cliente y el cliente ya tiene coordenadas, las heredamos al instante
        const usaMismaDirCliente = !direccion_entrega || !clienteInfo?.direccion || String(direccion_entrega).trim().toLowerCase() === String(clienteInfo.direccion).trim().toLowerCase();
        if (latFinal === null && lngFinal === null && usaMismaDirCliente && clienteInfo?.lat != null && clienteInfo?.lng != null) {
            latFinal = Number(clienteInfo.lat);
            lngFinal = Number(clienteInfo.lng);
        }

        const estadosValidos = ['pendiente', 'en_preparacion', 'esperando_pago', 'en_camino', 'entregado', 'facturado', 'cancelado', 'anulado'];
        const estadoFinal = estadosValidos.includes(estado) ? estado : 'pendiente';

        const subtotalBruto = items.reduce((acc, it) => acc + (Number(it.cantidad || 0) * Number(it.precio_unitario || 0)), 0);
        let descPorc = Math.max(0, Math.min(100, Number(descuento_porcentaje) || 0));
        let montoDesc = 0;
        if (Number(descuento_monto) > 0) {
            montoDesc = Math.min(subtotalBruto, Math.max(0, Number(descuento_monto)));
            descPorc = subtotalBruto > 0 ? Math.round((montoDesc / subtotalBruto) * 10000) / 100 : 0;
        } else {
            montoDesc = Math.round((subtotalBruto * (descPorc / 100)) * 100) / 100;
        }
        const total = Math.max(0, Math.round((subtotalBruto - montoDesc) * 100) / 100);

        // Si se emite directamente como entregado, validar stock a menos que se permita sin stock
        if (estadoFinal === 'entregado') {
            for (const item of items) {
                const producto = await db.one('SELECT * FROM productos WHERE id = $1', [item.producto_id]);
                if (!producto) return res.status(400).json({ error: `Producto ${item.producto_id} no existe.` });
                if (!permitir_sin_stock && Number(producto.stock_actual) < Number(item.cantidad)) {
                    return res.status(400).json({
                        error: `Stock insuficiente de "${producto.nombre}". Disponible: ${producto.stock_actual} ${producto.unidad_medida}.`
                    });
                }
            }
        }

        const debeDescontar = (estadoFinal === 'entregado');

        // Cálculo de peso y valor declarado predeterminados
        const pesoEstimado = items.reduce((acc, it) => acc + (Number(it.cantidad) || 0), 0);
        const pesoFinal = (peso_kg !== undefined && peso_kg !== null) ? Number(peso_kg) : Math.round(pesoEstimado * 100) / 100;
        const valorFinal = (valor_declarado !== undefined && valor_declarado !== null && Number(valor_declarado) > 0) ? Number(valor_declarado) : total;
        const bultosFinal = Math.max(1, parseInt(bultos, 10) || 1);

        const fechaProgFinal = (fecha_entrega_programada && String(fecha_entrega_programada).trim())
            ? String(fecha_entrega_programada).trim().slice(0, 10)
            : null;
        const franjaFinal = (franja_horaria && String(franja_horaria).trim()) ? String(franja_horaria).trim() : null;
        const horarioFinal = (horario_entrega && String(horario_entrega).trim()) ? String(horario_entrega).trim() : null;
        const zonaFinal = (zona_entrega && String(zona_entrega).trim()) ? String(zona_entrega).trim() : null;
        const ordenFinal = (orden_entrega !== undefined && orden_entrega !== null && orden_entrega !== '' && Number.isFinite(Number(orden_entrega)))
            ? parseInt(orden_entrega, 10)
            : null;
        const rutaPredFinal = (ruta_predeterminada_id !== undefined && ruta_predeterminada_id !== null && ruta_predeterminada_id !== '' && Number.isFinite(Number(ruta_predeterminada_id)))
            ? Number(ruta_predeterminada_id)
            : null;

        const remitoId = await db.transaction(async (tx) => {
            const numero = await generarNumero('remitos', 'REM', tx);

            const fechaEmision = (fecha && String(fecha).trim()) ? String(fecha).slice(0, 10) : getFechaHoyBuenosAires();
            const trackingToken = crypto.randomBytes(6).toString('hex');

            const { row } = await tx.run(`
                INSERT INTO remitos (
                    numero, cliente_id, fecha, direccion_entrega, transportista,
                    bultos, peso_kg, valor_declarado, datos_despacho,
                    observaciones, total, estado, stock_descontado, descuento_porcentaje, descuento_monto, usuario_id,
                    repartidor_asignado_id, lat, lng, tracking_token,
                    fecha_entrega_programada, franja_horaria, horario_entrega, zona_entrega, orden_entrega, ruta_predeterminada_id
                ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26) RETURNING id
            `, [
                numero, cliente_id, fechaEmision,
                direccion_entrega || null, transportista || null,
                bultosFinal, pesoFinal, valorFinal, JSON.stringify(datos_despacho || {}),
                observaciones || null, total, estadoFinal, debeDescontar, descPorc, montoDesc, req.usuario.id,
                repartidorIdFinal, latFinal, lngFinal, trackingToken,
                fechaProgFinal, franjaFinal, horarioFinal, zonaFinal, ordenFinal, rutaPredFinal
            ]);

            const rId = row.id;

            for (const item of items) {
                const cant = Number(item.cantidad) || 0;
                const precio = Number(item.precio_unitario) || 0;
                const subtotal = Math.round(cant * precio * 100) / 100;
                let loteRef = null;

                if (debeDescontar) {
                    let cantidadRestante = cant;
                    const lotes = await tx.all(`
                        SELECT * FROM lotes WHERE producto_id = $1 AND cantidad_actual > 0
                        ORDER BY (fecha_vencimiento IS NULL), fecha_vencimiento ASC, fecha_ingreso ASC
                    `, [item.producto_id]);

                    for (const lote of lotes) {
                        if (cantidadRestante <= 0) break;
                        const tomar = Math.min(Number(lote.cantidad_actual), cantidadRestante);
                        await tx.run('UPDATE lotes SET cantidad_actual = cantidad_actual - $1 WHERE id = $2', [tomar, lote.id]);
                        cantidadRestante -= tomar;
                        if (!loteRef) loteRef = lote.id;
                    }

                    await tx.run(`
                        UPDATE productos 
                        SET stock_actual = (SELECT COALESCE(SUM(cantidad_actual), 0) FROM lotes WHERE producto_id = $1)
                        WHERE id = $1
                    `, [item.producto_id]);

                    await tx.run(`
                        INSERT INTO movimientos_stock (producto_id, lote_id, tipo, cantidad, motivo, referencia_tipo, referencia_id, usuario_id)
                        VALUES ($1, $2, 'egreso', $3, 'Entrega remito', 'remito', $4, $5)
                    `, [item.producto_id, loteRef, cant, rId, req.usuario.id]);
                }

                await tx.run(`
                    INSERT INTO remito_items (remito_id, producto_id, lote_id, cantidad, precio_unitario, subtotal, descripcion)
                    VALUES ($1, $2, $3, $4, $5, $6, $7)
                `, [rId, item.producto_id, loteRef, cant, precio, subtotal, item.descripcion || null]);
            }

            // Si se entregó y tiene importe, actualizar saldo en cuenta corriente
            if (debeDescontar && total > 0) {
                await tx.run('UPDATE clientes SET saldo_cuenta = saldo_cuenta + $1 WHERE id = $2', [total, cliente_id]);
                await tx.run(`
                    INSERT INTO movimientos_cuenta (entidad_tipo, entidad_id, tipo, monto, medio_pago, referencia_tipo, referencia_id, observaciones, usuario_id)
                    VALUES ('cliente', $1, 'cargo', $2, 'cuenta_corriente', 'remito', $3, $4, $5)
                `, [cliente_id, total, rId, `Emisión y entrega de remito ${numero}`, req.usuario.id]);
            }

            return rId;
        });

        if (debeDescontar && items && items.length > 0) {
            AlertasService.verificarMultiplesProductos(items.map(it => it.producto_id)).catch(() => {});
        }

        // Geocodificación automática si aún no tiene coordenadas
        if ((latFinal === null || lngFinal === null) && (dirParaGeo || locParaGeo)) {
            geocodificarYGuardarEnFondo(db, {
                remitoId,
                clienteId: usaMismaDirCliente ? cliente_id : null,
                address: dirParaGeo,
                city: locParaGeo
            }).then((coords) => {
                if (coords) {
                    emitirEventoDeposito('remito:ubicacion_actualizada', { id: remitoId, lat: coords.lat, lng: coords.lng });
                }
            }).catch(() => {});
        }

        const remitoNuevo = await db.one('SELECT * FROM remitos WHERE id = $1', [remitoId]);

        // Auditoría y evento en tiempo real
        AuditService.registrar({
            usuario_id: req.usuario.id,
            accion: 'CREO_REMITO',
            entidad: 'remitos',
            entidad_id: remitoId,
            detalles: {
                numero: remitoNuevo.numero,
                total: remitoNuevo.total,
                estado: remitoNuevo.estado,
                cliente_id: cliente_id,
                items_count: items.length
            },
            ip_origen: AuditService.extraerIp(req)
        }).catch(() => {});

        emitirEventoDeposito('remito:creado', remitoNuevo);

        res.status(201).json(remitoNuevo);
    } catch (err) { next(err); }
});

/**
 * PUT /:id
 * Edición Completa Transaccional ACID de Remito con Rebalanceo de Stock y Registro de Auditoría
 */
router.put('/:id', async (req, res, next) => {
    try {
        const remitoId = parseInt(req.params.id, 10);
        const {
            cliente_id,
            fecha,
            direccion_entrega,
            transportista,
            observaciones,
            items,
            permitir_sin_stock,
            descuento_porcentaje = 0,
            descuento_monto = 0,
            bultos,
            peso_kg,
            valor_declarado,
            motivo_edicion,
            fecha_entrega_programada,
            franja_horaria,
            horario_entrega,
            zona_entrega,
            orden_entrega,
            ruta_predeterminada_id
        } = req.body;

        if (!items || !items.length) {
            return res.status(400).json({ error: 'Debe incluir al menos un ítem.' });
        }

        const remitoExistente = await db.one('SELECT * FROM remitos WHERE id = $1', [remitoId]);
        if (!remitoExistente) {
            return res.status(404).json({ error: 'Remito no encontrado.' });
        }

        if (['anulado', 'cancelado'].includes(remitoExistente.estado)) {
            return res.status(400).json({ error: `No se puede editar un remito en estado "${remitoExistente.estado}".` });
        }

        const ip = AuditService.extraerIp(req);
        const yaHabiaDescontado = Boolean(remitoExistente.stock_descontado);
        const clienteFinalId = cliente_id ? Number(cliente_id) : remitoExistente.cliente_id;

        // Cálculo de totales con soporte para % o monto fijo en $
        const subtotalBruto = items.reduce((acc, it) => acc + (Number(it.cantidad || 0) * Number(it.precio_unitario || 0)), 0);
        let descPorc = Math.max(0, Math.min(100, Number(descuento_porcentaje) || 0));
        let montoDesc = 0;
        if (Number(descuento_monto) > 0) {
            montoDesc = Math.min(subtotalBruto, Math.max(0, Number(descuento_monto)));
            descPorc = subtotalBruto > 0 ? Math.round((montoDesc / subtotalBruto) * 10000) / 100 : 0;
        } else {
            montoDesc = Math.round((subtotalBruto * (descPorc / 100)) * 100) / 100;
        }
        const nuevoTotal = Math.max(0, Math.round((subtotalBruto - montoDesc) * 100) / 100);

        const pesoEstimado = items.reduce((acc, it) => acc + (Number(it.cantidad) || 0), 0);
        const pesoFinal = (peso_kg !== undefined && peso_kg !== null) ? Number(peso_kg) : Math.round(pesoEstimado * 100) / 100;
        const valorFinal = (valor_declarado !== undefined && valor_declarado !== null && Number(valor_declarado) > 0) ? Number(valor_declarado) : nuevoTotal;
        const bultosFinal = Math.max(1, parseInt(bultos, 10) || remitoExistente.bultos || 1);
        const fechaEmision = (fecha && String(fecha).trim()) ? String(fecha).slice(0, 10) : remitoExistente.fecha;

        // EJECUCIÓN EN TRANSACCIÓN ACID
        await db.transaction(async (tx) => {
            // 1. Obtener ítems viejos
            const itemsViejos = await tx.all('SELECT * FROM remito_items WHERE remito_id = $1', [remitoId]);

            // 2. Si ya había descontado stock, REVERTIR el stock previo
            if (yaHabiaDescontado) {
                for (const oldIt of itemsViejos) {
                    if (oldIt.lote_id) {
                        await tx.run('UPDATE lotes SET cantidad_actual = cantidad_actual + $1 WHERE id = $2', [oldIt.cantidad, oldIt.lote_id]);
                    } else {
                        const loteReciente = await tx.one(
                            'SELECT id FROM lotes WHERE producto_id = $1 ORDER BY fecha_ingreso DESC, id DESC LIMIT 1',
                            [oldIt.producto_id]
                        );
                        if (loteReciente) {
                            await tx.run('UPDATE lotes SET cantidad_actual = cantidad_actual + $1 WHERE id = $2', [oldIt.cantidad, loteReciente.id]);
                        }
                    }
                    await tx.run(`
                        UPDATE productos 
                        SET stock_actual = (SELECT COALESCE(SUM(cantidad_actual), 0) FROM lotes WHERE producto_id = $1)
                        WHERE id = $1
                    `, [oldIt.producto_id]);

                    await tx.run(`
                        INSERT INTO movimientos_stock (producto_id, lote_id, tipo, cantidad, motivo, referencia_tipo, referencia_id, usuario_id)
                        VALUES ($1, $2, 'ajuste_positivo', $3, 'Reversión por edición de remito', 'remito', $4, $5)
                    `, [oldIt.producto_id, oldIt.lote_id, oldIt.cantidad, remitoId, req.usuario.id]);
                }

                // Revertir cargo en cuenta corriente anterior
                if (Number(remitoExistente.total) > 0) {
                    await tx.run('UPDATE clientes SET saldo_cuenta = saldo_cuenta - $1 WHERE id = $2', [remitoExistente.total, remitoExistente.cliente_id]);
                    await tx.run(`
                        INSERT INTO movimientos_cuenta (entidad_tipo, entidad_id, tipo, monto, medio_pago, referencia_tipo, referencia_id, observaciones, usuario_id)
                        VALUES ('cliente', $1, 'ajuste', $2, 'ajuste', 'remito_editado', $3, $4, $5)
                    `, [remitoExistente.cliente_id, remitoExistente.total, remitoId, `Ajuste por edición de remito ${remitoExistente.numero}`, req.usuario.id]);
                }
            }

            // 3. Eliminar ítems anteriores del remito
            await tx.run('DELETE FROM remito_items WHERE remito_id = $1', [remitoId]);

            // 4. Validar y descontar nuevo stock si corresponde
            if (yaHabiaDescontado) {
                for (const item of items) {
                    const cant = Number(item.cantidad) || 0;
                    const prod = await tx.one('SELECT * FROM productos WHERE id = $1', [item.producto_id]);
                    if (!prod) throw new Error(`El producto ID ${item.producto_id} no existe.`);

                    if (!permitir_sin_stock && Number(prod.stock_actual) < cant) {
                        throw new Error(`Stock insuficiente para "${prod.nombre}". Disponible: ${prod.stock_actual} ${prod.unidad_medida}.`);
                    }

                    // FEFO de lotes
                    let cantidadRestante = cant;
                    let loteRef = null;
                    const lotes = await tx.all(`
                        SELECT * FROM lotes WHERE producto_id = $1 AND cantidad_actual > 0
                        ORDER BY (fecha_vencimiento IS NULL), fecha_vencimiento ASC, fecha_ingreso ASC
                    `, [item.producto_id]);

                    for (const lote of lotes) {
                        if (cantidadRestante <= 0) break;
                        const tomar = Math.min(Number(lote.cantidad_actual), cantidadRestante);
                        await tx.run('UPDATE lotes SET cantidad_actual = cantidad_actual - $1 WHERE id = $2', [tomar, lote.id]);
                        cantidadRestante -= tomar;
                        if (!loteRef) loteRef = lote.id;
                    }

                    await tx.run(`
                        UPDATE productos 
                        SET stock_actual = (SELECT COALESCE(SUM(cantidad_actual), 0) FROM lotes WHERE producto_id = $1)
                        WHERE id = $1
                    `, [item.producto_id]);

                    await tx.run(`
                        INSERT INTO movimientos_stock (producto_id, lote_id, tipo, cantidad, motivo, referencia_tipo, referencia_id, usuario_id)
                        VALUES ($1, $2, 'egreso', $3, 'Entrega actualizada por edición remito', 'remito', $4, $5)
                    `, [item.producto_id, loteRef, cant, remitoId, req.usuario.id]);

                    item._loteRef = loteRef;
                }
            }

            // 5. Insertar nuevos ítems
            for (const item of items) {
                const cant = Number(item.cantidad) || 0;
                const precio = Number(item.precio_unitario) || 0;
                const subtotal = Math.round(cant * precio * 100) / 100;
                const loteId = item._loteRef || null;

                await tx.run(`
                    INSERT INTO remito_items (remito_id, producto_id, lote_id, cantidad, precio_unitario, subtotal, descripcion)
                    VALUES ($1, $2, $3, $4, $5, $6, $7)
                `, [remitoId, item.producto_id, loteId, cant, precio, subtotal, item.descripcion || null]);
            }

            // 6. Si ya había descontado y tiene importe, cargar nuevo saldo a cuenta corriente
            if (yaHabiaDescontado && nuevoTotal > 0) {
                await tx.run('UPDATE clientes SET saldo_cuenta = saldo_cuenta + $1 WHERE id = $2', [nuevoTotal, clienteFinalId]);
                await tx.run(`
                    INSERT INTO movimientos_cuenta (entidad_tipo, entidad_id, tipo, monto, medio_pago, referencia_tipo, referencia_id, observaciones, usuario_id)
                    VALUES ('cliente', $1, 'cargo', $2, 'cuenta_corriente', 'remito', $3, $4, $5)
                `, [clienteFinalId, nuevoTotal, remitoId, `Cargo actualizado por edición de remito ${remitoExistente.numero}`, req.usuario.id]);
            }

            // 7. Actualizar cabecera del remito y reevaluar estado de pago si el total aumentó
            let nuevoEstadoPago = remitoExistente.estado_pago || 'pendiente';
            if (remitoExistente.estado_pago === 'pagado' && nuevoTotal > Number(remitoExistente.total)) {
                nuevoEstadoPago = 'parcial';
            }

            const fechaProgFinal = fecha_entrega_programada !== undefined
                ? (String(fecha_entrega_programada || '').trim() ? String(fecha_entrega_programada).trim().slice(0, 10) : null)
                : remitoExistente.fecha_entrega_programada;
            const franjaEditFinal = franja_horaria !== undefined
                ? (String(franja_horaria || '').trim() || null)
                : remitoExistente.franja_horaria;
            const horarioEditFinal = horario_entrega !== undefined
                ? (String(horario_entrega || '').trim() || null)
                : remitoExistente.horario_entrega;
            const zonaEditFinal = zona_entrega !== undefined
                ? (String(zona_entrega || '').trim() || null)
                : remitoExistente.zona_entrega;
            const ordenEditFinal = orden_entrega !== undefined
                ? (orden_entrega === '' || orden_entrega === null || !Number.isFinite(Number(orden_entrega)) ? null : parseInt(orden_entrega, 10))
                : remitoExistente.orden_entrega;
            const rutaEditFinal = ruta_predeterminada_id !== undefined
                ? (ruta_predeterminada_id === '' || ruta_predeterminada_id === null || !Number.isFinite(Number(ruta_predeterminada_id)) ? null : Number(ruta_predeterminada_id))
                : remitoExistente.ruta_predeterminada_id;

            await tx.run(`
                UPDATE remitos SET
                    cliente_id = $1,
                    fecha = $2,
                    direccion_entrega = $3,
                    transportista = $4,
                    bultos = $5,
                    peso_kg = $6,
                    valor_declarado = $7,
                    observaciones = $8,
                    total = $9,
                    descuento_porcentaje = $10,
                    descuento_monto = $11,
                    estado_pago = $12,
                    fecha_entrega_programada = $13,
                    franja_horaria = $14,
                    horario_entrega = $15,
                    zona_entrega = $16,
                    orden_entrega = $17,
                    ruta_predeterminada_id = $18
                WHERE id = $19
            `, [
                clienteFinalId, fechaEmision,
                direccion_entrega !== undefined ? direccion_entrega : remitoExistente.direccion_entrega,
                transportista !== undefined ? transportista : remitoExistente.transportista,
                bultosFinal, pesoFinal, valorFinal,
                observaciones !== undefined ? observaciones : remitoExistente.observaciones,
                nuevoTotal, descPorc, montoDesc, nuevoEstadoPago,
                fechaProgFinal, franjaEditFinal, horarioEditFinal, zonaEditFinal, ordenEditFinal, rutaEditFinal,
                remitoId
            ]);

            // 7b. Sincronizar pedido web vinculado (si existe) para que la vista online coincida siempre con remito_items
            const pedidoVinculado = await tx.one('SELECT id, numero FROM pedidos_web WHERE remito_id = $1', [remitoId]);
            if (pedidoVinculado) {
                const itemsSyncRows = await tx.all(`
                    SELECT ri.producto_id, p.codigo, p.nombre AS producto_nombre, p.unidad_medida,
                           ri.cantidad, ri.precio_unitario, ri.subtotal, ri.descripcion
                    FROM remito_items ri
                    JOIN productos p ON p.id = ri.producto_id
                    WHERE ri.remito_id = $1
                    ORDER BY ri.id ASC
                `, [remitoId]);

                const itemsSync = itemsSyncRows.map(it => ({
                    producto_id: it.producto_id,
                    codigo: it.codigo || '',
                    nombre: it.producto_nombre,
                    cantidad: Number(it.cantidad) || 0,
                    unidad_medida: it.unidad_medida || 'kg',
                    precio_unitario: Number(it.precio_unitario) || 0,
                    subtotal: Number(it.subtotal) || 0,
                    escala: '',
                    descripcion: it.descripcion || '',
                    es_de_remito: true
                }));

                const productosStrSync = itemsSyncRows.map(it => {
                    const subRedondeado = Math.round(Number(it.subtotal) || 0).toLocaleString('es-AR');
                    return `${it.producto_nombre} (${it.unidad_medida || 'kg'}) x${Number(it.cantidad) || 0} [$${subRedondeado}]`;
                }).join(' | ');

                await tx.run(`
                    UPDATE pedidos_web
                    SET items = $1::jsonb, productos_str = $2, total = $3, updated_at = NOW()
                    WHERE id = $4
                `, [JSON.stringify(itemsSync), productosStrSync, nuevoTotal, pedidoVinculado.id]);
            }

            // 8. Registro de auditoría ACID (si falla, tx revierte)
            await AuditService.registrar({
                usuario_id: req.usuario.id,
                accion: 'EDITO_REMITO',
                entidad: 'remitos',
                entidad_id: remitoId,
                detalles: {
                    numero: remitoExistente.numero,
                    motivo: motivo_edicion || 'Edición general de remito',
                    antes: {
                        cliente_id: remitoExistente.cliente_id,
                        total: remitoExistente.total,
                        items_count: itemsViejos.length,
                        descuento_porcentaje: remitoExistente.descuento_porcentaje
                    },
                    despues: {
                        cliente_id: clienteFinalId,
                        total: nuevoTotal,
                        items_count: items.length,
                        descuento_porcentaje: descPorc
                    }
                },
                ip_origen: ip
            }, tx);
        });

        // Verificación de stock post-transacción
        if (yaHabiaDescontado && items && items.length > 0) {
            AlertasService.verificarMultiplesProductos(items.map(it => it.producto_id)).catch(() => {});
        }

        // Re-geocodificar automáticamente si cambió la dirección de entrega o el cliente
        const dirCambio = direccion_entrega !== undefined && direccion_entrega !== remitoExistente.direccion_entrega;
        const clienteCambio = clienteFinalId !== remitoExistente.cliente_id;
        if (dirCambio || clienteCambio || remitoExistente.lat == null || remitoExistente.lng == null) {
            const cliGeo = await db.one('SELECT direccion, localidad FROM clientes WHERE id = $1', [clienteFinalId]);
            const dirTarget = (direccion_entrega !== undefined ? direccion_entrega : remitoExistente.direccion_entrega) || cliGeo?.direccion || '';
            const locTarget = cliGeo?.localidad || '';
            if (dirTarget || locTarget) {
                geocodeAddress(dirTarget, locTarget).then(async (coords) => {
                    if (coords) {
                        await db.run('UPDATE remitos SET lat = $1, lng = $2 WHERE id = $3', [coords.lat, coords.lng, remitoId]);
                        emitirEventoDeposito('remito:ubicacion_actualizada', { id: remitoId, lat: coords.lat, lng: coords.lng });
                    }
                }).catch(() => {});
            }
        }

        // Notificar en tiempo real por socket
        emitirEventoDeposito('remito:editado', {
            id: remitoId,
            numero: remitoExistente.numero,
            cliente_id: clienteFinalId,
            total: nuevoTotal
        });
        emitirEventoDeposito('pedido_web_actualizado', {
            remito_id: remitoId,
            numero: remitoExistente.numero
        });

        // Obtener remito actualizado con cliente e ítems
        res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
        const actualizado = await db.one(`
            SELECT r.*, c.razon_social as cliente_nombre, c.cuit as cliente_cuit,
                   c.condicion_iva as cliente_condicion_iva, c.direccion as cliente_direccion,
                   c.localidad as cliente_localidad, c.telefono as cliente_telefono, c.email as cliente_email,
                   COALESCE(r.lat, c.lat) as lat, COALESCE(r.lng, c.lng) as lng,
                   rep.nombre as repartidor_nombre, rep.email as repartidor_email,
                   rp.nombre as ruta_nombre,
                   COALESCE(r.estado_pago, 'pendiente') as estado_pago,
                   (r.estado_pago = 'pagado' OR EXISTS (
                       SELECT 1 FROM conciliaciones_bancarias cb 
                       WHERE cb.remito_id = r.id AND cb.estado = 'conciliado'
                   )) as pago_validado
            FROM remitos r
            JOIN clientes c ON c.id = r.cliente_id
            LEFT JOIN usuarios rep ON rep.id = r.repartidor_asignado_id
            LEFT JOIN rutas_predeterminadas rp ON rp.id = r.ruta_predeterminada_id
            WHERE r.id = $1
        `, [remitoId]);

        const itemsActualizados = await db.all(`
            SELECT ri.*, p.nombre as producto_nombre, p.codigo as producto_codigo, p.unidad_medida,
                   l.numero_lote, l.fecha_vencimiento
            FROM remito_items ri
            JOIN productos p ON p.id = ri.producto_id
            LEFT JOIN lotes l ON l.id = ri.lote_id
            WHERE ri.remito_id = $1
            ORDER BY ri.id ASC
        `, [remitoId]);

        res.json({ ...actualizado, items: itemsActualizados });
    } catch (err) {
        next(err);
    }
});

/**
 * Actualizar datos de despacho del remito (Transporte, Bultos, Peso, Valor Declarado)
 */
router.put('/:id/despacho', async (req, res, next) => {
    try {
        const { id } = req.params;
        const { transportista, bultos, peso_kg, valor_declarado, datos_despacho, direccion_entrega, observaciones } = req.body;

        const remito = await db.one('SELECT * FROM remitos WHERE id = $1', [id]);
        if (!remito) return res.status(404).json({ error: 'Remito no encontrado.' });

        const nuevoTransportista = transportista !== undefined ? transportista : remito.transportista;
        const nuevosBultos = bultos !== undefined ? Math.max(1, parseInt(bultos, 10) || 1) : (remito.bultos || 1);
        const nuevoPeso = peso_kg !== undefined ? Math.max(0, parseFloat(peso_kg) || 0) : (remito.peso_kg || 0);
        const nuevoValor = valor_declarado !== undefined ? Math.max(0, parseFloat(valor_declarado) || 0) : (remito.valor_declarado || remito.total || 0);
        const nuevosDatos = datos_despacho !== undefined ? datos_despacho : (remito.datos_despacho || {});
        const nuevaDireccion = direccion_entrega !== undefined ? direccion_entrega : remito.direccion_entrega;
        const nuevasObs = observaciones !== undefined ? observaciones : remito.observaciones;

        await db.run(`
            UPDATE remitos
            SET transportista = $1, bultos = $2, peso_kg = $3, valor_declarado = $4, datos_despacho = $5, direccion_entrega = $6, observaciones = $7
            WHERE id = $8
        `, [nuevoTransportista, nuevosBultos, nuevoPeso, nuevoValor, JSON.stringify(nuevosDatos), nuevaDireccion, nuevasObs, id]);

        if (direccion_entrega !== undefined && direccion_entrega !== remito.direccion_entrega) {
            const cliGeo = await db.one('SELECT localidad FROM clientes WHERE id = $1', [remito.cliente_id]);
            geocodeAddress(nuevaDireccion || '', cliGeo?.localidad || '').then(async (coords) => {
                if (coords) {
                    await db.run('UPDATE remitos SET lat = $1, lng = $2 WHERE id = $3', [coords.lat, coords.lng, id]);
                    emitirEventoDeposito('remito:ubicacion_actualizada', { id: Number(id), lat: coords.lat, lng: coords.lng });
                }
            }).catch(() => {});
        }

        const actualizado = await db.one(`
            SELECT r.*, c.razon_social as cliente_nombre, c.cuit as cliente_cuit,
                   c.condicion_iva as cliente_condicion_iva, c.direccion as cliente_direccion,
                   c.localidad as cliente_localidad, c.telefono as cliente_telefono, c.email as cliente_email
            FROM remitos r
            JOIN clientes c ON c.id = r.cliente_id
            WHERE r.id = $1
        `, [id]);

        const items = await db.all(`
            SELECT ri.*, p.nombre as producto_nombre, p.codigo as producto_codigo, p.unidad_medida,
                   l.numero_lote, l.fecha_vencimiento
            FROM remito_items ri
            JOIN productos p ON p.id = ri.producto_id
            LEFT JOIN lotes l ON l.id = ri.lote_id
            WHERE ri.remito_id = $1
            ORDER BY ri.id ASC
        `, [id]);

        res.json({ ...actualizado, items });
    } catch (err) {
        next(err);
    }
});

/**
 * Actualizar estado del remito (Ciclo de 7 estados).
 * Al transicionar a 'entregado', se descuenta el stock por FEFO y se impacta en cuenta corriente.
 * Al transicionar a 'cancelado' o 'anulado', si ya estaba entregado, se revierte el stock y el saldo.
 */
router.put('/:id/estado', async (req, res, next) => {
    try {
        const { estado } = req.body;
        const validos = ['pendiente', 'en_preparacion', 'esperando_pago', 'en_camino', 'entregado', 'facturado', 'cancelado', 'anulado'];
        if (!validos.includes(estado)) return res.status(400).json({ error: 'Estado inválido.' });

        const remito = await db.one('SELECT * FROM remitos WHERE id = $1', [req.params.id]);
        if (!remito) return res.status(404).json({ error: 'Remito no encontrado.' });

        const estadoPrevio = remito.estado;
        const yaDescontado = Boolean(remito.stock_descontado);
        const nuevoEsEntregado = (estado === 'entregado' || estado === 'facturado');
        const nuevoEsCancelado = (estado === 'cancelado' || estado === 'anulado');

        await db.transaction(async (tx) => {
            const items = await tx.all('SELECT * FROM remito_items WHERE remito_id = $1', [remito.id]);

            // CASO 1: Transición hacia 'entregado' (y no había descontado aún)
            if (nuevoEsEntregado && !yaDescontado) {
                for (const item of items) {
                    let cantidadRestante = Number(item.cantidad);
                    let loteRef = item.lote_id || null;

                    // FEFO
                    const lotes = await tx.all(`
                        SELECT * FROM lotes WHERE producto_id = $1 AND cantidad_actual > 0
                        ORDER BY (fecha_vencimiento IS NULL), fecha_vencimiento ASC, fecha_ingreso ASC
                    `, [item.producto_id]);

                    for (const lote of lotes) {
                        if (cantidadRestante <= 0) break;
                        const tomar = Math.min(Number(lote.cantidad_actual), cantidadRestante);
                        await tx.run('UPDATE lotes SET cantidad_actual = cantidad_actual - $1 WHERE id = $2', [tomar, lote.id]);
                        cantidadRestante -= tomar;
                        if (!loteRef) loteRef = lote.id;
                    }

                    await tx.run(`
                        UPDATE productos 
                        SET stock_actual = (SELECT COALESCE(SUM(cantidad_actual), 0) FROM lotes WHERE producto_id = $1)
                        WHERE id = $1
                    `, [item.producto_id]);
                    await tx.run(`
                        UPDATE remito_items SET lote_id = COALESCE(lote_id, $1) WHERE id = $2
                    `, [loteRef, item.id]);

                    await tx.run(`
                        INSERT INTO movimientos_stock (producto_id, lote_id, tipo, cantidad, motivo, referencia_tipo, referencia_id, usuario_id)
                        VALUES ($1, $2, 'egreso', $3, 'Entrega confirmada remito', 'remito', $4, $5)
                    `, [item.producto_id, loteRef, item.cantidad, remito.id, req.usuario.id]);
                }

                // Debitar cuenta corriente
                if (Number(remito.total) > 0) {
                    await tx.run('UPDATE clientes SET saldo_cuenta = saldo_cuenta + $1 WHERE id = $2', [remito.total, remito.cliente_id]);
                    await tx.run(`
                        INSERT INTO movimientos_cuenta (entidad_tipo, entidad_id, tipo, monto, medio_pago, referencia_tipo, referencia_id, observaciones, usuario_id)
                        VALUES ('cliente', $1, 'cargo', $2, 'cuenta_corriente', 'remito', $3, $4, $5)
                    `, [remito.cliente_id, remito.total, remito.id, `Entrega de remito ${remito.numero}`, req.usuario.id]);
                }

                await tx.run('UPDATE remitos SET estado = $1, stock_descontado = true WHERE id = $2', [estado, remito.id]);
            }
            // CASO 2: Cancelación de un remito que ya había descontado stock
            else if (nuevoEsCancelado && yaDescontado) {
                for (const item of items) {
                    if (item.lote_id) {
                        await tx.run('UPDATE lotes SET cantidad_actual = cantidad_actual + $1 WHERE id = $2', [item.cantidad, item.lote_id]);
                    } else {
                        const loteReciente = await tx.one(
                            'SELECT id FROM lotes WHERE producto_id = $1 ORDER BY fecha_ingreso DESC, id DESC LIMIT 1',
                            [item.producto_id]
                        );
                        if (loteReciente) {
                            await tx.run('UPDATE lotes SET cantidad_actual = cantidad_actual + $1 WHERE id = $2', [item.cantidad, loteReciente.id]);
                        }
                    }
                    await tx.run(`
                        UPDATE productos 
                        SET stock_actual = (SELECT COALESCE(SUM(cantidad_actual), 0) FROM lotes WHERE producto_id = $1)
                        WHERE id = $1
                    `, [item.producto_id]);

                    await tx.run(`
                        INSERT INTO movimientos_stock (producto_id, lote_id, tipo, cantidad, motivo, referencia_tipo, referencia_id, usuario_id)
                        VALUES ($1, $2, 'ajuste_positivo', $3, 'Cancelación de remito entregado', 'remito', $4, $5)
                    `, [item.producto_id, item.lote_id, item.cantidad, remito.id, req.usuario.id]);
                }

                // Revertir deuda
                if (Number(remito.total) > 0) {
                    await tx.run('UPDATE clientes SET saldo_cuenta = saldo_cuenta - $1 WHERE id = $2', [remito.total, remito.cliente_id]);
                    await tx.run(`
                        INSERT INTO movimientos_cuenta (entidad_tipo, entidad_id, tipo, monto, medio_pago, referencia_tipo, referencia_id, observaciones, usuario_id)
                        VALUES ('cliente', $1, 'ajuste', $2, 'ajuste', 'remito_cancelado', $3, $4, $5)
                    `, [remito.cliente_id, remito.total, remito.id, `Cancelación de remito ${remito.numero}`, req.usuario.id]);
                }

                await tx.run('UPDATE remitos SET estado = $1, stock_descontado = false WHERE id = $2', [estado, remito.id]);
            }
            // CASO 3: Transición intermedia (ej. pendiente -> en_preparacion -> en_camino)
            else {
                await tx.run('UPDATE remitos SET estado = $1 WHERE id = $2', [estado, remito.id]);
            }

            // Registrar en auditoría
            await AuditService.registrar({
                usuario_id: req.usuario.id,
                accion: 'CAMBIO_ESTADO_REMITO',
                entidad: 'remitos',
                entidad_id: remito.id,
                detalles: {
                    numero: remito.numero,
                    estado_anterior: estadoPrevio,
                    nuevo_estado: estado
                },
                ip_origen: AuditService.extraerIp(req)
            }, tx);
        });

        // Alerta de stock si se entregó
        if (nuevoEsEntregado && !yaDescontado) {
            const items = await db.all('SELECT producto_id FROM remito_items WHERE remito_id = $1', [remito.id]);
            AlertasService.verificarMultiplesProductos(items.map(it => it.producto_id)).catch(() => {});
        }

        const actualizado = await db.one('SELECT * FROM remitos WHERE id = $1', [req.params.id]);

        emitirEventoDeposito('remito:estado_cambiado', {
            id: remito.id,
            numero: remito.numero,
            estado_anterior: estadoPrevio,
            nuevo_estado: estado
        });

        res.json(actualizado);
    } catch (err) { next(err); }
});

/**
 * Actualizar estado de pago del remito (pendiente, pagado, parcial, en_revision, cuenta_corriente)
 */
router.put('/:id/estado-pago', async (req, res, next) => {
    try {
        const { estado_pago, metodo_pago, comprobante_nro, observaciones } = req.body;
        const estadosValidos = ['pendiente', 'pagado', 'parcial', 'en_revision', 'cuenta_corriente', 'bonificado'];
        if (!estadosValidos.includes(estado_pago)) {
            return res.status(400).json({ error: `Estado de pago inválido. Permitidos: ${estadosValidos.join(', ')}` });
        }

        const remito = await db.one('SELECT * FROM remitos WHERE id = $1', [req.params.id]);
        if (!remito) return res.status(404).json({ error: 'Remito no encontrado.' });

        const estadoPagoAnterior = remito.estado_pago || 'pendiente';

        await db.transaction(async (tx) => {
            await tx.run(`
                UPDATE remitos 
                SET estado_pago = $1
                WHERE id = $2
            `, [estado_pago, req.params.id]);

            // Si pasa a pagado manualmente, si no existe conciliación previa, registrar movimiento contable si se desea
            await AuditService.registrar({
                usuario_id: req.usuario.id,
                accion: 'CAMBIO_ESTADO_PAGO_REMITO',
                entidad: 'remitos',
                entidad_id: remito.id,
                detalles: {
                    numero: remito.numero,
                    estado_pago_anterior: estadoPagoAnterior,
                    nuevo_estado_pago: estado_pago,
                    metodo_pago: metodo_pago || null,
                    comprobante_nro: comprobante_nro || null,
                    observaciones: observaciones || null
                },
                ip_origen: AuditService.extraerIp(req)
            }, tx);
        });

        const actualizado = await db.one(`
            SELECT r.*, c.razon_social as cliente_nombre, c.telefono as cliente_telefono,
                   (r.estado_pago = 'pagado' OR EXISTS (
                       SELECT 1 FROM conciliaciones_bancarias cb 
                       WHERE cb.remito_id = r.id AND cb.estado = 'conciliado'
                   )) as pago_validado
            FROM remitos r
            JOIN clientes c ON c.id = r.cliente_id
            WHERE r.id = $1
        `, [req.params.id]);

        emitirEventoDeposito('remito:pago_cambiado', {
            id: remito.id,
            numero: remito.numero,
            estado_pago: estado_pago
        });

        res.json(actualizado);
    } catch (err) { next(err); }
});

/**
 * POST /api/remitos/programar-lote
 * Asigna fecha, franja horaria, horario exacto, zona, ruta predeterminada y/o repartidor a un lote de remitos
 */
router.post('/programar-lote', async (req, res, next) => {
    try {
        const body = req.body || {};
        const { remito_ids } = body;
        if (!Array.isArray(remito_ids) || remito_ids.length === 0) {
            return res.status(400).json({ error: 'Debe proporcionar al menos un ID de remito.' });
        }
        const ids = remito_ids.map(Number).filter((n) => Number.isFinite(n) && n > 0);
        if (ids.length === 0) {
            return res.status(400).json({ error: 'IDs de remitos inválidos.' });
        }

        const sets = [];
        const params = [];
        const addSet = (col, val) => {
            params.push(val);
            sets.push(`${col} = $${params.length}`);
        };

        if (Object.prototype.hasOwnProperty.call(body, 'fecha_entrega_programada')) {
            const v = String(body.fecha_entrega_programada || '').trim();
            addSet('fecha_entrega_programada', v ? v.slice(0, 10) : null);
        }
        if (Object.prototype.hasOwnProperty.call(body, 'franja_horaria')) {
            const v = String(body.franja_horaria || '').trim();
            addSet('franja_horaria', v || null);
        }
        if (Object.prototype.hasOwnProperty.call(body, 'horario_entrega')) {
            const v = String(body.horario_entrega || '').trim();
            addSet('horario_entrega', v || null);
        }
        if (Object.prototype.hasOwnProperty.call(body, 'zona_entrega')) {
            const v = String(body.zona_entrega || '').trim();
            addSet('zona_entrega', v || null);
        }
        if (Object.prototype.hasOwnProperty.call(body, 'orden_entrega')) {
            const raw = body.orden_entrega;
            addSet('orden_entrega', raw === null || raw === '' || !Number.isFinite(Number(raw)) ? null : parseInt(raw, 10));
        }
        if (Object.prototype.hasOwnProperty.call(body, 'ruta_predeterminada_id')) {
            const raw = body.ruta_predeterminada_id;
            addSet('ruta_predeterminada_id', raw === null || raw === '' || !Number.isFinite(Number(raw)) ? null : Number(raw));
        }

        let driverAssign = undefined;
        if (Object.prototype.hasOwnProperty.call(body, 'repartidor_asignado_id')) {
            const raw = body.repartidor_asignado_id;
            if (raw === null || raw === '') {
                driverAssign = null;
            } else {
                const n = Number(raw);
                if (!Number.isFinite(n) || n <= 0) return res.status(400).json({ error: 'ID de repartidor inválido.' });
                driverAssign = n;
            }
            addSet('repartidor_asignado_id', driverAssign);
        }

        if (sets.length === 0) {
            return res.status(400).json({ error: 'Debe indicar al menos un campo de programación.' });
        }

        params.push(ids);
        const { rowCount } = await db.run(
            `UPDATE remitos SET ${sets.join(', ')} WHERE id = ANY($${params.length}::int[])`,
            params
        );

        AuditService.registrar({
            usuario_id: req.usuario.id,
            accion: 'PROGRAMO_REMITOS_LOTE',
            entidad: 'remitos',
            detalles: { remito_ids: ids, actualizados: rowCount, campos: body },
            ip_origen: AuditService.extraerIp(req)
        }).catch(() => {});

        emitirEventoDeposito('remito:programacion_actualizada', {
            batch: true,
            remito_ids: ids
        });

        if (driverAssign && rowCount > 0) {
            PushService.enviarAUsuario(driverAssign, {
                titulo: '🚚 Pedidos programados en tu ruta',
                mensaje: `Se programaron ${rowCount} pedido(s) para entregar.`,
                url: '/mi-ruta',
                tag: 'programacion-lote'
            }).catch(() => {});
        }

        res.json({ ok: true, actualizados: rowCount });
    } catch (err) { next(err); }
});

/**
 * POST /api/remitos/salida-materiales
 * Consolida la salida de materiales (productos, kilos, pendientes vs en camino, alertas de stock y detalle por pedido)
 */
router.post('/salida-materiales', async (req, res, next) => {
    try {
        const { remito_ids } = req.body || {};
        const tieneFiltro = Array.isArray(remito_ids) && remito_ids.length > 0;
        const ids = tieneFiltro
            ? remito_ids.map(Number).filter((n) => Number.isFinite(n) && n > 0)
            : [];

        if (tieneFiltro && ids.length === 0) {
            return res.status(400).json({ error: 'IDs de remitos inválidos.' });
        }

        const whereClause = tieneFiltro
            ? "r.id = ANY($1::int[]) AND r.estado NOT IN ('cancelado', 'anulado')"
            : "r.estado IN ('pendiente', 'en_preparacion', 'esperando_pago', 'en_camino')";
        const queryParams = tieneFiltro ? [ids] : [];

        const remitosResumen = await db.all(`
            SELECT r.id, r.estado, r.bultos, r.peso_kg, r.total, r.observaciones, r.datos_despacho
            FROM remitos r
            WHERE ${whereClause}
        `, queryParams);

        const filasItems = await db.all(`
            SELECT ri.remito_id, ri.producto_id, ri.cantidad,
                   p.codigo, p.nombre AS producto_nombre, p.unidad_medida, p.stock_actual,
                   cat.nombre AS categoria_nombre,
                   r.numero, r.estado, r.zona_entrega, r.franja_horaria, r.horario_entrega, r.fecha_entrega_programada,
                   c.razon_social AS cliente_nombre, c.localidad AS cliente_localidad
            FROM remito_items ri
            JOIN remitos r ON r.id = ri.remito_id
            JOIN productos p ON p.id = ri.producto_id
            LEFT JOIN categorias_producto cat ON cat.id = p.categoria_id
            JOIN clientes c ON c.id = r.cliente_id
            WHERE ${whereClause}
            ORDER BY p.nombre ASC, r.fecha_entrega_programada ASC NULLS LAST, r.id ASC
        `, queryParams);

        const mapaMateriales = new Map();
        const pedidosPorProducto = new Map();

        for (const row of filasItems) {
            const prodId = Number(row.producto_id);
            const cant = Number(row.cantidad) || 0;
            const enCamino = row.estado === 'en_camino';

            if (!mapaMateriales.has(prodId)) {
                mapaMateriales.set(prodId, {
                    producto_id: prodId,
                    codigo: row.codigo || '',
                    producto_nombre: row.producto_nombre,
                    unidad_medida: row.unidad_medida || 'kg',
                    categoria_nombre: row.categoria_nombre || 'Sin categoría',
                    stock_actual: Number(row.stock_actual) || 0,
                    total_cantidad: 0,
                    cantidad_pendiente: 0,
                    cantidad_en_camino: 0,
                    cantidad_pedidos: 0,
                    alerta_stock: false,
                    remitos_detalle: []
                });
                pedidosPorProducto.set(prodId, new Set());
            }

            const item = mapaMateriales.get(prodId);
            item.total_cantidad += cant;
            if (enCamino) item.cantidad_en_camino += cant;
            else item.cantidad_pendiente += cant;

            pedidosPorProducto.get(prodId).add(row.remito_id);
            item.remitos_detalle.push({
                id: row.remito_id,
                numero: row.numero,
                cliente_nombre: row.cliente_nombre,
                cliente_localidad: row.cliente_localidad,
                cantidad: Math.round(cant * 1000) / 1000,
                estado: row.estado,
                zona_entrega: row.zona_entrega || null,
                franja_horaria: row.franja_horaria || null,
                horario_entrega: row.horario_entrega || null,
                fecha_entrega_programada: row.fecha_entrega_programada || null
            });
        }

        const materiales = Array.from(mapaMateriales.values())
            .map((m) => {
                const totalCant = Math.round(m.total_cantidad * 1000) / 1000;
                const pendCant = Math.round(m.cantidad_pendiente * 1000) / 1000;
                const camCant = Math.round(m.cantidad_en_camino * 1000) / 1000;
                return {
                    ...m,
                    total_cantidad: totalCant,
                    cantidad_pendiente: pendCant,
                    cantidad_en_camino: camCant,
                    cantidad_pedidos: pedidosPorProducto.get(m.producto_id)?.size || 0,
                    alerta_stock: m.stock_actual < totalCant
                };
            })
            .sort((a, b) => b.total_cantidad - a.total_cantidad || a.producto_nombre.localeCompare(b.producto_nombre));

        const totalKilosItems = materiales.reduce((acc, m) => acc + (m.unidad_medida === 'kg' ? m.total_cantidad : 0), 0);
        const totalBultos = remitosResumen.reduce((acc, r) => acc + Math.max(1, Number(r.bultos) || 1), 0);
        const totalImporte = remitosResumen.reduce((acc, r) => acc + (Number(r.total) || 0), 0);
        const fragiles = remitosResumen.filter((r) => {
            if (r.datos_despacho?.fragil === true) return true;
            const txt = [r.observaciones, r.datos_despacho?.notas, r.datos_despacho?.tipo_carga].filter(Boolean).join(' ').toLowerCase();
            return /fr[aá]gil|vidrio|delicado|frasco/.test(txt);
        }).length;
        const pendientesArmar = remitosResumen.filter((r) => ['pendiente', 'en_preparacion', 'esperando_pago'].includes(r.estado)).length;
        const listosOCamino = remitosResumen.filter((r) => r.estado === 'en_camino').length;

        res.json({
            materiales,
            totales: {
                total_pedidos: remitosResumen.length,
                total_bultos: totalBultos,
                total_kilos: Math.round(totalKilosItems * 100) / 100,
                total_productos: materiales.length,
                fragiles,
                pendientes_armar: pendientesArmar,
                listos_o_camino: listosOCamino,
                total_importe: Math.round(totalImporte * 100) / 100
            }
        });
    } catch (err) { next(err); }
});

/**
 * PUT /api/remitos/:id/programacion
 * Actualiza zona, día programado, franja horaria, horario exacto, orden y/o ruta predeterminada de un remito
 */
router.put('/:id/programacion', async (req, res, next) => {
    try {
        const remitoId = Number(req.params.id);
        if (!remitoId) return res.status(400).json({ error: 'ID de remito inválido.' });

        const remito = await db.one('SELECT id, numero FROM remitos WHERE id = $1', [remitoId]);
        if (!remito) return res.status(404).json({ error: 'Remito no encontrado.' });

        const body = req.body || {};
        const sets = [];
        const params = [];
        const addSet = (col, val) => {
            params.push(val);
            sets.push(`${col} = $${params.length}`);
        };

        if (Object.prototype.hasOwnProperty.call(body, 'fecha_entrega_programada')) {
            const v = String(body.fecha_entrega_programada || '').trim();
            addSet('fecha_entrega_programada', v ? v.slice(0, 10) : null);
        }
        if (Object.prototype.hasOwnProperty.call(body, 'franja_horaria')) {
            const v = String(body.franja_horaria || '').trim();
            addSet('franja_horaria', v || null);
        }
        if (Object.prototype.hasOwnProperty.call(body, 'horario_entrega')) {
            const v = String(body.horario_entrega || '').trim();
            addSet('horario_entrega', v || null);
        }
        if (Object.prototype.hasOwnProperty.call(body, 'zona_entrega')) {
            const v = String(body.zona_entrega || '').trim();
            addSet('zona_entrega', v || null);
        }
        if (Object.prototype.hasOwnProperty.call(body, 'orden_entrega')) {
            const raw = body.orden_entrega;
            addSet('orden_entrega', raw === null || raw === '' || !Number.isFinite(Number(raw)) ? null : parseInt(raw, 10));
        }
        if (Object.prototype.hasOwnProperty.call(body, 'ruta_predeterminada_id')) {
            const raw = body.ruta_predeterminada_id;
            addSet('ruta_predeterminada_id', raw === null || raw === '' || !Number.isFinite(Number(raw)) ? null : Number(raw));
        }
        if (Object.prototype.hasOwnProperty.call(body, 'repartidor_asignado_id')) {
            const raw = body.repartidor_asignado_id;
            if (raw === null || raw === '') {
                addSet('repartidor_asignado_id', null);
            } else {
                const n = Number(raw);
                if (!Number.isFinite(n) || n <= 0) return res.status(400).json({ error: 'ID de repartidor inválido.' });
                addSet('repartidor_asignado_id', n);
            }
        }

        if (sets.length === 0) {
            return res.status(400).json({ error: 'Debe enviar al menos un campo de programación.' });
        }

        params.push(remitoId);
        await db.run(`UPDATE remitos SET ${sets.join(', ')} WHERE id = $${params.length}`, params);

        const actualizado = await db.one(`
            SELECT r.*, rep.nombre as repartidor_nombre, rp.nombre as ruta_nombre
            FROM remitos r
            LEFT JOIN usuarios rep ON rep.id = r.repartidor_asignado_id
            LEFT JOIN rutas_predeterminadas rp ON rp.id = r.ruta_predeterminada_id
            WHERE r.id = $1
        `, [remitoId]);

        AuditService.registrar({
            usuario_id: req.usuario.id,
            accion: 'PROGRAMO_REMITO',
            entidad: 'remitos',
            entidad_id: remitoId,
            detalles: { numero: remito.numero, programacion: body },
            ip_origen: AuditService.extraerIp(req)
        }).catch(() => {});

        emitirEventoDeposito('remito:programacion_actualizada', actualizado);

        res.json(actualizado);
    } catch (err) { next(err); }
});

/**
 * Genera la Hoja de Ruta de Reparto y la Planilla de Picking consolidada
 * para un conjunto de IDs de remitos.
 */
router.post('/hoja-de-ruta', async (req, res, next) => {
    try {
        const { remito_ids } = req.body;
        if (!remito_ids || !Array.isArray(remito_ids) || !remito_ids.length) {
            return res.status(400).json({ error: 'Debe proporcionar al menos un ID de remito.' });
        }

        const ids = remito_ids.map(Number).filter(Boolean);
        const remitos = await db.all(`
            SELECT r.*, c.razon_social as cliente_nombre, c.telefono as cliente_telefono,
                   c.direccion as cliente_direccion_base, c.localidad as cliente_localidad,
                   c.cuit as cliente_cuit, c.saldo_cuenta as cliente_saldo_cuenta,
                   COALESCE(r.lat, c.lat) as lat, COALESCE(r.lng, c.lng) as lng,
                   rep.nombre as repartidor_nombre, rep.email as repartidor_email
            FROM remitos r
            JOIN clientes c ON c.id = r.cliente_id
            LEFT JOIN usuarios rep ON rep.id = r.repartidor_asignado_id
            WHERE r.id = ANY($1::int[]) AND r.estado != 'anulado'
            ORDER BY c.localidad ASC, r.fecha ASC, r.id ASC
        `, [ids]);

        const todosItems = remitos.length > 0 ? await db.all(`
            SELECT ri.*, p.nombre as producto_nombre, p.codigo as producto_codigo, p.unidad_medida
            FROM remito_items ri
            JOIN productos p ON p.id = ri.producto_id
            WHERE ri.remito_id = ANY($1::int[])
            ORDER BY ri.id ASC
        `, [remitos.map((r) => r.id)]) : [];

        const itemsPorRemito = new Map();
        for (const it of todosItems) {
            const lista = itemsPorRemito.get(it.remito_id) || [];
            lista.push(it);
            itemsPorRemito.set(it.remito_id, lista);
        }
        for (const r of remitos) {
            r.items = itemsPorRemito.get(r.id) || [];
        }

        const picking = await db.all(`
            SELECT p.id as producto_id, p.codigo, p.nombre as producto_nombre, p.unidad_medida,
                   SUM(ri.cantidad) as total_cantidad,
                   COUNT(DISTINCT r.id) as cantidad_pedidos
            FROM remito_items ri
            JOIN remitos r ON r.id = ri.remito_id
            JOIN productos p ON p.id = ri.producto_id
            WHERE r.id = ANY($1::int[]) AND r.estado != 'anulado'
            GROUP BY p.id, p.codigo, p.nombre, p.unidad_medida
            ORDER BY p.nombre ASC
        `, [ids]);

        const totalKilos = picking.reduce((acc, it) => acc + (it.unidad_medida === 'kg' ? Number(it.total_cantidad) : 0), 0);
        const totalImporte = remitos.reduce((acc, r) => acc + Number(r.total || 0), 0);

        res.json({
            remitos,
            picking,
            totales: {
                cantidad_remitos: remitos.length,
                total_kilos: Math.round(totalKilos * 100) / 100,
                total_importe: Math.round(totalImporte * 100) / 100
            }
        });
    } catch (err) { next(err); }
});

/**
 * PUT /api/remitos/:id/repartidor
 * Asigna o desasigna un repartidor/usuario de entrega al remito en tiempo real
 */
router.put('/:id/repartidor', async (req, res, next) => {
    try {
        const remitoId = Number(req.params.id);
        if (!remitoId) return res.status(400).json({ error: 'ID de remito inválido.' });

        const rawDriverId = req.body.repartidor_asignado_id !== undefined
            ? req.body.repartidor_asignado_id
            : req.body.assignedDriverId;

        const driverId = (rawDriverId === null || rawDriverId === '' || rawDriverId === undefined)
            ? null
            : Number(rawDriverId);

        if (driverId !== null && (!Number.isFinite(driverId) || driverId <= 0)) {
            return res.status(400).json({ error: 'ID de repartidor inválido.' });
        }

        const remito = await db.one('SELECT id, numero, repartidor_asignado_id FROM remitos WHERE id = $1', [remitoId]);
        if (!remito) return res.status(404).json({ error: 'Remito no encontrado.' });

        let driverUser = null;
        if (driverId !== null) {
            driverUser = await db.one('SELECT id, nombre, email FROM usuarios WHERE id = $1 AND activo = true', [driverId]);
            if (!driverUser) return res.status(404).json({ error: 'Usuario repartidor no encontrado o inactivo.' });
        }

        await db.run('UPDATE remitos SET repartidor_asignado_id = $1 WHERE id = $2', [driverId, remitoId]);

        AuditService.registrar({
            usuario_id: req.usuario.id,
            accion: 'ASIGNO_REPARTIDOR',
            entidad: 'remitos',
            entidad_id: remitoId,
            detalles: {
                numero: remito.numero,
                repartidor_anterior_id: remito.repartidor_asignado_id,
                repartidor_nuevo_id: driverId,
                repartidor_nombre: driverUser?.nombre || 'Sin asignar'
            },
            ip_origen: AuditService.extraerIp(req)
        }).catch(() => {});

        const actualizado = await db.one(`
            SELECT r.*, c.razon_social as cliente_nombre, c.telefono as cliente_telefono,
                   c.direccion as cliente_direccion, c.localidad as cliente_localidad,
                   COALESCE(r.lat, c.lat) as lat, COALESCE(r.lng, c.lng) as lng,
                   rep.nombre as repartidor_nombre, rep.email as repartidor_email
            FROM remitos r
            JOIN clientes c ON c.id = r.cliente_id
            LEFT JOIN usuarios rep ON rep.id = r.repartidor_asignado_id
            WHERE r.id = $1
        `, [remitoId]);

        emitirEventoDeposito('remito:repartidor_asignado', {
            id: remitoId,
            numero: remito.numero,
            repartidor_asignado_id: driverId,
            repartidor_nombre: driverUser?.nombre || null
        });

        if (driverId && driverId !== remito.repartidor_asignado_id) {
            PushService.enviarAUsuario(driverId, {
                titulo: '🚚 Nuevo pedido en tu ruta',
                mensaje: `Remito ${actualizado.numero} · ${actualizado.cliente_nombre || 'Cliente'}`,
                url: '/mi-ruta',
                tag: `ruta-${remitoId}`
            }).catch(() => {});
        }

        res.json(actualizado);
    } catch (err) { next(err); }
});

/**
 * PUT /api/remitos/:id/ubicacion
 * Guarda coordenadas (lat/lng) corregidas manualmente desde el mapa interactivo
 */
router.put('/:id/ubicacion', async (req, res, next) => {
    try {
        const remitoId = Number(req.params.id);
        if (!remitoId) return res.status(400).json({ error: 'ID de remito inválido.' });

        const lat = Number(req.body.lat);
        const lng = Number(req.body.lng);
        const actualizarCliente = req.body.actualizar_cliente !== false;

        if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
            return res.status(400).json({ error: 'Coordenadas lat/lng inválidas.' });
        }

        const remito = await db.one('SELECT id, numero, cliente_id FROM remitos WHERE id = $1', [remitoId]);
        if (!remito) return res.status(404).json({ error: 'Remito no encontrado.' });

        await db.run('UPDATE remitos SET lat = $1, lng = $2 WHERE id = $3', [lat, lng, remitoId]);

        if (actualizarCliente && remito.cliente_id) {
            await db.run('UPDATE clientes SET lat = $1, lng = $2 WHERE id = $3', [lat, lng, remito.cliente_id]);
        }

        AuditService.registrar({
            usuario_id: req.usuario.id,
            accion: 'AJUSTO_UBICACION_MAPA',
            entidad: 'remitos',
            entidad_id: remitoId,
            detalles: { numero: remito.numero, lat, lng },
            ip_origen: AuditService.extraerIp(req)
        }).catch(() => {});

        emitirEventoDeposito('remito:ubicacion_actualizada', {
            id: remitoId,
            numero: remito.numero,
            lat,
            lng
        });

        res.json({ ok: true, id: remitoId, lat, lng });
    } catch (err) { next(err); }
});

/**
 * POST /api/remitos/:id/geocodificar
 * Permite corregir la dirección/localidad de un remito y geocodificarla al instante
 */
router.post('/:id/geocodificar', async (req, res, next) => {
    try {
        const remitoId = Number(req.params.id);
        if (!remitoId) return res.status(400).json({ error: 'ID de remito inválido.' });

        const remito = await db.one(`
            SELECT r.id, r.numero, r.cliente_id, r.direccion_entrega,
                   c.direccion AS cliente_direccion, c.localidad AS cliente_localidad
            FROM remitos r
            JOIN clientes c ON c.id = r.cliente_id
            WHERE r.id = $1
        `, [remitoId]);
        if (!remito) return res.status(404).json({ error: 'Remito no encontrado.' });

        const {
            direccion_entrega,
            localidad,
            actualizar_cliente = true
        } = req.body || {};

        const nuevaDir = direccion_entrega !== undefined
            ? String(direccion_entrega).trim()
            : String(remito.direccion_entrega || remito.cliente_direccion || '').trim();
        const nuevaLocRaw = localidad !== undefined
            ? String(localidad).trim()
            : String(remito.cliente_localidad || '').trim();
        const locFinal = nuevaLocRaw || extraerLocalidad(nuevaDir, '');

        if (direccion_entrega !== undefined) {
            await db.run('UPDATE remitos SET direccion_entrega = $1 WHERE id = $2', [nuevaDir, remitoId]);
            if (actualizar_cliente && remito.cliente_id && nuevaDir) {
                await db.run(
                    'UPDATE clientes SET direccion = COALESCE(NULLIF($1, \'\'), direccion), localidad = COALESCE(NULLIF($2, \'\'), localidad) WHERE id = $3',
                    [nuevaDir, locFinal, remito.cliente_id]
                );
            }
        }

        const coords = await geocodeAddress(nuevaDir, locFinal);
        if (!coords) {
            return res.json({
                ok: false,
                id: remitoId,
                direccion_entrega: nuevaDir,
                cliente_localidad: locFinal,
                motivo: 'No se encontró esa dirección. Probá escribiendo "Calle Altura, Localidad".'
            });
        }

        await db.run('UPDATE remitos SET lat = $1, lng = $2 WHERE id = $3', [coords.lat, coords.lng, remitoId]);
        if (actualizar_cliente && remito.cliente_id) {
            await db.run('UPDATE clientes SET lat = $1, lng = $2 WHERE id = $3', [coords.lat, coords.lng, remito.cliente_id]);
        }

        AuditService.registrar({
            usuario_id: req.usuario.id,
            accion: 'GEOCODIFICO_REMITO',
            entidad: 'remitos',
            entidad_id: remitoId,
            detalles: { numero: remito.numero, direccion: nuevaDir, localidad: locFinal, lat: coords.lat, lng: coords.lng, fuente: coords.fuente, precision: coords.precision },
            ip_origen: AuditService.extraerIp(req)
        }).catch(() => {});

        emitirEventoDeposito('remito:ubicacion_actualizada', {
            id: remitoId,
            numero: remito.numero,
            lat: coords.lat,
            lng: coords.lng,
            direccion_entrega: nuevaDir
        });

        res.json({
            ok: true,
            id: remitoId,
            lat: coords.lat,
            lng: coords.lng,
            precision: coords.precision,
            fuente: coords.fuente,
            displayName: coords.displayName,
            direccion_entrega: nuevaDir,
            cliente_localidad: locFinal
        });
    } catch (err) { next(err); }
});

/**
 * POST /api/remitos/geocodificar-pendientes
 * Geocodifica pedidos activos sin coordenadas usando motor Argentina v2 (Georef + Photon + Nominatim)
 */
router.post('/geocodificar-pendientes', async (req, res, next) => {
    try {
        const limite = Math.min(60, Math.max(1, Number(req.body?.limite) || 40));
        const forzarTodos = Boolean(req.body?.forzar_todos);

        const pendientes = await db.all(`
            SELECT r.id, r.numero, r.cliente_id, r.direccion_entrega,
                   r.lat AS remito_lat, r.lng AS remito_lng,
                   c.direccion as cliente_direccion, c.localidad as cliente_localidad,
                   c.lat as cliente_lat, c.lng as cliente_lng
            FROM remitos r
            JOIN clientes c ON c.id = r.cliente_id
            WHERE r.estado IN ('pendiente', 'en_preparacion', 'esperando_pago', 'en_camino')
              ${forzarTodos ? '' : 'AND r.lat IS NULL'}
            ORDER BY r.fecha DESC, r.id DESC
            LIMIT $1
        `, [limite]);

        let geocodificados = 0;
        let sinResultados = 0;
        const detalles = [];
        const cacheDir = new Map();

        for (let i = 0; i < pendientes.length; i++) {
            const p = pendientes[i];
            const dir = (p.direccion_entrega || p.cliente_direccion || '').trim();
            const loc = (p.cliente_localidad || extraerLocalidad(dir, '')).trim();
            const cacheKey = `${dir.toLowerCase()}|${loc.toLowerCase()}`;

            // Si el cliente ya tiene coordenadas válidas y no estamos forzando re-geocodificación, copiarlas al remito
            if (!forzarTodos && p.cliente_lat != null && p.cliente_lng != null && dir === (p.cliente_direccion || '').trim()) {
                await db.run('UPDATE remitos SET lat = $1, lng = $2 WHERE id = $3', [p.cliente_lat, p.cliente_lng, p.id]);
                geocodificados++;
                detalles.push({ id: p.id, numero: p.numero, ok: true, lat: p.cliente_lat, lng: p.cliente_lng, precision: 'cliente' });
                continue;
            }

            if (!dir && !loc) {
                sinResultados++;
                detalles.push({ id: p.id, numero: p.numero, ok: false, motivo: 'Sin dirección ni localidad' });
                continue;
            }

            let coords = null;
            if (cacheDir.has(cacheKey)) {
                coords = cacheDir.get(cacheKey);
            } else {
                if (i > 0) await sleep(350);
                coords = await geocodeAddress(dir, loc);
                cacheDir.set(cacheKey, coords);
            }

            if (coords) {
                await db.run('UPDATE remitos SET lat = $1, lng = $2 WHERE id = $3', [coords.lat, coords.lng, p.id]);
                await db.run(
                    'UPDATE clientes SET lat = COALESCE(lat, $1), lng = COALESCE(lng, $2) WHERE id = $3',
                    [coords.lat, coords.lng, p.cliente_id]
                );
                geocodificados++;
                detalles.push({ id: p.id, numero: p.numero, ok: true, lat: coords.lat, lng: coords.lng, precision: coords.precision, fuente: coords.fuente });
            } else {
                sinResultados++;
                detalles.push({ id: p.id, numero: p.numero, ok: false, motivo: 'No encontrado en mapas' });
            }
        }

        if (geocodificados > 0) {
            emitirEventoDeposito('remito:ubicacion_actualizada', { batch: true, geocodificados });
        }

        res.json({
            ok: true,
            procesados: pendientes.length,
            geocodificados,
            sin_resultados: sinResultados,
            detalles
        });
    } catch (err) { next(err); }
});

/**
 * Registra comprobante / foto de entrega (y recibido por) en datos_despacho del remito
 */
router.post('/:id/comprobante-entrega', async (req, res, next) => {
    try {
        const remitoId = Number(req.params.id);
        if (!remitoId) return res.status(400).json({ error: 'ID de remito inválido.' });

        const { recibido_por = '', notas_entrega = '', foto_entrega_base64 = null } = req.body || {};

        if (foto_entrega_base64 && String(foto_entrega_base64).length > 600000) {
            return res.status(400).json({ error: 'La imagen es demasiado pesada. Máximo ~450 KB.' });
        }

        const remito = await db.one('SELECT id, numero FROM remitos WHERE id = $1', [remitoId]);
        if (!remito) return res.status(404).json({ error: 'Remito no encontrado.' });

        const payloadEntrega = {
            entrega: {
                fecha_hora: new Date().toISOString(),
                recibido_por: String(recibido_por || '').trim(),
                notas_entrega: String(notas_entrega || '').trim(),
                foto_entrega: foto_entrega_base64 || null,
                repartidor: req.usuario?.nombre || ''
            }
        };

        const { row: actualizado } = await db.run(`
            UPDATE remitos
            SET datos_despacho = COALESCE(datos_despacho, '{}'::jsonb) || $1::jsonb
            WHERE id = $2
            RETURNING *
        `, [JSON.stringify(payloadEntrega), remito.id]);

        emitirEventoDeposito('remito:editado', {
            id: remito.id,
            numero: remito.numero
        });

        res.json({ ok: true, remito: actualizado });
    } catch (err) { next(err); }
});

/**
 * POST /api/remitos/asignar-lote-repartidor
 * Asigna o desasigna en lote un repartidor a múltiples remitos (ej. por localidad/zona en el mapa)
 */
router.post('/asignar-lote-repartidor', async (req, res, next) => {
    try {
        const { remito_ids } = req.body || {};
        if (!Array.isArray(remito_ids) || remito_ids.length === 0) {
            return res.status(400).json({ error: 'Debe proporcionar al menos un ID de remito.' });
        }

        const ids = remito_ids.map(Number).filter((n) => Number.isFinite(n) && n > 0);
        if (ids.length === 0) {
            return res.status(400).json({ error: 'IDs de remitos inválidos.' });
        }

        const rawDriverId = req.body.repartidor_asignado_id !== undefined
            ? req.body.repartidor_asignado_id
            : req.body.assignedDriverId;
        const driverId = (rawDriverId === null || rawDriverId === '' || rawDriverId === undefined)
            ? null
            : Number(rawDriverId);

        let driverUser = null;
        if (driverId !== null) {
            if (!Number.isFinite(driverId) || driverId <= 0) {
                return res.status(400).json({ error: 'ID de repartidor inválido.' });
            }
            driverUser = await db.one('SELECT id, nombre FROM usuarios WHERE id = $1 AND activo = true', [driverId]);
            if (!driverUser) {
                return res.status(404).json({ error: 'Usuario repartidor no encontrado o inactivo.' });
            }
        }

        const { rowCount } = await db.run(
            'UPDATE remitos SET repartidor_asignado_id = $1 WHERE id = ANY($2::int[])',
            [driverId, ids]
        );

        AuditService.registrar({
            usuario_id: req.usuario.id,
            accion: 'ASIGNO_REPARTIDOR_LOTE',
            entidad: 'remitos',
            detalles: {
                remito_ids: ids,
                repartidor_nuevo_id: driverId,
                repartidor_nombre: driverUser?.nombre || 'Sin asignar',
                actualizados: rowCount
            },
            ip_origen: AuditService.extraerIp(req)
        }).catch(() => {});

        emitirEventoDeposito('remito:repartidor_asignado', {
            batch: true,
            remito_ids: ids,
            repartidor_asignado_id: driverId,
            repartidor_nombre: driverUser?.nombre || null
        });

        if (driverId && rowCount > 0) {
            PushService.enviarAUsuario(driverId, {
                titulo: '🚚 Pedidos asignados a tu ruta',
                mensaje: `Se te asignaron ${rowCount} pedido(s) para entregar.`,
                url: '/mi-ruta',
                tag: 'ruta-lote'
            }).catch(() => {});
        }

        res.json({
            ok: true,
            actualizados: rowCount,
            repartidor_asignado_id: driverId,
            repartidor_nombre: driverUser?.nombre || null
        });
    } catch (err) { next(err); }
});

/**
 * POST /api/remitos/:id/tracking-token
 * Genera o devuelve el token público de seguimiento del pedido
 */
router.post('/:id/tracking-token', async (req, res, next) => {
    try {
        const remitoId = Number(req.params.id);
        if (!remitoId) return res.status(400).json({ error: 'ID de remito inválido.' });

        const remito = await db.one('SELECT id, numero, tracking_token FROM remitos WHERE id = $1', [remitoId]);
        if (!remito) return res.status(404).json({ error: 'Remito no encontrado.' });

        if (remito.tracking_token) {
            return res.json({ tracking_token: remito.tracking_token });
        }

        const nuevoToken = crypto.randomBytes(6).toString('hex');
        await db.run('UPDATE remitos SET tracking_token = $1 WHERE id = $2', [nuevoToken, remitoId]);

        res.json({ tracking_token: nuevoToken });
    } catch (err) { next(err); }
});

module.exports = router;
