const express = require('express');
const db = require('../db/pool');
const { requireAuth } = require('../middleware/auth');
const { geocodeAddress } = require('../utils/geocoding');

const router = express.Router();
router.use(requireAuth);

router.get('/', async (req, res, next) => {
    try {
        const { q, activo } = req.query;
        let sql = `
            SELECT c.id, c.razon_social, c.cuit, c.condicion_iva, c.direccion, c.localidad,
                   c.telefono, c.email, c.lista_precio, c.saldo_cuenta, c.limite_credito,
                   c.plazo_dias, c.segmento, c.observaciones, c.activo, c.lat, c.lng,
                   COALESCE(
                       (SELECT MAX(mc.fecha) FROM movimientos_cuenta mc WHERE mc.entidad_tipo = 'cliente' AND mc.entidad_id = c.id AND mc.tipo = 'cargo'),
                       (SELECT MAX(r.fecha::timestamp) FROM remitos r WHERE r.cliente_id = c.id AND r.estado NOT IN ('anulado', 'cancelado'))
                   ) as ultima_actividad_deuda
            FROM clientes c
            WHERE 1=1
        `;
        const params = [];

        if (q) {
            params.push(`%${q}%`, `%${q}%`, `%${q}%`);
            sql += ` AND (c.razon_social ILIKE $${params.length - 2} OR c.cuit ILIKE $${params.length - 1} OR c.email ILIKE $${params.length})`;
        }
        if (activo !== undefined) {
            params.push(activo === '1');
            sql += ` AND c.activo = $${params.length}`;
        }
        sql += ' ORDER BY c.razon_social ASC';

        res.json(await db.all(sql, params));
    } catch (err) { next(err); }
});

router.get('/:id', async (req, res, next) => {
    try {
        const cliente = await db.one('SELECT * FROM clientes WHERE id = $1', [req.params.id]);
        if (!cliente) return res.status(404).json({ error: 'Cliente no encontrado.' });
        res.json(cliente);
    } catch (err) { next(err); }
});

router.post('/rapido', async (req, res, next) => {
    try {
        const { razon_social, telefono, direccion, localidad, lista_precio = 'general', segmento = 'Comercio', lat, lng } = req.body;
        if (!razon_social || !razon_social.trim()) {
            return res.status(400).json({ error: 'La razón social o nombre es obligatorio.' });
        }

        let finalLat = Number.isFinite(Number(lat)) && lat !== null && lat !== '' ? Number(lat) : null;
        let finalLng = Number.isFinite(Number(lng)) && lng !== null && lng !== '' ? Number(lng) : null;

        if ((finalLat === null || finalLng === null) && (direccion || localidad)) {
            const coords = await geocodeAddress(direccion || '', localidad || '');
            if (coords) {
                finalLat = coords.lat;
                finalLng = coords.lng;
            }
        }

        const { row } = await db.run(`
            INSERT INTO clientes (razon_social, telefono, direccion, localidad, lista_precio, segmento, condicion_iva, saldo_cuenta, lat, lng)
            VALUES ($1, $2, $3, $4, $5, $6, 'Consumidor Final', 0, $7, $8) RETURNING id
        `, [razon_social.trim(), telefono || null, direccion || null, localidad || null, lista_precio, segmento, finalLat, finalLng]);

        res.status(201).json(await db.one('SELECT * FROM clientes WHERE id = $1', [row.id]));
    } catch (err) { next(err); }
});

router.post('/', async (req, res, next) => {
    try {
        const { razon_social, cuit, condicion_iva, direccion, localidad, telefono, email, lista_precio, segmento, limite_credito, plazo_dias, observaciones, lat, lng } = req.body;
        if (!razon_social) return res.status(400).json({ error: 'razon_social es requerido.' });

        let finalLat = Number.isFinite(Number(lat)) && lat !== null && lat !== '' ? Number(lat) : null;
        let finalLng = Number.isFinite(Number(lng)) && lng !== null && lng !== '' ? Number(lng) : null;

        if ((finalLat === null || finalLng === null) && (direccion || localidad)) {
            const coords = await geocodeAddress(direccion || '', localidad || '');
            if (coords) {
                finalLat = coords.lat;
                finalLng = coords.lng;
            }
        }

        const { row } = await db.run(`
            INSERT INTO clientes (razon_social, cuit, condicion_iva, direccion, localidad, telefono, email, lista_precio, segmento, limite_credito, plazo_dias, observaciones, lat, lng)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING id
        `, [
            razon_social, cuit || null, condicion_iva || 'Consumidor Final', direccion || null, localidad || null,
            telefono || null, email || null, lista_precio || 'general', segmento || 'Comercio', Number(limite_credito) || 0, Number(plazo_dias) || 0, observaciones || null,
            finalLat, finalLng
        ]);

        res.status(201).json(await db.one('SELECT * FROM clientes WHERE id = $1', [row.id]));
    } catch (err) { next(err); }
});

router.put('/:id', async (req, res, next) => {
    try {
        const existente = await db.one('SELECT * FROM clientes WHERE id = $1', [req.params.id]);
        if (!existente) return res.status(404).json({ error: 'Cliente no encontrado.' });

        const c = { ...existente, ...req.body };

        const direccionCambio = (req.body.direccion !== undefined && req.body.direccion !== existente.direccion)
            || (req.body.localidad !== undefined && req.body.localidad !== existente.localidad);
        const coordsExplicitas = req.body.lat !== undefined && req.body.lng !== undefined && req.body.lat !== '' && req.body.lng !== '';

        let finalLat = coordsExplicitas ? (req.body.lat === null ? null : Number(req.body.lat)) : existente.lat;
        let finalLng = coordsExplicitas ? (req.body.lng === null ? null : Number(req.body.lng)) : existente.lng;

        if (!coordsExplicitas && (direccionCambio || finalLat === null || finalLng === null) && (c.direccion || c.localidad)) {
            const coords = await geocodeAddress(c.direccion || '', c.localidad || '');
            if (coords) {
                finalLat = coords.lat;
                finalLng = coords.lng;
            }
        }

        await db.run(`
            UPDATE clientes SET
                razon_social=$1, cuit=$2, condicion_iva=$3, direccion=$4, localidad=$5,
                telefono=$6, email=$7, lista_precio=$8, segmento=$9, limite_credito=$10, plazo_dias=$11,
                observaciones=$12, activo=$13, lat=$14, lng=$15
            WHERE id = $16
        `, [
            c.razon_social, c.cuit, c.condicion_iva, c.direccion, c.localidad,
            c.telefono, c.email, c.lista_precio, c.segmento || 'Comercio', Number(c.limite_credito) || 0, Number(c.plazo_dias) || 0,
            c.observaciones, c.activo, finalLat, finalLng, req.params.id
        ]);

        res.json(await db.one('SELECT * FROM clientes WHERE id = $1', [req.params.id]));
    } catch (err) { next(err); }
});

router.delete('/:id', async (req, res, next) => {
    try {
        const existente = await db.one('SELECT * FROM clientes WHERE id = $1', [req.params.id]);
        if (!existente) return res.status(404).json({ error: 'Cliente no encontrado.' });
        await db.run('UPDATE clientes SET activo = false WHERE id = $1', [req.params.id]);
        res.json({ ok: true });
    } catch (err) { next(err); }
});

router.get('/:id/cuenta-corriente', async (req, res, next) => {
    try {
        const movimientos = await db.all(`
            SELECT * FROM movimientos_cuenta WHERE entidad_tipo = 'cliente' AND entidad_id = $1 ORDER BY fecha DESC
        `, [req.params.id]);
        res.json(movimientos);
    } catch (err) { next(err); }
});

module.exports = router;
