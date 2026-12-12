const express = require('express');
const db = require('../db/pool');
const { requireAuth, requireRole } = require('../middleware/auth');
const JarvisService = require('../services/jarvisService');
const MixPointMCPServer = require('../services/mcpServer');

const router = express.Router();
router.use(requireAuth);

const mcpServerInstance = new MixPointMCPServer();

const SUGERENCIAS_POR_RUTA = {
    '/mi-ruta': [
        '¿Cómo vienen los repartos hoy?',
        '¿Qué pedidos están sin repartidor?',
        '¿Cómo está el clima para el reparto?',
        'Dame un resumen del día'
    ],
    '/productos': [
        '¿Qué productos tengo que comprar urgente?',
        '¿Qué productos están agotados o en mínimo?',
        'Dólar blue hoy y costo de insumos',
        '¿Cuánto stock hay de almendras?'
    ],
    '/clientes': [
        '¿Quiénes son los mayores deudores?',
        'Resumen financiero y cobranzas del mes',
        '¿Cómo viene el día?',
        'Llevame a Reportes'
    ],
    '/pedidos-web': [
        '¿Cuántos pedidos web pendientes hay?',
        '¿Cómo vienen los carritos abandonados?',
        '¿Cómo vienen los repartos hoy?',
        'Llevame a Retención'
    ],
    '/retencion': [
        '¿Cuántos carritos abandonados tenemos?',
        '¿Qué cupones hay activos?',
        '¿Cuántos pedidos web pendientes hay?',
        'Llevame a Pedidos Web'
    ],
    '/conciliacion': [
        '¿Qué movimientos hay sin conciliar?',
        'Resumen financiero y cobranzas del mes',
        '¿Quiénes son los mayores deudores?',
        'Llevame a Clientes'
    ],
    '/pagos-mp': [
        '¿Qué movimientos hay sin conciliar?',
        '¿Cómo vienen las ventas de hoy?',
        'Resumen financiero y cobranzas del mes',
        'Llevame a Conciliación'
    ],
    '/deposito-kanban': [
        '¿Qué pedidos hay para preparar en depósito?',
        '¿Qué pedidos están sin repartidor?',
        'Simulá producir 50 kg de mix',
        'Llevame a Mi Ruta'
    ],
    '/produccion': [
        'Simulá producir 50 kg de mix',
        '¿Qué productos tienen predicción de quiebre de stock?',
        '¿Qué productos tengo que comprar urgente?',
        'Llevame a Depósito Kanban'
    ],
    '/reportes-diarios': [
        '¿Cuál es la rentabilidad del mes?',
        'Resumen del día completo',
        '¿Cómo vienen los gastos del mes?',
        '¿Quiénes son los mayores deudores?'
    ],
    '/remitos': [
        '¿Cómo vienen las ventas de hoy?',
        '¿Qué pedidos están sin repartidor?',
        '¿Qué pedidos hay para preparar en depósito?',
        'Llevame a Mi Ruta'
    ]
};

const SUGERENCIAS_DEFAULT = [
    '¿Cómo viene el día en Mix Point?',
    '¿Cómo vienen los repartos hoy?',
    '¿Qué productos tengo que comprar urgente?',
    '¿Quiénes son los mayores deudores?',
    'Dólar blue hoy y costo de insumos'
];

/**
 * Consulta conversacional multi-turno e inmersiva con J.A.R.V.I.S.
 */
router.post('/chat', async (req, res, next) => {
    try {
        const {
            mensaje,
            historial = [],
            ruta_actual = '/',
            contexto_sesion = {}
        } = req.body || {};

        if (!mensaje || !String(mensaje).trim()) {
            return res.status(400).json({ error: 'El mensaje es requerido.' });
        }

        const respuesta = await JarvisService.responderConsulta(mensaje, {
            mcp: mcpServerInstance,
            historial: Array.isArray(historial) ? historial.slice(-12) : [],
            rutaActual: String(ruta_actual || '/'),
            usuario: req.usuario || null,
            contextoSesion: (contexto_sesion && typeof contexto_sesion === 'object') ? contexto_sesion : {}
        });

        res.json({ ok: true, ...respuesta });
    } catch (err) {
        next(err);
    }
});

/**
 * Estado actual del motor de IA (nunca expone la API key)
 */
router.get('/config-ia', async (req, res, next) => {
    try {
        const cfg = await JarvisService.obtenerConfigGemini();
        res.json({
            ok: true,
            gemini_configurado: Boolean(cfg.apiKey),
            origen: cfg.origen,
            modelo: cfg.modelo
        });
    } catch (err) {
        next(err);
    }
});

/**
 * Configura o elimina la API Key de Gemini en configuracion_sistema (solo admin)
 */
router.post('/config-ia', requireRole('admin'), async (req, res, next) => {
    try {
        const rawKey = req.body?.api_key;
        const apiKeyLimpia = rawKey ? String(rawKey).trim() : '';

        if (!apiKeyLimpia) {
            await db.run("DELETE FROM configuracion_sistema WHERE clave = 'jarvis_gemini_api_key'");
        } else {
            await db.run(`
                INSERT INTO configuracion_sistema (clave, valor, updated_at)
                VALUES ('jarvis_gemini_api_key', $1, NOW())
                ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor, updated_at = NOW()
            `, [apiKeyLimpia]);
        }

        const cfg = await JarvisService.obtenerConfigGemini();
        res.json({
            ok: true,
            gemini_configurado: Boolean(cfg.apiKey),
            origen: cfg.origen,
            modelo: cfg.modelo
        });
    } catch (err) {
        next(err);
    }
});

/**
 * Consulta de herramientas MCP directas
 */
router.post('/mcp/call-tool', async (req, res, next) => {
    try {
        const { name, arguments: args } = req.body;
        let resultado;
        switch (name) {
            case 'obtener_datos_pedido':
                resultado = await mcpServerInstance.toolObtenerDatosPedido(args);
                break;
            case 'consultar_stock_productos':
                resultado = await mcpServerInstance.toolConsultarStock(args);
                break;
            case 'consultar_memoria_negocio':
                resultado = await mcpServerInstance.toolConsultarMemoria(args);
                break;
            case 'guardar_memoria_negocio':
                resultado = await mcpServerInstance.toolGuardarMemoria(args);
                break;
            case 'monitorear_alertas_sistema':
                resultado = await mcpServerInstance.toolMonitorearAlertas(args);
                break;
            case 'verificar_y_generar_remito':
                resultado = await mcpServerInstance.toolGenerarRemito(args);
                break;
            case 'consultar_usuarios_conectados':
                resultado = await mcpServerInstance.toolConsultarUsuariosConectados(args);
                break;
            case 'consultar_persona_en_red':
                resultado = await mcpServerInstance.toolConsultarPersonaEnRed(args);
                break;
            case 'buscar_en_internet':
                resultado = await mcpServerInstance.toolBuscarEnInternet(args);
                break;
            default:
                return res.status(400).json({ error: `Herramienta MCP desconocida: ${name}` });
        }
        res.json({ ok: true, resultado });
    } catch (err) {
        next(err);
    }
});

/**
 * Endpoint para obtener personas conectadas a la red
 */
router.get('/usuarios-conectados', async (req, res, next) => {
    try {
        const { getUsuariosConectados } = require('../socket');
        const online = getUsuariosConectados ? getUsuariosConectados() : [];
        res.json({ ok: true, online });
    } catch (err) {
        next(err);
    }
});

/**
 * Consultas que Jarvis le hizo a personas del equipo
 */
router.get('/consultas-equipo', async (req, res, next) => {
    try {
        const consultas = await db.all(`
            SELECT * FROM jarvis_consultas_equipo
            ORDER BY created_at DESC
            LIMIT 20
        `);
        res.json({ ok: true, consultas });
    } catch (err) {
        next(err);
    }
});

/**
 * Responder una consulta de Jarvis dirigida al usuario actual
 */
router.post('/consultas-equipo/:id/responder', async (req, res, next) => {
    try {
        const { respuesta } = req.body;
        if (!respuesta || !respuesta.trim()) {
            return res.status(400).json({ error: 'La respuesta es requerida.' });
        }
        const { getIO } = require('../socket');

        await db.run(`
            UPDATE jarvis_consultas_equipo
            SET respuesta = $1, estado = 'respondida', answered_at = NOW()
            WHERE id = $2
        `, [respuesta.trim(), req.params.id]);

        const actualizada = await db.one('SELECT * FROM jarvis_consultas_equipo WHERE id = $1', [req.params.id]);
        const io = getIO ? getIO() : null;
        if (io) {
            io.emit('jarvis:consulta_respondida', actualizada);
        }

        res.json({ ok: true, consulta: actualizada });
    } catch (err) {
        next(err);
    }
});

/**
 * Endpoint para monitoreo de alertas automáticas
 */
router.get('/alertas-monitoreo', async (req, res, next) => {
    try {
        const alertas = await mcpServerInstance.toolMonitorearAlertas({ nivel_urgencia: req.query.nivel || 'todas' });
        res.json({ ok: true, data: JSON.parse(alertas.content[0].text) });
    } catch (err) {
        next(err);
    }
});

/**
 * Sugerencias contextuales según la pantalla actual del usuario
 */
router.get('/sugerencias', (req, res) => {
    const ruta = String(req.query.ruta || '/').trim();
    const sugerencias = SUGERENCIAS_POR_RUTA[ruta] || SUGERENCIAS_DEFAULT;
    res.json({ ok: true, ruta, sugerencias });
});

/**
 * Predicción de quiebre de stock por consumo proyectado
 */
router.get('/prediccion-stock', async (req, res, next) => {
    try {
        const limite = parseInt(req.query.limite, 10) || 20;
        const predicciones = await JarvisService.predecirQuiebreStock({ limite });
        res.json({ ok: true, predicciones });
    } catch (err) {
        next(err);
    }
});

module.exports = router;
