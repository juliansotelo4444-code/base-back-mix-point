-- =========================================================
-- BASE DE DATOS - SISTEMA DE GESTIÓN PARA EMPRESA DE FRUTOS SECOS
-- Versión PostgreSQL (compatible con Neon, Supabase, Render, etc.)
-- =========================================================

-- ---------------------------------------------------------
-- USUARIOS Y ROLES
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS usuarios (
    id              SERIAL PRIMARY KEY,
    nombre          TEXT NOT NULL,
    email           TEXT NOT NULL UNIQUE,
    password_hash   TEXT NOT NULL,
    rol             TEXT NOT NULL CHECK (rol IN ('admin','ventas','deposito','administracion','repartidor')) DEFAULT 'ventas',
    activo          BOOLEAN NOT NULL DEFAULT TRUE,
    permisos        JSONB DEFAULT '[]'::jsonb,
    preferencias    JSONB DEFAULT '{}'::jsonb,
    created_at      TIMESTAMP NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------
-- CLIENTES Y PROVEEDORES
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS clientes (
    id              SERIAL PRIMARY KEY,
    razon_social    TEXT NOT NULL,
    cuit            TEXT,
    condicion_iva   TEXT DEFAULT 'Consumidor Final',
    direccion       TEXT,
    localidad       TEXT,
    telefono        TEXT,
    email           TEXT,
    lista_precio    TEXT DEFAULT 'general',
    segmento        TEXT DEFAULT 'Comercio',
    saldo_cuenta    NUMERIC NOT NULL DEFAULT 0,
    observaciones   TEXT,
    activo          BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS proveedores (
    id              SERIAL PRIMARY KEY,
    razon_social    TEXT NOT NULL,
    cuit            TEXT,
    condicion_iva   TEXT DEFAULT 'Responsable Inscripto',
    direccion       TEXT,
    localidad       TEXT,
    telefono        TEXT,
    email           TEXT,
    saldo_cuenta    NUMERIC NOT NULL DEFAULT 0,
    observaciones   TEXT,
    activo          BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMP NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------
-- PRODUCTOS, LOTES (TRAZABILIDAD) Y STOCK
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS categorias_producto (
    id      SERIAL PRIMARY KEY,
    nombre  TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS productos (
    id                  SERIAL PRIMARY KEY,
    codigo              TEXT UNIQUE,
    nombre              TEXT NOT NULL,
    descripcion         TEXT,
    imagen              TEXT,
    categoria_id        INTEGER REFERENCES categorias_producto(id),
    unidad_medida       TEXT NOT NULL DEFAULT 'kg' CHECK (unidad_medida IN ('kg','g','unidad','bolsa','caja')),
    precio_compra       NUMERIC NOT NULL DEFAULT 0,
    precio_venta        NUMERIC NOT NULL DEFAULT 0,
    precio_5kg          NUMERIC NOT NULL DEFAULT 0,
    precio_10kg         NUMERIC NOT NULL DEFAULT 0,
    precio_25kg         NUMERIC NOT NULL DEFAULT 0,
    precio_30kg         NUMERIC NOT NULL DEFAULT 0,
    stock_minimo        NUMERIC NOT NULL DEFAULT 0,
    stock_actual        NUMERIC NOT NULL DEFAULT 0,
    activo              BOOLEAN NOT NULL DEFAULT TRUE,
    created_at          TIMESTAMP NOT NULL DEFAULT NOW()
);

-- Migraciones idempotentes para tablas existentes
ALTER TABLE productos ADD COLUMN IF NOT EXISTS descripcion TEXT;
ALTER TABLE productos ADD COLUMN IF NOT EXISTS imagen TEXT;
ALTER TABLE productos ADD COLUMN IF NOT EXISTS precio_5kg NUMERIC NOT NULL DEFAULT 0;
ALTER TABLE productos ADD COLUMN IF NOT EXISTS precio_10kg NUMERIC NOT NULL DEFAULT 0;
ALTER TABLE productos ADD COLUMN IF NOT EXISTS precio_25kg NUMERIC NOT NULL DEFAULT 0;
ALTER TABLE productos ADD COLUMN IF NOT EXISTS precio_30kg NUMERIC NOT NULL DEFAULT 0;
ALTER TABLE productos ADD COLUMN IF NOT EXISTS modificado_en_app BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE productos ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP NOT NULL DEFAULT NOW();
ALTER TABLE productos ADD COLUMN IF NOT EXISTS origen_datos TEXT NOT NULL DEFAULT 'app';
ALTER TABLE productos ADD COLUMN IF NOT EXISTS destacado_carrusel BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE productos ADD COLUMN IF NOT EXISTS badge_carrusel TEXT DEFAULT '🔥 OFERTA';
ALTER TABLE productos ADD COLUMN IF NOT EXISTS orden_carrusel INTEGER NOT NULL DEFAULT 0;
ALTER TABLE productos ADD COLUMN IF NOT EXISTS precio_oferta NUMERIC;

ALTER TABLE pedidos_web ADD COLUMN IF NOT EXISTS modificado_en_app BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE pedidos_web ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP NOT NULL DEFAULT NOW();

CREATE TABLE IF NOT EXISTS recepciones (
    id                      SERIAL PRIMARY KEY,
    numero                  TEXT UNIQUE NOT NULL,
    proveedor_id            INTEGER NOT NULL REFERENCES proveedores(id),
    fecha                   DATE NOT NULL DEFAULT CURRENT_DATE,
    numero_remito_proveedor TEXT,
    numero_factura          TEXT,
    estado                  TEXT NOT NULL DEFAULT 'confirmada' CHECK (estado IN ('borrador','confirmada','anulada')),
    observaciones           TEXT,
    total                   NUMERIC NOT NULL DEFAULT 0,
    usuario_id              INTEGER REFERENCES usuarios(id),
    created_at              TIMESTAMP NOT NULL DEFAULT NOW()
);

-- Lotes: permite trazabilidad y control de vencimientos (clave en frutos secos)
CREATE TABLE IF NOT EXISTS lotes (
    id                  SERIAL PRIMARY KEY,
    producto_id         INTEGER NOT NULL REFERENCES productos(id),
    numero_lote         TEXT,
    proveedor_id        INTEGER REFERENCES proveedores(id),
    fecha_ingreso       DATE NOT NULL DEFAULT CURRENT_DATE,
    fecha_vencimiento   DATE,
    cantidad_inicial    NUMERIC NOT NULL,
    cantidad_actual     NUMERIC NOT NULL,
    costo_unitario      NUMERIC NOT NULL DEFAULT 0,
    recepcion_id        INTEGER REFERENCES recepciones(id),
    created_at          TIMESTAMP NOT NULL DEFAULT NOW()
);

-- Kardex: historial de todos los movimientos de stock, para auditoría
CREATE TABLE IF NOT EXISTS movimientos_stock (
    id              SERIAL PRIMARY KEY,
    producto_id     INTEGER NOT NULL REFERENCES productos(id),
    lote_id         INTEGER REFERENCES lotes(id),
    tipo            TEXT NOT NULL CHECK (tipo IN ('ingreso','egreso','ajuste_positivo','ajuste_negativo','merma')),
    cantidad        NUMERIC NOT NULL,
    motivo          TEXT,
    referencia_tipo TEXT,
    referencia_id   INTEGER,
    usuario_id      INTEGER REFERENCES usuarios(id),
    fecha           TIMESTAMP NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------
-- RECEPCIÓN DE MERCADERÍA (ítems)
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS recepcion_items (
    id              SERIAL PRIMARY KEY,
    recepcion_id    INTEGER NOT NULL REFERENCES recepciones(id) ON DELETE CASCADE,
    producto_id     INTEGER NOT NULL REFERENCES productos(id),
    lote_id         INTEGER REFERENCES lotes(id),
    cantidad        NUMERIC NOT NULL,
    precio_unitario NUMERIC NOT NULL DEFAULT 0,
    subtotal        NUMERIC NOT NULL DEFAULT 0
);

-- ---------------------------------------------------------
-- REMITOS (envíos / entregas a clientes)
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS remitos (
    id                  SERIAL PRIMARY KEY,
    numero              TEXT UNIQUE NOT NULL,
    cliente_id          INTEGER NOT NULL REFERENCES clientes(id),
    fecha               DATE NOT NULL DEFAULT CURRENT_DATE,
    direccion_entrega   TEXT,
    estado              TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','en_preparacion','esperando_pago','en_camino','entregado','facturado','cancelado','anulado')),
    stock_descontado    BOOLEAN NOT NULL DEFAULT FALSE,
    descuento_porcentaje NUMERIC NOT NULL DEFAULT 0,
    transportista       TEXT,
    bultos              INTEGER NOT NULL DEFAULT 1,
    peso_kg             NUMERIC NOT NULL DEFAULT 0,
    valor_declarado     NUMERIC NOT NULL DEFAULT 0,
    datos_despacho      JSONB DEFAULT '{}'::jsonb,
    observaciones       TEXT,
    total               NUMERIC NOT NULL DEFAULT 0,
    usuario_id          INTEGER REFERENCES usuarios(id),
    created_at          TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS remito_items (
    id              SERIAL PRIMARY KEY,
    remito_id       INTEGER NOT NULL REFERENCES remitos(id) ON DELETE CASCADE,
    producto_id     INTEGER NOT NULL REFERENCES productos(id),
    lote_id         INTEGER REFERENCES lotes(id),
    cantidad        NUMERIC NOT NULL,
    precio_unitario NUMERIC NOT NULL DEFAULT 0,
    subtotal        NUMERIC NOT NULL DEFAULT 0,
    descripcion     TEXT
);

-- ---------------------------------------------------------
-- GASTOS GENERALES
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS categorias_gasto (
    id          SERIAL PRIMARY KEY,
    nombre      TEXT NOT NULL UNIQUE,
    descripcion TEXT
);

CREATE TABLE IF NOT EXISTS gastos (
    id                  SERIAL PRIMARY KEY,
    numero              TEXT UNIQUE NOT NULL,
    categoria_id        INTEGER NOT NULL REFERENCES categorias_gasto(id),
    proveedor_id        INTEGER REFERENCES proveedores(id),
    fecha               DATE NOT NULL DEFAULT CURRENT_DATE,
    descripcion         TEXT NOT NULL,
    monto               NUMERIC NOT NULL,
    metodo_pago         TEXT DEFAULT 'efectivo' CHECK (metodo_pago IN ('efectivo','transferencia','tarjeta','cheque','otro')),
    numero_comprobante  TEXT,
    usuario_id          INTEGER REFERENCES usuarios(id),
    created_at          TIMESTAMP NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------
-- CUENTA CORRIENTE - PAGOS Y COBROS
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS movimientos_cuenta (
    id              SERIAL PRIMARY KEY,
    entidad_tipo    TEXT NOT NULL CHECK (entidad_tipo IN ('cliente','proveedor')),
    entidad_id      INTEGER NOT NULL,
    tipo            TEXT NOT NULL CHECK (tipo IN ('cobro','pago','ajuste','cargo')),
    monto           NUMERIC NOT NULL,
    medio_pago      TEXT DEFAULT 'efectivo',
    referencia_tipo TEXT,
    referencia_id   INTEGER,
    observaciones   TEXT,
    usuario_id      INTEGER REFERENCES usuarios(id),
    fecha           TIMESTAMP NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------
-- ÍNDICES
-- ---------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_productos_nombre ON productos(LOWER(nombre));
CREATE INDEX IF NOT EXISTS idx_productos_categoria ON productos(categoria_id);
CREATE INDEX IF NOT EXISTS idx_productos_activo ON productos(activo);
CREATE INDEX IF NOT EXISTS idx_lotes_producto ON lotes(producto_id);
CREATE INDEX IF NOT EXISTS idx_lotes_vencimiento ON lotes(fecha_vencimiento);
CREATE INDEX IF NOT EXISTS idx_lotes_fefo ON lotes(producto_id, cantidad_actual, fecha_vencimiento);
CREATE INDEX IF NOT EXISTS idx_mov_stock_producto ON movimientos_stock(producto_id);
CREATE INDEX IF NOT EXISTS idx_mov_stock_fecha ON movimientos_stock(fecha DESC);
CREATE INDEX IF NOT EXISTS idx_remitos_numero ON remitos(numero);
CREATE INDEX IF NOT EXISTS idx_remitos_cliente ON remitos(cliente_id);
CREATE INDEX IF NOT EXISTS idx_remitos_fecha ON remitos(fecha DESC);
CREATE INDEX IF NOT EXISTS idx_remito_items_remito ON remito_items(remito_id);
CREATE INDEX IF NOT EXISTS idx_remito_items_producto ON remito_items(producto_id);
CREATE INDEX IF NOT EXISTS idx_recepciones_numero ON recepciones(numero);
CREATE INDEX IF NOT EXISTS idx_recepciones_proveedor ON recepciones(proveedor_id);
CREATE INDEX IF NOT EXISTS idx_recepciones_fecha ON recepciones(fecha DESC);
CREATE INDEX IF NOT EXISTS idx_recepcion_items_recepcion ON recepcion_items(recepcion_id);
CREATE INDEX IF NOT EXISTS idx_recepcion_items_producto ON recepcion_items(producto_id);
CREATE INDEX IF NOT EXISTS idx_gastos_fecha ON gastos(fecha DESC);
CREATE INDEX IF NOT EXISTS idx_gastos_categoria ON gastos(categoria_id);
CREATE INDEX IF NOT EXISTS idx_mov_cuenta_entidad ON movimientos_cuenta(entidad_tipo, entidad_id, fecha DESC);
CREATE INDEX IF NOT EXISTS idx_clientes_nombre ON clientes(LOWER(razon_social));
CREATE INDEX IF NOT EXISTS idx_proveedores_nombre ON proveedores(LOWER(razon_social));

-- ---------------------------------------------------------
-- MIGRACIONES IDEMPOTENTES PARA CLIENTES
-- ---------------------------------------------------------
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS limite_credito NUMERIC NOT NULL DEFAULT 0;
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS plazo_dias INTEGER NOT NULL DEFAULT 0;
ALTER TABLE remito_items ADD COLUMN IF NOT EXISTS descripcion TEXT;

-- ---------------------------------------------------------
-- MÓDULO DE RECETAS Y PRODUCCIÓN DE MIXES (BOM)
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS recetas (
    id              SERIAL PRIMARY KEY,
    producto_id     INTEGER NOT NULL REFERENCES productos(id) ON DELETE CASCADE,
    nombre          TEXT NOT NULL,
    descripcion     TEXT,
    rendimiento_kg  NUMERIC NOT NULL DEFAULT 100,
    activo          BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS receta_ingredientes (
    id                      SERIAL PRIMARY KEY,
    receta_id               INTEGER NOT NULL REFERENCES recetas(id) ON DELETE CASCADE,
    producto_ingrediente_id INTEGER NOT NULL REFERENCES productos(id),
    porcentaje              NUMERIC NOT NULL DEFAULT 0,
    cantidad_por_batch      NUMERIC NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS producciones (
    id                  SERIAL PRIMARY KEY,
    numero              TEXT UNIQUE NOT NULL,
    receta_id           INTEGER REFERENCES recetas(id),
    producto_id         INTEGER NOT NULL REFERENCES productos(id),
    cantidad_producida  NUMERIC NOT NULL,
    lote_id             INTEGER REFERENCES lotes(id),
    fecha               DATE NOT NULL DEFAULT CURRENT_DATE,
    costo_unitario      NUMERIC NOT NULL DEFAULT 0,
    costo_total         NUMERIC NOT NULL DEFAULT 0,
    observaciones       TEXT,
    usuario_id          INTEGER REFERENCES usuarios(id),
    created_at          TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS produccion_insumos (
    id              SERIAL PRIMARY KEY,
    produccion_id   INTEGER NOT NULL REFERENCES producciones(id) ON DELETE CASCADE,
    producto_id     INTEGER NOT NULL REFERENCES productos(id),
    lote_id         INTEGER REFERENCES lotes(id),
    cantidad_usada  NUMERIC NOT NULL,
    costo_unitario  NUMERIC NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_recetas_producto ON recetas(producto_id);
CREATE INDEX IF NOT EXISTS idx_receta_ingredientes_receta ON receta_ingredientes(receta_id);
CREATE INDEX IF NOT EXISTS idx_producciones_fecha ON producciones(fecha DESC);
CREATE INDEX IF NOT EXISTS idx_producciones_producto ON producciones(producto_id);
CREATE INDEX IF NOT EXISTS idx_produccion_insumos_prod ON produccion_insumos(produccion_id);

-- Configuración del Sistema (claves/valores para integraciones, webhooks, reportes)
CREATE TABLE IF NOT EXISTS configuracion_sistema (
    clave       TEXT PRIMARY KEY,
    valor       TEXT,
    updated_at  TIMESTAMP NOT NULL DEFAULT NOW()
);

-- Logs de Sincronización con Google Sheets y otros servicios
CREATE TABLE IF NOT EXISTS sync_logs (
    id          SERIAL PRIMARY KEY,
    tipo        TEXT NOT NULL,
    resultado   TEXT NOT NULL,
    detalles    TEXT,
    fecha       TIMESTAMP NOT NULL DEFAULT NOW()
);

-- Conciliación Bancaria y Billeteras Virtuales
CREATE TABLE IF NOT EXISTS conciliaciones_bancarias (
    id                  SERIAL PRIMARY KEY,
    fecha_movimiento    DATE NOT NULL,
    cuenta_origen       TEXT NOT NULL, -- 'mercadopago', 'banco_galicia', 'banco_nacion', etc.
    descripcion         TEXT,
    monto               NUMERIC NOT NULL,
    comprobante_nro     TEXT,
    titular             TEXT,
    cuit                TEXT,
    remito_id           INTEGER REFERENCES remitos(id),
    cliente_id         INTEGER REFERENCES clientes(id),
    estado              TEXT NOT NULL DEFAULT 'pendiente', -- 'pendiente', 'conciliado', 'parcial', 'discrepante', 'descartado'
    diferencia          NUMERIC DEFAULT 0,
    observaciones       TEXT,
    created_at          TIMESTAMP NOT NULL DEFAULT NOW()
);

-- Centro de Notificaciones y Alertas (Stock crítico, vencimientos, cobros pendientes)
CREATE TABLE IF NOT EXISTS notificaciones (
    id                  SERIAL PRIMARY KEY,
    tipo                TEXT NOT NULL, -- 'stock_minimo', 'stock_cero', 'cobro_vencido', 'sync_error', 'conciliacion'
    titulo              TEXT NOT NULL,
    mensaje             TEXT NOT NULL,
    nivel               TEXT NOT NULL DEFAULT 'info', -- 'info', 'warning', 'danger', 'success'
    referencia_tipo     TEXT, -- 'producto', 'remito', 'cliente'
    referencia_id       INTEGER,
    leida               BOOLEAN NOT NULL DEFAULT FALSE,
    created_at          TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sync_logs_fecha ON sync_logs(fecha DESC);
CREATE INDEX IF NOT EXISTS idx_conciliaciones_estado ON conciliaciones_bancarias(estado);
CREATE INDEX IF NOT EXISTS idx_conciliaciones_fecha ON conciliaciones_bancarias(fecha_movimiento DESC);
CREATE INDEX IF NOT EXISTS idx_conciliaciones_remito ON conciliaciones_bancarias(remito_id);
ALTER TABLE conciliaciones_bancarias ADD COLUMN IF NOT EXISTS tipo_movimiento TEXT NOT NULL DEFAULT 'entrada';
CREATE INDEX IF NOT EXISTS idx_conciliaciones_tipo ON conciliaciones_bancarias(tipo_movimiento, estado);
CREATE INDEX IF NOT EXISTS idx_notificaciones_leida ON notificaciones(leida, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notificaciones_fecha ON notificaciones(created_at DESC);

-- ---------------------------------------------------------
-- BANDEJA DE PEDIDOS WEB (INTEGRACIÓN DIRECTA E-COMMERCE)
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS pedidos_web (
    id                  SERIAL PRIMARY KEY,
    numero              TEXT UNIQUE NOT NULL,
    cliente_nombre      TEXT NOT NULL,
    telefono            TEXT,
    direccion           TEXT,
    zona                TEXT,
    metodo_pago         TEXT DEFAULT 'No especificado',
    notas               TEXT,
    productos_str       TEXT,
    items               JSONB NOT NULL DEFAULT '[]'::jsonb,
    total               NUMERIC NOT NULL DEFAULT 0,
    estado              TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'emitido', 'cancelado')),
    remito_id           INTEGER REFERENCES remitos(id) ON DELETE SET NULL,
    origen              TEXT DEFAULT 'web',
    created_at          TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pedidos_web_estado ON pedidos_web(estado);
CREATE INDEX IF NOT EXISTS idx_pedidos_web_fecha ON pedidos_web(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pedidos_web_numero ON pedidos_web(numero);

-- Migración segura para columnas nuevas
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS preferencias JSONB DEFAULT '{}'::jsonb;
ALTER TABLE remitos ADD COLUMN IF NOT EXISTS bultos INTEGER NOT NULL DEFAULT 1;
ALTER TABLE remitos ADD COLUMN IF NOT EXISTS peso_kg NUMERIC NOT NULL DEFAULT 0;
ALTER TABLE remitos ADD COLUMN IF NOT EXISTS valor_declarado NUMERIC NOT NULL DEFAULT 0;
ALTER TABLE remitos ADD COLUMN IF NOT EXISTS datos_despacho JSONB DEFAULT '{}'::jsonb;
ALTER TABLE remitos ADD COLUMN IF NOT EXISTS operario_asignado_id INTEGER REFERENCES usuarios(id);
ALTER TABLE remitos ADD COLUMN IF NOT EXISTS estado_pago TEXT NOT NULL DEFAULT 'pendiente';
ALTER TABLE remitos ADD COLUMN IF NOT EXISTS descuento_monto NUMERIC NOT NULL DEFAULT 0;
ALTER TABLE pedidos_web ADD COLUMN IF NOT EXISTS horario_entrega TEXT;

-- ---------------------------------------------------------
-- HISTORIAL DE ACTIVIDAD (AUDIT LOGS)
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_logs (
    id          SERIAL PRIMARY KEY,
    usuario_id  INTEGER REFERENCES usuarios(id),
    accion      TEXT NOT NULL, -- 'CREO_REMITO', 'EDITO_REMITO', 'CAMBIO_ESTADO', 'AJUSTE_STOCK', 'ELIMINO_REMITO', etc.
    entidad     TEXT NOT NULL, -- 'remito', 'producto', 'cliente', 'stock'
    entidad_id  INTEGER,
    detalles    JSONB DEFAULT '{}'::jsonb,
    ip_origen   TEXT,
    created_at  TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_fecha ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_usuario ON audit_logs(usuario_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_entidad ON audit_logs(entidad, entidad_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_accion ON audit_logs(accion);
CREATE INDEX IF NOT EXISTS idx_remitos_operario ON remitos(operario_asignado_id);

-- ---------------------------------------------------------
-- MEMORIA EXTENDIDA DE AGENTES Y J.A.R.V.I.S.
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS agente_memoria (
    id          SERIAL PRIMARY KEY,
    clave       TEXT UNIQUE,
    contenido   JSONB NOT NULL,
    updated_at  TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_agente_memoria_clave ON agente_memoria(clave);

CREATE TABLE IF NOT EXISTS jarvis_consultas_equipo (
    id                  SERIAL PRIMARY KEY,
    solicitante_id      INTEGER REFERENCES usuarios(id),
    solicitante_nombre  TEXT,
    destinatario_id     INTEGER REFERENCES usuarios(id),
    destinatario_nombre TEXT,
    consulta            TEXT NOT NULL,
    respuesta           TEXT,
    estado              TEXT DEFAULT 'pendiente',
    created_at          TIMESTAMP NOT NULL DEFAULT NOW(),
    answered_at         TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_jarvis_consultas_dest ON jarvis_consultas_equipo(destinatario_id, estado);
CREATE INDEX IF NOT EXISTS idx_jarvis_consultas_fecha ON jarvis_consultas_equipo(created_at DESC);

-- =========================================================
-- OPTIMIZACIONES DE RENDIMIENTO, INTEGRIDAD Y AUDITORÍA
-- =========================================================

-- Extensión de trigramas para búsquedas difusas rápidas (ILIKE '%...%')
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS idx_productos_busqueda_trgm 
    ON productos USING gin (nombre gin_trgm_ops, COALESCE(codigo, '') gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_clientes_busqueda_trgm 
    ON clientes USING gin (razon_social gin_trgm_ops, COALESCE(cuit, '') gin_trgm_ops);

-- Índices en Foreign Keys críticas faltantes
CREATE INDEX IF NOT EXISTS idx_lotes_recepcion ON lotes(recepcion_id);
CREATE INDEX IF NOT EXISTS idx_receta_ingredientes_prod ON receta_ingredientes(producto_ingrediente_id);
CREATE INDEX IF NOT EXISTS idx_produccion_insumos_prod ON produccion_insumos(producto_id);
CREATE INDEX IF NOT EXISTS idx_produccion_insumos_lote ON produccion_insumos(lote_id);
CREATE INDEX IF NOT EXISTS idx_conciliaciones_cliente ON conciliaciones_bancarias(cliente_id);
CREATE INDEX IF NOT EXISTS idx_gastos_proveedor ON gastos(proveedor_id);
CREATE INDEX IF NOT EXISTS idx_remitos_usuario ON remitos(usuario_id);

-- Índices para Trazabilidad Polimórfica (Kardex y Cuenta Corriente)
CREATE INDEX IF NOT EXISTS idx_mov_stock_referencia ON movimientos_stock(referencia_tipo, referencia_id);
CREATE INDEX IF NOT EXISTS idx_mov_cuenta_referencia ON movimientos_cuenta(referencia_tipo, referencia_id);

-- Índice Parcial para Algoritmo FEFO (Picking de lotes con mercadería activa)
CREATE INDEX IF NOT EXISTS idx_lotes_fefo_activo 
    ON lotes(producto_id, fecha_vencimiento ASC) 
    WHERE cantidad_actual > 0;

-- Índices para Kanban y Ciclo de Estados de Remitos
CREATE INDEX IF NOT EXISTS idx_remitos_estado_fecha ON remitos(estado, fecha DESC);
CREATE INDEX IF NOT EXISTS idx_remitos_estado_pago ON remitos(estado_pago);

-- Restricciones de Integridad y Validación
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_lotes_cantidad_positiva') THEN
        ALTER TABLE lotes ADD CONSTRAINT chk_lotes_cantidad_positiva CHECK (cantidad_actual >= 0);
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_remitos_estado_pago') THEN
        ALTER TABLE remitos ADD CONSTRAINT chk_remitos_estado_pago 
            CHECK (estado_pago IN ('pendiente', 'pagado', 'parcial', 'en_revision', 'cuenta_corriente', 'bonificado'));
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_remitos_total_positivo') THEN
        ALTER TABLE remitos ADD CONSTRAINT chk_remitos_total_positivo CHECK (total >= 0);
    END IF;
END $$;

-- Vista para Auditoría / Reconciliación de Saldos de Clientes
CREATE OR REPLACE VIEW v_reconciliacion_saldos_clientes AS
SELECT 
    c.id,
    c.razon_social,
    c.saldo_cuenta AS saldo_actual_tabla,
    COALESCE(SUM(
        CASE 
            WHEN mc.tipo IN ('cargo') THEN mc.monto
            WHEN mc.tipo IN ('cobro', 'pago') THEN -mc.monto
            WHEN mc.tipo = 'ajuste' AND mc.referencia_tipo = 'remito_cancelado' THEN -mc.monto
            ELSE 0 
        END
    ), 0) AS saldo_calculado_kardex,
    (c.saldo_cuenta - COALESCE(SUM(
        CASE 
            WHEN mc.tipo IN ('cargo') THEN mc.monto
            WHEN mc.tipo IN ('cobro', 'pago') THEN -mc.monto
            WHEN mc.tipo = 'ajuste' AND mc.referencia_tipo = 'remito_cancelado' THEN -mc.monto
            ELSE 0 
        END
    ), 0)) AS diferencia
FROM clientes c
LEFT JOIN movimientos_cuenta mc ON mc.entidad_tipo = 'cliente' AND mc.entidad_id = c.id
GROUP BY c.id, c.razon_social, c.saldo_cuenta;

-- ---------------------------------------------------------
-- RETENCIÓN Y RECUPERACIÓN DE VENTAS (CARRITOS ABANDONADOS, CUPONES, REPOSICIÓN)
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS carritos_abandonados (
    id                  SERIAL PRIMARY KEY,
    session_id          TEXT NOT NULL UNIQUE,
    cliente_nombre      TEXT,
    telefono            TEXT,
    email               TEXT,
    direccion           TEXT,
    zona                TEXT,
    items               JSONB NOT NULL DEFAULT '[]'::jsonb,
    total               NUMERIC NOT NULL DEFAULT 0,
    estado              TEXT NOT NULL DEFAULT 'activo'
                        CHECK (estado IN ('activo', 'abandonado', 'notificado', 'recuperado', 'expirado')),
    pedido_web_id       INTEGER REFERENCES pedidos_web(id) ON DELETE SET NULL,
    ultima_actividad_at TIMESTAMP NOT NULL DEFAULT NOW(),
    notificado_at       TIMESTAMP,
    recuperado_at       TIMESTAMP,
    created_at          TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_carritos_estado_actividad
    ON carritos_abandonados(estado, ultima_actividad_at);
CREATE INDEX IF NOT EXISTS idx_carritos_telefono
    ON carritos_abandonados(telefono);

CREATE TABLE IF NOT EXISTS cupones (
    id                  SERIAL PRIMARY KEY,
    codigo              TEXT NOT NULL UNIQUE,
    tipo_descuento      TEXT NOT NULL DEFAULT 'porcentaje'
                        CHECK (tipo_descuento IN ('porcentaje', 'monto_fijo')),
    valor_descuento     NUMERIC NOT NULL CHECK (valor_descuento > 0),
    cliente_id          INTEGER REFERENCES clientes(id) ON DELETE SET NULL,
    telefono_cliente    TEXT,
    remito_origen_id    INTEGER REFERENCES remitos(id) ON DELETE SET NULL,
    usos_maximos        INTEGER NOT NULL DEFAULT 1,
    usos_actuales       INTEGER NOT NULL DEFAULT 0,
    valido_hasta        TIMESTAMP NOT NULL,
    activo              BOOLEAN NOT NULL DEFAULT TRUE,
    usado_en_pedido_id  INTEGER REFERENCES pedidos_web(id) ON DELETE SET NULL,
    created_at          TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cupones_codigo ON cupones(UPPER(codigo));
CREATE INDEX IF NOT EXISTS idx_cupones_cliente ON cupones(cliente_id, valido_hasta DESC);

CREATE TABLE IF NOT EXISTS recordatorios_reposicion (
    id                  SERIAL PRIMARY KEY,
    cliente_id          INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
    remito_id           INTEGER NOT NULL UNIQUE REFERENCES remitos(id) ON DELETE CASCADE,
    cupon_id            INTEGER REFERENCES cupones(id) ON DELETE SET NULL,
    telefono            TEXT,
    enlace_recompra     TEXT NOT NULL,
    estado              TEXT NOT NULL DEFAULT 'pendiente'
                        CHECK (estado IN ('pendiente', 'enviado', 'convertido', 'descartado')),
    enviado_con_cupon   BOOLEAN NOT NULL DEFAULT FALSE,
    notificado_at       TIMESTAMP,
    convertido_at       TIMESTAMP,
    created_at          TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_reposicion_estado_fecha
    ON recordatorios_reposicion(estado, created_at DESC);

ALTER TABLE pedidos_web ADD COLUMN IF NOT EXISTS cupon_codigo TEXT;
ALTER TABLE pedidos_web ADD COLUMN IF NOT EXISTS descuento_monto NUMERIC NOT NULL DEFAULT 0;
ALTER TABLE pedidos_web ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT NOW();

-- ---------------------------------------------------------
-- GEOLOCALIZACIÓN Y ASIGNACIÓN DE REPARTIDOR (MAPA DE LOGÍSTICA)
-- ---------------------------------------------------------
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS lat DOUBLE PRECISION;
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS lng DOUBLE PRECISION;

ALTER TABLE remitos ADD COLUMN IF NOT EXISTS lat DOUBLE PRECISION;
ALTER TABLE remitos ADD COLUMN IF NOT EXISTS lng DOUBLE PRECISION;
ALTER TABLE remitos ADD COLUMN IF NOT EXISTS repartidor_asignado_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL;
ALTER TABLE remitos ADD COLUMN IF NOT EXISTS tracking_token TEXT;

CREATE INDEX IF NOT EXISTS idx_remitos_repartidor ON remitos(repartidor_asignado_id);
CREATE INDEX IF NOT EXISTS idx_remitos_coords ON remitos(lat, lng) WHERE lat IS NOT NULL AND lng IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_remitos_tracking_token ON remitos(tracking_token) WHERE tracking_token IS NOT NULL;

-- ---------------------------------------------------------
-- SUSCRIPCIONES WEB PUSH (NOTIFICACIONES AL CELULAR / PWA)
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS push_subscriptions (
    id          SERIAL PRIMARY KEY,
    usuario_id  INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    endpoint    TEXT NOT NULL UNIQUE,
    p256dh      TEXT NOT NULL,
    auth        TEXT NOT NULL,
    user_agent  TEXT,
    activa      BOOLEAN NOT NULL DEFAULT TRUE,
    created_at  TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_push_subs_usuario
    ON push_subscriptions(usuario_id) WHERE activa = TRUE;

-- ---------------------------------------------------------
-- ORGANIZACIÓN LOGÍSTICA (ZONAS / DÍAS / HORARIOS) Y RUTAS PREDETERMINADAS
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS rutas_predeterminadas (
    id                    SERIAL PRIMARY KEY,
    nombre                TEXT NOT NULL,
    zona                  TEXT,
    localidades           JSONB NOT NULL DEFAULT '[]'::jsonb,
    dia_semana            TEXT NOT NULL DEFAULT 'todos',
    franja_horaria        TEXT NOT NULL DEFAULT 'todo_el_dia',
    repartidor_default_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    origen_direccion      TEXT DEFAULT 'Ituzaingó, Buenos Aires, Argentina',
    origen_lat            DOUBLE PRECISION DEFAULT -34.6584,
    origen_lng            DOUBLE PRECISION DEFAULT -58.6672,
    paradas_fijas         JSONB NOT NULL DEFAULT '[]'::jsonb,
    link_google_maps      TEXT,
    notas                 TEXT,
    activa                BOOLEAN NOT NULL DEFAULT TRUE,
    created_at            TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at            TIMESTAMP NOT NULL DEFAULT NOW()
);

ALTER TABLE remitos ADD COLUMN IF NOT EXISTS fecha_entrega_programada DATE;
ALTER TABLE remitos ADD COLUMN IF NOT EXISTS franja_horaria TEXT;
ALTER TABLE remitos ADD COLUMN IF NOT EXISTS horario_entrega TEXT;
ALTER TABLE remitos ADD COLUMN IF NOT EXISTS zona_entrega TEXT;
ALTER TABLE remitos ADD COLUMN IF NOT EXISTS orden_entrega INTEGER;
ALTER TABLE remitos ADD COLUMN IF NOT EXISTS ruta_predeterminada_id INTEGER REFERENCES rutas_predeterminadas(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_remitos_fecha_entrega ON remitos(fecha_entrega_programada);
CREATE INDEX IF NOT EXISTS idx_remitos_zona_entrega ON remitos(zona_entrega);
CREATE INDEX IF NOT EXISTS idx_remitos_franja_horaria ON remitos(franja_horaria);
CREATE INDEX IF NOT EXISTS idx_remitos_ruta_predeterminada ON remitos(ruta_predeterminada_id);

-- Migración única: habilitar permiso /logistica a usuarios no-repartidor que ya tenían permisos explícitos de depósito o reparto
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM configuracion_sistema WHERE clave = 'migracion_permiso_logistica_v1') THEN
        UPDATE usuarios
        SET permisos = permisos || '["/logistica"]'::jsonb
        WHERE rol IN ('admin', 'deposito', 'administracion', 'ventas')
          AND jsonb_typeof(permisos) = 'array'
          AND jsonb_array_length(permisos) > 0
          AND (permisos ? '/deposito-kanban' OR permisos ? '/mi-ruta')
          AND NOT (permisos ? '/logistica');

        INSERT INTO configuracion_sistema (clave, valor)
        VALUES ('migracion_permiso_logistica_v1', 'true')
        ON CONFLICT (clave) DO NOTHING;
    END IF;
END $$;





