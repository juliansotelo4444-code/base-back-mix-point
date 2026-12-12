const express = require('express');
const db = require('../db/pool');
const { requireAuth } = require('../middleware/auth');
const AuditService = require('../services/auditService');
const { emitirEventoDeposito } = require('../socket');
const PushService = require('../services/pushService');
const { geocodeAddress, sleep } = require('../utils/geocoding');

const router = express.Router();
router.use(requireAuth);

const RUTAS_SEMILLA = [
    {
        nombre: 'Zona Oeste · Mañana',
        zona: 'Zona Oeste',
        localidades: ['Ituzaingó', 'Morón', 'Castelar', 'Haedo', 'Hurlingham', 'Moreno', 'Merlo', 'San Justo', 'Ramos Mejía'],
        dia_semana: 'lunes_a_viernes',
        franja_horaria: 'manana',
        notas: 'Salida temprana desde Depósito Mix Point (Ituzaingó) cubriendo corredores del Oeste.'
    },
    {
        nombre: 'CABA · Mediodía',
        zona: 'CABA',
        localidades: ['CABA', 'Palermo', 'Caballito', 'Boedo', 'Flores', 'Almagro', 'Belgrano', 'Villa Urquiza', 'Villa Devoto'],
        dia_semana: 'lunes_a_viernes',
        franja_horaria: 'mediodia',
        notas: 'Recorrido por Acceso Oeste hacia Capital Federal.'
    },
    {
        nombre: 'Zona Sur · Tarde',
        zona: 'Zona Sur',
        localidades: ['Avellaneda', 'Lanús', 'Lomas de Zamora', 'Banfield', 'Quilmes', 'Ezpeleta', 'Monte Grande'],
        dia_semana: 'lunes_a_viernes',
        franja_horaria: 'tarde',
        notas: 'Cobertura de corredor Sur por Autopista / Camino Negro / Gral. Paz.'
    }
];

function sanitizeJsonArray(val) {
    if (Array.isArray(val)) return val;
    if (typeof val === 'string' && val.trim()) {
        try {
            const parsed = JSON.parse(val);
            return Array.isArray(parsed) ? parsed : [];
        } catch {
            return val.split(',').map((s) => s.trim()).filter(Boolean);
        }
    }
    return [];
}

async function geocodificarParadasFijas(paradasRaw = []) {
    const lista = sanitizeJsonArray(paradasRaw);
    const resultado = [];
    let reqCount = 0;

    for (let i = 0; i < lista.length; i++) {
        const p = lista[i] || {};
        const direccion = String(p.direccion || '').trim();
        const localidad = String(p.localidad || '').trim();
        let lat = (p.lat !== undefined && p.lat !== null && p.lat !== '' && Number.isFinite(Number(p.lat))) ? Number(p.lat) : null;
        let lng = (p.lng !== undefined && p.lng !== null && p.lng !== '' && Number.isFinite(Number(p.lng))) ? Number(p.lng) : null;

        if ((lat === null || lng === null) && (direccion || localidad)) {
            if (reqCount > 0) await sleep(250);
            reqCount++;
            try {
                const coords = await geocodeAddress(direccion, localidad);
                if (coords) {
                    lat = Number(coords.lat);
                    lng = Number(coords.lng);
                }
            } catch {
                // Continuar sin bloquear el guardado
            }
        }

        resultado.push({
            cliente_id: p.cliente_id ? Number(p.cliente_id) : null,
            nombre: String(p.nombre || '').trim(),
            direccion,
            localidad,
            horario: String(p.horario || '').trim(),
            notas: String(p.notas || '').trim(),
            lat,
            lng,
            orden: Number.isFinite(Number(p.orden)) ? Number(p.orden) : i + 1
        });
    }

    return resultado;
}

async function obtenerRutaCompleta(id) {
    return db.one(`
        SELECT rp.*, u.nombre AS repartidor_default_nombre
        FROM rutas_predeterminadas rp
        LEFT JOIN usuarios u ON u.id = rp.repartidor_default_id
        WHERE rp.id = $1
    `, [id]);
}

/**
 * GET /api/rutas-predeterminadas
 * Devuelve las rutas predeterminadas activas (si está vacía, crea 3 plantillas base editables)
 */
router.get('/', async (req, res, next) => {
    try {
        const countRow = await db.one('SELECT COUNT(*)::int AS total FROM rutas_predeterminadas');
        if (!countRow || countRow.total === 0) {
            for (const r of RUTAS_SEMILLA) {
                await db.run(`
                    INSERT INTO rutas_predeterminadas (nombre, zona, localidades, dia_semana, franja_horaria, notas)
                    VALUES ($1, $2, $3::jsonb, $4, $5, $6)
                `, [r.nombre, r.zona, JSON.stringify(r.localidades), r.dia_semana, r.franja_horaria, r.notas]);
            }
        }

        const rutas = await db.all(`
            SELECT rp.*, u.nombre AS repartidor_default_nombre
            FROM rutas_predeterminadas rp
            LEFT JOIN usuarios u ON u.id = rp.repartidor_default_id
            WHERE rp.activa = TRUE
            ORDER BY rp.id ASC
        `);

        res.json(rutas);
    } catch (err) {
        next(err);
    }
});

/**
 * POST /api/rutas-predeterminadas
 * Crea una nueva ruta predeterminada con localidades, franja, repartidor y paradas fijas geocodificadas
 */
router.post('/', async (req, res, next) => {
    try {
        const {
            nombre,
            zona,
            localidades,
            dia_semana = 'todos',
            franja_horaria = 'todo_el_dia',
            repartidor_default_id,
            origen_direccion,
            origen_lat,
            origen_lng,
            paradas_fijas,
            link_google_maps,
            notas
        } = req.body || {};

        const nombreTrim = String(nombre || '').trim();
        if (!nombreTrim) {
            return res.status(400).json({ error: 'El nombre de la ruta predeterminada es obligatorio.' });
        }

        const locsJson = JSON.stringify(sanitizeJsonArray(localidades));
        const paradasGeo = await geocodificarParadasFijas(paradas_fijas);
        const repId = (repartidor_default_id !== undefined && repartidor_default_id !== null && repartidor_default_id !== '')
            ? Number(repartidor_default_id)
            : null;
        const origLat = Number.isFinite(Number(origen_lat)) ? Number(origen_lat) : -34.6584;
        const origLng = Number.isFinite(Number(origen_lng)) ? Number(origen_lng) : -58.6672;

        const { row } = await db.run(`
            INSERT INTO rutas_predeterminadas (
                nombre, zona, localidades, dia_semana, franja_horaria, repartidor_default_id,
                origen_direccion, origen_lat, origen_lng, paradas_fijas, link_google_maps, notas
            ) VALUES ($1, $2, $3::jsonb, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12)
            RETURNING id
        `, [
            nombreTrim,
            zona ? String(zona).trim() : null,
            locsJson,
            String(dia_semana || 'todos').trim() || 'todos',
            String(franja_horaria || 'todo_el_dia').trim() || 'todo_el_dia',
            Number.isFinite(repId) && repId > 0 ? repId : null,
            String(origen_direccion || 'Ituzaingó, Buenos Aires, Argentina').trim(),
            origLat,
            origLng,
            JSON.stringify(paradasGeo),
            link_google_maps ? String(link_google_maps).trim() : null,
            notas ? String(notas).trim() : null
        ]);

        const creada = await obtenerRutaCompleta(row.id);

        AuditService.registrar({
            usuario_id: req.usuario.id,
            accion: 'CREO_RUTA_PREDETERMINADA',
            entidad: 'rutas_predeterminadas',
            entidad_id: row.id,
            detalles: { nombre: nombreTrim, zona: creada.zona, paradas_count: paradasGeo.length },
            ip_origen: AuditService.extraerIp(req)
        }).catch(() => {});

        res.status(201).json(creada);
    } catch (err) {
        next(err);
    }
});

/**
 * PUT /api/rutas-predeterminadas/:id
 * Actualiza una ruta predeterminada existente y geocodifica paradas nuevas sin coords
 */
router.put('/:id', async (req, res, next) => {
    try {
        const rutaId = Number(req.params.id);
        if (!rutaId) return res.status(400).json({ error: 'ID de ruta inválido.' });

        const existente = await db.one('SELECT * FROM rutas_predeterminadas WHERE id = $1', [rutaId]);
        if (!existente) return res.status(404).json({ error: 'Ruta predeterminada no encontrada.' });

        const body = req.body || {};
        const nombreFinal = body.nombre !== undefined ? String(body.nombre || '').trim() : existente.nombre;
        if (!nombreFinal) {
            return res.status(400).json({ error: 'El nombre de la ruta no puede estar vacío.' });
        }

        const zonaFinal = body.zona !== undefined ? (String(body.zona || '').trim() || null) : existente.zona;
        const locsFinal = body.localidades !== undefined
            ? sanitizeJsonArray(body.localidades)
            : sanitizeJsonArray(existente.localidades);
        const diaFinal = body.dia_semana !== undefined ? (String(body.dia_semana || 'todos').trim() || 'todos') : existente.dia_semana;
        const franjaFinal = body.franja_horaria !== undefined ? (String(body.franja_horaria || 'todo_el_dia').trim() || 'todo_el_dia') : existente.franja_horaria;
        const repId = body.repartidor_default_id !== undefined
            ? (body.repartidor_default_id === '' || body.repartidor_default_id === null ? null : Number(body.repartidor_default_id))
            : existente.repartidor_default_id;
        const origDir = body.origen_direccion !== undefined ? String(body.origen_direccion || '').trim() : existente.origen_direccion;
        const origLat = body.origen_lat !== undefined && Number.isFinite(Number(body.origen_lat)) ? Number(body.origen_lat) : existente.origen_lat;
        const origLng = body.origen_lng !== undefined && Number.isFinite(Number(body.origen_lng)) ? Number(body.origen_lng) : existente.origen_lng;
        const paradasFinal = body.paradas_fijas !== undefined
            ? await geocodificarParadasFijas(body.paradas_fijas)
            : sanitizeJsonArray(existente.paradas_fijas);
        const linkMapsFinal = body.link_google_maps !== undefined ? (String(body.link_google_maps || '').trim() || null) : existente.link_google_maps;
        const notasFinal = body.notas !== undefined ? (String(body.notas || '').trim() || null) : existente.notas;
        const activaFinal = body.activa !== undefined ? Boolean(body.activa) : existente.activa;

        await db.run(`
            UPDATE rutas_predeterminadas SET
                nombre = $1,
                zona = $2,
                localidades = $3::jsonb,
                dia_semana = $4,
                franja_horaria = $5,
                repartidor_default_id = $6,
                origen_direccion = $7,
                origen_lat = $8,
                origen_lng = $9,
                paradas_fijas = $10::jsonb,
                link_google_maps = $11,
                notas = $12,
                activa = $13,
                updated_at = NOW()
            WHERE id = $14
        `, [
            nombreFinal, zonaFinal, JSON.stringify(locsFinal), diaFinal, franjaFinal,
            Number.isFinite(repId) && repId > 0 ? repId : null,
            origDir || 'Ituzaingó, Buenos Aires, Argentina', origLat, origLng,
            JSON.stringify(paradasFinal), linkMapsFinal, notasFinal, activaFinal, rutaId
        ]);

        const actualizada = await obtenerRutaCompleta(rutaId);

        AuditService.registrar({
            usuario_id: req.usuario.id,
            accion: 'EDITO_RUTA_PREDETERMINADA',
            entidad: 'rutas_predeterminadas',
            entidad_id: rutaId,
            detalles: { nombre: nombreFinal, zona: zonaFinal, paradas_count: paradasFinal.length },
            ip_origen: AuditService.extraerIp(req)
        }).catch(() => {});

        res.json(actualizada);
    } catch (err) {
        next(err);
    }
});

/**
 * DELETE /api/rutas-predeterminadas/:id
 */
router.delete('/:id', async (req, res, next) => {
    try {
        const rutaId = Number(req.params.id);
        if (!rutaId) return res.status(400).json({ error: 'ID de ruta inválido.' });

        const existente = await db.one('SELECT id, nombre FROM rutas_predeterminadas WHERE id = $1', [rutaId]);
        if (!existente) return res.status(404).json({ error: 'Ruta predeterminada no encontrada.' });

        await db.run('DELETE FROM rutas_predeterminadas WHERE id = $1', [rutaId]);

        AuditService.registrar({
            usuario_id: req.usuario.id,
            accion: 'ELIMINO_RUTA_PREDETERMINADA',
            entidad: 'rutas_predeterminadas',
            entidad_id: rutaId,
            detalles: { nombre: existente.nombre },
            ip_origen: AuditService.extraerIp(req)
        }).catch(() => {});

        res.json({ ok: true, id: rutaId });
    } catch (err) {
        next(err);
    }
});

/**
 * POST /api/rutas-predeterminadas/:id/aplicar-pedidos
 * Vincula un lote de pedidos a la ruta predeterminada (zona, franja, fecha opcional y repartidor default)
 */
router.post('/:id/aplicar-pedidos', async (req, res, next) => {
    try {
        const rutaId = Number(req.params.id);
        if (!rutaId) return res.status(400).json({ error: 'ID de ruta inválido.' });

        const ruta = await db.one('SELECT * FROM rutas_predeterminadas WHERE id = $1', [rutaId]);
        if (!ruta) return res.status(404).json({ error: 'Ruta predeterminada no encontrada.' });

        const {
            remito_ids,
            fecha_entrega_programada,
            sobrescribir_repartidor = false
        } = req.body || {};

        if (!Array.isArray(remito_ids) || remito_ids.length === 0) {
            return res.status(400).json({ error: 'Debe proporcionar al menos un ID de remito.' });
        }
        const ids = remito_ids.map(Number).filter((n) => Number.isFinite(n) && n > 0);
        if (ids.length === 0) {
            return res.status(400).json({ error: 'IDs de remitos inválidos.' });
        }

        const fechaTrim = fecha_entrega_programada && String(fecha_entrega_programada).trim()
            ? String(fecha_entrega_programada).trim().slice(0, 10)
            : null;
        const franjaAplicar = (ruta.franja_horaria && ruta.franja_horaria !== 'todo_el_dia') ? ruta.franja_horaria : null;
        const zonaAplicar = ruta.zona ? String(ruta.zona).trim() : null;
        const repDefault = ruta.repartidor_default_id ? Number(ruta.repartidor_default_id) : null;

        const { rowCount } = await db.run(`
            UPDATE remitos SET
                ruta_predeterminada_id = $1,
                zona_entrega = COALESCE($2, zona_entrega),
                franja_horaria = COALESCE($3, franja_horaria),
                fecha_entrega_programada = COALESCE($4::date, fecha_entrega_programada),
                repartidor_asignado_id = CASE
                    WHEN $5::int IS NOT NULL AND ($6::boolean OR repartidor_asignado_id IS NULL) THEN $5::int
                    ELSE repartidor_asignado_id
                END
            WHERE id = ANY($7::int[])
        `, [rutaId, zonaAplicar, franjaAplicar, fechaTrim, repDefault, Boolean(sobrescribir_repartidor), ids]);

        AuditService.registrar({
            usuario_id: req.usuario.id,
            accion: 'APLICO_RUTA_PREDETERMINADA',
            entidad: 'rutas_predeterminadas',
            entidad_id: rutaId,
            detalles: {
                ruta_nombre: ruta.nombre,
                remito_ids: ids,
                actualizados: rowCount,
                fecha_entrega_programada: fechaTrim
            },
            ip_origen: AuditService.extraerIp(req)
        }).catch(() => {});

        emitirEventoDeposito('remito:programacion_actualizada', {
            batch: true,
            ruta_predeterminada_id: rutaId,
            remito_ids: ids
        });

        if (repDefault && rowCount > 0) {
            PushService.enviarAUsuario(repDefault, {
                titulo: `🧭 Ruta "${ruta.nombre}" asignada`,
                mensaje: `Se programaron ${rowCount} pedido(s) en tu hoja de reparto.`,
                url: '/mi-ruta',
                tag: `ruta-${rutaId}`
            }).catch(() => {});
        }

        res.json({
            ok: true,
            ruta_id: rutaId,
            ruta_nombre: ruta.nombre,
            actualizados: rowCount
        });
    } catch (err) {
        next(err);
    }
});

module.exports = router;
