const express = require('express');
const db = require('../db/pool');

const router = express.Router();

/**
 * GET /api/public/tracking/:token
 * Endpoint público de seguimiento de pedido para el cliente final (sin autenticación).
 */
router.get('/:token', async (req, res, next) => {
    try {
        const token = String(req.params.token || '').trim();
        if (!token || token.length < 6) {
            return res.status(400).json({ error: 'Token de seguimiento inválido.' });
        }

        const remito = await db.one(`
            SELECT r.id, r.numero, r.fecha, r.estado, r.bultos, r.peso_kg, r.total,
                   COALESCE(r.estado_pago, 'pendiente') as estado_pago,
                   r.direccion_entrega, r.transportista, r.tracking_token,
                   r.datos_despacho->'entrega'->>'fecha_hora' as entrega_fecha,
                   r.datos_despacho->'entrega'->>'recibido_por' as recibido_por,
                   c.razon_social as cliente_nombre,
                   c.localidad as localidad
            FROM remitos r
            JOIN clientes c ON c.id = r.cliente_id
            WHERE r.tracking_token = $1
        `, [token]);

        if (!remito) {
            return res.status(404).json({ error: 'No se encontró ningún pedido con este enlace de seguimiento.' });
        }

        const items = await db.all(`
            SELECT p.nombre as producto_nombre, p.unidad_medida, ri.cantidad
            FROM remito_items ri
            JOIN productos p ON p.id = ri.producto_id
            WHERE ri.remito_id = $1
            ORDER BY ri.id ASC
        `, [remito.id]);

        res.json({
            numero: remito.numero,
            fecha: remito.fecha,
            estado: remito.estado,
            bultos: remito.bultos || 1,
            peso_kg: Number(remito.peso_kg) || 0,
            total: Number(remito.total) || 0,
            estado_pago: remito.estado_pago,
            cliente_nombre: remito.cliente_nombre,
            localidad: remito.localidad || '',
            direccion_entrega: remito.direccion_entrega || '',
            transportista: remito.transportista || 'Distribución propia Mix Point',
            entrega_fecha: remito.entrega_fecha || null,
            recibido_por: remito.recibido_por || null,
            items: items.map((it) => ({
                producto_nombre: it.producto_nombre,
                cantidad: Number(it.cantidad) || 0,
                unidad_medida: it.unidad_medida || 'kg'
            })),
            alias_transferencia: 'mixpoint2026',
            whatsapp_oficial: '1167873243'
        });
    } catch (err) {
        next(err);
    }
});

module.exports = router;
