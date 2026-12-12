const webpush = require('web-push');
const db = require('../db/pool');

const VAPID_SUBJECT = process.env.VAPID_SUBJECT || 'mailto:notificaciones@mixpoint.app';

let vapidCache = null;
let vapidInitPromise = null;

async function setConfigValue(clave, valor) {
    await db.run(`
        INSERT INTO configuracion_sistema (clave, valor, updated_at)
        VALUES ($1, $2, NOW())
        ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor, updated_at = NOW()
    `, [clave, String(valor || '')]);
}

/**
 * Servicio central de Web Push (VAPID) para enviar notificaciones nativas a celulares y PWA instaladas.
 */
class PushService {
    static async obtenerOCrearVapidKeys() {
        if (vapidCache) return vapidCache;
        if (vapidInitPromise) return vapidInitPromise;

        vapidInitPromise = (async () => {
            let publicKey = String(process.env.VAPID_PUBLIC_KEY || '').trim();
            let privateKey = String(process.env.VAPID_PRIVATE_KEY || '').trim();

            if (!publicKey || !privateKey) {
                const rows = await db.all(`
                    SELECT clave, valor
                    FROM configuracion_sistema
                    WHERE clave IN ('vapid_public_key', 'vapid_private_key')
                `);
                const map = {};
                rows.forEach((r) => { map[r.clave] = String(r.valor || '').trim(); });
                publicKey = map.vapid_public_key || '';
                privateKey = map.vapid_private_key || '';
            }

            if (!publicKey || !privateKey) {
                const keys = webpush.generateVAPIDKeys();
                publicKey = keys.publicKey;
                privateKey = keys.privateKey;
                await setConfigValue('vapid_public_key', publicKey);
                await setConfigValue('vapid_private_key', privateKey);
            }

            webpush.setVapidDetails(VAPID_SUBJECT, publicKey, privateKey);
            vapidCache = { publicKey, privateKey };
            return vapidCache;
        })().finally(() => {
            vapidInitPromise = null;
        });

        return vapidInitPromise;
    }

    static async obtenerPublicKey() {
        const { publicKey } = await this.obtenerOCrearVapidKeys();
        return publicKey;
    }

    static async guardarSuscripcion({ usuarioId, subscription, userAgent = '' }) {
        const endpoint = String(subscription?.endpoint || '').trim();
        const p256dh = String(subscription?.keys?.p256dh || '').trim();
        const auth = String(subscription?.keys?.auth || '').trim();

        if (!usuarioId || !endpoint || !p256dh || !auth) {
            throw new Error('Datos de suscripción push incompletos.');
        }

        const { row } = await db.run(`
            INSERT INTO push_subscriptions (usuario_id, endpoint, p256dh, auth, user_agent, activa, updated_at)
            VALUES ($1, $2, $3, $4, $5, TRUE, NOW())
            ON CONFLICT (endpoint) DO UPDATE SET
                usuario_id = EXCLUDED.usuario_id,
                p256dh = EXCLUDED.p256dh,
                auth = EXCLUDED.auth,
                user_agent = EXCLUDED.user_agent,
                activa = TRUE,
                updated_at = NOW()
            RETURNING id, usuario_id, endpoint, activa, updated_at
        `, [Number(usuarioId), endpoint, p256dh, auth, String(userAgent || '').slice(0, 300)]);

        return row;
    }

    static async eliminarSuscripcion({ usuarioId, endpoint = null }) {
        if (!usuarioId) return 0;
        if (endpoint) {
            const { rowCount } = await db.run(
                'DELETE FROM push_subscriptions WHERE usuario_id = $1 AND endpoint = $2',
                [Number(usuarioId), String(endpoint).trim()]
            );
            return rowCount;
        }
        const { rowCount } = await db.run(
            'DELETE FROM push_subscriptions WHERE usuario_id = $1',
            [Number(usuarioId)]
        );
        return rowCount;
    }

    static async contarSuscripcionesUsuario(usuarioId) {
        if (!usuarioId) return 0;
        const row = await db.one(
            'SELECT COUNT(*)::int AS total FROM push_subscriptions WHERE usuario_id = $1 AND activa = TRUE',
            [Number(usuarioId)]
        );
        return Number(row?.total || 0);
    }

    static async enviarASuscripciones(rows, payload = {}) {
        if (!Array.isArray(rows) || rows.length === 0) {
            return { enviadas: 0, fallidas: 0, eliminadas: 0 };
        }

        await this.obtenerOCrearVapidKeys();

        const dataJson = JSON.stringify({
            titulo: String(payload.titulo || 'Mix Point'),
            mensaje: String(payload.mensaje || ''),
            url: String(payload.url || '/'),
            tag: String(payload.tag || 'mixpoint'),
            icon: '/logo-mixpoint.png',
            badge: '/logo-mixpoint.png'
        });

        let enviadas = 0;
        let fallidas = 0;
        const endpointsVencidos = [];

        const resultados = await Promise.allSettled(
            rows.map((r) => webpush.sendNotification(
                {
                    endpoint: r.endpoint,
                    keys: { p256dh: r.p256dh, auth: r.auth }
                },
                dataJson,
                { TTL: 3600 }
            ))
        );

        resultados.forEach((res, idx) => {
            if (res.status === 'fulfilled') {
                enviadas += 1;
            } else {
                fallidas += 1;
                const status = res.reason?.statusCode;
                if (status === 404 || status === 410) {
                    endpointsVencidos.push(rows[idx].endpoint);
                }
            }
        });

        if (endpointsVencidos.length > 0) {
            await db.run(
                'DELETE FROM push_subscriptions WHERE endpoint = ANY($1::text[])',
                [endpointsVencidos]
            ).catch(() => {});
        }

        return { enviadas, fallidas, eliminadas: endpointsVencidos.length };
    }

    static async enviarAUsuario(usuarioId, payload) {
        if (!usuarioId) return { enviadas: 0, fallidas: 0, eliminadas: 0 };
        const rows = await db.all(`
            SELECT ps.endpoint, ps.p256dh, ps.auth
            FROM push_subscriptions ps
            JOIN usuarios u ON u.id = ps.usuario_id
            WHERE ps.usuario_id = $1 AND ps.activa = TRUE AND u.activo = TRUE
        `, [Number(usuarioId)]);
        return this.enviarASuscripciones(rows, payload);
    }

    static async enviarARoles(roles = [], payload) {
        if (!Array.isArray(roles) || roles.length === 0) {
            return { enviadas: 0, fallidas: 0, eliminadas: 0 };
        }
        const rows = await db.all(`
            SELECT ps.endpoint, ps.p256dh, ps.auth
            FROM push_subscriptions ps
            JOIN usuarios u ON u.id = ps.usuario_id
            WHERE ps.activa = TRUE AND u.activo = TRUE AND u.rol = ANY($1::text[])
        `, [roles]);
        return this.enviarASuscripciones(rows, payload);
    }

    static async enviarATodos(payload) {
        const rows = await db.all(`
            SELECT ps.endpoint, ps.p256dh, ps.auth
            FROM push_subscriptions ps
            JOIN usuarios u ON u.id = ps.usuario_id
            WHERE ps.activa = TRUE AND u.activo = TRUE
        `);
        return this.enviarASuscripciones(rows, payload);
    }
}

module.exports = PushService;
