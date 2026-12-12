const express = require('express');
const ExcelJS = require('exceljs');
const { requireAuth, requireRole } = require('../middleware/auth');
const db = require('../db/pool');
const ReporteDiarioService = require('../services/reporteDiario');

const router = express.Router();
router.use(requireAuth);

function obtenerMesArgentina(mesQuery = null) {
    if (mesQuery && /^\d{4}-\d{2}$/.test(String(mesQuery).trim())) {
        return String(mesQuery).trim();
    }
    const hoyAr = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Argentina/Buenos_Aires',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).format(new Date());
    return hoyAr.slice(0, 7);
}

function estilizarCabecera(sheet) {
    const header = sheet.getRow(1);
    header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    header.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF1E293B' }
    };
    header.alignment = { vertical: 'middle' };
    header.height = 24;
    sheet.views = [{ state: 'frozen', ySplit: 1 }];
}

function aplicarFormatoMoneda(sheet, colsIndices = []) {
    colsIndices.forEach((colIdx) => {
        const col = sheet.getColumn(colIdx);
        col.numFmt = '"$" #,##0.00';
    });
}

/**
 * Genera el buffer .xlsx de backup completo para un mes dado ('YYYY-MM')
 */
async function generarBackupExcelBuffer(mesQuery = null) {
    const mes = obtenerMesArgentina(mesQuery);
    const [anioNum, mesNum] = mes.split('-').map(Number);
    const desde = `${mes}-01`;
    const hasta = new Date(Date.UTC(anioNum, mesNum, 0)).toISOString().slice(0, 10);

    const [clientes, productos, remitos, gastos, cobranzasRow] = await Promise.all([
        db.all(`
            SELECT razon_social, COALESCE(cuit, '') AS cuit, COALESCE(localidad, '') AS localidad,
                   COALESCE(telefono, '') AS telefono, COALESCE(lista_precio, 'general') AS lista_precio,
                   COALESCE(limite_credito, 0)::float AS limite_credito,
                   COALESCE(saldo_cuenta, 0)::float AS saldo_cuenta,
                   activo
            FROM clientes
            ORDER BY saldo_cuenta DESC, razon_social ASC
        `),
        db.all(`
            SELECT COALESCE(p.codigo, '') AS codigo, p.nombre,
                   COALESCE(cp.nombre, 'Sin categoría') AS categoria,
                   p.unidad_medida,
                   COALESCE(p.stock_actual, 0)::float AS stock_actual,
                   COALESCE(p.stock_minimo, 0)::float AS stock_minimo,
                   COALESCE(p.precio_compra, 0)::float AS precio_compra,
                   COALESCE(p.precio_venta, 0)::float AS precio_venta
            FROM productos p
            LEFT JOIN categorias_producto cp ON cp.id = p.categoria_id
            WHERE p.activo = true
            ORDER BY p.nombre ASC
        `),
        db.all(`
            SELECT r.numero, r.fecha, c.razon_social AS cliente_nombre,
                   COALESCE(c.localidad, '') AS localidad,
                   r.estado, COALESCE(r.estado_pago, 'pendiente') AS estado_pago,
                   COALESCE(rep.nombre, 'Sin asignar') AS repartidor_nombre,
                   COALESCE(r.bultos, 1)::int AS bultos,
                   COALESCE(r.total, 0)::float AS total
            FROM remitos r
            JOIN clientes c ON c.id = r.cliente_id
            LEFT JOIN usuarios rep ON rep.id = r.repartidor_asignado_id
            WHERE r.fecha >= $1 AND r.fecha <= $2
            ORDER BY r.fecha DESC, r.id DESC
        `, [desde, hasta]),
        db.all(`
            SELECT g.numero, g.fecha,
                   COALESCE(cg.nombre, 'General') AS categoria,
                   COALESCE(pr.razon_social, '') AS proveedor,
                   g.descripcion,
                   COALESCE(g.metodo_pago, '') AS metodo_pago,
                   COALESCE(g.numero_comprobante, '') AS numero_comprobante,
                   COALESCE(g.monto, 0)::float AS monto
            FROM gastos g
            LEFT JOIN categorias_gasto cg ON cg.id = g.categoria_id
            LEFT JOIN proveedores pr ON pr.id = g.proveedor_id
            WHERE g.fecha >= $1 AND g.fecha <= $2
            ORDER BY g.fecha DESC, g.id DESC
        `, [desde, hasta]),
        db.one(`
            SELECT COALESCE(SUM(monto), 0)::float AS total
            FROM movimientos_cuenta
            WHERE entidad_tipo = 'cliente' AND tipo = 'cobro'
              AND fecha >= $1 AND fecha <= ($2::date + INTERVAL '1 day')
        `, [desde, hasta]).catch(() => ({ total: 0 }))
    ]);

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Mix Point ERP';
    workbook.created = new Date();

    const deudaCalle = clientes.reduce((acc, c) => acc + (c.saldo_cuenta > 0 ? c.saldo_cuenta : 0), 0);
    const stockValorCosto = productos.reduce((acc, p) => acc + (Math.max(0, p.stock_actual) * p.precio_compra), 0);
    const stockValorVenta = productos.reduce((acc, p) => acc + (Math.max(0, p.stock_actual) * p.precio_venta), 0);
    const remitosValidos = remitos.filter((r) => !['cancelado', 'anulado'].includes(r.estado));
    const ventasMes = remitosValidos.reduce((acc, r) => acc + r.total, 0);
    const gastosMes = gastos.reduce((acc, g) => acc + g.monto, 0);
    const cobranzasMes = Number(cobranzasRow?.total || 0);

    // 1. Resumen
    const wsResumen = workbook.addWorksheet('Resumen');
    wsResumen.columns = [
        { header: 'Indicador Mix Point', key: 'indicador', width: 38 },
        { header: 'Valor', key: 'valor', width: 24 }
    ];
    estilizarCabecera(wsResumen);
    wsResumen.addRow({ indicador: 'Fecha de generación', valor: new Date().toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' }) });
    wsResumen.addRow({ indicador: 'Período consultado', valor: `${desde} al ${hasta}` });
    wsResumen.addRow({ indicador: 'Clientes activos registrados', valor: clientes.filter((c) => c.activo).length });
    wsResumen.addRow({ indicador: 'Deuda total en calle (saldos > 0)', valor: deudaCalle });
    wsResumen.addRow({ indicador: 'Productos activos en catálogo', valor: productos.length });
    wsResumen.addRow({ indicador: 'Stock valorizado (a precio compra)', valor: stockValorCosto });
    wsResumen.addRow({ indicador: 'Stock valorizado (a precio venta)', valor: stockValorVenta });
    wsResumen.addRow({ indicador: 'Remitos válidos del período', valor: remitosValidos.length });
    wsResumen.addRow({ indicador: 'Facturación total del período', valor: ventasMes });
    wsResumen.addRow({ indicador: 'Cobranzas imputadas en el período', valor: cobranzasMes });
    wsResumen.addRow({ indicador: 'Gastos operativos del período', valor: gastosMes });
    [5, 7, 8, 10, 11, 12].forEach((rowNum) => {
        wsResumen.getRow(rowNum).getCell(2).numFmt = '"$" #,##0.00';
    });

    // 2. Clientes y Saldos
    const wsClientes = workbook.addWorksheet('Clientes y Saldos');
    wsClientes.columns = [
        { header: 'Razón Social', key: 'razon_social', width: 32 },
        { header: 'CUIT', key: 'cuit', width: 16 },
        { header: 'Localidad', key: 'localidad', width: 20 },
        { header: 'Teléfono', key: 'telefono', width: 18 },
        { header: 'Lista Precio', key: 'lista_precio', width: 14 },
        { header: 'Límite Crédito', key: 'limite_credito', width: 16 },
        { header: 'Saldo Actual', key: 'saldo_cuenta', width: 16 },
        { header: 'Estado', key: 'estado', width: 12 }
    ];
    estilizarCabecera(wsClientes);
    clientes.forEach((c) => {
        wsClientes.addRow({
            ...c,
            estado: c.activo ? 'Activo' : 'Inactivo'
        });
    });
    aplicarFormatoMoneda(wsClientes, [6, 7]);

    // 3. Stock Valorizado
    const wsStock = workbook.addWorksheet('Stock Valorizado');
    wsStock.columns = [
        { header: 'Código', key: 'codigo', width: 14 },
        { header: 'Producto', key: 'nombre', width: 34 },
        { header: 'Categoría', key: 'categoria', width: 20 },
        { header: 'Unidad', key: 'unidad_medida', width: 10 },
        { header: 'Stock Actual', key: 'stock_actual', width: 14 },
        { header: 'Stock Mínimo', key: 'stock_minimo', width: 14 },
        { header: 'Precio Compra', key: 'precio_compra', width: 16 },
        { header: 'Precio Venta', key: 'precio_venta', width: 16 },
        { header: 'Valor Costo', key: 'valor_costo', width: 16 },
        { header: 'Valor Venta', key: 'valor_venta', width: 16 }
    ];
    estilizarCabecera(wsStock);
    productos.forEach((p) => {
        const cant = Math.max(0, p.stock_actual);
        wsStock.addRow({
            ...p,
            valor_costo: cant * p.precio_compra,
            valor_venta: cant * p.precio_venta
        });
    });
    aplicarFormatoMoneda(wsStock, [7, 8, 9, 10]);

    // 4. Remitos del Mes
    const wsRemitos = workbook.addWorksheet('Remitos del Mes');
    wsRemitos.columns = [
        { header: 'Número', key: 'numero', width: 15 },
        { header: 'Fecha', key: 'fecha', width: 13 },
        { header: 'Cliente', key: 'cliente_nombre', width: 30 },
        { header: 'Localidad', key: 'localidad', width: 18 },
        { header: 'Estado Logístico', key: 'estado', width: 16 },
        { header: 'Estado Pago', key: 'estado_pago', width: 16 },
        { header: 'Repartidor', key: 'repartidor_nombre', width: 20 },
        { header: 'Bultos', key: 'bultos', width: 10 },
        { header: 'Total', key: 'total', width: 16 }
    ];
    estilizarCabecera(wsRemitos);
    remitos.forEach((r) => wsRemitos.addRow(r));
    aplicarFormatoMoneda(wsRemitos, [9]);

    // 5. Gastos del Mes
    const wsGastos = workbook.addWorksheet('Gastos del Mes');
    wsGastos.columns = [
        { header: 'Número', key: 'numero', width: 14 },
        { header: 'Fecha', key: 'fecha', width: 13 },
        { header: 'Categoría', key: 'categoria', width: 20 },
        { header: 'Proveedor', key: 'proveedor', width: 24 },
        { header: 'Descripción', key: 'descripcion', width: 34 },
        { header: 'Medio de Pago', key: 'metodo_pago', width: 15 },
        { header: 'Comprobante', key: 'numero_comprobante', width: 16 },
        { header: 'Monto', key: 'monto', width: 16 }
    ];
    estilizarCabecera(wsGastos);
    gastos.forEach((g) => wsGastos.addRow(g));
    aplicarFormatoMoneda(wsGastos, [8]);

    const buffer = await workbook.xlsx.writeBuffer();
    return {
        buffer: Buffer.from(buffer),
        mes,
        hojas: workbook.worksheets.map((s) => s.name)
    };
}

/**
 * Descarga Backup Completo en Excel (.xlsx) - Solo Admin
 */
router.get('/backup-excel', requireRole('admin'), async (req, res, next) => {
    try {
        const { buffer } = await generarBackupExcelBuffer(req.query.mes || null);
        const fechaHoy = new Intl.DateTimeFormat('en-CA', {
            timeZone: 'America/Argentina/Buenos_Aires',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit'
        }).format(new Date());

        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="MixPoint_Backup_${fechaHoy}.xlsx"`);
        res.setHeader('Content-Length', buffer.length);
        res.send(buffer);
    } catch (err) {
        next(err);
    }
});

/**
 * Previsualizar el reporte diario sin enviarlo
 */
router.get('/preview', async (req, res, next) => {
    try {
        const { fecha } = req.query;
        const datos = await ReporteDiarioService.generarDatosReporte(fecha || null);
        const texto = ReporteDiarioService.formatearMensaje(datos);
        res.json({ ok: true, datos, texto });
    } catch (err) {
        next(err);
    }
});

/**
 * Enviar manualmente el reporte ahora mismo
 */
router.post('/enviar', async (req, res, next) => {
    try {
        const { fecha } = req.body;
        const resultado = await ReporteDiarioService.enviarReporte(fecha || null);
        res.json(resultado);
    } catch (err) {
        next(err);
    }
});

/**
 * Obtener configuración de canales de notificación externa
 */
router.get('/config', async (req, res, next) => {
    try {
        const rows = await db.all(`
            SELECT clave, valor 
            FROM configuracion_sistema 
            WHERE clave IN ('telegram_bot_token', 'telegram_chat_id', 'reporte_webhook_url', 'alertas_webhook_url', 'callmebot_destinatarios', 'ultimo_reporte_enviado')
        `);
        const cfg = {};
        rows.forEach(r => { cfg[r.clave] = r.valor; });

        let callmebotDestinatarios = [];
        if (cfg.callmebot_destinatarios) {
            try {
                callmebotDestinatarios = JSON.parse(cfg.callmebot_destinatarios);
            } catch (e) {
                callmebotDestinatarios = [];
            }
        }

        res.json({
            telegram_bot_token: cfg.telegram_bot_token || '',
            telegram_chat_id: cfg.telegram_chat_id || '',
            reporte_webhook_url: cfg.reporte_webhook_url || '',
            alertas_webhook_url: cfg.alertas_webhook_url || '',
            callmebot_destinatarios: Array.isArray(callmebotDestinatarios) ? callmebotDestinatarios : [],
            ultimo_reporte_enviado: cfg.ultimo_reporte_enviado || null
        });
    } catch (err) {
        next(err);
    }
});

/**
 * Guardar configuración de canales de notificación externa
 */
router.post('/config', async (req, res, next) => {
    try {
        const { telegram_bot_token, telegram_chat_id, reporte_webhook_url, alertas_webhook_url, callmebot_destinatarios } = req.body;

        const entries = [
            ['telegram_bot_token', telegram_bot_token],
            ['telegram_chat_id', telegram_chat_id],
            ['reporte_webhook_url', reporte_webhook_url],
            ['alertas_webhook_url', alertas_webhook_url],
            ['callmebot_destinatarios', callmebot_destinatarios !== undefined ? JSON.stringify(callmebot_destinatarios) : undefined]
        ];

        for (const [clave, valor] of entries) {
            if (valor !== undefined) {
                await db.run(`
                    INSERT INTO configuracion_sistema (clave, valor, updated_at)
                    VALUES ($1, $2, NOW())
                    ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor, updated_at = NOW()
                `, [clave, String(valor)]);
            }
        }

        res.json({ ok: true, mensaje: 'Configuración de canales guardada con éxito.' });
    } catch (err) {
        next(err);
    }
});

router.generarBackupExcelBuffer = generarBackupExcelBuffer;

module.exports = router;
