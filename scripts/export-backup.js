/**
 * Exporta un backup JSON completo de pedidos (con sus ítems), clientes,
 * productos, categorías, proveedores y rutas predeterminadas hacia /backups/.
 * Uso: node backend/scripts/export-backup.js
 */
const fs = require('fs');
const path = require('path');

require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
const db = require('../db/pool');

function formatTimestamp(date) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
}

async function main() {
    const startedAt = new Date();
    const backupsDir = path.resolve(__dirname, '../../backups');
    fs.mkdirSync(backupsDir, { recursive: true });

    const [
        remitos,
        remitoItems,
        clientes,
        productos,
        categorias,
        proveedores,
        rutasPredeterminadas
    ] = await Promise.all([
        db.all(`
            SELECT r.*,
                   c.razon_social AS cliente_nombre,
                   rep.nombre AS repartidor_nombre
            FROM remitos r
            LEFT JOIN clientes c ON c.id = r.cliente_id
            LEFT JOIN usuarios rep ON rep.id = r.repartidor_asignado_id
            ORDER BY r.fecha DESC, r.id DESC
        `),
        db.all('SELECT * FROM remito_items ORDER BY remito_id ASC, id ASC'),
        db.all('SELECT * FROM clientes ORDER BY razon_social ASC'),
        db.all(`
            SELECT p.*, COALESCE(c.nombre, 'Varios') AS categoria_nombre
            FROM productos p
            LEFT JOIN categorias_producto c ON c.id = p.categoria_id
            ORDER BY p.nombre ASC
        `),
        db.all('SELECT * FROM categorias_producto ORDER BY nombre ASC'),
        db.all('SELECT * FROM proveedores ORDER BY razon_social ASC'),
        db.all('SELECT * FROM rutas_predeterminadas ORDER BY id ASC').catch(() => [])
    ]);

    const itemsPorRemito = new Map();
    for (const item of remitoItems) {
        const key = Number(item.remito_id);
        if (!itemsPorRemito.has(key)) itemsPorRemito.set(key, []);
        itemsPorRemito.get(key).push(item);
    }

    const pedidos = remitos.map((r) => ({
        ...r,
        items: itemsPorRemito.get(Number(r.id)) || []
    }));

    const payload = {
        metadata: {
            app: 'Mix Point Gestión',
            exported_at: startedAt.toISOString(),
            source_db_ssl: process.env.PGSSL !== 'false',
            counts: {
                pedidos: pedidos.length,
                remito_items: remitoItems.length,
                clientes: clientes.length,
                productos: productos.length,
                categorias: categorias.length,
                proveedores: proveedores.length,
                rutas_predeterminadas: rutasPredeterminadas.length
            }
        },
        pedidos,
        clientes,
        productos,
        categorias,
        proveedores,
        rutas_predeterminadas: rutasPredeterminadas
    };

    const stamp = formatTimestamp(startedAt);
    const datedFile = path.join(backupsDir, `mixpoint-backup-${stamp}.json`);
    const latestFile = path.join(backupsDir, 'mixpoint-backup-latest.json');
    const serialized = JSON.stringify(payload, null, 2);

    fs.writeFileSync(datedFile, serialized, 'utf8');
    fs.writeFileSync(latestFile, serialized, 'utf8');

    console.log('✅ Backup JSON generado correctamente:');
    console.log(`   Archivo: ${datedFile}`);
    console.log(`   Último:  ${latestFile}`);
    console.log('   Totales:', JSON.stringify(payload.metadata.counts));
}

main()
    .then(() => process.exit(0))
    .catch((err) => {
        console.error('❌ Error al exportar backup:', err);
        process.exit(1);
    });
