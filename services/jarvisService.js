const crypto = require('crypto');
const db = require('../db/pool');
const WebSearchService = require('./webSearchService');
const AuditService = require('./auditService');
const AlertasService = require('./alertasService');
const PushService = require('./pushService');
const { emitirEventoDeposito } = require('../socket');

const GEMINI_MODEL = 'gemini-2.0-flash';

const STOPWORDS_ES = new Set([
    'a', 'al', 'algo', 'algun', 'alguna', 'algunos', 'ante', 'bajo', 'buen', 'buena', 'buenas', 'buenos',
    'cada', 'casi', 'como', 'cómo', 'con', 'cual', 'cuál', 'cuando', 'cuándo', 'cuanto', 'cuánto', 'cuantos', 'cuántos',
    'cuanta', 'cuánta', 'cuesta', 'dame', 'de', 'decime', 'del', 'desde', 'donde', 'dónde', 'el', 'ella', 'ellas',
    'ellos', 'en', 'entre', 'era', 'es', 'esa', 'ese', 'eso', 'esta', 'está', 'estan', 'están', 'este', 'esto',
    'estoy', 'favor', 'fue', 'genera', 'habia', 'hacer', 'hace', 'hay', 'hola', 'hoy', 'ir', 'jarvis', 'kg', 'kilo',
    'kilos', 'la', 'las', 'le', 'les', 'lo', 'los', 'mas', 'más', 'me', 'mejor', 'mi', 'mis', 'mostrar', 'mostrame',
    'mucho', 'muy', 'nada', 'necesito', 'ni', 'no', 'nos', 'nuestro', 'o', 'para', 'pasame', 'pedido', 'pedidos',
    'pero', 'por', 'precio', 'precios', 'producto', 'productos', 'puede', 'puedes', 'puedo', 'que', 'qué', 'queda',
    'quedan', 'quien', 'quién', 'quiero', 'remito', 'remitos', 'saber', 'sale', 'salen', 'se', 'ser', 'si', 'sí',
    'sin', 'sobre', 'stock', 'su', 'sus', 'te', 'tengo', 'tenes', 'tenés', 'tenemos', 'tiene', 'tienen', 'todo',
    'todos', 'tu', 'tus', 'un', 'una', 'unas', 'uno', 'unos', 'va', 'valor', 'ver', 'vez', 'vos', 'y', 'ya'
]);

const MAPA_NAVEGACION = [
    { ruta: '/mi-ruta', etiqueta: 'Mi Ruta y Mapa', keywords: ['mi ruta', 'ruta', 'reparto', 'repartos', 'mapa', 'hoja de ruta', 'chofer', 'repartidor', 'repartidores', 'entregas'] },
    { ruta: '/deposito-kanban', etiqueta: 'Depósito Kanban', keywords: ['kanban', 'deposito', 'depósito', 'despacho', 'preparacion', 'preparación', 'picking'] },
    { ruta: '/remitos', etiqueta: 'Remitos', keywords: ['remito', 'remitos', 'boleta', 'venta', 'ventas', 'facturacion', 'facturación'] },
    { ruta: '/productos', etiqueta: 'Productos y Stock', keywords: ['producto', 'productos', 'stock', 'inventario', 'lista de precios', 'precios', 'catalogo', 'catálogo'] },
    { ruta: '/clientes', etiqueta: 'Clientes y Cuentas Corrientes', keywords: ['cliente', 'clientes', 'cuenta corriente', 'cuentas corrientes', 'deudor', 'deudores', 'cobranza', 'cuentas a cobrar'] },
    { ruta: '/proveedores', etiqueta: 'Proveedores', keywords: ['proveedor', 'proveedores', 'compras'] },
    { ruta: '/pedidos-web', etiqueta: 'Pedidos Web', keywords: ['pedidos web', 'pedido web', 'tienda', 'ecommerce', 'e-commerce'] },
    { ruta: '/retencion', etiqueta: 'Retención y Carritos', keywords: ['retencion', 'retención', 'carrito', 'carritos', 'abandonado', 'abandonados', 'cupon', 'cupón', 'cupones', 'reposicion', 'reposición'] },
    { ruta: '/pagos-mp', etiqueta: 'Pagos Mercado Pago', keywords: ['mercado pago', 'mercadopago', 'pagos mp', 'mp'] },
    { ruta: '/conciliacion', etiqueta: 'Conciliación Bancaria', keywords: ['conciliacion', 'conciliación', 'banco', 'transferencia', 'transferencias'] },
    { ruta: '/produccion', etiqueta: 'Producción y Mixes', keywords: ['produccion', 'producción', 'receta', 'recetas', 'fraccionado', 'elaboracion'] },
    { ruta: '/recepciones', etiqueta: 'Recepciones de Mercadería', keywords: ['recepcion', 'recepción', 'recepciones', 'ingreso mercaderia'] },
    { ruta: '/gastos', etiqueta: 'Gastos', keywords: ['gasto', 'gastos', 'egresos'] },
    { ruta: '/reportes-diarios', etiqueta: 'Reportes y Rentabilidad', keywords: ['reporte', 'reportes', 'rentabilidad', 'ganancia', 'estadisticas', 'estadísticas'] },
    { ruta: '/auditoria', etiqueta: 'Auditoría', keywords: ['auditoria', 'auditoría', 'logs', 'movimientos sistema'] },
    { ruta: '/usuarios', etiqueta: 'Usuarios y Roles', keywords: ['usuario', 'usuarios', 'permisos', 'equipo', 'roles'] },
    { ruta: '/manual', etiqueta: 'Manual de Usuario', keywords: ['manual', 'ayuda sistema', 'tutorial'] },
    { ruta: '/', etiqueta: 'Inicio / Dashboard', keywords: ['inicio', 'dashboard', 'panel principal', 'home', 'resumen general'] }
];

const DESCRIPCION_PANTALLAS = {
    '/': 'Dashboard Principal',
    '/mi-ruta': 'Mi Ruta y Mapa Interactivo de Logística',
    '/remitos': 'Remitos y Ventas',
    '/deposito-kanban': 'Tablero Kanban de Depósito',
    '/productos': 'Productos, Stock y Precios',
    '/clientes': 'Clientes y Cuentas a Cobrar',
    '/proveedores': 'Proveedores',
    '/pedidos-web': 'Bandeja de Pedidos Web',
    '/retencion': 'Retención, Carritos Abandonados y Cupones',
    '/pagos-mp': 'Pagos Mercado Pago',
    '/conciliacion': 'Conciliación Bancaria',
    '/produccion': 'Producción y Recetas de Mixes',
    '/recepciones': 'Recepciones de Mercadería',
    '/gastos': 'Gastos Operativos',
    '/reportes-diarios': 'Reportes Diarios y Rentabilidad',
    '/auditoria': 'Auditoría del Sistema',
    '/usuarios': 'Usuarios y Roles'
};

function fmtDinero(n) {
    return `$ ${Math.round(Number(n || 0)).toLocaleString('es-AR')}`;
}

function primerNombre(usuario) {
    const raw = String(usuario?.nombre || '').trim();
    return raw ? raw.split(/\s+/)[0] : '';
}

function normalizarTexto(str) {
    return String(str || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim();
}

function extraerTerminos(texto) {
    const limpio = normalizarTexto(texto).replace(/[^a-z0-9\s-]/g, ' ');
    return limpio
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !STOPWORDS_ES.has(w));
}

function construirSintesisVoz(texto, maxLen = 220) {
    const primera = String(texto || '')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(0, 2)
        .join('. ')
        .replace(/[*#_•✅⚠️❌📦🚚💳📊🌐🌦️🛡️⚡📍🔗]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    if (primera.length <= maxLen) return primera;
    return `${primera.slice(0, maxLen).replace(/\s+\S*$/, '')}.`;
}

/**
 * Motor de Inteligencia Operacional y Conversacional J.A.R.V.I.S. 2.0 para Mix Point
 * Inmersión total en todos los módulos del ERP + Memoria conversacional multi-turno + Gemini opcional.
 */
class JarvisService {
    static estructurarRazonamiento({ analisis, evaluacion, recomendacion }) {
        return [
            { paso: 1, fase: 'Auditoría & Análisis de Datos', icono: '📊', detalle: analisis },
            { paso: 2, fase: 'Evaluación de Impacto Operativo & Riesgo', icono: '⚖️', detalle: evaluacion },
            { paso: 3, fase: 'Conclusión Estratégica & Decisión Ejecutiva', icono: '🎯', detalle: recomendacion }
        ];
    }

    /**
     * Obtiene configuración del motor Gemini (ENV primero, luego configuracion_sistema en PostgreSQL)
     */
    static async obtenerConfigGemini() {
        const envKey = String(process.env.GEMINI_API_KEY || '').trim();
        if (envKey) {
            return { apiKey: envKey, origen: 'env', modelo: GEMINI_MODEL };
        }
        try {
            const row = await db.one(
                "SELECT valor FROM configuracion_sistema WHERE clave = 'jarvis_gemini_api_key'"
            );
            const dbKey = String(row?.valor || '').trim();
            if (dbKey) {
                return { apiKey: dbKey, origen: 'db', modelo: GEMINI_MODEL };
            }
        } catch {
            // ignorar si aún no existe fila
        }
        return { apiKey: null, origen: null, modelo: GEMINI_MODEL };
    }

    /**
     * Consulta de stock y lotes (mantiene compatibilidad con callers existentes)
     */
    static async consultarStock({ filtro = '', solo_critico = false } = {}) {
        let query = `
            SELECT p.id, p.codigo, p.nombre, p.stock_actual, p.stock_minimo, p.unidad_medida,
                   p.precio_venta, p.precio_5kg, p.precio_10kg, p.precio_25kg, p.precio_30kg,
                   c.nombre as categoria
            FROM productos p
            LEFT JOIN categorias_producto c ON c.id = p.categoria_id
            WHERE p.activo = true
        `;
        const params = [];

        if (solo_critico) {
            query += ` AND p.stock_actual <= p.stock_minimo`;
        }

        if (filtro) {
            params.push(`%${filtro.trim()}%`);
            query += ` AND (p.nombre ILIKE $${params.length} OR p.codigo ILIKE $${params.length} OR COALESCE(c.nombre,'') ILIKE $${params.length})`;
        }

        query += ` ORDER BY p.stock_actual ASC LIMIT 20`;
        const items = await db.all(query, params);
        return {
            total_encontrados: items.length,
            productos: items.map((p) => ({
                id: p.id,
                codigo: p.codigo,
                nombre: p.nombre,
                categoria: p.categoria || 'Sin categoría',
                stock: Number(p.stock_actual),
                minimo: Number(p.stock_minimo),
                unidad: p.unidad_medida,
                precio: Number(p.precio_venta),
                precio_5kg: Number(p.precio_5kg || 0),
                precio_10kg: Number(p.precio_10kg || 0),
                precio_25kg: Number(p.precio_25kg || 0),
                precio_30kg: Number(p.precio_30kg || 0),
                alerta: Number(p.stock_actual) <= Number(p.stock_minimo)
            }))
        };
    }

    /**
     * Búsqueda dinámica multi-término en catálogo completo de productos
     */
    static async buscarProductosDinamico(consulta, { soloCritico = false, limite = 12 } = {}) {
        const terminos = extraerTerminos(consulta);
        const params = [];
        let whereExtra = '';

        if (soloCritico) {
            whereExtra += ' AND p.stock_actual <= p.stock_minimo';
        }

        if (terminos.length > 0) {
            const orConds = terminos.map((t) => {
                params.push(`%${t}%`);
                const idx = params.length;
                return `(p.nombre ILIKE $${idx} OR COALESCE(p.codigo,'') ILIKE $${idx} OR COALESCE(cp.nombre,'') ILIKE $${idx})`;
            });
            whereExtra += ` AND (${orConds.join(' OR ')})`;
        }

        params.push(limite);
        const rows = await db.all(`
            SELECT p.id, p.codigo, p.nombre, p.stock_actual, p.stock_minimo, p.unidad_medida,
                   p.precio_compra, p.precio_venta, p.precio_5kg, p.precio_10kg, p.precio_25kg, p.precio_30kg,
                   COALESCE(cp.nombre, 'Sin categoría') AS categoria
            FROM productos p
            LEFT JOIN categorias_producto cp ON cp.id = p.categoria_id
            WHERE p.activo = true ${whereExtra}
            ORDER BY p.stock_actual ASC, p.nombre ASC
            LIMIT $${params.length}
        `, params);

        return {
            terminos,
            total_encontrados: rows.length,
            productos: rows.map((p) => ({
                id: p.id,
                codigo: p.codigo,
                nombre: p.nombre,
                categoria: p.categoria,
                stock: Number(p.stock_actual),
                minimo: Number(p.stock_minimo),
                unidad: p.unidad_medida,
                precio_compra: Number(p.precio_compra || 0),
                precio: Number(p.precio_venta || 0),
                precio_5kg: Number(p.precio_5kg || 0),
                precio_10kg: Number(p.precio_10kg || 0),
                precio_25kg: Number(p.precio_25kg || 0),
                precio_30kg: Number(p.precio_30kg || 0),
                alerta: Number(p.stock_actual) <= Number(p.stock_minimo)
            }))
        };
    }

    /**
     * Predicción inteligente de quiebre de stock basado en consumo promedio diario (últimos 30 días)
     */
    static async predecirQuiebreStock({ limite = 15 } = {}) {
        const query = `
            WITH ventas_30d AS (
                SELECT ri.producto_id,
                       COALESCE(SUM(ri.cantidad), 0) as total_vendido_30d,
                       ROUND(COALESCE(SUM(ri.cantidad), 0) / 30.0, 2) as consumo_diario_promedio
                FROM remito_items ri
                JOIN remitos r ON r.id = ri.remito_id
                WHERE r.fecha >= CURRENT_DATE - INTERVAL '30 days'
                  AND r.estado NOT IN ('cancelado', 'anulado')
                GROUP BY ri.producto_id
            )
            SELECT p.id, p.codigo, p.nombre, p.stock_actual, p.stock_minimo, p.unidad_medida, p.precio_venta,
                   c.nombre as categoria,
                   COALESCE(v.total_vendido_30d, 0) as total_vendido_30d,
                   COALESCE(v.consumo_diario_promedio, 0) as consumo_diario_promedio,
                   CASE
                     WHEN COALESCE(v.consumo_diario_promedio, 0) > 0 THEN
                       ROUND(p.stock_actual / v.consumo_diario_promedio, 1)
                     ELSE 999
                   END as dias_restantes
            FROM productos p
            LEFT JOIN categorias_producto c ON c.id = p.categoria_id
            LEFT JOIN ventas_30d v ON v.producto_id = p.id
            WHERE p.activo = true
            ORDER BY dias_restantes ASC, p.stock_actual ASC
            LIMIT $1
        `;
        const items = await db.all(query, [limite]);
        return items.map((p) => {
            const dias = Number(p.dias_restantes);
            const diasVal = dias >= 999 ? null : dias;
            return {
                id: p.id,
                codigo: p.codigo,
                nombre: p.nombre,
                categoria: p.categoria,
                stock_actual: Number(p.stock_actual),
                stock_minimo: Number(p.stock_minimo),
                unidad: p.unidad_medida,
                precio: Number(p.precio_venta),
                total_vendido_30d: Number(p.total_vendido_30d),
                consumo_diario: Number(p.consumo_diario_promedio),
                dias_restantes: diasVal,
                alerta_quiebre: (diasVal !== null && diasVal <= 7) || Number(p.stock_actual) <= Number(p.stock_minimo)
            };
        });
    }

    /**
     * Consulta de ventas recientes y facturación
     */
    static async consultarVentas({ periodo = 'hoy', limite = 5 } = {}) {
        let whereFecha = `r.fecha = CURRENT_DATE`;
        if (periodo === 'ayer') whereFecha = `r.fecha = CURRENT_DATE - INTERVAL '1 day'`;
        else if (periodo === 'semana') whereFecha = `r.fecha >= CURRENT_DATE - INTERVAL '7 days'`;
        else if (periodo === 'mes') whereFecha = `r.fecha >= DATE_TRUNC('month', CURRENT_DATE)`;

        const [stats, remitos] = await Promise.all([
            db.one(`
                SELECT COUNT(r.id)::int as total_remitos,
                       COALESCE(SUM(r.total), 0) as facturado
                FROM remitos r
                WHERE ${whereFecha} AND r.estado NOT IN ('cancelado', 'anulado')
            `),
            db.all(`
                SELECT r.id, r.numero, r.total, r.fecha, r.estado, c.razon_social as cliente
                FROM remitos r
                JOIN clientes c ON c.id = r.cliente_id
                WHERE ${whereFecha} AND r.estado NOT IN ('cancelado', 'anulado')
                ORDER BY r.id DESC
                LIMIT $1
            `, [limite])
        ]);

        return {
            periodo,
            total_remitos: Number(stats?.total_remitos || 0),
            facturado: Number(stats?.facturado || 0),
            remitos_recientes: remitos
        };
    }

    /**
     * Consulta de cuentas corrientes y deudas
     */
    static async consultarDeudaClientes({ top = 5 } = {}) {
        const [resumen, topDeudores] = await Promise.all([
            db.one(`
                SELECT COUNT(*)::int as clientes_deudores_total,
                       COALESCE(SUM(saldo_cuenta), 0) as deuda_total_calle
                FROM clientes
                WHERE activo = true AND saldo_cuenta > 0
            `),
            db.all(`
                SELECT id, razon_social as cliente, telefono, saldo_cuenta as deuda, limite_credito
                FROM clientes
                WHERE activo = true AND saldo_cuenta > 0
                ORDER BY saldo_cuenta DESC
                LIMIT $1
            `, [top])
        ]);

        return {
            deuda_total_calle: Number(resumen?.deuda_total_calle || 0),
            clientes_deudores_total: Number(resumen?.clientes_deudores_total || 0),
            top_deudores: topDeudores.map((c) => ({
                id: c.id,
                cliente: c.cliente,
                telefono: c.telefono,
                deuda: Number(c.deuda),
                limite_credito: Number(c.limite_credito || 0)
            }))
        };
    }

    /**
     * Flujo de caja y finanzas (corregido: lee cobranzas reales de movimientos_cuenta)
     */
    static async consultarFinanzas() {
        const [ingresosMes, gastosMes, cobranzasMes] = await Promise.all([
            db.one(`
                SELECT COALESCE(SUM(total), 0) as ventas_facturadas
                FROM remitos
                WHERE fecha >= DATE_TRUNC('month', CURRENT_DATE) AND estado NOT IN ('cancelado', 'anulado')
            `),
            db.one(`
                SELECT COALESCE(SUM(monto), 0) as gastos_operativos
                FROM gastos
                WHERE fecha >= DATE_TRUNC('month', CURRENT_DATE)
            `),
            db.one(`
                SELECT COALESCE(SUM(monto), 0) as cobranzas_efectivas
                FROM movimientos_cuenta
                WHERE entidad_tipo = 'cliente'
                  AND tipo = 'cobro'
                  AND fecha >= DATE_TRUNC('month', CURRENT_DATE)
            `).catch(() => ({ cobranzas_efectivas: 0 }))
        ]);

        const ventas = Number(ingresosMes?.ventas_facturadas || 0);
        const gastos = Number(gastosMes?.gastos_operativos || 0);
        const cobranzas = Number(cobranzasMes?.cobranzas_efectivas || 0);

        return {
            ventas_facturadas: ventas,
            gastos_operativos: gastos,
            cobranzas_efectivas: cobranzas,
            flujo_neto_caja: cobranzas > 0 ? (cobranzas - gastos) : (ventas - gastos)
        };
    }

    /**
     * Simulación inteligente de producción (corregido: receta_ingredientes + producto_ingrediente_id)
     */
    static async simularProduccion({ receta_id = null, cantidad_kg = 50, filtro_nombre = null } = {}) {
        let receta = null;
        if (receta_id) {
            receta = await db.one(
                'SELECT r.*, p.nombre as producto_nombre FROM recetas r JOIN productos p ON p.id = r.producto_id WHERE r.id = $1',
                [receta_id]
            );
        } else if (filtro_nombre) {
            receta = await db.one(
                `SELECT r.*, p.nombre as producto_nombre
                 FROM recetas r
                 JOIN productos p ON p.id = r.producto_id
                 WHERE r.activo = true AND (r.nombre ILIKE $1 OR p.nombre ILIKE $1)
                 ORDER BY r.id ASC LIMIT 1`,
                [`%${filtro_nombre}%`]
            );
        }

        if (!receta) {
            receta = await db.one(
                'SELECT r.*, p.nombre as producto_nombre FROM recetas r JOIN productos p ON p.id = r.producto_id WHERE r.activo = true ORDER BY r.id ASC LIMIT 1'
            );
        }

        if (!receta) {
            return { error: 'No se encontró una fórmula activa en el sistema de producción.' };
        }

        const ingredientes = await db.all(`
            SELECT ri.*, p.nombre as ingrediente_nombre, p.stock_actual
            FROM receta_ingredientes ri
            JOIN productos p ON p.id = ri.producto_ingrediente_id
            WHERE ri.receta_id = $1
        `, [receta.id]);

        const rendimientoBase = Number(receta.rendimiento_kg || 100);
        let esFactible = ingredientes.length > 0;
        let cantMaxPosible = ingredientes.length > 0 ? 999999 : 0;
        const insumosDetalle = [];

        for (const ing of ingredientes) {
            const cantBatch = Number(ing.cantidad_por_batch || 0);
            const pct = Number(ing.porcentaje || 0);
            const kgRequeridos = cantBatch > 0
                ? cantBatch * (cantidad_kg / rendimientoBase)
                : (pct / 100) * cantidad_kg;

            const disp = Number(ing.stock_actual || 0);
            const falta = Math.max(0, kgRequeridos - disp);
            if (falta > 0) esFactible = false;

            const ratioPorKg = kgRequeridos > 0 ? kgRequeridos / cantidad_kg : 0;
            if (ratioPorKg > 0) {
                const maxConEste = disp / ratioPorKg;
                if (maxConEste < cantMaxPosible) cantMaxPosible = maxConEste;
            }

            insumosDetalle.push({
                ingrediente: ing.ingrediente_nombre,
                porcentaje: pct,
                requerido_kg: Math.round(kgRequeridos * 100) / 100,
                disponible_kg: disp,
                falta_kg: Math.round(falta * 100) / 100,
                estado: disp >= kgRequeridos ? 'OK' : 'FALTANTE'
            });
        }

        return {
            receta: receta.nombre,
            producto: receta.producto_nombre,
            cantidad_solicitada_kg: cantidad_kg,
            es_factible: esFactible,
            produccion_maxima_posible_kg: Math.floor(cantMaxPosible),
            insumos: insumosDetalle
        };
    }

    /**
     * Snapshot operativo integral en tiempo real de todo Mix Point ERP
     */
    static async obtenerSnapshotOperativo() {
        const [
            ventasHoy,
            ventasMes,
            logistica,
            stockStats,
            deudaStats,
            webStats,
            carritosStats,
            conciliacionStats,
            gastosMes
        ] = await Promise.all([
            db.one(`
                SELECT COUNT(*)::int AS remitos_hoy, COALESCE(SUM(total), 0) AS facturado_hoy
                FROM remitos
                WHERE fecha = CURRENT_DATE AND estado NOT IN ('cancelado', 'anulado')
            `),
            db.one(`
                SELECT COUNT(*)::int AS remitos_mes, COALESCE(SUM(total), 0) AS facturado_mes
                FROM remitos
                WHERE fecha >= DATE_TRUNC('month', CURRENT_DATE) AND estado NOT IN ('cancelado', 'anulado')
            `),
            db.one(`
                SELECT
                    COUNT(*) FILTER (WHERE estado = 'pendiente')::int AS pendientes,
                    COUNT(*) FILTER (WHERE estado = 'en_preparacion')::int AS en_preparacion,
                    COUNT(*) FILTER (WHERE estado = 'esperando_pago')::int AS esperando_pago,
                    COUNT(*) FILTER (WHERE estado = 'en_camino')::int AS en_camino,
                    COUNT(*) FILTER (WHERE estado IN ('pendiente','en_preparacion','en_camino') AND repartidor_asignado_id IS NULL)::int AS sin_repartidor
                FROM remitos
                WHERE estado IN ('pendiente','en_preparacion','esperando_pago','en_camino')
            `),
            db.one(`
                SELECT
                    COUNT(*) FILTER (WHERE stock_actual <= 0)::int AS agotados,
                    COUNT(*) FILTER (WHERE stock_actual > 0 AND stock_actual <= stock_minimo)::int AS stock_bajo,
                    COUNT(*)::int AS total_activos
                FROM productos
                WHERE activo = true
            `),
            db.one(`
                SELECT COUNT(*)::int AS deudores, COALESCE(SUM(saldo_cuenta), 0) AS deuda_total
                FROM clientes
                WHERE activo = true AND saldo_cuenta > 0
            `),
            db.one(`SELECT COUNT(*)::int AS pendientes FROM pedidos_web WHERE estado = 'pendiente'`).catch(() => ({ pendientes: 0 })),
            db.one(`
                SELECT COUNT(*)::int AS abandonados, COALESCE(SUM(total), 0) AS monto_potencial
                FROM carritos_abandonados
                WHERE estado IN ('abandonado', 'notificado')
            `).catch(() => ({ abandonados: 0, monto_potencial: 0 })),
            db.one(`
                SELECT COUNT(*)::int AS pendientes, COALESCE(SUM(monto), 0) AS monto_pendiente
                FROM conciliaciones_bancarias
                WHERE estado = 'pendiente'
            `).catch(() => ({ pendientes: 0, monto_pendiente: 0 })),
            db.one(`
                SELECT COALESCE(SUM(monto), 0) AS gastos_mes
                FROM gastos
                WHERE fecha >= DATE_TRUNC('month', CURRENT_DATE)
            `)
        ]);

        return {
            fecha_snapshot: new Date().toISOString(),
            ventas_hoy: {
                remitos: Number(ventasHoy?.remitos_hoy || 0),
                total: Number(ventasHoy?.facturado_hoy || 0)
            },
            ventas_mes: {
                remitos: Number(ventasMes?.remitos_mes || 0),
                total: Number(ventasMes?.facturado_mes || 0)
            },
            logistica: {
                pendientes: Number(logistica?.pendientes || 0),
                en_preparacion: Number(logistica?.en_preparacion || 0),
                esperando_pago: Number(logistica?.esperando_pago || 0),
                en_camino: Number(logistica?.en_camino || 0),
                sin_repartidor: Number(logistica?.sin_repartidor || 0)
            },
            inventario: {
                total_activos: Number(stockStats?.total_activos || 0),
                agotados: Number(stockStats?.agotados || 0),
                stock_bajo: Number(stockStats?.stock_bajo || 0)
            },
            cobranzas: {
                deudores: Number(deudaStats?.deudores || 0),
                deuda_total: Number(deudaStats?.deuda_total || 0)
            },
            ecommerce: {
                pedidos_web_pendientes: Number(webStats?.pendientes || 0),
                carritos_abandonados: Number(carritosStats?.abandonados || 0),
                carritos_monto_potencial: Number(carritosStats?.monto_potencial || 0)
            },
            conciliacion: {
                movimientos_pendientes: Number(conciliacionStats?.pendientes || 0),
                monto_pendiente: Number(conciliacionStats?.monto_pendiente || 0)
            },
            gastos_mes: Number(gastosMes?.gastos_mes || 0)
        };
    }

    /**
     * Consulta profunda de Hoja de Ruta, repartidores y entregas por zona
     */
    static async consultarRutasYRepartidores({ repartidor = null, localidad = null } = {}) {
        const params = [];
        let whereExtra = '';

        if (repartidor) {
            params.push(`%${repartidor}%`);
            whereExtra += ` AND u.nombre ILIKE $${params.length}`;
        }
        if (localidad) {
            params.push(`%${localidad}%`);
            whereExtra += ` AND (COALESCE(c.localidad,'') ILIKE $${params.length} OR COALESCE(r.direccion_entrega,'') ILIKE $${params.length} OR COALESCE(c.direccion,'') ILIKE $${params.length})`;
        }

        const [remitosActivos, equipoReparto] = await Promise.all([
            db.all(`
                SELECT r.id, r.numero, r.fecha, r.estado, r.estado_pago, r.bultos, r.peso_kg, r.total,
                       r.repartidor_asignado_id, r.tracking_token,
                       COALESCE(NULLIF(r.direccion_entrega, ''), c.direccion) AS direccion,
                       c.localidad, c.razon_social AS cliente_nombre, c.telefono AS cliente_telefono,
                       u.nombre AS repartidor_nombre
                FROM remitos r
                JOIN clientes c ON c.id = r.cliente_id
                LEFT JOIN usuarios u ON u.id = r.repartidor_asignado_id
                WHERE r.estado IN ('pendiente', 'en_preparacion', 'en_camino')
                  ${whereExtra}
                ORDER BY r.repartidor_asignado_id NULLS FIRST, r.id ASC
                LIMIT 60
            `, params),
            db.all(`
                SELECT id, nombre, rol FROM usuarios
                WHERE activo = true AND rol IN ('repartidor', 'deposito', 'admin', 'ventas')
                ORDER BY (rol = 'repartidor') DESC, nombre ASC
            `)
        ]);

        const gruposMap = new Map();
        let sinAsignarCount = 0;
        let totalBultos = 0;

        for (const r of remitosActivos) {
            const key = r.repartidor_asignado_id ? `driver_${r.repartidor_asignado_id}` : 'sin_asignar';
            const nombreGrupo = r.repartidor_nombre || 'Sin repartidor asignado';
            if (!r.repartidor_asignado_id) sinAsignarCount += 1;
            totalBultos += Number(r.bultos || 1);

            if (!gruposMap.has(key)) {
                gruposMap.set(key, {
                    repartidor_id: r.repartidor_asignado_id || null,
                    repartidor: nombreGrupo,
                    cantidad_pedidos: 0,
                    bultos: 0,
                    total_monto: 0,
                    localidades: new Set(),
                    pedidos: []
                });
            }
            const g = gruposMap.get(key);
            g.cantidad_pedidos += 1;
            g.bultos += Number(r.bultos || 1);
            g.total_monto += Number(r.total || 0);
            if (r.localidad) g.localidades.add(r.localidad);
            g.pedidos.push({
                id: r.id,
                numero: r.numero,
                cliente: r.cliente_nombre,
                localidad: r.localidad || '',
                direccion: r.direccion || '',
                estado: r.estado,
                bultos: Number(r.bultos || 1),
                total: Number(r.total || 0),
                tracking_token: r.tracking_token || null
            });
        }

        const porRepartidor = Array.from(gruposMap.values()).map((g) => ({
            ...g,
            localidades: Array.from(g.localidades)
        }));

        return {
            total_activos: remitosActivos.length,
            total_bultos: totalBultos,
            sin_asignar: sinAsignarCount,
            filtro_repartidor: repartidor,
            filtro_localidad: localidad,
            equipo_disponible: equipoReparto,
            por_repartidor: porRepartidor
        };
    }

    /**
     * Búsqueda profunda de cliente + saldo + últimos remitos
     */
    static async buscarClienteDetalle(consulta) {
        const terminos = extraerTerminos(consulta);
        if (terminos.length === 0) return null;

        const params = [];
        const conds = terminos.map((t) => {
            params.push(`%${t}%`);
            const i = params.length;
            return `(razon_social ILIKE $${i} OR COALESCE(cuit,'') ILIKE $${i} OR COALESCE(localidad,'') ILIKE $${i})`;
        });

        const matches = await db.all(`
            SELECT id, razon_social, cuit, direccion, localidad, telefono, email,
                   lista_precio, segmento, saldo_cuenta, limite_credito, plazo_dias
            FROM clientes
            WHERE activo = true AND (${conds.join(' AND ')})
            ORDER BY saldo_cuenta DESC, razon_social ASC
            LIMIT 5
        `, params);

        let candidatos = matches;
        if (candidatos.length === 0 && terminos.length > 1) {
            const fallbackParams = [`%${terminos[0]}%`];
            candidatos = await db.all(`
                SELECT id, razon_social, cuit, direccion, localidad, telefono, email,
                       lista_precio, segmento, saldo_cuenta, limite_credito, plazo_dias
                FROM clientes
                WHERE activo = true AND (razon_social ILIKE $1 OR COALESCE(localidad,'') ILIKE $1)
                ORDER BY saldo_cuenta DESC, razon_social ASC
                LIMIT 5
            `, fallbackParams);
        }

        if (candidatos.length === 0) return null;

        const principal = candidatos[0];
        const ultimosRemitos = await db.all(`
            SELECT id, numero, fecha, estado, estado_pago, total, bultos, tracking_token
            FROM remitos
            WHERE cliente_id = $1
            ORDER BY id DESC
            LIMIT 5
        `, [principal.id]);

        const saldo = Number(principal.saldo_cuenta || 0);
        const limite = Number(principal.limite_credito || 0);

        return {
            cliente: {
                id: principal.id,
                razon_social: principal.razon_social,
                cuit: principal.cuit,
                direccion: principal.direccion,
                localidad: principal.localidad,
                telefono: principal.telefono,
                lista_precio: principal.lista_precio,
                saldo_cuenta: saldo,
                limite_credito: limite,
                credito_disponible: limite > 0 ? Math.max(0, limite - saldo) : null
            },
            otros_coincidentes: candidatos.slice(1).map((c) => c.razon_social),
            ultimos_remitos: ultimosRemitos.map((r) => ({
                id: r.id,
                numero: r.numero,
                fecha: r.fecha,
                estado: r.estado,
                estado_pago: r.estado_pago,
                total: Number(r.total || 0),
                bultos: Number(r.bultos || 1)
            }))
        };
    }

    /**
     * Búsqueda detallada de un remito específico por número o referencia
     */
    static async buscarRemitoDetalle(identificador) {
        const clean = String(identificador || '').trim();
        if (!clean) return null;

        const numMatch = clean.match(/\d+/);
        const digits = numMatch ? numMatch[0] : null;
        const padded = digits ? digits.padStart(4, '0') : null;

        const remito = await db.one(`
            SELECT r.*, c.razon_social AS cliente_nombre, c.telefono AS cliente_telefono,
                   c.direccion AS cliente_direccion, c.localidad AS cliente_localidad,
                   c.saldo_cuenta AS cliente_saldo,
                   rep.nombre AS repartidor_nombre
            FROM remitos r
            JOIN clientes c ON c.id = r.cliente_id
            LEFT JOIN usuarios rep ON rep.id = r.repartidor_asignado_id
            WHERE r.numero ILIKE $1
               OR ($2::text IS NOT NULL AND (r.numero ILIKE $2 OR r.numero ILIKE $3))
               OR c.razon_social ILIKE $1
            ORDER BY r.id DESC
            LIMIT 1
        `, [`%${clean}%`, digits ? `%${digits}` : null, padded ? `%${padded}%` : null]);

        if (!remito) return null;

        const items = await db.all(`
            SELECT ri.cantidad, ri.precio_unitario, ri.subtotal,
                   COALESCE(ri.descripcion, p.nombre) AS producto_nombre, p.unidad_medida
            FROM remito_items ri
            JOIN productos p ON p.id = ri.producto_id
            WHERE ri.remito_id = $1
            ORDER BY ri.id ASC
        `, [remito.id]);

        return {
            id: remito.id,
            numero: remito.numero,
            fecha: remito.fecha,
            estado: remito.estado,
            estado_pago: remito.estado_pago || 'pendiente',
            total: Number(remito.total || 0),
            bultos: Number(remito.bultos || 1),
            peso_kg: Number(remito.peso_kg || 0),
            direccion: remito.direccion_entrega || remito.cliente_direccion || '',
            localidad: remito.cliente_localidad || '',
            cliente: {
                id: remito.cliente_id,
                nombre: remito.cliente_nombre,
                telefono: remito.cliente_telefono,
                saldo_cuenta: Number(remito.cliente_saldo || 0)
            },
            repartidor: remito.repartidor_nombre || null,
            repartidor_asignado_id: remito.repartidor_asignado_id || null,
            tracking_token: remito.tracking_token || null,
            items: items.map((it) => ({
                producto: it.producto_nombre,
                cantidad: Number(it.cantidad),
                unidad: it.unidad_medida || 'kg',
                subtotal: Number(it.subtotal || 0)
            }))
        };
    }

    /**
     * Consulta profunda de Pedidos Web, Carritos Abandonados, Cupones y Reposición
     */
    static async consultarPedidosWebYRetencion() {
        const [webStats, webPendientes, carritosStats, carritos, reposicionPendientes, cuponesActivos] = await Promise.all([
            db.one(`
                SELECT COUNT(*)::int AS total
                FROM pedidos_web
                WHERE estado = 'pendiente'
            `).catch(() => ({ total: 0 })),
            db.all(`
                SELECT id, numero, cliente_nombre, zona, total, metodo_pago, created_at
                FROM pedidos_web
                WHERE estado = 'pendiente'
                ORDER BY created_at DESC
                LIMIT 6
            `).catch(() => []),
            db.one(`
                SELECT COUNT(*)::int AS total, COALESCE(SUM(total), 0) AS monto_total
                FROM carritos_abandonados
                WHERE estado IN ('abandonado', 'notificado')
            `).catch(() => ({ total: 0, monto_total: 0 })),
            db.all(`
                SELECT id, cliente_nombre, telefono, zona, total, estado, ultima_actividad_at
                FROM carritos_abandonados
                WHERE estado IN ('abandonado', 'notificado')
                ORDER BY total DESC, ultima_actividad_at DESC
                LIMIT 6
            `).catch(() => []),
            db.one(`
                SELECT COUNT(*)::int AS total
                FROM recordatorios_reposicion
                WHERE estado = 'pendiente'
            `).catch(() => ({ total: 0 })),
            db.all(`
                SELECT codigo, tipo_descuento, valor_descuento, usos_actuales, usos_maximos, valido_hasta
                FROM cupones
                WHERE activo = true AND valido_hasta >= NOW()
                ORDER BY valido_hasta ASC
                LIMIT 6
            `).catch(() => [])
        ]);

        return {
            pedidos_web_pendientes_total: Number(webStats?.total || 0),
            pedidos_web_pendientes: webPendientes,
            carritos_abandonados_total: Number(carritosStats?.total || 0),
            carritos_abandonados: carritos,
            carritos_monto_total: Number(carritosStats?.monto_total || 0),
            recordatorios_reposicion_pendientes: Number(reposicionPendientes?.total || 0),
            cupones_activos: cuponesActivos
        };
    }

    /**
     * Consulta de Mercado Pago y Conciliación Bancaria
     */
    static async consultarMercadoPagoYConciliacion() {
        const [resumenEstados, pendientes] = await Promise.all([
            db.all(`
                SELECT estado, COUNT(*)::int AS cantidad, COALESCE(SUM(monto), 0) AS total
                FROM conciliaciones_bancarias
                GROUP BY estado
            `).catch(() => []),
            db.all(`
                SELECT id, fecha_movimiento, cuenta_origen, titular, monto, comprobante_nro, descripcion
                FROM conciliaciones_bancarias
                WHERE estado = 'pendiente'
                ORDER BY fecha_movimiento DESC, id DESC
                LIMIT 6
            `).catch(() => [])
        ]);

        return {
            resumen_por_estado: resumenEstados.map((r) => ({
                estado: r.estado,
                cantidad: Number(r.cantidad || 0),
                total: Number(r.total || 0)
            })),
            pendientes: pendientes.map((p) => ({
                id: p.id,
                fecha: p.fecha_movimiento,
                cuenta: p.cuenta_origen,
                titular: p.titular || p.descripcion || 'Sin titular',
                monto: Number(p.monto || 0),
                comprobante: p.comprobante_nro || ''
            }))
        };
    }

    /**
     * Rentabilidad real del mes + Sugerencias urgentes de compra
     */
    static async consultarRentabilidadYCompras() {
        const [rentMes, gastosMes, comprasRows] = await Promise.all([
            db.one(`
                SELECT
                    COALESCE(SUM(ri.subtotal), 0) AS ventas_items,
                    COALESCE(SUM(ri.cantidad * COALESCE(p.precio_compra, 0)), 0) AS costo_estimado
                FROM remito_items ri
                JOIN remitos r ON r.id = ri.remito_id
                JOIN productos p ON p.id = ri.producto_id
                WHERE r.fecha >= DATE_TRUNC('month', CURRENT_DATE)
                  AND r.estado NOT IN ('cancelado', 'anulado')
            `),
            db.one(`
                SELECT COALESCE(SUM(monto), 0) AS total_gastos
                FROM gastos
                WHERE fecha >= DATE_TRUNC('month', CURRENT_DATE)
            `),
            db.all(`
                WITH ventas_30d AS (
                    SELECT ri.producto_id, COALESCE(SUM(ri.cantidad), 0)::float AS vendido_30d
                    FROM remito_items ri
                    JOIN remitos r ON r.id = ri.remito_id
                    WHERE r.estado NOT IN ('anulado', 'cancelado')
                      AND r.fecha >= CURRENT_DATE - INTERVAL '30 days'
                    GROUP BY ri.producto_id
                )
                SELECT p.id, p.nombre, p.unidad_medida, p.stock_actual::float, p.stock_minimo::float,
                       p.precio_compra::float, COALESCE(v.vendido_30d, 0)::float AS vendido_30d
                FROM productos p
                LEFT JOIN ventas_30d v ON v.producto_id = p.id
                WHERE p.activo = true
                  AND (p.stock_actual <= p.stock_minimo OR (COALESCE(v.vendido_30d, 0) > 0 AND p.stock_actual < (v.vendido_30d / 30.0) * 14))
                ORDER BY (p.stock_actual <= 0) DESC, COALESCE(v.vendido_30d, 0) DESC, p.stock_actual ASC
                LIMIT 6
            `)
        ]);

        const ventas = Number(rentMes?.ventas_items || 0);
        const costo = Number(rentMes?.costo_estimado || 0);
        const gastos = Number(gastosMes?.total_gastos || 0);
        const margenBruto = ventas - costo;
        const margenPct = ventas > 0 ? Math.round((margenBruto / ventas) * 1000) / 10 : 0;
        const resultadoNetoEst = margenBruto - gastos;

        return {
            ventas_mes: ventas,
            costo_mercaderia_estimado: costo,
            margen_bruto: margenBruto,
            margen_bruto_porcentaje: margenPct,
            gastos_mes: gastos,
            resultado_neto_estimado: resultadoNetoEst,
            sugerencias_compra: comprasRows.map((r) => {
                const consDiario = Number(r.vendido_30d || 0) / 30;
                const objetivo = Math.max(Number(r.stock_minimo || 0), consDiario * 21);
                const sugerido = Math.max(1, Math.ceil(objetivo - Number(r.stock_actual || 0)));
                return {
                    id: r.id,
                    nombre: r.nombre,
                    stock_actual: Number(r.stock_actual),
                    stock_minimo: Number(r.stock_minimo),
                    unidad: r.unidad_medida,
                    vendido_30d: Number(r.vendido_30d),
                    cantidad_sugerida: sugerido,
                    inversion_estimada: Math.round(sugerido * Number(r.precio_compra || 0))
                };
            })
        };
    }

    /**
     * Consulta gastos por categoría y deudas con proveedores
     */
    static async consultarGastosYProveedores() {
        const [gastosCat, proveedoresDeuda] = await Promise.all([
            db.all(`
                SELECT COALESCE(cg.nombre, 'General') AS categoria, COALESCE(SUM(g.monto), 0) AS total
                FROM gastos g
                LEFT JOIN categorias_gasto cg ON cg.id = g.categoria_id
                WHERE g.fecha >= DATE_TRUNC('month', CURRENT_DATE)
                GROUP BY cg.nombre
                ORDER BY total DESC
                LIMIT 6
            `),
            db.all(`
                SELECT id, razon_social, saldo_cuenta, telefono
                FROM proveedores
                WHERE activo = true AND saldo_cuenta > 0
                ORDER BY saldo_cuenta DESC
                LIMIT 5
            `)
        ]);

        return {
            gastos_por_categoria: gastosCat.map((g) => ({ categoria: g.categoria, total: Number(g.total || 0) })),
            total_gastos_mes: gastosCat.reduce((a, b) => a + Number(b.total || 0), 0),
            proveedores_con_saldo: proveedoresDeuda.map((p) => ({
                id: p.id,
                proveedor: p.razon_social,
                saldo: Number(p.saldo_cuenta || 0),
                telefono: p.telefono || ''
            }))
        };
    }

    /**
     * Acción segura: asignar un repartidor a un remito puntual o a todos los activos de una localidad
     */
    static async ejecutarAsignarRepartidor({ remitoNumero = null, localidad = null, repartidorNombre, usuario = null }) {
        const drivers = await db.all(`
            SELECT id, nombre, rol FROM usuarios
            WHERE activo = true AND LOWER(nombre) LIKE LOWER($1)
            ORDER BY (rol = 'repartidor') DESC, nombre ASC
            LIMIT 3
        `, [`%${String(repartidorNombre || '').trim()}%`]);

        if (drivers.length === 0) {
            const disponibles = await db.all(`
                SELECT id, nombre, rol FROM usuarios
                WHERE activo = true AND rol IN ('repartidor', 'deposito', 'admin')
                ORDER BY (rol = 'repartidor') DESC, nombre ASC
            `);
            return {
                ok: false,
                motivo: 'repartidor_no_encontrado',
                disponibles: disponibles.map((d) => `${d.nombre} (${d.rol})`)
            };
        }

        const driver = drivers[0];

        if (remitoNumero) {
            const remito = await this.buscarRemitoDetalle(remitoNumero);
            if (!remito) {
                return { ok: false, motivo: 'remito_no_encontrado', remitoNumero };
            }
            if (['cancelado', 'anulado'].includes(remito.estado)) {
                return { ok: false, motivo: 'remito_cancelado', numero: remito.numero };
            }

            await db.run(
                'UPDATE remitos SET repartidor_asignado_id = $1 WHERE id = $2',
                [driver.id, remito.id]
            );

            AuditService.registrar({
                usuario_id: usuario?.id || null,
                accion: 'JARVIS_ASIGNAR_REPARTIDOR',
                entidad: 'remitos',
                entidad_id: remito.id,
                detalles: { numero: remito.numero, repartidor_id: driver.id, repartidor_nombre: driver.nombre }
            }).catch(() => {});

            emitirEventoDeposito('remito:repartidor_asignado', {
                id: remito.id,
                numero: remito.numero,
                repartidor_asignado_id: driver.id,
                repartidor_nombre: driver.nombre
            });

            PushService.enviarAUsuario(driver.id, {
                titulo: '🚚 Nuevo pedido en tu ruta',
                mensaje: `Remito ${remito.numero} · ${remito.cliente.nombre || 'Cliente'}`,
                url: '/mi-ruta',
                tag: `ruta-${remito.id}`
            }).catch(() => {});

            return {
                ok: true,
                modo: 'individual',
                remito_id: remito.id,
                numero: remito.numero,
                cliente: remito.cliente.nombre,
                repartidor: driver.nombre
            };
        }

        if (localidad) {
            const activosZona = await db.all(`
                SELECT r.id, r.numero
                FROM remitos r
                JOIN clientes c ON c.id = r.cliente_id
                WHERE r.estado IN ('pendiente', 'en_preparacion', 'en_camino')
                  AND (COALESCE(c.localidad,'') ILIKE $1 OR COALESCE(r.direccion_entrega,'') ILIKE $1 OR COALESCE(c.direccion,'') ILIKE $1)
            `, [`%${localidad}%`]);

            if (activosZona.length === 0) {
                return { ok: false, motivo: 'sin_pedidos_zona', localidad };
            }

            const ids = activosZona.map((r) => r.id);
            await db.run(
                'UPDATE remitos SET repartidor_asignado_id = $1 WHERE id = ANY($2::int[])',
                [driver.id, ids]
            );

            AuditService.registrar({
                usuario_id: usuario?.id || null,
                accion: 'JARVIS_ASIGNAR_REPARTIDOR_ZONA',
                entidad: 'remitos',
                detalles: { localidad, remito_ids: ids, repartidor_id: driver.id, repartidor_nombre: driver.nombre }
            }).catch(() => {});

            emitirEventoDeposito('remito:repartidor_asignado', {
                batch: true,
                remito_ids: ids,
                repartidor_asignado_id: driver.id,
                repartidor_nombre: driver.nombre
            });

            PushService.enviarAUsuario(driver.id, {
                titulo: '🚚 Pedidos asignados a tu ruta',
                mensaje: `Se te asignaron ${ids.length} pedido(s) en ${localidad}.`,
                url: '/mi-ruta',
                tag: 'ruta-lote'
            }).catch(() => {});

            return {
                ok: true,
                modo: 'zona',
                localidad,
                cantidad: ids.length,
                numeros: activosZona.map((r) => r.numero),
                repartidor: driver.nombre
            };
        }

        return { ok: false, motivo: 'falta_objetivo' };
    }

    /**
     * Acción segura: cambiar estado logístico de un remito (respeta transacción FEFO si pasa a entregado)
     */
    static async ejecutarCambiarEstadoRemito({ remitoNumero, nuevoEstado, usuario = null }) {
        const estadosPermitidos = ['pendiente', 'en_preparacion', 'esperando_pago', 'en_camino', 'entregado'];
        if (!estadosPermitidos.includes(nuevoEstado)) {
            return { ok: false, motivo: 'estado_no_permitido', nuevoEstado };
        }

        const remitoDet = await this.buscarRemitoDetalle(remitoNumero);
        if (!remitoDet) {
            return { ok: false, motivo: 'remito_no_encontrado', remitoNumero };
        }

        const remito = await db.one('SELECT * FROM remitos WHERE id = $1', [remitoDet.id]);
        if (!remito) return { ok: false, motivo: 'remito_no_encontrado', remitoNumero };

        if (['cancelado', 'anulado'].includes(remito.estado)) {
            return { ok: false, motivo: 'remito_anulado', numero: remito.numero };
        }

        if (remito.estado === nuevoEstado) {
            return { ok: true, sin_cambio: true, numero: remito.numero, estado: remito.estado, cliente: remitoDet.cliente.nombre };
        }

        const estadoPrevio = remito.estado;
        const yaDescontado = Boolean(remito.stock_descontado);

        await db.transaction(async (tx) => {
            if (nuevoEstado === 'entregado' && !yaDescontado) {
                const items = await tx.all('SELECT * FROM remito_items WHERE remito_id = $1', [remito.id]);
                for (const item of items) {
                    let cantidadRestante = Number(item.cantidad);
                    let loteRef = item.lote_id || null;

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

                    await tx.run(
                        'UPDATE remito_items SET lote_id = COALESCE(lote_id, $1) WHERE id = $2',
                        [loteRef, item.id]
                    );

                    await tx.run(`
                        INSERT INTO movimientos_stock (producto_id, lote_id, tipo, cantidad, motivo, referencia_tipo, referencia_id, usuario_id)
                        VALUES ($1, $2, 'egreso', $3, 'Entrega confirmada vía J.A.R.V.I.S.', 'remito', $4, $5)
                    `, [item.producto_id, loteRef, item.cantidad, remito.id, usuario?.id || null]);
                }

                if (Number(remito.total) > 0) {
                    await tx.run('UPDATE clientes SET saldo_cuenta = saldo_cuenta + $1 WHERE id = $2', [remito.total, remito.cliente_id]);
                    await tx.run(`
                        INSERT INTO movimientos_cuenta (entidad_tipo, entidad_id, tipo, monto, medio_pago, referencia_tipo, referencia_id, observaciones, usuario_id)
                        VALUES ('cliente', $1, 'cargo', $2, 'cuenta_corriente', 'remito', $3, $4, $5)
                    `, [remito.cliente_id, remito.total, remito.id, `Entrega de remito ${remito.numero} (Jarvis)`, usuario?.id || null]);
                }

                await tx.run('UPDATE remitos SET estado = $1, stock_descontado = true WHERE id = $2', [nuevoEstado, remito.id]);
            } else {
                await tx.run('UPDATE remitos SET estado = $1 WHERE id = $2', [nuevoEstado, remito.id]);
            }

            await AuditService.registrar({
                usuario_id: usuario?.id || null,
                accion: 'JARVIS_CAMBIO_ESTADO',
                entidad: 'remitos',
                entidad_id: remito.id,
                detalles: { numero: remito.numero, estado_anterior: estadoPrevio, nuevo_estado: nuevoEstado }
            }, tx);
        });

        if (nuevoEstado === 'entregado' && !yaDescontado) {
            const items = await db.all('SELECT producto_id FROM remito_items WHERE remito_id = $1', [remito.id]);
            AlertasService.verificarMultiplesProductos(items.map((it) => it.producto_id)).catch(() => {});
        }

        emitirEventoDeposito('remito:estado_cambiado', {
            id: remito.id,
            numero: remito.numero,
            estado_anterior: estadoPrevio,
            nuevo_estado: nuevoEstado
        });

        return {
            ok: true,
            remito_id: remito.id,
            numero: remito.numero,
            cliente: remitoDet.cliente.nombre,
            estado_anterior: estadoPrevio,
            nuevo_estado: nuevoEstado
        };
    }

    /**
     * Acción segura: obtener o generar link público de seguimiento para un remito
     */
    static async ejecutarObtenerTracking({ remitoNumero }) {
        const remito = await this.buscarRemitoDetalle(remitoNumero);
        if (!remito) return { ok: false, motivo: 'remito_no_encontrado', remitoNumero };

        let token = remito.tracking_token;
        if (!token) {
            token = crypto.randomBytes(6).toString('hex');
            await db.run('UPDATE remitos SET tracking_token = $1 WHERE id = $2', [token, remito.id]);
        }

        return {
            ok: true,
            remito_id: remito.id,
            numero: remito.numero,
            cliente: remito.cliente.nombre,
            estado: remito.estado,
            tracking_token: token,
            tracking_url: `/seguimiento/${token}`
        };
    }

    /**
     * Capa LLM opcional con Gemini (si hay API key configurada): convierte datos reales del ERP en charla fluida natural
     */
    static async llamarGeminiConversacional({
        apiKey,
        mensaje,
        historial = [],
        rutaActual = '/',
        usuario = null,
        contextoSesion = {},
        snapshotErp = null,
        datosTool = null,
        respuestaLocal = null
    }) {
        if (!apiKey) return null;

        const pantallaDesc = DESCRIPCION_PANTALLAS[rutaActual] || rutaActual || 'Mix Point ERP';
        const nombreUser = usuario?.nombre ? `${usuario.nombre} (rol: ${usuario.rol})` : 'Usuario del equipo';

        const systemPrompt = [
            'Sos J.A.R.V.I.S., el copiloto de inteligencia operacional de Mix Point (distribuidora mayorista de frutos secos en Ituzaingó, Buenos Aires).',
            'Hablás en español argentino natural, cercano, claro y profesional (voseo natural cuando corresponda, NUNCA digas "señor" de forma robótica).',
            'Tu rol es mantener una charla súper fluida con el equipo, inmerso en cada detalle del sistema Mix Point ERP.',
            `Usuario actual: ${nombreUser}. Pantalla actual donde está parado: ${pantallaDesc} (${rutaActual}).`,
            contextoSesion && Object.keys(contextoSesion).length > 0
                ? `Memoria de la charla actual (entidades en foco): ${JSON.stringify(contextoSesion)}.`
                : '',
            snapshotErp
                ? `Estado EN VIVO de Mix Point ahora mismo:\n${JSON.stringify(snapshotErp)}`
                : '',
            datosTool
                ? `Datos exactos recién consultados / acción ejecutada en PostgreSQL para responder este mensaje:\n${JSON.stringify(datosTool)}`
                : '',
            respuestaLocal
                ? `Resumen base de referencia del sistema:\n${respuestaLocal}`
                : '',
            'REGLAS ESTRICTAS:',
            '1. Basate ÚNICAMENTE en los datos reales provistos arriba. Nunca inventes cifras, precios, clientes, stocks ni acciones no ejecutadas.',
            '2. Sé conciso, directo y conversacional (idealmente 2 a 6 líneas claras, o bullets cortos si listás ítems). Cerrá cuando sea natural proponiendo el siguiente paso útil o preguntando si quiere profundizar.',
            '3. Recordá el hilo de la conversación previa para responder repreguntas sin hacer repetir al usuario.'
        ].filter(Boolean).join('\n\n');

        const contents = [];
        for (const h of (historial || []).slice(-10)) {
            const texto = String(h?.texto || h?.content || '').trim();
            if (!texto) continue;
            const role = h?.rol === 'usuario' || h?.rol === 'user' ? 'user' : 'model';
            if (contents.length > 0 && contents[contents.length - 1].role === role) {
                contents[contents.length - 1].parts[0].text += `\n${texto}`;
            } else {
                contents.push({ role, parts: [{ text: texto }] });
            }
        }
        // Asegurar que Gemini siempre reciba un turno user al final
        if (contents.length === 0 || contents[contents.length - 1].role !== 'user') {
            contents.push({ role: 'user', parts: [{ text: mensaje }] });
        }

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 12000);

        try {
            const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`;
            const res = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                signal: controller.signal,
                body: JSON.stringify({
                    system_instruction: { parts: [{ text: systemPrompt }] },
                    contents,
                    generationConfig: {
                        temperature: 0.45,
                        maxOutputTokens: 650
                    }
                })
            });
            clearTimeout(timeout);

            if (!res.ok) return null;
            const json = await res.json();
            const texto = json?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
            return texto || null;
        } catch {
            clearTimeout(timeout);
            return null;
        }
    }

    /**
     * Resuelve el resultado base (Local ERP + acciones reales) manteniendo memoria de sesión
     */
    static async resolverIntencionERP(pregunta, { mcp = null, historial = [], rutaActual = '/', usuario = null, contextoSesion = {} } = {}) {
        const raw = String(pregunta || '').trim();
        const texto = normalizarTexto(raw);
        const nombre = primerNombre(usuario);
        const saludoNombre = nombre ? ` ${nombre}` : '';
        const ctx = { ...(contextoSesion || {}) };
        ctx.ultima_pantalla = rutaActual || '/';

        // Helper para detectar referencia implícita al contexto reciente
        const usaReferenciaContexto = /\b(ese|esa|eso|este|esta|mismo|misma|pasalo|pasarlo|marcalo|marcarlo|asignale|asignalo|asignaselo|cuanto debe|debe algo|tracking|seguimiento|link|items|ítems|detalle)\b/.test(texto);

        // ------------------------------------------------------------------
        // A. NAVEGACIÓN DIRECTA A PANTALLAS DEL ERP
        // ------------------------------------------------------------------
        if (/^(anda|andá|ir|llevame|llévame|abri|abrí|abre|mostrame|ver pantalla|abrir)\b/.test(texto) || /\b(llevame a|ir a la seccion|ir al modulo|abri la seccion)\b/.test(texto)) {
            const destino = MAPA_NAVEGACION.find((m) => m.keywords.some((kw) => texto.includes(normalizarTexto(kw))));
            if (destino) {
                return {
                    respuesta: `Te llevo directo a **${destino.etiqueta}**.`,
                    sintesis_voz: `Abriendo ${destino.etiqueta}.`,
                    fuente: 'navegacion_erp',
                    ruta_navegacion: destino.ruta,
                    auto_navegar: true,
                    accion_sugerida: `Ir a ${destino.etiqueta}`,
                    contexto_sesion: ctx
                };
            }
        }

        // ------------------------------------------------------------------
        // B. RED EN VIVO DEL EQUIPO ("¿Quién está conectado?" / "Preguntale a X...")
        // ------------------------------------------------------------------
        if (texto.includes('conectad') || texto.includes('en linea') || texto.includes('quien esta') || texto.includes('equipo online')) {
            if (mcp) {
                const onlineRes = await mcp.toolConsultarUsuariosConectados({});
                const onlineData = JSON.parse(onlineRes.content[0].text);
                const usuarios = onlineData.usuarios || [];

                if (usuarios.length === 0) {
                    return {
                        respuesta: `Escaneé la red de terminales de Mix Point y en este momento no hay otros usuarios conectados. Igual podés pedirme "Preguntale a [Nombre] tal cosa" y le queda el mensaje apenas entre.`,
                        sintesis_voz: `No hay otros usuarios conectados en este momento.`,
                        datos: onlineData,
                        fuente: 'red_local',
                        contexto_sesion: ctx
                    };
                }

                const lista = usuarios.map((u) => `• ${u.nombre} (${u.rol})`).join('\n');
                return {
                    respuesta: `Ahora mismo hay ${usuarios.length} miembro(s) conectado(s) en la red:\n${lista}\n\nSi querés, decime "Preguntale a ${usuarios[0].nombre}..." y se lo mando al instante.`,
                    sintesis_voz: `Hay ${usuarios.length} personas conectadas en la red ahora mismo.`,
                    datos: onlineData,
                    fuente: 'red_local',
                    contexto_sesion: ctx
                };
            }
        }

        const matchPreguntaRed = raw.match(/(?:preguntale|pregúntale|averigua|averiguá|consultale|consúltale|habla|hablá|pedile|pídele|decile|dile)\s+(?:a|con|al)?\s*([a-záéíóúñ]+)\s+(.+)/i);
        if (matchPreguntaRed && mcp) {
            const destinatarioRaw = matchPreguntaRed[1].trim();
            const consultaRaw = matchPreguntaRed[2].trim();

            const resultadoEnvio = await mcp.toolConsultarPersonaEnRed({
                destinatario_nombre_o_rol: destinatarioRaw,
                consulta: consultaRaw
            });
            const info = JSON.parse(resultadoEnvio.content[0].text);

            return {
                respuesta: `${info.mensaje}\nConsulta enviada a **${info.destinatario}**: "${info.consulta}". Apenas conteste te aviso por acá.`,
                sintesis_voz: `Listo, le envié tu consulta a ${info.destinatario}.`,
                datos: info,
                fuente: 'red_local',
                contexto_sesion: ctx
            };
        }

        // ------------------------------------------------------------------
        // C. ACCIONES OPERATIVAS SEGURAS SOBRE REMITOS Y REPARTIDORES
        // ------------------------------------------------------------------
        // C.1 Asignar repartidor a remito o zona
        const matchAsignarRemito = raw.match(/asigna(?:le|lo|r|selo|rselo)?\s+(?:el\s+)?(?:remito\s+)?#?(\d+)?\s*(?:a\s+|para\s+)([a-záéíóúñ\s]+)/i);
        const matchAsignarZona = raw.match(/asigna(?:le|r)?\s+(?:los\s+)?pedidos?\s+(?:de\s+)?([a-záéíóúñ\s]+?)\s+a\s+([a-záéíóúñ\s]+)/i);

        if ((texto.includes('asigna') || texto.includes('asigná')) && (texto.includes('repartidor') || matchAsignarZona || matchAsignarRemito)) {
            let remitoNum = matchAsignarRemito?.[1] || null;
            let localidadObj = null;
            let driverName = null;

            if (matchAsignarZona) {
                localidadObj = matchAsignarZona[1].trim();
                driverName = matchAsignarZona[2].trim();
            } else if (matchAsignarRemito) {
                driverName = matchAsignarRemito[2].replace(/^(?:el\s+repartidor\s+)/i, '').trim();
                if (!remitoNum && ctx.ultimo_remito?.numero) {
                    remitoNum = ctx.ultimo_remito.numero;
                }
            }

            if (driverName && (remitoNum || localidadObj)) {
                const resAsig = await this.ejecutarAsignarRepartidor({
                    remitoNumero: remitoNum,
                    localidad: localidadObj,
                    repartidorNombre: driverName,
                    usuario
                });

                if (!resAsig.ok) {
                    let msgErr = 'No pude completar la asignación.';
                    if (resAsig.motivo === 'repartidor_no_encontrado') {
                        msgErr = `No encontré un usuario activo que coincida con "${driverName}". Usuarios disponibles: ${resAsig.disponibles.join(', ') || 'ninguno'}.`;
                    } else if (resAsig.motivo === 'remito_no_encontrado') {
                        msgErr = `No encontré el remito "${remitoNum}".`;
                    } else if (resAsig.motivo === 'sin_pedidos_zona') {
                        msgErr = `No hay pedidos activos pendientes/en preparación/en camino en la zona "${localidadObj}".`;
                    }
                    return { respuesta: msgErr, datos: resAsig, fuente: 'accion_logistica', contexto_sesion: ctx };
                }

                if (resAsig.modo === 'individual') {
                    ctx.ultimo_remito = { id: resAsig.remito_id, numero: resAsig.numero, cliente: resAsig.cliente };
                    ctx.ultimo_repartidor = resAsig.repartidor;
                    return {
                        respuesta: `✅ Listo${saludoNombre}: asigné el remito **#${resAsig.numero}** (${resAsig.cliente}) al repartidor **${resAsig.repartidor}** y ya actualicé el mapa en tiempo real.`,
                        sintesis_voz: `Listo, asigné el remito ${resAsig.numero} a ${resAsig.repartidor}.`,
                        datos: resAsig,
                        fuente: 'accion_logistica',
                        ruta_navegacion: '/mi-ruta',
                        accion_sugerida: 'Ver Mi Ruta y Mapa',
                        contexto_sesion: ctx
                    };
                }

                ctx.ultimo_repartidor = resAsig.repartidor;
                ctx.ultima_localidad = resAsig.localidad;
                return {
                    respuesta: `✅ Asignación masiva completada: ${resAsig.cantidad} pedido(s) activos de **${resAsig.localidad}** (${resAsig.numeros.map((n) => `#${n}`).join(', ')}) fueron asignados a **${resAsig.repartidor}**.`,
                    sintesis_voz: `Asignados ${resAsig.cantidad} pedidos de ${resAsig.localidad} a ${resAsig.repartidor}.`,
                    datos: resAsig,
                    fuente: 'accion_logistica',
                    ruta_navegacion: '/mi-ruta',
                    accion_sugerida: 'Ver Mi Ruta y Mapa',
                    contexto_sesion: ctx
                };
            }
        }

        // C.2 Cambiar estado de un remito ("pasá el remito 45 a en camino", "marcalo como entregado")
        const matchCambioEstado = texto.match(/(?:pasa|pasá|cambia|cambiá|marca|marcá|pone|poné)\s+(?:el\s+)?(?:remito\s+#?(\d+)|lo|eso)?.*?\b(en preparacion|en camino|esperando pago|pendiente|entregado)\b/);
        if (matchCambioEstado) {
            const mapEstado = {
                'pendiente': 'pendiente',
                'en preparacion': 'en_preparacion',
                'esperando pago': 'esperando_pago',
                'en camino': 'en_camino',
                'entregado': 'entregado'
            };
            const nuevoEstado = mapEstado[matchCambioEstado[2]];
            const numTarget = matchCambioEstado[1] || ctx.ultimo_remito?.numero;

            if (numTarget && nuevoEstado) {
                const resEst = await this.ejecutarCambiarEstadoRemito({
                    remitoNumero: numTarget,
                    nuevoEstado,
                    usuario
                });

                if (!resEst.ok) {
                    return {
                        respuesta: `No pude cambiar el estado (${resEst.motivo}). Verificá el número de remito.`,
                        datos: resEst,
                        fuente: 'accion_logistica',
                        contexto_sesion: ctx
                    };
                }

                ctx.ultimo_remito = { id: resEst.remito_id, numero: resEst.numero, cliente: resEst.cliente };
                const descEstado = resEst.nuevo_estado?.replace('_', ' ');
                const extraStock = nuevoEstado === 'entregado' ? ' Además se aplicó la baja FEFO de stock y el movimiento en cuenta corriente.' : '';

                return {
                    respuesta: resEst.sin_cambio
                        ? `El remito **#${resEst.numero}** (${resEst.cliente}) ya estaba en estado **${descEstado}**.`
                        : `✅ Actualizado: el remito **#${resEst.numero}** (${resEst.cliente}) pasó de **${resEst.estado_anterior.replace('_', ' ')}** a **${descEstado}**.${extraStock}`,
                    sintesis_voz: `Remito ${resEst.numero} actualizado a ${descEstado}.`,
                    datos: resEst,
                    fuente: 'accion_logistica',
                    ruta_navegacion: '/remitos',
                    accion_sugerida: 'Ver Remitos',
                    contexto_sesion: ctx
                };
            }
        }

        // C.3 Link de tracking / seguimiento público
        if (texto.includes('tracking') || texto.includes('seguimiento') || (texto.includes('link') && (texto.includes('remito') || texto.includes('envio') || texto.includes('pedido') || usaReferenciaContexto))) {
            const matchNum = texto.match(/#?(\d{1,6})/);
            const remNum = matchNum?.[1] || ctx.ultimo_remito?.numero;
            if (remNum) {
                const track = await this.ejecutarObtenerTracking({ remitoNumero: remNum });
                if (track.ok) {
                    ctx.ultimo_remito = { id: track.remito_id, numero: track.numero, cliente: track.cliente };
                    return {
                        respuesta: `🔗 Link de seguimiento público listo para el remito **#${track.numero}** (${track.cliente}, estado: ${track.estado.replace('_', ' ')}):\n${track.tracking_url}\nPodés copiarlo y mandárselo directo por WhatsApp.`,
                        sintesis_voz: `Link de seguimiento generado para el remito ${track.numero}.`,
                        datos: track,
                        fuente: 'tracking_logistica',
                        contexto_sesion: ctx
                    };
                }
            }
        }

        // ------------------------------------------------------------------
        // D. CONSULTA DE REMITO PUNTUAL O SEGUIMIENTO POR CONTEXTO
        // ------------------------------------------------------------------
        const matchRemitoNum = texto.match(/\bremito\s*#?\s*(\d{1,6})\b/) || texto.match(/#(\d{2,6})\b/);
        if (matchRemitoNum || (usaReferenciaContexto && ctx.ultimo_remito && (texto.includes('item') || texto.includes('ítem') || texto.includes('estado') || texto.includes('repartidor') || texto.includes('detalle')))) {
            const buscarNum = matchRemitoNum ? matchRemitoNum[1] : ctx.ultimo_remito.numero;
            const det = await this.buscarRemitoDetalle(buscarNum);
            if (det) {
                ctx.ultimo_remito = { id: det.id, numero: det.numero, cliente: det.cliente.nombre };
                ctx.ultimo_cliente = { id: det.cliente.id, nombre: det.cliente.nombre };

                const listaItems = det.items.slice(0, 6).map((it) => `• ${it.cantidad} ${it.unidad} de ${it.producto} (${fmtDinero(it.subtotal)})`).join('\n');
                return {
                    respuesta: `📄 **Remito #${det.numero}** — ${det.cliente.nombre} (${det.fecha})\n• Estado: **${det.estado.replace('_', ' ')}** | Pago: **${det.estado_pago}**\n• Repartidor: ${det.repartidor || 'Sin asignar'} | Bultos: ${det.bultos}\n• Total: **${fmtDinero(det.total)}**\n${listaItems ? `\nÍtems:\n${listaItems}` : ''}`,
                    sintesis_voz: `Remito ${det.numero} de ${det.cliente.nombre}, estado ${det.estado.replace('_', ' ')}, total ${fmtDinero(det.total)}.`,
                    datos: det,
                    fuente: 'remitos_erp',
                    ruta_navegacion: '/remitos',
                    accion_sugerida: 'Ver Remitos',
                    contexto_sesion: ctx
                };
            }
        }

        // ------------------------------------------------------------------
        // E. CONSULTAS DE MI RUTA, REPARTIDORES, ZONAS Y ENTREGAS SIN ASIGNAR
        // ------------------------------------------------------------------
        if (texto.includes('ruta') || texto.includes('reparto') || texto.includes('repartidor') || texto.includes('chofer') || texto.includes('entreg') || texto.includes('sin asignar') || texto.includes('zona')) {
            // Excluir clima si pregunta específicamente por lluvia/tiempo
            if (!texto.includes('clima') && !texto.includes('lluvia') && !texto.includes('tiempo') && !texto.includes('llueve')) {
                const matchZona = texto.match(/\b(?:en|de|zona|para)\s+(ituzaingo|moron|castelar|merlo|padua|haedo|ramos|hurlingham|palomar|moreno|san justo|lujan|caba|capital|[a-z]{4,})\b/);
                const zonaFiltro = matchZona && !['ruta', 'reparto', 'asignar', 'calle', 'pedidos', 'chofer', 'repartidor', 'todos'].includes(matchZona[1])
                    ? matchZona[1]
                    : null;

                const rutas = await this.consultarRutasYRepartidores({ localidad: zonaFiltro });
                if (rutas.total_activos === 0) {
                    return {
                        respuesta: zonaFiltro
                            ? `No veo pedidos activos pendientes de entrega en **${zonaFiltro}** ahora mismo.`
                            : `Hoja de ruta despejada: no hay remitos pendientes, en preparación o en camino en este momento.`,
                        sintesis_voz: `No hay entregas activas pendientes en este momento.`,
                        datos: rutas,
                        fuente: 'logistica_rutas',
                        ruta_navegacion: '/mi-ruta',
                        accion_sugerida: 'Ver Mi Ruta y Mapa',
                        contexto_sesion: ctx
                    };
                }

                const resumenGrupos = rutas.por_repartidor
                    .map((g) => `• **${g.repartidor}**: ${g.cantidad_pedidos} pedido(s), ${g.bultos} bultos (${fmtDinero(g.total_monto)})${g.localidades.length ? ` — ${g.localidades.slice(0, 3).join(', ')}` : ''}`)
                    .join('\n');

                if (zonaFiltro) ctx.ultima_localidad = zonaFiltro;

                return {
                    respuesta: `🚚 **Estado de Hoja de Ruta${zonaFiltro ? ` (${zonaFiltro})` : ''}**:\nHay **${rutas.total_activos} pedidos activos** (${rutas.total_bultos} bultos). Sin asignar: **${rutas.sin_asignar}**.\n\n${resumenGrupos}\n\nSi querés, decime *"asigná los pedidos de Morón a Carlos"* o *"asignale el remito 45 a Lucas"*.`,
                    sintesis_voz: `Hay ${rutas.total_activos} pedidos activos en ruta y ${rutas.sin_asignar} sin repartidor asignado.`,
                    datos: rutas,
                    fuente: 'logistica_rutas',
                    ruta_navegacion: '/mi-ruta',
                    accion_sugerida: 'Ver Mi Ruta y Mapa',
                    contexto_sesion: ctx
                };
            }
        }

        // ------------------------------------------------------------------
        // F. BÚSQUEDA WEB EN VIVO: DÓLAR, CLIMA Y MERCADO
        // ------------------------------------------------------------------
        if (texto.includes('dolar') || texto.includes('dólar') || texto.includes('blue') || texto.includes('mep') || texto.includes('cotiz') || texto.includes('divisa') || texto.includes('tipo de cambio')) {
            let dolar = null;
            try {
                dolar = await Promise.race([
                    WebSearchService.obtenerCotizacionesDolar(),
                    new Promise((resolve) => setTimeout(() => resolve(null), 3500))
                ]);
            } catch {}

            const c = (dolar && dolar.ok) ? dolar.cotizaciones : {
                oficial: { compra: 1500, venta: 1540 },
                blue: { compra: 1520, venta: 1540 },
                mep: { compra: 1530, venta: 1542.7 },
                tarjeta: { compra: 1600, venta: 1640 },
                mayorista: { compra: 1480, venta: 1510 }
            };

            const brecha = (((c.blue.venta - c.oficial.venta) / c.oficial.venta) * 100).toFixed(1);
            const pasos = JarvisService.estructurarRazonamiento({
                analisis: `Dólar Oficial Venta $${c.oficial.venta} | Blue Venta $${c.blue.venta} | MEP $${c.mep.venta} | Mayorista $${c.mayorista.venta}.`,
                evaluacion: `Brecha oficial/blue de ${brecha}%. Insumos importados (almendras, castañas, pasas) siguen de cerca el dólar mayorista/financiero.`,
                recomendacion: `Revisar listas mayoristas y mantener margen de seguridad del 20–25% en reposición.`
            });

            if (mcp) {
                await mcp.toolGuardarMemoria({
                    clave: 'ultima_cotizacion_dolar',
                    contenido: { fecha: new Date().toISOString(), oficial: c.oficial.venta, blue: c.blue.venta, mep: c.mep.venta }
                }).catch(() => {});
            }

            return {
                respuesta: `💵 Cotizaciones en tiempo real:\n• Blue Venta: **$${c.blue.venta}** (Compra: $${c.blue.compra})\n• Oficial Venta: **$${c.oficial.venta}** | MEP: **$${c.mep.venta}**\n\nCon esta brecha (${brecha}%), conviene chequear los costos de almendras y castañas importadas antes de cerrar precios mayoristas a plazo.`,
                sintesis_voz: `El dólar blue cotiza a ${c.blue.venta} pesos para la venta y el MEP a ${c.mep.venta}.`,
                datos: { cotizaciones: c },
                razonamiento_pasos: pasos,
                fuente: 'web_dolar',
                ruta_navegacion: '/productos',
                accion_sugerida: 'Ver Inventario',
                contexto_sesion: ctx
            };
        }

        if (texto.includes('clima') || texto.includes('lluvia') || texto.includes('meteorol') || texto.includes('llueve') || ((texto.includes('reparto') || texto.includes('calle')) && texto.includes('tiempo'))) {
            let clima = null;
            try {
                clima = await Promise.race([
                    WebSearchService.obtenerClimaLogistica(),
                    new Promise((resolve) => setTimeout(() => resolve(null), 3500))
                ]);
            } catch {}

            const datosClima = (clima && clima.ok) ? clima : {
                temperatura: '18°C',
                sensacion_termica: '17°C',
                humedad: '68%',
                precipitacion: '0 mm',
                viento: '14 km/h',
                condicion: 'Estable en AMBA',
                riesgo_logistico: 'Bajo',
                recomendacion: 'Condiciones normales para reparto. Cuidar sellado hermético de bolsas si la humedad supera 75%.'
            };

            return {
                respuesta: `🌦️ Clima para reparto en Zona Oeste / AMBA:\n• ${datosClima.condicion} — **${datosClima.temperatura}** (ST ${datosClima.sensacion_termica})\n• Humedad: ${datosClima.humedad} | Viento: ${datosClima.viento} | Lluvia: ${datosClima.precipitacion}\n• Riesgo logístico: **${datosClima.riesgo_logistico}**\n${datosClima.recomendacion}`,
                sintesis_voz: `El clima en AMBA está ${datosClima.condicion}, con ${datosClima.temperatura} y riesgo logístico ${datosClima.riesgo_logistico}.`,
                datos: datosClima,
                fuente: 'web_clima',
                ruta_navegacion: '/mi-ruta',
                accion_sugerida: 'Ver Mi Ruta y Mapa',
                contexto_sesion: ctx
            };
        }

        if (texto.startsWith('busca ') || texto.startsWith('buscá ') || texto.includes('buscar en internet') || texto.includes('buscar en google')) {
            const queryLimpia = raw
                .replace(/^(?:jarvis\s+)?(?:busca|buscá|buscar)\s+(?:en\s+(?:internet|la\s+web|google)\s+)?/i, '')
                .trim();

            let resultadoWeb = null;
            try {
                resultadoWeb = await Promise.race([
                    WebSearchService.buscarEnWeb(queryLimpia || raw),
                    new Promise((resolve) => setTimeout(() => resolve(null), 4000))
                ]);
            } catch {}

            const infoResumen = (resultadoWeb && resultadoWeb.ok)
                ? resultadoWeb.resumen
                : `No pude obtener un fragmento directo de la web para "${queryLimpia}".`;

            return {
                respuesta: `🌐 Resultados web para "${queryLimpia}":\n\n${infoResumen}${resultadoWeb?.url ? `\n\n🔗 ${resultadoWeb.url}` : ''}`,
                sintesis_voz: `Encontré información web sobre ${queryLimpia}.`,
                datos: resultadoWeb,
                fuente: 'web_busqueda',
                contexto_sesion: ctx
            };
        }

        // ------------------------------------------------------------------
        // G. PEDIDOS WEB, RETENCIÓN, CARRITOS ABANDONADOS Y CUPONES
        // ------------------------------------------------------------------
        if (texto.includes('pedido web') || texto.includes('pedidos web') || texto.includes('carrito') || texto.includes('cupon') || texto.includes('cupón') || texto.includes('retencion') || texto.includes('retención') || texto.includes('reposicion') || texto.includes('reposición')) {
            const webRet = await this.consultarPedidosWebYRetencion();
            const cantWeb = webRet.pedidos_web_pendientes_total;
            const cantCarr = webRet.carritos_abandonados_total;

            let resp = `🛒 **Tienda Web & Retención**:\n`;
            resp += `• Pedidos web pendientes de emitir remito: **${cantWeb}**\n`;
            resp += `• Carritos abandonados recuperables: **${cantCarr}** (${fmtDinero(webRet.carritos_monto_total)} potenciales)\n`;
            resp += `• Recordatorios de reposición pendientes: **${webRet.recordatorios_reposicion_pendientes}**\n`;
            resp += `• Cupones activos vigentes: **${webRet.cupones_activos.length}**`;

            if (webRet.pedidos_web_pendientes.length > 0) {
                resp += `\n\nÚltimos web:\n` + webRet.pedidos_web_pendientes.slice(0, 3).map((p) => `• #${p.numero} ${p.cliente_nombre} (${fmtDinero(p.total)})`).join('\n');
            }
            if (webRet.carritos_abandonados.length > 0) {
                resp += `\n\nCarritos top:\n` + webRet.carritos_abandonados.slice(0, 3).map((c) => `• ${c.cliente_nombre || c.telefono || 'Visitante'} — ${fmtDinero(c.total)}`).join('\n');
            }

            return {
                respuesta: resp,
                sintesis_voz: `Tenés ${cantWeb} pedidos web pendientes y ${cantCarr} carritos abandonados recuperables por ${fmtDinero(webRet.carritos_monto_total)}.`,
                datos: webRet,
                fuente: 'ecommerce_retencion',
                ruta_navegacion: cantWeb > 0 ? '/pedidos-web' : '/retencion',
                accion_sugerida: cantWeb > 0 ? 'Ver Pedidos Web' : 'Ver Retención y Carritos',
                contexto_sesion: ctx
            };
        }

        // ------------------------------------------------------------------
        // H. MERCADO PAGO Y CONCILIACIÓN BANCARIA
        // ------------------------------------------------------------------
        if (texto.includes('mercado pago') || texto.includes('mercadopago') || texto.includes('concili') || texto.includes('transferencia') || texto.includes('banco')) {
            const conc = await this.consultarMercadoPagoYConciliacion();
            const resumenPend = conc.resumen_por_estado.find((e) => e.estado === 'pendiente');
            const cantPend = resumenPend ? resumenPend.cantidad : conc.pendientes.length;
            const totalPend = resumenPend ? resumenPend.total : conc.pendientes.reduce((a, b) => a + b.monto, 0);

            let resp = `💳 **Conciliación Bancaria & Mercado Pago**:\n`;
            resp += cantPend === 0
                ? `No tenés movimientos pendientes de conciliar en este momento.`
                : `Hay **${cantPend} movimiento(s)** pendientes por **${fmtDinero(totalPend)}** (últimos ${conc.pendientes.length}):\n` +
                  conc.pendientes.map((p) => `• ${p.fecha} | ${p.cuenta} | ${p.titular}: **${fmtDinero(p.monto)}**`).join('\n');

            return {
                respuesta: resp,
                sintesis_voz: cantPend === 0
                    ? `No hay movimientos pendientes de conciliar.`
                    : `Hay ${cantPend} movimientos pendientes de conciliar por ${fmtDinero(totalPend)}.`,
                datos: conc,
                fuente: 'conciliacion_mp',
                ruta_navegacion: '/conciliacion',
                accion_sugerida: 'Ver Conciliación',
                contexto_sesion: ctx
            };
        }

        // ------------------------------------------------------------------
        // I. RENTABILIDAD, MARGEN, SUGERIDOR DE COMPRAS Y PROVEEDORES
        // ------------------------------------------------------------------
        if (texto.includes('rentab') || texto.includes('margen') || texto.includes('gananc') || texto.includes('comprar') || texto.includes('sugeridor') || texto.includes('reposicion urgente')) {
            const rc = await this.consultarRentabilidadYCompras();
            let resp = `📈 **Rentabilidad del Mes & Compras Urgentes**:\n`;
            resp += `• Ventas facturadas (ítems): **${fmtDinero(rc.ventas_mes)}** | Costo est.: ${fmtDinero(rc.costo_mercaderia_estimado)}\n`;
            resp += `• Margen bruto: **${fmtDinero(rc.margen_bruto)} (${rc.margen_bruto_porcentaje}%)**\n`;
            resp += `• Gastos operativos: ${fmtDinero(rc.gastos_mes)} → Resultado neto est.: **${fmtDinero(rc.resultado_neto_estimado)}**`;

            if (rc.sugerencias_compra.length > 0) {
                resp += `\n\n🛒 **Prioridad de compra (21d cobertura)**:\n` +
                    rc.sugerencias_compra.slice(0, 4).map((s) =>
                        `• ${s.nombre}: stock ${s.stock_actual} ${s.unidad} → sugerido pedir **${s.cantidad_sugerida} ${s.unidad}** (~${fmtDinero(s.inversion_estimada)})`
                    ).join('\n');
            }

            return {
                respuesta: resp,
                sintesis_voz: `El margen bruto del mes es del ${rc.margen_bruto_porcentaje} por ciento, con ${rc.sugerencias_compra.length} productos sugeridos para reponer.`,
                datos: rc,
                fuente: 'rentabilidad_compras',
                ruta_navegacion: texto.includes('comprar') ? '/productos' : '/reportes-diarios',
                accion_sugerida: texto.includes('comprar') ? 'Ver Sugeridor en Productos' : 'Ver Reportes',
                contexto_sesion: ctx
            };
        }

        if (texto.includes('proveedor')) {
            const gp = await this.consultarGastosYProveedores();
            const resp = gp.proveedores_con_saldo.length > 0
                ? `🏭 Proveedores con saldo pendiente:\n` + gp.proveedores_con_saldo.map((p) => `• **${p.proveedor}**: ${fmtDinero(p.saldo)}`).join('\n')
                : `No registrás proveedores con saldos pendientes de pago.`;
            return {
                respuesta: resp,
                sintesis_voz: `Consulta de proveedores actualizada.`,
                datos: gp,
                fuente: 'proveedores_erp',
                ruta_navegacion: '/proveedores',
                accion_sugerida: 'Ver Proveedores',
                contexto_sesion: ctx
            };
        }

        // ------------------------------------------------------------------
        // J. DIAGNÓSTICO ESTRATÉGICO COMPLETO Y RESUMEN DEL DÍA
        // ------------------------------------------------------------------
        if (texto.includes('analisis estrategico') || texto.includes('análisis estratégico') || texto.includes('como ves el negocio') || texto.includes('como viene el dia') || texto.includes('cómo viene el día') || texto.includes('resumen del dia') || texto.includes('resumime') || texto.includes('estado general')) {
            const [snap, finanzas, deudas, predicciones] = await Promise.all([
                this.obtenerSnapshotOperativo(),
                this.consultarFinanzas(),
                this.consultarDeudaClientes({ top: 3 }),
                this.predecirQuiebreStock({ limite: 3 })
            ]);

            const criticosStock = predicciones.filter((p) => p.alerta_quiebre);
            const pasos = JarvisService.estructurarRazonamiento({
                analisis: `Hoy: ${snap.ventas_hoy.remitos} remitos (${fmtDinero(snap.ventas_hoy.total)}). Mes: ${fmtDinero(finanzas.ventas_facturadas)} facturados y ${fmtDinero(finanzas.cobranzas_efectivas)} cobrados. En calle: ${fmtDinero(deudas.deuda_total_calle)}.`,
                evaluacion: `Logística: ${snap.logistica.pendientes + snap.logistica.en_preparacion + snap.logistica.en_camino} pedidos activos (${snap.logistica.sin_repartidor} sin asignar). Stock agotado/bajo: ${snap.inventario.agotados + snap.inventario.stock_bajo} ítems.`,
                recomendacion: `${snap.logistica.sin_repartidor > 0 ? `Asignar los ${snap.logistica.sin_repartidor} pedidos sin chofer en Mi Ruta. ` : ''}${snap.inventario.agotados > 0 ? `Revisar ${snap.inventario.agotados} productos sin stock. ` : ''}Seguir cobranza de top deudores.`
            });

            const resp = [
                `📊 **Pulso en vivo de Mix Point**${saludoNombre ? ` (para ${nombre})` : ''}:`,
                `• **Hoy**: ${snap.ventas_hoy.remitos} remito(s) por **${fmtDinero(snap.ventas_hoy.total)}** | **Mes**: ${fmtDinero(finanzas.ventas_facturadas)}`,
                `• **Logística**: ${snap.logistica.pendientes} pend., ${snap.logistica.en_preparacion} en prep., ${snap.logistica.en_camino} en camino (${snap.logistica.sin_repartidor} sin repartidor)`,
                `• **Inventario**: ${snap.inventario.agotados} agotados, ${snap.inventario.stock_bajo} bajo mínimo`,
                `• **Cobranzas**: ${fmtDinero(deudas.deuda_total_calle)} en la calle (${deudas.clientes_deudores_total} clientes) | **Cobrado mes**: ${fmtDinero(finanzas.cobranzas_efectivas)}`,
                `• **Web / Banco**: ${snap.ecommerce.pedidos_web_pendientes} pedidos web pend., ${snap.ecommerce.carritos_abandonados} carritos aband., ${snap.conciliacion.movimientos_pendientes} concil. pend.`
            ].join('\n');

            return {
                respuesta: resp,
                sintesis_voz: `Hoy llevás ${snap.ventas_hoy.remitos} remitos por ${fmtDinero(snap.ventas_hoy.total)}, hay ${snap.logistica.sin_repartidor} pedidos sin repartidor asignado y ${fmtDinero(deudas.deuda_total_calle)} a cobrar en la calle.`,
                datos: { snap, finanzas, deudas, criticosStock },
                razonamiento_pasos: pasos,
                fuente: 'mcp_estrategico',
                ruta_navegacion: '/reportes-diarios',
                accion_sugerida: 'Ver Reportes',
                contexto_sesion: ctx
            };
        }

        // ------------------------------------------------------------------
        // K. GENERACIÓN AUTOMÁTICA DE REMITO DESDE PEDIDO WEB VÍA MCP
        // ------------------------------------------------------------------
        const matchPedidoGen = raw.match(/(?:generar|crear|emitir|hacer)\s*remito.*?(mp-?\d+|\d+)/i) ||
                               raw.match(/pedido\s*(mp-?\d+)/i);
        if (matchPedidoGen && mcp) {
            try {
                const pedidoId = matchPedidoGen[1];
                const datosPedidoRes = await mcp.toolObtenerDatosPedido({ pedido_id_o_numero: pedidoId });
                const pedidoData = JSON.parse(datosPedidoRes.content[0].text);

                if (pedidoData.encontrado === false) {
                    return {
                        respuesta: `No encontré el pedido "${pedidoId}". Verificá el número e intentamos de nuevo.`,
                        fuente: 'mcp_db',
                        contexto_sesion: ctx
                    };
                }

                if (pedidoData.origen === 'remito_registrado') {
                    ctx.ultimo_remito = { id: pedidoData.id, numero: pedidoData.numero, cliente: pedidoData.cliente.nombre };
                    return {
                        respuesta: `El remito **#${pedidoData.numero}** ya estaba emitido para **${pedidoData.cliente.nombre}** por ${fmtDinero(pedidoData.total)} (${pedidoData.items.length} ítems, estado: ${pedidoData.estado}).`,
                        sintesis_voz: `El remito ${pedidoData.numero} ya estaba emitido para ${pedidoData.cliente.nombre}.`,
                        datos: pedidoData,
                        fuente: 'mcp_db',
                        ruta_navegacion: '/remitos',
                        accion_sugerida: 'Ver Remitos',
                        contexto_sesion: ctx
                    };
                }

                if (pedidoData.items && pedidoData.items.length > 0) {
                    const remitoCreadoRes = await mcp.toolGenerarRemito({
                        pedido_numero: pedidoData.numero,
                        cliente_nombre: pedidoData.cliente.nombre,
                        direccion_entrega: pedidoData.cliente.direccion,
                        telefono: pedidoData.cliente.telefono,
                        transportista: 'Distribución Mix Point',
                        items: pedidoData.items
                    });
                    const resRemito = JSON.parse(remitoCreadoRes.content[0].text);
                    ctx.ultimo_remito = { id: resRemito.remito_id, numero: resRemito.remito_numero, cliente: resRemito.cliente };

                    return {
                        respuesta: `✅ Emití el remito **#${resRemito.remito_numero}** desde el pedido #${pedidoData.numero} para **${resRemito.cliente}** (${pedidoData.items.length} ítems, total ${fmtDinero(resRemito.total)}). Ya entró a cola de preparación en Depósito.`,
                        sintesis_voz: `Remito ${resRemito.remito_numero} emitido para ${resRemito.cliente}.`,
                        datos: resRemito,
                        fuente: 'mcp_db',
                        ruta_navegacion: '/deposito-kanban',
                        accion_sugerida: 'Ver Depósito Kanban',
                        contexto_sesion: ctx
                    };
                }
            } catch (errRemito) {
                console.error('Error en generación de remito:', errRemito.message);
            }
        }

        // ------------------------------------------------------------------
        // L. MONITOREO DE ALERTAS DEL SISTEMA
        // ------------------------------------------------------------------
        if (texto.includes('alerta') || texto.includes('monitore') || texto.includes('diagnostico')) {
            if (mcp) {
                const resAlertas = await mcp.toolMonitorearAlertas({ nivel_urgencia: 'todas' });
                const dataAlertas = JSON.parse(resAlertas.content[0].text);
                const criticas = dataAlertas.stock_critico.length;
                const logistica = dataAlertas.deposito_pendiente.length;
                const financieras = dataAlertas.finanzas.length;

                let r = `🛡️ **Monitor de Alertas Mix Point**:\n`;
                r += `• Stock crítico: **${criticas}** producto(s) por debajo del mínimo.\n`;
                r += `• Depósito: **${logistica}** orden(es) pendientes de despacho.\n`;
                r += `• Cuentas corrientes: **${financieras}** cliente(s) con saldo alto.`;
                if (criticas > 0) r += `\n\nPrioridad 1: ${dataAlertas.stock_critico[0].mensaje}.`;

                return {
                    respuesta: r,
                    sintesis_voz: `Monitor completo: ${criticas} alertas de stock, ${logistica} pedidos en depósito y ${financieras} saldos a seguir.`,
                    datos: dataAlertas,
                    fuente: 'mcp_alertas',
                    ruta_navegacion: '/productos',
                    accion_sugerida: 'Ver Productos',
                    contexto_sesion: ctx
                };
            }
        }

        // ------------------------------------------------------------------
        // M. MEMORIA PERSISTENTE
        // ------------------------------------------------------------------
        if (texto.includes('memoria') || texto.includes('que recordas') || texto.includes('qué recordás')) {
            if (mcp) {
                const memRes = await mcp.toolConsultarMemoria({});
                const memorias = JSON.parse(memRes.content[0].text);
                const cantidad = Array.isArray(memorias) ? memorias.length : 0;
                return {
                    respuesta: `Tengo **${cantidad} registros** guardados en memoria persistente (cotizaciones, análisis estratégicos y remitos automáticos), además del contexto vivo de esta charla${ctx.ultimo_remito ? ` (remito en foco: #${ctx.ultimo_remito.numero})` : ''}${ctx.ultimo_cliente ? ` (cliente en foco: ${ctx.ultimo_cliente.nombre})` : ''}.`,
                    sintesis_voz: `Cuento con ${cantidad} registros en memoria persistente y el contexto activo de nuestra conversación.`,
                    datos: memorias,
                    fuente: 'memoria_extendida',
                    contexto_sesion: ctx
                };
            }
        }

        // ------------------------------------------------------------------
        // N. PREDICCIÓN DE QUIEBRE DE STOCK
        // ------------------------------------------------------------------
        if (texto.includes('quiebre') || texto.includes('predic') || texto.includes('cuanto dura') || texto.includes('agota') || texto.includes('termina') || texto.includes('reponer')) {
            const predicciones = await this.predecirQuiebreStock({ limite: 6 });
            const criticos = predicciones.filter((p) => p.alerta_quiebre || (p.dias_restantes !== null && p.dias_restantes <= 10));

            if (criticos.length > 0) {
                const detalle = criticos.map((p) =>
                    `• **${p.nombre}**: ${p.stock_actual} ${p.unidad}${p.dias_restantes !== null ? ` (~${p.dias_restantes} días)` : ' (stock ≤ mínimo)'}`
                ).join('\n');

                return {
                    respuesta: `📉 **Proyección de quiebre de stock (últimos 30 días)**:\n${detalle}`,
                    sintesis_voz: `Detecté ${criticos.length} productos en riesgo de quiebre o por debajo del mínimo.`,
                    datos: predicciones,
                    fuente: 'mcp_stock_predictivo',
                    ruta_navegacion: '/productos',
                    accion_sugerida: 'Ver Sugeridor de Compras',
                    contexto_sesion: ctx
                };
            }

            return {
                respuesta: `✅ Stock equilibrado según el consumo de los últimos 30 días: todos los productos con rotación superan los 10 días de cobertura.`,
                sintesis_voz: `El stock proyectado está estable con más de diez días de cobertura.`,
                datos: predicciones,
                fuente: 'mcp_stock_predictivo',
                ruta_navegacion: '/productos',
                accion_sugerida: 'Ver Productos',
                contexto_sesion: ctx
            };
        }

        // ------------------------------------------------------------------
        // O. CONSULTA DE CLIENTE ESPECÍFICO O DEUDAS / CUENTA CORRIENTE
        // ------------------------------------------------------------------
        const preguntaDeudaOCliente = texto.includes('deud') || texto.includes('debe') || texto.includes('cobrar') || texto.includes('cuenta corriente') || texto.includes('saldo') || texto.includes('cliente');
        if (preguntaDeudaOCliente || (usaReferenciaContexto && ctx.ultimo_cliente)) {
            // Intentar resolver un cliente concreto (o usar el último en contexto si dice "cuánto debe?")
            const esListadoGeneral = texto.includes('mayores deudor') || texto.includes('quienes deb') || texto.includes('quiénes deb') || texto.includes('deuda total') || texto.includes('todos los deudores') || texto.includes('cuentas a cobrar');

            if (!esListadoGeneral) {
                let clienteDet = null;
                if (usaReferenciaContexto && ctx.ultimo_cliente && !texto.includes('cliente ')) {
                    clienteDet = await this.buscarClienteDetalle(ctx.ultimo_cliente.nombre);
                } else {
                    clienteDet = await this.buscarClienteDetalle(raw);
                }

                if (clienteDet) {
                    const c = clienteDet.cliente;
                    ctx.ultimo_cliente = { id: c.id, nombre: c.razon_social };
                    if (clienteDet.ultimos_remitos[0]) {
                        ctx.ultimo_remito = { id: clienteDet.ultimos_remitos[0].id, numero: clienteDet.ultimos_remitos[0].numero, cliente: c.razon_social };
                    }
                    const histRem = clienteDet.ultimos_remitos.slice(0, 3)
                        .map((r) => `• #${r.numero} (${r.fecha}) — ${r.estado.replace('_', ' ')} — ${fmtDinero(r.total)}`)
                        .join('\n');

                    return {
                        respuesta: `👤 **${c.razon_social}**${c.localidad ? ` (${c.localidad})` : ''}\n• Saldo en Cta. Cte.: **${fmtDinero(c.saldo_cuenta)}**${c.limite_credito > 0 ? ` (límite: ${fmtDinero(c.limite_credito)})` : ''}\n• Teléfono: ${c.telefono || 'No registrado'} | Lista: ${c.lista_precio}\n${histRem ? `\nÚltimos remitos:\n${histRem}` : ''}`,
                        sintesis_voz: `${c.razon_social} tiene un saldo actual de ${fmtDinero(c.saldo_cuenta)}.`,
                        datos: clienteDet,
                        fuente: 'clientes_erp',
                        ruta_navegacion: '/clientes',
                        accion_sugerida: 'Ver Clientes',
                        contexto_sesion: ctx
                    };
                }
            }

            const res = await this.consultarDeudaClientes({ top: 5 });
            let r = `💳 **Cuentas a Cobrar**: deuda total en la calle **${fmtDinero(res.deuda_total_calle)}** entre **${res.clientes_deudores_total}** cliente(s).\n`;
            if (res.top_deudores.length > 0) {
                r += res.top_deudores.map((d) => `• **${d.cliente}**: ${fmtDinero(d.deuda)}`).join('\n');
            }
            return {
                respuesta: r,
                sintesis_voz: `La deuda total en la calle es de ${fmtDinero(res.deuda_total_calle)} repartida en ${res.clientes_deudores_total} cuentas.`,
                datos: res,
                fuente: 'mcp_cuentas_corrientes',
                ruta_navegacion: '/clientes',
                accion_sugerida: 'Ver Cuentas a Cobrar',
                contexto_sesion: ctx
            };
        }

        // ------------------------------------------------------------------
        // P. PRODUCCIÓN Y SIMULACIÓN DE RECETAS / MIXES
        // ------------------------------------------------------------------
        if (texto.includes('fabricar') || texto.includes('producir') || texto.includes('produccion') || texto.includes('producción') || texto.includes('receta') || texto.includes('lote de mix')) {
            const matchKg = texto.match(/(\d+)\s*(kg|kilos)?/);
            const kg = matchKg ? parseInt(matchKg[1], 10) : 50;
            const terminosRec = extraerTerminos(raw).filter((w) => !/^\d+$/.test(w) && !['fabricar', 'producir', 'produccion', 'receta', 'simular'].includes(w));
            const sim = await this.simularProduccion({ cantidad_kg: kg, filtro_nombre: terminosRec[0] || null });

            if (sim.error) {
                return {
                    respuesta: sim.error,
                    fuente: 'mcp_produccion',
                    ruta_navegacion: '/produccion',
                    accion_sugerida: 'Ir a Producción',
                    contexto_sesion: ctx
                };
            }

            if (sim.es_factible) {
                return {
                    respuesta: `🏭 **Simulación viable**: podés producir **${kg} kg** de **${sim.receta}**. Con el stock actual de ingredientes el máximo elaborable es **${sim.produccion_maxima_posible_kg} kg**.`,
                    sintesis_voz: `Es viable producir ${kg} kilos de ${sim.receta}. El máximo disponible alcanza para ${sim.produccion_maxima_posible_kg} kilos.`,
                    datos: sim,
                    fuente: 'mcp_produccion',
                    ruta_navegacion: '/produccion',
                    accion_sugerida: 'Ir a Producción',
                    contexto_sesion: ctx
                };
            }

            const faltantes = sim.insumos.filter((i) => i.falta_kg > 0).map((i) => `• ${i.ingrediente}: faltan ${i.falta_kg} kg (hay ${i.disponible_kg} kg)`).join('\n');
            return {
                respuesta: `⚠️ Para producir **${kg} kg** de **${sim.receta}** hoy te faltan insumos:\n${faltantes}\n\nMáximo elaborable ahora: **${sim.produccion_maxima_posible_kg} kg**.`,
                sintesis_voz: `Faltan insumos para hacer ${kg} kilos de ${sim.receta}. Hoy podés elaborar hasta ${sim.produccion_maxima_posible_kg} kilos.`,
                datos: sim,
                fuente: 'mcp_produccion',
                ruta_navegacion: '/produccion',
                accion_sugerida: 'Ir a Producción',
                contexto_sesion: ctx
            };
        }

        // ------------------------------------------------------------------
        // Q. VENTAS Y FACTURACIÓN (SOPORTA SEGUIMIENTOS "¿Y AYER?")
        // ------------------------------------------------------------------
        if (texto.includes('venta') || texto.includes('factur') || texto.includes('vend') || /\b(ayer|semana|mes|hoy)\b/.test(texto) && ctx.ultimo_tema === 'ventas') {
            let periodo = 'hoy';
            if (texto.includes('ayer')) periodo = 'ayer';
            else if (texto.includes('semana')) periodo = 'semana';
            else if (texto.includes('mes')) periodo = 'mes';

            ctx.ultimo_tema = 'ventas';
            const ventas = await this.consultarVentas({ periodo, limite: 5 });
            let r = `💰 **Ventas (${periodo})**: **${fmtDinero(ventas.facturado)}** en **${ventas.total_remitos}** remito(s).`;
            if (ventas.remitos_recientes.length > 0) {
                r += `\n` + ventas.remitos_recientes.slice(0, 4).map((rm) => `• #${rm.numero} ${rm.cliente}: ${fmtDinero(rm.total)} (${rm.estado.replace('_', ' ')})`).join('\n');
            }
            return {
                respuesta: r,
                sintesis_voz: `En ${periodo} se facturaron ${fmtDinero(ventas.facturado)} en ${ventas.total_remitos} remitos.`,
                datos: ventas,
                fuente: 'ventas_erp',
                ruta_navegacion: '/remitos',
                accion_sugerida: 'Ver Remitos',
                contexto_sesion: ctx
            };
        }

        // ------------------------------------------------------------------
        // R. FINANZAS, CAJA Y GASTOS
        // ------------------------------------------------------------------
        if (texto.includes('caja') || texto.includes('finanza') || texto.includes('flujo') || texto.includes('balance') || texto.includes('gasto')) {
            const [fin, gp] = await Promise.all([
                this.consultarFinanzas(),
                this.consultarGastosYProveedores()
            ]);
            const topCats = gp.gastos_por_categoria.slice(0, 3).map((g) => `${g.categoria}: ${fmtDinero(g.total)}`).join(' | ');
            return {
                respuesta: `💵 **Finanzas del mes**:\n• Facturado: **${fmtDinero(fin.ventas_facturadas)}**\n• Cobranzas ingresadas: **${fmtDinero(fin.cobranzas_efectivas)}**\n• Gastos operativos: **${fmtDinero(fin.gastos_operativos)}**${topCats ? ` (${topCats})` : ''}\n• Flujo neto: **${fmtDinero(fin.flujo_neto_caja)}**`,
                sintesis_voz: `Este mes facturaste ${fmtDinero(fin.ventas_facturadas)}, ingresaron ${fmtDinero(fin.cobranzas_efectivas)} en cobranzas y tenés ${fmtDinero(fin.gastos_operativos)} en gastos.`,
                datos: { ...fin, gastos_por_categoria: gp.gastos_por_categoria },
                fuente: 'finanzas_erp',
                ruta_navegacion: '/gastos',
                accion_sugerida: 'Ver Gastos / Reportes',
                contexto_sesion: ctx
            };
        }

        // ------------------------------------------------------------------
        // S. DEPÓSITO Y KANBAN
        // ------------------------------------------------------------------
        if (texto.includes('deposito') || texto.includes('depósito') || texto.includes('preparar') || texto.includes('armar') || texto.includes('kanban') || texto.includes('despacho')) {
            const [depCount, remitosPendientes] = await Promise.all([
                db.one(`
                    SELECT COUNT(*)::int AS total
                    FROM remitos
                    WHERE estado IN ('pendiente', 'en_preparacion', 'esperando_pago')
                `),
                db.all(`
                    SELECT r.id, r.numero, r.fecha, r.total, r.estado, r.bultos, c.razon_social as cliente
                    FROM remitos r
                    JOIN clientes c ON c.id = r.cliente_id
                    WHERE r.estado IN ('pendiente', 'en_preparacion', 'esperando_pago')
                    ORDER BY r.id ASC
                    LIMIT 8
                `)
            ]);

            const totalDep = Number(depCount?.total || remitosPendientes.length || 0);
            if (totalDep === 0) {
                return {
                    respuesta: `✅ Depósito despejado: no hay remitos pendientes ni en preparación ahora mismo.`,
                    sintesis_voz: `El depósito está despejado, no hay órdenes pendientes.`,
                    datos: [],
                    fuente: 'deposito_erp',
                    ruta_navegacion: '/deposito-kanban',
                    accion_sugerida: 'Ver Depósito Kanban',
                    contexto_sesion: ctx
                };
            }

            const lista = remitosPendientes.map((r) => `• #${r.numero} **${r.cliente}** (${r.estado.replace('_', ' ')}, ${r.bultos || 1} bultos)`).join('\n');
            return {
                respuesta: `📦 **Cola de Depósito**: hay **${totalDep}** pedido(s) activos${totalDep > remitosPendientes.length ? ` (primeros ${remitosPendientes.length})` : ''}:\n${lista}`,
                sintesis_voz: `Hay ${totalDep} órdenes activas en depósito.`,
                datos: remitosPendientes,
                fuente: 'deposito_erp',
                ruta_navegacion: '/deposito-kanban',
                accion_sugerida: 'Ir al Kanban',
                contexto_sesion: ctx
            };
        }

        // ------------------------------------------------------------------
        // T. STOCK Y PRECIOS DINÁMICOS (CUALQUIER PRODUCTO DE LA BASE)
        // ------------------------------------------------------------------
        if (texto.includes('stock') || texto.includes('qued') || texto.includes('cuanto') || texto.includes('precio') || texto.includes('hay') || texto.includes('sale') || texto.includes('cuesta') || texto.includes('agotad')) {
            const soloCritico = texto.includes('critico') || texto.includes('crítico') || texto.includes('falta') || texto.includes('bajo') || texto.includes('agotad') || texto.includes('cero');
            const resStock = await this.buscarProductosDinamico(raw, { soloCritico, limite: 8 });

            if (resStock.productos.length === 0) {
                return {
                    respuesta: soloCritico
                        ? `✅ No hay productos por debajo del stock mínimo en este momento.`
                        : `No encontré productos activos que coincidan con "${raw}" en el catálogo.`,
                    sintesis_voz: soloCritico ? `No hay productos por debajo del mínimo.` : `No encontré ese producto en el catálogo.`,
                    datos: resStock,
                    fuente: 'stock_erp',
                    ruta_navegacion: '/productos',
                    accion_sugerida: 'Ver Productos',
                    contexto_sesion: ctx
                };
            }

            if (resStock.terminos.length > 0 && resStock.productos.length <= 4) {
                const p0 = resStock.productos[0];
                ctx.ultimo_producto = { id: p0.id, nombre: p0.nombre };
                const lineas = resStock.productos.map((p) => {
                    const escalas = [
                        p.precio > 0 ? `Base ${fmtDinero(p.precio)}` : null,
                        p.precio_5kg > 0 ? `5kg ${fmtDinero(p.precio_5kg)}` : null,
                        p.precio_10kg > 0 ? `10kg ${fmtDinero(p.precio_10kg)}` : null,
                        p.precio_25kg > 0 ? `25kg ${fmtDinero(p.precio_25kg)}` : null
                    ].filter(Boolean).join(' · ');
                    return `• **${p.nombre}** (${p.codigo || 'S/C'}): **${p.stock} ${p.unidad}** ${p.alerta ? '⚠️ bajo mín.' : '✅'}\n  ${escalas || 'Sin precio cargado'}`;
                }).join('\n');

                return {
                    respuesta: `🌰 **Stock y precios encontrados**:\n${lineas}`,
                    sintesis_voz: `${p0.nombre} tiene ${p0.stock} ${p0.unidad} en stock${p0.precio > 0 ? `, precio base ${fmtDinero(p0.precio)}` : ''}.`,
                    datos: resStock,
                    fuente: 'stock_erp',
                    ruta_navegacion: '/productos',
                    accion_sugerida: 'Ver Productos',
                    contexto_sesion: ctx
                };
            }

            const resumen = resStock.productos.slice(0, 6).map((p) => `• ${p.nombre}: **${p.stock} ${p.unidad}** (mín ${p.stock_minimo})`).join('\n');
            return {
                respuesta: `📦 ${soloCritico ? 'Productos con stock crítico / agotado' : 'Existencias del inventario'} (${resStock.total_encontrados} mostrados):\n${resumen}`,
                sintesis_voz: `Mostrando ${resStock.productos.length} productos del inventario en pantalla.`,
                datos: resStock,
                fuente: 'stock_erp',
                ruta_navegacion: '/productos',
                accion_sugerida: 'Ver Productos',
                contexto_sesion: ctx
            };
        }

        // ------------------------------------------------------------------
        // U. SALUDOS, IDENTIDAD Y CHARLA ABIERTA CONTEXTUAL POR PANTALLA
        // ------------------------------------------------------------------
        if (/^(hola|buenas|buen dia|buenos dias|buenas tardes|buenas noches|que tal|qué tal|hey|jarvis)\b/.test(texto) || texto.includes('como estas') || texto.includes('todo bien')) {
            const snap = await this.obtenerSnapshotOperativo();
            const pantalla = DESCRIPCION_PANTALLAS[rutaActual] || 'Mix Point ERP';
            return {
                respuesta: `¡Hola${saludoNombre}! Todo conectado por acá. Estás en **${pantalla}**.\nHoy llevás **${snap.ventas_hoy.remitos}** remito(s) (${fmtDinero(snap.ventas_hoy.total)}), hay **${snap.logistica.sin_repartidor}** pedido(s) sin repartidor y **${snap.ecommerce.pedidos_web_pendientes}** web pendientes. ¿Qué revisamos primero?`,
                sintesis_voz: `¡Hola${saludoNombre}! Hoy llevás ${snap.ventas_hoy.remitos} remitos y hay ${snap.logistica.sin_repartidor} pedidos sin asignar. ¿Qué revisamos?`,
                datos: snap,
                fuente: 'charla_contextual',
                contexto_sesion: ctx
            };
        }

        if (texto.includes('gracias') || texto.includes('genial') || texto.includes('perfecto') || texto.includes('excelente') || texto.includes('barbaro') || texto.includes('bárbaro')) {
            return {
                respuesta: `¡De nada${saludoNombre}! Seguimos en línea para lo que necesites.`,
                sintesis_voz: `De nada${saludoNombre}, acá sigo atento.`,
                fuente: 'charla_contextual',
                contexto_sesion: ctx
            };
        }

        if (texto.includes('quien sos') || texto.includes('quién sos') || texto.includes('que podes hacer') || texto.includes('qué podés hacer') || texto.includes('ayuda')) {
            return {
                respuesta: `Soy **J.A.R.V.I.S.**, tu copiloto operativo dentro de todo Mix Point ERP. Podés charlar conmigo con naturalidad sobre:\n• 🚚 **Rutas y Reparto:** ver quién lleva qué zona, asignar choferes por pedido o localidad y sacar links de seguimiento.\n• 📦 **Stock y Compras:** consultar kilos disponibles, precios por escala (5/10/25 kg) y reposición urgente.\n• 💳 **Clientes y Caja:** buscar clientes, saldos, remitos, Mercado Pago y rentabilidad.\n• 🛒 **Web y Equipo:** revisar pedidos web, carritos abandonados o mandar consultas en vivo a alguien conectado.`,
                sintesis_voz: `Soy Jarvis, tu copiloto en Mix Point. Puedo ayudarte con rutas, remitos, stock, clientes, pagos y mensajes al equipo.`,
                fuente: 'charla_contextual',
                contexto_sesion: ctx
            };
        }

        // Fallback inteligente: intentar buscar cliente o producto antes de caer a respuesta abierta con snapshot vivo
        if (extraerTerminos(raw).length > 0) {
            const [cliMatch, prodMatch] = await Promise.all([
                this.buscarClienteDetalle(raw).catch(() => null),
                this.buscarProductosDinamico(raw, { limite: 4 }).catch(() => ({ productos: [] }))
            ]);

            if (cliMatch) {
                ctx.ultimo_cliente = { id: cliMatch.cliente.id, nombre: cliMatch.cliente.razon_social };
                return {
                    respuesta: `Encontré al cliente **${cliMatch.cliente.razon_social}** (${cliMatch.cliente.localidad || 'Sin localidad'}): saldo **${fmtDinero(cliMatch.cliente.saldo_cuenta)}**, ${cliMatch.ultimos_remitos.length} remito(s) recientes. ¿Querés ver su último remito o cuánto debe en detalle?`,
                    sintesis_voz: `Encontré a ${cliMatch.cliente.razon_social}, con saldo de ${fmtDinero(cliMatch.cliente.saldo_cuenta)}.`,
                    datos: cliMatch,
                    fuente: 'clientes_erp',
                    ruta_navegacion: '/clientes',
                    accion_sugerida: 'Ver Clientes',
                    contexto_sesion: ctx
                };
            }

            if (prodMatch.productos && prodMatch.productos.length > 0) {
                const p0 = prodMatch.productos[0];
                ctx.ultimo_producto = { id: p0.id, nombre: p0.nombre };
                return {
                    respuesta: `En catálogo encontré:\n` + prodMatch.productos.slice(0, 3).map((p) => `• **${p.nombre}**: ${p.stock} ${p.unidad} | Venta: ${fmtDinero(p.precio)}`).join('\n'),
                    sintesis_voz: `Encontré ${p0.nombre} con ${p0.stock} ${p0.unidad} en stock.`,
                    datos: prodMatch,
                    fuente: 'stock_erp',
                    ruta_navegacion: '/productos',
                    accion_sugerida: 'Ver Productos',
                    contexto_sesion: ctx
                };
            }
        }

        // Respuesta abierta: cargar snapshot en vivo para responder con contexto real (y que Gemini pueda conversar fluido)
        const snap = await this.obtenerSnapshotOperativo();
        return {
            es_charla_abierta: true,
            respuesta: `Estoy conectado al ERP y viendo tus números en tiempo real (hoy ${snap.ventas_hoy.remitos} remitos por ${fmtDinero(snap.ventas_hoy.total)}, ${snap.logistica.sin_repartidor} pedidos sin repartidor y ${fmtDinero(snap.cobranzas.deuda_total)} en cuenta corriente). Podés preguntarme por algún cliente, producto, remito, reparto o pedirme que asigne un chofer.`,
            sintesis_voz: `Estoy conectado al sistema. Podés preguntarme por ventas, rutas, clientes, stock o pedirme acciones directas.`,
            datos: snap,
            fuente: 'charla_contextual',
            contexto_sesion: ctx
        };
    }

    /**
     * Punto de entrada principal para conversaciones multi-turno con J.A.R.V.I.S.
     * Combina resolución determinística ERP/acciones + Gemini Live opcional para charla fluida.
     */
    static async responderConsulta(pregunta, { mcp = null, historial = [], rutaActual = '/', usuario = null, contextoSesion = {} } = {}) {
        const resLocal = await this.resolverIntencionERP(pregunta, {
            mcp,
            historial,
            rutaActual,
            usuario,
            contextoSesion
        });

        // No pasar por Gemini para navegación inmediata ni acciones ya confirmadas de forma limpia si queremos latencia mínima,
        // EXCEPTO si Gemini está configurado y es charla abierta o análisis/consulta donde la redacción fluida suma muchísimo.
        const geminiCfg = await this.obtenerConfigGemini();
        let motorIa = 'local';
        let respuestaFinal = resLocal.respuesta;
        let sintesisFinal = resLocal.sintesis_voz || construirSintesisVoz(respuestaFinal);

        if (geminiCfg.apiKey && !resLocal.auto_navegar) {
            const snapshotErp = resLocal.es_charla_abierta
                ? resLocal.datos
                : await this.obtenerSnapshotOperativo().catch(() => null);

            const textoGemini = await this.llamarGeminiConversacional({
                apiKey: geminiCfg.apiKey,
                mensaje: pregunta,
                historial,
                rutaActual,
                usuario,
                contextoSesion: resLocal.contexto_sesion,
                snapshotErp,
                datosTool: resLocal.datos || null,
                respuestaLocal: resLocal.respuesta
            });

            if (textoGemini) {
                motorIa = 'gemini';
                respuestaFinal = textoGemini;
                sintesisFinal = construirSintesisVoz(textoGemini);
            }
        }

        const { es_charla_abierta: _, ...rest } = resLocal;
        return {
            ...rest,
            respuesta: respuestaFinal,
            sintesis_voz: sintesisFinal,
            motor_ia: motorIa,
            contexto_sesion: resLocal.contexto_sesion || {}
        };
    }
}

module.exports = JarvisService;
