const express = require('express');
const { requireAuth } = require('../middleware/auth');
const db = require('../db/pool');
const AlertasService = require('../services/alertasService');
const PushService = require('../services/pushService');

const router = express.Router();
router.use(requireAuth);

/**
 * Clave pública VAPID + estado de suscripciones del usuario actual
 */
router.get('/push/public-key', async (req, res, next) => {
    try {
        const [publicKey, suscripciones_activas] = await Promise.all([
            PushService.obtenerPublicKey(),
            PushService.contarSuscripcionesUsuario(req.usuario.id)
        ]);
        res.json({ ok: true, publicKey, suscripciones_activas });
    } catch (err) {
        next(err);
    }
});

/**
 * Registrar suscripción Web Push del celular / dispositivo
 */
router.post('/push/suscribir', async (req, res, next) => {
    try {
        const { subscription } = req.body || {};
        const sub = await PushService.guardarSuscripcion({
            usuarioId: req.usuario.id,
            subscription,
            userAgent: req.get('user-agent') || ''
        });
        res.status(201).json({ ok: true, suscripcion: sub });
    } catch (err) {
        if (err.message.includes('incompletos')) {
            return res.status(400).json({ error: err.message });
        }
        next(err);
    }
});

/**
 * Eliminar suscripción Web Push del dispositivo actual
 */
router.post('/push/desuscribir', async (req, res, next) => {
    try {
        const { endpoint } = req.body || {};
        const eliminadas = await PushService.eliminarSuscripcion({
            usuarioId: req.usuario.id,
            endpoint: endpoint || null
        });
        res.json({ ok: true, eliminadas });
    } catch (err) {
        next(err);
    }
});

/**
 * Enviar notificación push de prueba al usuario autenticado
 */
router.post('/push/probar', async (req, res, next) => {
    try {
        const resultado = await PushService.enviarAUsuario(req.usuario.id, {
            titulo: '🔔 ¡Notificaciones activadas en Mix Point!',
            mensaje: 'Ya vas a recibir alertas en este celular en tiempo real.',
            url: '/mi-ruta',
            tag: 'mixpoint-test'
        });
        res.json({ ok: true, ...resultado });
    } catch (err) {
        next(err);
    }
});

/**
 * Obtener notificaciones recientes y contador de no leídas
 */
router.get('/', async (req, res, next) => {
    try {
        const soloNoLeidas = req.query.solo_no_leidas === 'true';
        const limite = Math.min(parseInt(req.query.limite) || 30, 100);

        let queryStr = `
            SELECT * FROM notificaciones
            ${soloNoLeidas ? 'WHERE leida = false' : ''}
            ORDER BY created_at DESC
            LIMIT $1
        `;
        const notificaciones = await db.all(queryStr, [limite]);

        const noLeidasRow = await db.one(`
            SELECT COUNT(*)::int as count 
            FROM notificaciones 
            WHERE leida = false
        `);

        res.json({
            no_leidas: noLeidasRow ? noLeidasRow.count : 0,
            notificaciones
        });
    } catch (err) {
        next(err);
    }
});

/**
 * Marcar una notificación como leída
 */
router.put('/:id/leer', async (req, res, next) => {
    try {
        const { id } = req.params;
        await db.run('UPDATE notificaciones SET leida = true WHERE id = $1', [id]);
        res.json({ ok: true });
    } catch (err) {
        next(err);
    }
});

/**
 * Marcar todas las notificaciones como leídas
 */
router.post('/marcar-todas', async (req, res, next) => {
    try {
        await db.run('UPDATE notificaciones SET leida = true WHERE leida = false');
        res.json({ ok: true });
    } catch (err) {
        next(err);
    }
});

/**
 * Eliminar una notificación
 */
router.delete('/:id', async (req, res, next) => {
    try {
        const { id } = req.params;
        await db.run('DELETE FROM notificaciones WHERE id = $1', [id]);
        res.json({ ok: true });
    } catch (err) {
        next(err);
    }
});

/**
 * Forzar escaneo de stock en todos los productos activos
 */
router.post('/verificar-stock', async (req, res, next) => {
    try {
        const prods = await db.all('SELECT id FROM productos WHERE activo = true');
        for (const p of prods) {
            await AlertasService.verificarStockProducto(p.id);
        }
        res.json({ ok: true, verificados: prods.length });
    } catch (err) {
        next(err);
    }
});

module.exports = router;
