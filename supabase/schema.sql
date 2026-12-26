-- ============================================================================
-- Sistema POS y Gestión de Repuestos (Offline-First)
-- Esquema SQL completo para Supabase (PostgreSQL) con RLS y RPC de sincronización
-- ============================================================================

-- Extensión requerida para generación de UUIDs
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Esquema privado no expuesto por PostgREST para funciones auxiliares de RLS
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO authenticated;

-- ----------------------------------------------------------------------------
-- 1. TABLA: perfiles_usuario (Roles vinculados a auth.users)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.perfiles_usuario (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    rol VARCHAR(20) NOT NULL DEFAULT 'cajero'
        CHECK (rol IN ('admin', 'cajero')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE public.perfiles_usuario IS 'Roles operativos vinculados a Supabase Auth (admin o cajero).';

-- ----------------------------------------------------------------------------
-- 2. TABLA: productos (Catálogo maestro de repuestos)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.productos (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    codigo VARCHAR(64) NOT NULL UNIQUE,
    nombre TEXT NOT NULL,
    descripcion TEXT NOT NULL DEFAULT '',
    precio_usd NUMERIC(12, 4) NOT NULL CHECK (precio_usd >= 0),
    margen_ganancia NUMERIC(6, 2) NOT NULL DEFAULT 0 CHECK (margen_ganancia >= 0),
    -- Nota arquitectónica: no se impone CHECK (stock >= 0) para permitir la
    -- reconciliación de ventas concurrentes generadas en modo offline sin
    -- bloquear la cola de sincronización; las discrepancias se auditan luego.
    stock INTEGER NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_productos_codigo ON public.productos (codigo);
CREATE INDEX IF NOT EXISTS idx_productos_nombre ON public.productos (nombre);
CREATE INDEX IF NOT EXISTS idx_productos_updated_at ON public.productos (updated_at DESC);

-- Trigger para mantener updated_at actualizado automáticamente
CREATE OR REPLACE FUNCTION public.actualizar_timestamp_productos()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_productos_updated_at ON public.productos;
CREATE TRIGGER trg_productos_updated_at
    BEFORE UPDATE ON public.productos
    FOR EACH ROW
    EXECUTE FUNCTION public.actualizar_timestamp_productos();

-- ----------------------------------------------------------------------------
-- 3. TABLA: tasa_cambio (Histórico y última tasa BCV vigente)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.tasa_cambio (
    id SERIAL PRIMARY KEY,
    tasa_bcv NUMERIC(12, 4) NOT NULL CHECK (tasa_bcv > 0),
    fecha_actualizacion TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tasa_cambio_fecha ON public.tasa_cambio (fecha_actualizacion DESC);

-- ----------------------------------------------------------------------------
-- 4. TABLA: ventas (Cabecera de notas de venta y trazabilidad offline)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ventas (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    numero_nota SERIAL UNIQUE NOT NULL,
    cliente_nombre TEXT NOT NULL DEFAULT 'Consumidor Final',
    cliente_documento TEXT NOT NULL DEFAULT '',
    subtotal_usd NUMERIC(12, 4) NOT NULL CHECK (subtotal_usd >= 0),
    total_usd NUMERIC(12, 4) NOT NULL CHECK (total_usd >= 0),
    total_bs NUMERIC(14, 2) NOT NULL CHECK (total_bs >= 0),
    tasa_aplicada NUMERIC(12, 4) NOT NULL CHECK (tasa_aplicada > 0),
    metodo_pago VARCHAR(30) NOT NULL
        CHECK (metodo_pago IN (
            'pago_movil',
            'punto_venta',
            'efectivo_bs',
            'binance',
            'zelle',
            'cash_usd'
        )),
    moneda_operacion VARCHAR(3) NOT NULL
        CHECK (moneda_operacion IN ('VES', 'USD')),
    estado_sincronizacion VARCHAR(20) NOT NULL DEFAULT 'sincronizado'
        CHECK (estado_sincronizacion IN ('sincronizado', 'pendiente')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    -- Regla de negocio: correspondencia estricta Método de Pago <-> Moneda
    CONSTRAINT chk_metodo_pago_moneda CHECK (
        (moneda_operacion = 'VES' AND metodo_pago IN ('pago_movil', 'punto_venta', 'efectivo_bs'))
        OR
        (moneda_operacion = 'USD' AND metodo_pago IN ('binance', 'zelle', 'cash_usd'))
    )
);

CREATE INDEX IF NOT EXISTS idx_ventas_created_at ON public.ventas (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ventas_estado_sync ON public.ventas (estado_sincronizacion);

-- ----------------------------------------------------------------------------
-- 5. TABLA: detalle_ventas (Líneas de productos por venta)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.detalle_ventas (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    venta_id UUID NOT NULL REFERENCES public.ventas(id) ON DELETE CASCADE,
    producto_id UUID NOT NULL REFERENCES public.productos(id) ON DELETE RESTRICT,
    cantidad INTEGER NOT NULL CHECK (cantidad > 0),
    precio_unitario_usd NUMERIC(12, 4) NOT NULL CHECK (precio_unitario_usd >= 0),
    subtotal_usd NUMERIC(12, 4) NOT NULL CHECK (subtotal_usd >= 0)
);

CREATE INDEX IF NOT EXISTS idx_detalle_ventas_venta_id ON public.detalle_ventas (venta_id);
CREATE INDEX IF NOT EXISTS idx_detalle_ventas_producto_id ON public.detalle_ventas (producto_id);

-- ============================================================================
-- FUNCIÓN AUXILIAR DE ROLES Y POLÍTICAS RLS (Row Level Security)
-- ============================================================================

-- Evita recursión infinita al consultar el rol dentro de políticas RLS
CREATE OR REPLACE FUNCTION private.obtener_rol_usuario()
RETURNS VARCHAR
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT rol
    FROM public.perfiles_usuario
    WHERE id = (SELECT auth.uid())
    LIMIT 1;
$$;

REVOKE ALL ON FUNCTION private.obtener_rol_usuario() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.obtener_rol_usuario() TO authenticated;

-- Habilitar RLS en todas las tablas
ALTER TABLE public.perfiles_usuario ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.productos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tasa_cambio ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ventas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.detalle_ventas ENABLE ROW LEVEL SECURITY;

-- --- Políticas: perfiles_usuario ---
DROP POLICY IF EXISTS "Usuario lee su propio perfil" ON public.perfiles_usuario;
CREATE POLICY "Usuario lee su propio perfil"
    ON public.perfiles_usuario FOR SELECT
    TO authenticated
    USING (id = (SELECT auth.uid()) OR private.obtener_rol_usuario() = 'admin');

DROP POLICY IF EXISTS "Admin inserta perfiles" ON public.perfiles_usuario;
CREATE POLICY "Admin inserta perfiles"
    ON public.perfiles_usuario FOR INSERT
    TO authenticated
    WITH CHECK (private.obtener_rol_usuario() = 'admin');

DROP POLICY IF EXISTS "Admin actualiza perfiles" ON public.perfiles_usuario;
CREATE POLICY "Admin actualiza perfiles"
    ON public.perfiles_usuario FOR UPDATE
    TO authenticated
    USING (private.obtener_rol_usuario() = 'admin')
    WITH CHECK (private.obtener_rol_usuario() = 'admin');

DROP POLICY IF EXISTS "Admin elimina perfiles" ON public.perfiles_usuario;
CREATE POLICY "Admin elimina perfiles"
    ON public.perfiles_usuario FOR DELETE
    TO authenticated
    USING (private.obtener_rol_usuario() = 'admin');

-- --- Políticas: productos ---
DROP POLICY IF EXISTS "Personal autenticado lee productos" ON public.productos;
CREATE POLICY "Personal autenticado lee productos"
    ON public.productos FOR SELECT
    TO authenticated
    USING (private.obtener_rol_usuario() IN ('admin', 'cajero'));

DROP POLICY IF EXISTS "Admin inserta productos" ON public.productos;
CREATE POLICY "Admin inserta productos"
    ON public.productos FOR INSERT
    TO authenticated
    WITH CHECK (private.obtener_rol_usuario() = 'admin');

DROP POLICY IF EXISTS "Admin actualiza productos" ON public.productos;
CREATE POLICY "Admin actualiza productos"
    ON public.productos FOR UPDATE
    TO authenticated
    USING (private.obtener_rol_usuario() = 'admin')
    WITH CHECK (private.obtener_rol_usuario() = 'admin');

DROP POLICY IF EXISTS "Admin elimina productos" ON public.productos;
CREATE POLICY "Admin elimina productos"
    ON public.productos FOR DELETE
    TO authenticated
    USING (private.obtener_rol_usuario() = 'admin');

-- --- Políticas: tasa_cambio ---
DROP POLICY IF EXISTS "Personal autenticado lee tasa de cambio" ON public.tasa_cambio;
CREATE POLICY "Personal autenticado lee tasa de cambio"
    ON public.tasa_cambio FOR SELECT
    TO authenticated
    USING (private.obtener_rol_usuario() IN ('admin', 'cajero'));

DROP POLICY IF EXISTS "Admin inserta tasa de cambio" ON public.tasa_cambio;
CREATE POLICY "Admin inserta tasa de cambio"
    ON public.tasa_cambio FOR INSERT
    TO authenticated
    WITH CHECK (private.obtener_rol_usuario() = 'admin');

DROP POLICY IF EXISTS "Admin actualiza tasa de cambio" ON public.tasa_cambio;
CREATE POLICY "Admin actualiza tasa de cambio"
    ON public.tasa_cambio FOR UPDATE
    TO authenticated
    USING (private.obtener_rol_usuario() = 'admin')
    WITH CHECK (private.obtener_rol_usuario() = 'admin');

DROP POLICY IF EXISTS "Admin elimina tasa de cambio" ON public.tasa_cambio;
CREATE POLICY "Admin elimina tasa de cambio"
    ON public.tasa_cambio FOR DELETE
    TO authenticated
    USING (private.obtener_rol_usuario() = 'admin');

-- --- Políticas: ventas ---
DROP POLICY IF EXISTS "Personal autenticado lee ventas" ON public.ventas;
CREATE POLICY "Personal autenticado lee ventas"
    ON public.ventas FOR SELECT
    TO authenticated
    USING (private.obtener_rol_usuario() IN ('admin', 'cajero'));

DROP POLICY IF EXISTS "Personal autenticado registra ventas" ON public.ventas;
CREATE POLICY "Personal autenticado registra ventas"
    ON public.ventas FOR INSERT
    TO authenticated
    WITH CHECK (private.obtener_rol_usuario() IN ('admin', 'cajero'));

DROP POLICY IF EXISTS "Admin modifica o elimina ventas" ON public.ventas;
CREATE POLICY "Admin modifica o elimina ventas"
    ON public.ventas FOR UPDATE
    TO authenticated
    USING (private.obtener_rol_usuario() = 'admin')
    WITH CHECK (private.obtener_rol_usuario() = 'admin');

DROP POLICY IF EXISTS "Admin elimina ventas" ON public.ventas;
CREATE POLICY "Admin elimina ventas"
    ON public.ventas FOR DELETE
    TO authenticated
    USING (private.obtener_rol_usuario() = 'admin');

-- --- Políticas: detalle_ventas ---
DROP POLICY IF EXISTS "Personal autenticado lee detalle_ventas" ON public.detalle_ventas;
CREATE POLICY "Personal autenticado lee detalle_ventas"
    ON public.detalle_ventas FOR SELECT
    TO authenticated
    USING (private.obtener_rol_usuario() IN ('admin', 'cajero'));

DROP POLICY IF EXISTS "Personal autenticado registra detalle_ventas" ON public.detalle_ventas;
CREATE POLICY "Personal autenticado registra detalle_ventas"
    ON public.detalle_ventas FOR INSERT
    TO authenticated
    WITH CHECK (private.obtener_rol_usuario() IN ('admin', 'cajero'));

DROP POLICY IF EXISTS "Admin gestiona detalle_ventas" ON public.detalle_ventas;
CREATE POLICY "Admin gestiona detalle_ventas"
    ON public.detalle_ventas FOR UPDATE
    TO authenticated
    USING (private.obtener_rol_usuario() = 'admin')
    WITH CHECK (private.obtener_rol_usuario() = 'admin');

DROP POLICY IF EXISTS "Admin elimina detalle_ventas" ON public.detalle_ventas;
CREATE POLICY "Admin elimina detalle_ventas"
    ON public.detalle_ventas FOR DELETE
    TO authenticated
    USING (private.obtener_rol_usuario() = 'admin');

-- ============================================================================
-- RPC ATÓMICO E IDEMPOTENTE PARA SINCRONIZACIÓN EN LOTE (Offline -> Supabase)
-- ============================================================================
-- Permite que cajeros y admins envíen un lote de ventas offline en una sola
-- transacción atómica, descontando inventario real sin otorgar permiso UPDATE
-- arbitrario sobre precios/márgenes de productos al rol cajero.
CREATE OR REPLACE FUNCTION public.sincronizar_lote_ventas(p_ventas JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid UUID;
    v_rol VARCHAR;
    v_venta JSONB;
    v_detalle JSONB;
    v_venta_id UUID;
    v_ya_existe BOOLEAN;
    v_sincronizadas UUID[] := ARRAY[]::UUID[];
BEGIN
    v_uid := (SELECT auth.uid());
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Acceso denegado: sesión no autenticada';
    END IF;

    v_rol := private.obtener_rol_usuario();
    IF v_rol IS NULL OR v_rol NOT IN ('admin', 'cajero') THEN
        RAISE EXCEPTION 'Acceso denegado: usuario sin rol operativo válido';
    END IF;

    IF p_ventas IS NULL OR jsonb_typeof(p_ventas) <> 'array' THEN
        RAISE EXCEPTION 'El parámetro p_ventas debe ser un arreglo JSON';
    END IF;

    FOR v_venta IN SELECT * FROM jsonb_array_elements(p_ventas)
    LOOP
        v_venta_id := (v_venta->>'id')::UUID;

        -- Idempotencia: si la venta ya fue sincronizada en un reintento previo, se omite el descuento duplicado
        SELECT EXISTS(SELECT 1 FROM public.ventas WHERE id = v_venta_id)
        INTO v_ya_existe;

        IF NOT v_ya_existe THEN
            INSERT INTO public.ventas (
                id,
                cliente_nombre,
                cliente_documento,
                subtotal_usd,
                total_usd,
                total_bs,
                tasa_aplicada,
                metodo_pago,
                moneda_operacion,
                estado_sincronizacion,
                created_at
            ) VALUES (
                v_venta_id,
                COALESCE(NULLIF(v_venta->>'cliente_nombre', ''), 'Consumidor Final'),
                COALESCE(v_venta->>'cliente_documento', ''),
                (v_venta->>'subtotal_usd')::NUMERIC,
                (v_venta->>'total_usd')::NUMERIC,
                (v_venta->>'total_bs')::NUMERIC,
                (v_venta->>'tasa_aplicada')::NUMERIC,
                v_venta->>'metodo_pago',
                v_venta->>'moneda_operacion',
                'sincronizado',
                COALESCE((v_venta->>'created_at')::TIMESTAMPTZ, NOW())
            );

            FOR v_detalle IN SELECT * FROM jsonb_array_elements(v_venta->'detalles')
            LOOP
                INSERT INTO public.detalle_ventas (
                    id,
                    venta_id,
                    producto_id,
                    cantidad,
                    precio_unitario_usd,
                    subtotal_usd
                ) VALUES (
                    COALESCE((v_detalle->>'id')::UUID, gen_random_uuid()),
                    v_venta_id,
                    (v_detalle->>'producto_id')::UUID,
                    (v_detalle->>'cantidad')::INTEGER,
                    (v_detalle->>'precio_unitario_usd')::NUMERIC,
                    (v_detalle->>'subtotal_usd')::NUMERIC
                );

                UPDATE public.productos
                SET stock = stock - (v_detalle->>'cantidad')::INTEGER
                WHERE id = (v_detalle->>'producto_id')::UUID;
            END LOOP;
        END IF;

        v_sincronizadas := array_append(v_sincronizadas, v_venta_id);
    END LOOP;

    RETURN jsonb_build_object(
        'sincronizadas', to_jsonb(v_sincronizadas),
        'total_procesadas', COALESCE(array_length(v_sincronizadas, 1), 0)
    );
END;
$$;

REVOKE ALL ON FUNCTION public.sincronizar_lote_ventas(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sincronizar_lote_ventas(JSONB) TO authenticated;
