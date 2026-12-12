const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('../db/pool');
const { requireAuth, SECRET } = require('../middleware/auth');
const AuditService = require('../services/auditService');

const router = express.Router();

// Rate-limiter en memoria anti fuerza bruta para /login
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS_IP_EMAIL = 5;
const MAX_ATTEMPTS_IP = 15;
const loginAttempts = new Map();

function extraerIp(req) {
    const fwd = req.headers['x-forwarded-for'];
    if (typeof fwd === 'string' && fwd.trim()) {
        return fwd.split(',')[0].trim();
    }
    return String(req.ip || req.socket?.remoteAddress || 'unknown').trim();
}

function getActiveBucket(key, now) {
    const entry = loginAttempts.get(key);
    if (!entry || now >= entry.resetAt) {
        return { count: 0, resetAt: now + LOGIN_WINDOW_MS };
    }
    return entry;
}

function verificarLimiteLogin(ip, emailNorm) {
    const now = Date.now();
    const keyIpEmail = `ie:${ip}:${emailNorm}`;
    const keyIp = `ip:${ip}`;
    const bucketEmail = getActiveBucket(keyIpEmail, now);
    const bucketIp = getActiveBucket(keyIp, now);

    if (bucketEmail.count >= MAX_ATTEMPTS_IP_EMAIL) {
        const mins = Math.max(1, Math.ceil((bucketEmail.resetAt - now) / 60000));
        return { bloqueado: true, minutos: mins };
    }
    if (bucketIp.count >= MAX_ATTEMPTS_IP) {
        const mins = Math.max(1, Math.ceil((bucketIp.resetAt - now) / 60000));
        return { bloqueado: true, minutos: mins };
    }
    return { bloqueado: false };
}

function registrarIntentoFallido(ip, emailNorm) {
    const now = Date.now();
    for (const key of [`ie:${ip}:${emailNorm}`, `ip:${ip}`]) {
        const bucket = getActiveBucket(key, now);
        bucket.count += 1;
        loginAttempts.set(key, bucket);
    }
}

function limpiarIntentosLogin(ip, emailNorm) {
    loginAttempts.delete(`ie:${ip}:${emailNorm}`);
}

const purgeTimer = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of loginAttempts.entries()) {
        if (now >= v.resetAt) loginAttempts.delete(k);
    }
}, LOGIN_WINDOW_MS);
if (typeof purgeTimer.unref === 'function') purgeTimer.unref();

router.post('/login', async (req, res, next) => {
    try {
        const { email, password } = req.body;
        if (!email || !password) {
            return res.status(400).json({ error: 'Email y contraseña son requeridos.' });
        }

        const ip = extraerIp(req);
        const emailNorm = String(email).trim().toLowerCase();
        const estadoLimite = verificarLimiteLogin(ip, emailNorm);
        if (estadoLimite.bloqueado) {
            return res.status(429).json({
                error: `Demasiados intentos fallidos. Esperá ${estadoLimite.minutos} minuto(s) antes de volver a intentar.`
            });
        }

        const usuario = await db.one('SELECT * FROM usuarios WHERE LOWER(email) = LOWER($1) AND activo = true', [emailNorm]);
        if (!usuario) {
            registrarIntentoFallido(ip, emailNorm);
            return res.status(401).json({ error: 'Credenciales inválidas.' });
        }

        const passwordOk = bcrypt.compareSync(password, usuario.password_hash);
        if (!passwordOk) {
            registrarIntentoFallido(ip, emailNorm);
            return res.status(401).json({ error: 'Credenciales inválidas.' });
        }

        limpiarIntentosLogin(ip, emailNorm);

        const token = jwt.sign(
            { id: usuario.id, nombre: usuario.nombre, email: usuario.email, rol: usuario.rol },
            SECRET,
            { expiresIn: '4h' }
        );

        res.json({
            token,
            usuario: {
                id: usuario.id,
                nombre: usuario.nombre,
                email: usuario.email,
                rol: usuario.rol,
                permisos: usuario.permisos || [],
                preferencias: usuario.preferencias || {}
            },
            expires_in: 14400
        });
    } catch (err) { next(err); }
});

router.get('/me', requireAuth, async (req, res, next) => {
    try {
        const usuario = await db.one('SELECT id, nombre, email, rol, permisos, preferencias FROM usuarios WHERE id = $1', [req.usuario.id]);
        if (!usuario) return res.status(404).json({ error: 'Usuario no encontrado' });
        res.json({
            usuario: {
                ...usuario,
                permisos: usuario.permisos || [],
                preferencias: usuario.preferencias || {}
            }
        });
    } catch (err) {
        next(err);
    }
});

router.put('/cambiar-password', requireAuth, async (req, res, next) => {
    try {
        const { password_actual, password_nueva } = req.body || {};
        if (!password_actual || !password_nueva) {
            return res.status(400).json({ error: 'Ingresá tu contraseña actual y la nueva contraseña.' });
        }
        if (String(password_nueva).length < 6) {
            return res.status(400).json({ error: 'La nueva contraseña debe tener al menos 6 caracteres.' });
        }
        if (password_nueva === password_actual) {
            return res.status(400).json({ error: 'La nueva contraseña debe ser distinta a la actual.' });
        }

        const usuario = await db.one('SELECT id, password_hash FROM usuarios WHERE id = $1 AND activo = true', [req.usuario.id]);
        if (!usuario) {
            return res.status(404).json({ error: 'Usuario no encontrado.' });
        }

        const coincide = bcrypt.compareSync(password_actual, usuario.password_hash);
        if (!coincide) {
            return res.status(401).json({ error: 'La contraseña actual es incorrecta.' });
        }

        const nuevoHash = bcrypt.hashSync(password_nueva, 10);
        await db.run('UPDATE usuarios SET password_hash = $1 WHERE id = $2', [nuevoHash, req.usuario.id]);

        AuditService.registrar({
            usuario_id: req.usuario.id,
            accion: 'CAMBIO_PASSWORD',
            entidad: 'usuarios',
            entidad_id: req.usuario.id,
            ip_origen: AuditService.extraerIp(req)
        }).catch(() => {});

        res.json({ ok: true, mensaje: 'Contraseña actualizada correctamente.' });
    } catch (err) {
        next(err);
    }
});

module.exports = router;
