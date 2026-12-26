-- Slice 4: Pedidos Móviles de Vendedores -> Facturación Centralizada -> Reporte de Ventas por Vendedor y Comisiones
-- Reglas: Solo USD y VES, idempotencia por client_op_id, sin borrado físico, RLS estricto por rol.

-- 1. Ampliar perfiles_usuario con rol 'vendedor', display_name y comision_pct
ALTER TABLE public.perfiles_usuario
    DROP CONSTRAINT IF EXISTS perfiles_usuario_rol_check;

ALTER TABLE public.perfiles_usuario
    ADD CONSTRAINT perfiles_usuario_rol_check CHECK (rol IN ('admin', 'cajero', 'vendedor'));

ALTER TABLE public.perfiles_usuario
    ADD COLUMN IF NOT EXISTS display_name TEXT,
    ADD COLUMN IF NOT EXISTS comision_pct NUMERIC(6, 2) NOT NULL DEFAULT 0;

-- Permitir a admin/cajero consultar perfiles de vendedores para atribución y reportes, y a cada usuario leer el suyo
DROP POLICY IF EXISTS "perfiles_select_operativo" ON public.perfiles_usuario;
CREATE POLICY "perfiles_select_operativo"
    ON public.perfiles_usuario
    FOR SELECT
    TO authenticated
    USING (
        id = (SELECT auth.uid())
        OR private.obtener_rol_usuario() IN ('admin', 'cajero')
    );

DROP POLICY IF EXISTS "perfiles_update_admin" ON public.perfiles_usuario;
CREATE POLICY "perfiles_update_admin"
    ON public.perfiles_usuario
    FOR UPDATE
    TO authenticated
    USING (private.obtener_rol_usuario() = 'admin')
    WITH CHECK (private.obtener_rol_usuario() = 'admin');

-- Permitir a vendedor leer catálogo, tasa BCV y clientes (plus alta rápida de clientes)
DROP POLICY IF EXISTS "productos_select_vendedor" ON public.productos;
CREATE POLICY "productos_select_vendedor"
    ON public.productos
    FOR SELECT
    TO authenticated
    USING (private.obtener_rol_usuario() = 'vendedor');

DROP POLICY IF EXISTS "tasa_select_vendedor" ON public.tasa_cambio;
CREATE POLICY "tasa_select_vendedor"
    ON public.tasa_cambio
    FOR SELECT
    TO authenticated
    USING (private.obtener_rol_usuario() = 'vendedor');

DROP POLICY IF EXISTS "customers_select_vendedor" ON public.customers;
CREATE POLICY "customers_select_vendedor"
    ON public.customers
    FOR SELECT
    TO authenticated
    USING (private.obtener_rol_usuario() = 'vendedor');

DROP POLICY IF EXISTS "customers_insert_vendedor" ON public.customers;
CREATE POLICY "customers_insert_vendedor"
    ON public.customers
    FOR INSERT
    TO authenticated
    WITH CHECK (private.obtener_rol_usuario() = 'vendedor');

-- 2. Tablas de pedidos móviles de vendedores
CREATE TABLE IF NOT EXISTS public.sales_orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    client_op_id UUID NOT NULL UNIQUE,
    order_number VARCHAR(40) NOT NULL,
    vendedor_id UUID NOT NULL REFERENCES public.perfiles_usuario(id) ON DELETE RESTRICT,
    vendedor_email TEXT NOT NULL DEFAULT '',
    vendedor_name TEXT NOT NULL DEFAULT '',
    canal_venta VARCHAR(20) NOT NULL DEFAULT 'tienda' CHECK (canal_venta IN ('mercadolibre', 'tienda')),
    status VARCHAR(20) NOT NULL DEFAULT 'pending_billing' CHECK (status IN ('pending_billing', 'billed', 'cancelled')),
    customer_id UUID NULL REFERENCES public.customers(id) ON DELETE SET NULL,
    customer_name TEXT NOT NULL DEFAULT 'Consumidor Final',
    customer_id_number TEXT NOT NULL DEFAULT '',
    customer_phone TEXT NOT NULL DEFAULT '',
    subtotal_usd NUMERIC(14, 2) NOT NULL DEFAULT 0,
    notes TEXT,
    converted_sale_id UUID NULL,
    converted_invoice_id UUID NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sales_orders_status ON public.sales_orders(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sales_orders_vendedor ON public.sales_orders(vendedor_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.sales_order_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sales_order_id UUID NOT NULL REFERENCES public.sales_orders(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES public.productos(id) ON DELETE RESTRICT,
    qty INTEGER NOT NULL CHECK (qty > 0),
    unit_price_usd NUMERIC(14, 4) NOT NULL CHECK (unit_price_usd >= 0),
    subtotal_usd NUMERIC(14, 4) NOT NULL CHECK (subtotal_usd >= 0)
);

CREATE INDEX IF NOT EXISTS idx_sales_order_items_order ON public.sales_order_items(sales_order_id);

ALTER TABLE public.sales_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales_order_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "sales_orders_select_policy" ON public.sales_orders;
CREATE POLICY "sales_orders_select_policy"
    ON public.sales_orders
    FOR SELECT
    TO authenticated
    USING (
        private.obtener_rol_usuario() IN ('admin', 'cajero')
        OR (private.obtener_rol_usuario() = 'vendedor' AND vendedor_id = (SELECT auth.uid()))
    );

DROP POLICY IF EXISTS "sales_orders_insert_policy" ON public.sales_orders;
CREATE POLICY "sales_orders_insert_policy"
    ON public.sales_orders
    FOR INSERT
    TO authenticated
    WITH CHECK (
        private.obtener_rol_usuario() IN ('admin', 'cajero')
        OR (private.obtener_rol_usuario() = 'vendedor' AND vendedor_id = (SELECT auth.uid()))
    );

DROP POLICY IF EXISTS "sales_orders_update_policy" ON public.sales_orders;
CREATE POLICY "sales_orders_update_policy"
    ON public.sales_orders
    FOR UPDATE
    TO authenticated
    USING (
        private.obtener_rol_usuario() IN ('admin', 'cajero')
        OR (private.obtener_rol_usuario() = 'vendedor' AND vendedor_id = (SELECT auth.uid()) AND status = 'pending_billing')
    )
    WITH CHECK (
        private.obtener_rol_usuario() IN ('admin', 'cajero')
        OR (private.obtener_rol_usuario() = 'vendedor' AND vendedor_id = (SELECT auth.uid()))
    );

DROP POLICY IF EXISTS "sales_order_items_select_policy" ON public.sales_order_items;
CREATE POLICY "sales_order_items_select_policy"
    ON public.sales_order_items
    FOR SELECT
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.sales_orders so
            WHERE so.id = sales_order_id
              AND (
                  private.obtener_rol_usuario() IN ('admin', 'cajero')
                  OR so.vendedor_id = (SELECT auth.uid())
              )
        )
    );

DROP POLICY IF EXISTS "sales_order_items_insert_policy" ON public.sales_order_items;
CREATE POLICY "sales_order_items_insert_policy"
    ON public.sales_order_items
    FOR INSERT
    TO authenticated
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM public.sales_orders so
            WHERE so.id = sales_order_id
              AND (
                  private.obtener_rol_usuario() IN ('admin', 'cajero')
                  OR so.vendedor_id = (SELECT auth.uid())
              )
        )
    );

-- 3. Atribución de vendedor y comisión congelada en ventas y facturas CxC
ALTER TABLE public.ventas
    ADD COLUMN IF NOT EXISTS vendedor_id UUID NULL REFERENCES public.perfiles_usuario(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS sales_order_id UUID NULL REFERENCES public.sales_orders(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS comision_vendedor_pct NUMERIC(6, 2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS comision_vendedor_usd NUMERIC(12, 2) NOT NULL DEFAULT 0;

ALTER TABLE public.invoices
    ADD COLUMN IF NOT EXISTS canal_venta VARCHAR(20) NOT NULL DEFAULT 'tienda' CHECK (canal_venta IN ('mercadolibre', 'tienda')),
    ADD COLUMN IF NOT EXISTS sales_order_id UUID NULL REFERENCES public.sales_orders(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS comision_vendedor_pct NUMERIC(6, 2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS comision_vendedor_usd NUMERIC(12, 2) NOT NULL DEFAULT 0;

-- 4. RPC idempotente para guardar pedido de vendedor (sin descontar inventario)
CREATE OR REPLACE FUNCTION public.rpc_guardar_pedido_vendedor(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid UUID;
    v_rol VARCHAR;
    v_client_op_id UUID;
    v_existing RECORD;
    v_order_id UUID;
    v_vendedor_id UUID;
    v_canal VARCHAR(20);
    v_subtotal NUMERIC(14, 2);
    v_item JSONB;
BEGIN
    v_uid := (SELECT auth.uid());
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Acceso denegado: sesión no autenticada';
    END IF;

    v_rol := private.obtener_rol_usuario();
    IF v_rol IS NULL OR v_rol NOT IN ('admin', 'cajero', 'vendedor') THEN
        RAISE EXCEPTION 'Acceso denegado: rol operativo requerido';
    END IF;

    v_client_op_id := (p_payload->>'client_op_id')::UUID;
    IF v_client_op_id IS NULL THEN
        RAISE EXCEPTION 'client_op_id es obligatorio para idempotencia';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended(v_client_op_id::TEXT, 0));

    SELECT id, order_number, status
    INTO v_existing
    FROM public.sales_orders
    WHERE client_op_id = v_client_op_id;

    IF FOUND THEN
        RETURN jsonb_build_object(
            'order_id', v_existing.id,
            'order_number', v_existing.order_number,
            'status', v_existing.status,
            'idempotent_hit', TRUE
        );
    END IF;

    v_order_id := COALESCE((p_payload->>'id')::UUID, gen_random_uuid());
    v_vendedor_id := CASE
        WHEN v_rol = 'vendedor' THEN v_uid
        ELSE COALESCE(NULLIF(p_payload->>'vendedor_id', '')::UUID, v_uid)
    END;

    v_canal := CASE
        WHEN (p_payload->>'canal_venta') = 'mercadolibre' THEN 'mercadolibre'
        ELSE 'tienda'
    END;

    v_subtotal := ROUND(COALESCE((p_payload->>'subtotal_usd')::NUMERIC, 0), 2);

    INSERT INTO public.sales_orders (
        id,
        client_op_id,
        order_number,
        vendedor_id,
        vendedor_email,
        vendedor_name,
        canal_venta,
        status,
        customer_id,
        customer_name,
        customer_id_number,
        customer_phone,
        subtotal_usd,
        notes,
        created_at,
        updated_at
    ) VALUES (
        v_order_id,
        v_client_op_id,
        COALESCE(NULLIF(p_payload->>'order_number', ''), 'PED-' || UPPER(SUBSTRING(v_order_id::TEXT, 1, 6))),
        v_vendedor_id,
        COALESCE(p_payload->>'vendedor_email', ''),
        COALESCE(NULLIF(p_payload->>'vendedor_name', ''), COALESCE(p_payload->>'vendedor_email', 'Vendedor')),
        v_canal,
        'pending_billing',
        NULLIF(p_payload->>'customer_id', '')::UUID,
        COALESCE(NULLIF(p_payload->>'customer_name', ''), 'Consumidor Final'),
        COALESCE(p_payload->>'customer_id_number', ''),
        COALESCE(p_payload->>'customer_phone', ''),
        v_subtotal,
        NULLIF(p_payload->>'notes', ''),
        COALESCE((p_payload->>'created_at')::TIMESTAMPTZ, NOW()),
        NOW()
    );

    IF jsonb_typeof(p_payload->'items') = 'array' THEN
        FOR v_item IN SELECT * FROM jsonb_array_elements(p_payload->'items')
        LOOP
            INSERT INTO public.sales_order_items (
                id,
                sales_order_id,
                product_id,
                qty,
                unit_price_usd,
                subtotal_usd
            ) VALUES (
                COALESCE(NULLIF(v_item->>'id', '')::UUID, gen_random_uuid()),
                v_order_id,
                (v_item->>'product_id')::UUID,
                (v_item->>'qty')::INTEGER,
                (v_item->>'unit_price_usd')::NUMERIC,
                (v_item->>'subtotal_usd')::NUMERIC
            );
        END LOOP;
    END IF;

    RETURN jsonb_build_object(
        'order_id', v_order_id,
        'order_number', COALESCE(NULLIF(p_payload->>'order_number', ''), 'PED-' || UPPER(SUBSTRING(v_order_id::TEXT, 1, 6))),
        'status', 'pending_billing',
        'idempotent_hit', FALSE
    );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_guardar_pedido_vendedor(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_guardar_pedido_vendedor(JSONB) TO authenticated;

-- 5. RPC para marcar pedido como facturado o cancelado (sin borrado físico)
CREATE OR REPLACE FUNCTION public.rpc_marcar_pedido_facturado(
    p_order_id UUID,
    p_sale_id UUID DEFAULT NULL,
    p_invoice_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid UUID;
    v_rol VARCHAR;
BEGIN
    v_uid := (SELECT auth.uid());
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Acceso denegado';
    END IF;
    v_rol := private.obtener_rol_usuario();
    IF v_rol IS NULL OR v_rol NOT IN ('admin', 'cajero') THEN
        RAISE EXCEPTION 'Solo admin o cajero pueden facturar pedidos';
    END IF;

    UPDATE public.sales_orders
    SET status = 'billed',
        converted_sale_id = COALESCE(p_sale_id, converted_sale_id),
        converted_invoice_id = COALESCE(p_invoice_id, converted_invoice_id),
        updated_at = NOW()
    WHERE id = p_order_id
      AND status <> 'cancelled';

    RETURN jsonb_build_object('order_id', p_order_id, 'status', 'billed');
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_marcar_pedido_facturado(UUID, UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_marcar_pedido_facturado(UUID, UUID, UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.rpc_cancelar_pedido_vendedor(p_order_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid UUID;
    v_rol VARCHAR;
    v_owner UUID;
    v_status VARCHAR;
BEGIN
    v_uid := (SELECT auth.uid());
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Acceso denegado';
    END IF;
    v_rol := private.obtener_rol_usuario();

    SELECT vendedor_id, status INTO v_owner, v_status
    FROM public.sales_orders WHERE id = p_order_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Pedido no encontrado';
    END IF;
    IF v_status = 'billed' THEN
        RAISE EXCEPTION 'No se puede cancelar un pedido ya facturado';
    END IF;
    IF v_rol = 'vendedor' AND v_owner <> v_uid THEN
        RAISE EXCEPTION 'No puedes cancelar pedidos de otro vendedor';
    END IF;
    IF v_rol NOT IN ('admin', 'cajero', 'vendedor') THEN
        RAISE EXCEPTION 'Rol sin permiso';
    END IF;

    UPDATE public.sales_orders
    SET status = 'cancelled',
        updated_at = NOW()
    WHERE id = p_order_id;

    RETURN jsonb_build_object('order_id', p_order_id, 'status', 'cancelled');
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_cancelar_pedido_vendedor(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_cancelar_pedido_vendedor(UUID) TO authenticated;

-- 6. RPC admin para configurar comisión y nombre visible de vendedor
CREATE OR REPLACE FUNCTION public.rpc_actualizar_comision_vendedor(
    p_vendedor_id UUID,
    p_comision_pct NUMERIC,
    p_display_name TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_rol VARCHAR;
    v_pct NUMERIC(6, 2);
BEGIN
    v_rol := private.obtener_rol_usuario();
    IF v_rol IS DISTINCT FROM 'admin' THEN
        RAISE EXCEPTION 'Solo el administrador puede configurar comisiones de vendedores';
    END IF;

    v_pct := ROUND(GREATEST(0, LEAST(100, COALESCE(p_comision_pct, 0))), 2);

    UPDATE public.perfiles_usuario
    SET comision_pct = v_pct,
        display_name = COALESCE(NULLIF(TRIM(p_display_name), ''), display_name)
    WHERE id = p_vendedor_id;

    RETURN jsonb_build_object('vendedor_id', p_vendedor_id, 'comision_pct', v_pct);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_actualizar_comision_vendedor(UUID, NUMERIC, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_actualizar_comision_vendedor(UUID, NUMERIC, TEXT) TO authenticated;

-- 7. Actualizar sincronizar_lote_ventas para atribución de vendedor, comisión y cierre de sales_order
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
    v_pago JSONB;
    v_venta_id UUID;
    v_ya_existe BOOLEAN;
    v_sincronizadas UUID[] := ARRAY[]::UUID[];
    v_session_id UUID;
    v_canal VARCHAR(20);
    v_vendedor_id UUID;
    v_sales_order_id UUID;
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
        PERFORM pg_advisory_xact_lock(hashtextextended(v_venta_id::TEXT, 0));

        SELECT EXISTS(SELECT 1 FROM public.ventas WHERE id = v_venta_id)
        INTO v_ya_existe;

        IF NOT v_ya_existe THEN
            v_session_id := NULLIF(v_venta->>'cash_session_id', '')::UUID;
            IF v_session_id IS NOT NULL THEN
                IF NOT EXISTS (SELECT 1 FROM public.cash_sessions WHERE id = v_session_id) THEN
                    v_session_id := NULL;
                END IF;
            END IF;

            v_canal := CASE
                WHEN (v_venta->>'canal_venta') = 'mercadolibre' THEN 'mercadolibre'
                ELSE 'tienda'
            END;

            v_vendedor_id := NULLIF(v_venta->>'vendedor_id', '')::UUID;
            IF v_vendedor_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.perfiles_usuario WHERE id = v_vendedor_id) THEN
                v_vendedor_id := NULL;
            END IF;

            v_sales_order_id := NULLIF(v_venta->>'sales_order_id', '')::UUID;
            IF v_sales_order_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.sales_orders WHERE id = v_sales_order_id) THEN
                v_sales_order_id := NULL;
            END IF;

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
                cash_session_id,
                rounding_adjustment_usd,
                canal_venta,
                comision_ml_pct,
                comision_ml_usd,
                vendedor_id,
                sales_order_id,
                comision_vendedor_pct,
                comision_vendedor_usd,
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
                v_session_id,
                COALESCE((v_venta->>'rounding_adjustment_usd')::NUMERIC, 0),
                v_canal,
                CASE
                    WHEN v_canal = 'mercadolibre' THEN COALESCE((v_venta->>'comision_ml_pct')::NUMERIC, 0)
                    ELSE 0
                END,
                CASE
                    WHEN v_canal = 'mercadolibre' THEN COALESCE((v_venta->>'comision_ml_usd')::NUMERIC, 0)
                    ELSE 0
                END,
                v_vendedor_id,
                v_sales_order_id,
                COALESCE((v_venta->>'comision_vendedor_pct')::NUMERIC, 0),
                COALESCE((v_venta->>'comision_vendedor_usd')::NUMERIC, 0),
                'sincronizado',
                COALESCE((v_venta->>'created_at')::TIMESTAMPTZ, NOW())
            );

            IF v_sales_order_id IS NOT NULL THEN
                UPDATE public.sales_orders
                SET status = 'billed',
                    converted_sale_id = v_venta_id,
                    updated_at = NOW()
                WHERE id = v_sales_order_id
                  AND status <> 'cancelled';
            END IF;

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

            IF jsonb_typeof(v_venta->'pagos') = 'array' AND jsonb_array_length(v_venta->'pagos') > 0 THEN
                FOR v_pago IN SELECT * FROM jsonb_array_elements(v_venta->'pagos')
                LOOP
                    INSERT INTO public.sale_payments (
                        id,
                        venta_id,
                        payment_method,
                        currency_code,
                        amount_original,
                        fx_rate_applied,
                        amount_usd_eq,
                        reference_code
                    ) VALUES (
                        COALESCE(NULLIF(v_pago->>'id', '')::UUID, gen_random_uuid()),
                        v_venta_id,
                        v_pago->>'payment_method',
                        v_pago->>'currency_code',
                        (v_pago->>'amount_original')::NUMERIC,
                        (v_pago->>'fx_rate_applied')::NUMERIC,
                        (v_pago->>'amount_usd_eq')::NUMERIC,
                        NULLIF(v_pago->>'reference_code', '')
                    );
                END LOOP;
            ELSIF (v_venta->>'metodo_pago') <> 'mixto' THEN
                INSERT INTO public.sale_payments (
                    venta_id,
                    payment_method,
                    currency_code,
                    amount_original,
                    fx_rate_applied,
                    amount_usd_eq
                ) VALUES (
                    v_venta_id,
                    v_venta->>'metodo_pago',
                    v_venta->>'moneda_operacion',
                    CASE
                        WHEN (v_venta->>'moneda_operacion') = 'VES' THEN (v_venta->>'total_bs')::NUMERIC
                        ELSE (v_venta->>'total_usd')::NUMERIC
                    END,
                    CASE
                        WHEN (v_venta->>'moneda_operacion') = 'VES' THEN (v_venta->>'tasa_aplicada')::NUMERIC
                        ELSE 1
                    END,
                    GREATEST(0.01, (v_venta->>'total_usd')::NUMERIC)
                );
            END IF;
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

-- 8. Actualizar rpc_registrar_factura_cxc para preservar canal_venta, sales_order_id y comisión de vendedor
CREATE OR REPLACE FUNCTION public.rpc_registrar_factura_cxc(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid UUID;
    v_rol VARCHAR;
    v_client_op_id UUID;
    v_invoice_id UUID;
    v_existing RECORD;
    v_item JSONB;
    v_total NUMERIC(14, 2);
    v_subtotal NUMERIC(14, 2);
    v_tax NUMERIC(14, 2);
    v_pay_mode TEXT;
    v_surcharge NUMERIC(6, 2);
    v_credit_days INTEGER;
    v_canal VARCHAR(20);
    v_sales_order_id UUID;
    v_seller_id UUID;
    v_com_pct NUMERIC(6, 2);
    v_com_usd NUMERIC(12, 2);
BEGIN
    v_uid := (SELECT auth.uid());
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Acceso denegado: sesión no autenticada';
    END IF;

    v_rol := private.obtener_rol_usuario();
    IF v_rol IS NULL OR v_rol NOT IN ('admin', 'cajero') THEN
        RAISE EXCEPTION 'Acceso denegado: rol operativo requerido';
    END IF;

    v_client_op_id := (p_payload->>'client_op_id')::UUID;
    IF v_client_op_id IS NULL THEN
        RAISE EXCEPTION 'client_op_id es obligatorio para idempotencia';
    END IF;

    SELECT id, invoice_number, balance_due, status
    INTO v_existing
    FROM public.invoices
    WHERE client_op_id = v_client_op_id;

    IF FOUND THEN
        RETURN jsonb_build_object(
            'invoice_id', v_existing.id,
            'invoice_number', v_existing.invoice_number,
            'balance_due', v_existing.balance_due,
            'status', v_existing.status,
            'idempotent_hit', TRUE
        );
    END IF;

    v_invoice_id := COALESCE((p_payload->>'id')::UUID, gen_random_uuid());
    v_subtotal := ROUND((p_payload->>'subtotal_original')::NUMERIC, 2);
    v_tax := ROUND(COALESCE((p_payload->>'tax_original')::NUMERIC, 0), 2);
    v_total := ROUND((p_payload->>'total_original')::NUMERIC, 2);
    v_pay_mode := COALESCE(NULLIF(p_payload->>'payment_currency_mode', ''), 'USD');
    IF v_pay_mode NOT IN ('USD', 'VES') THEN
        v_pay_mode := 'USD';
    END IF;
    v_surcharge := ROUND(GREATEST(0, COALESCE((p_payload->>'ves_surcharge_pct')::NUMERIC, 0)), 2);
    v_credit_days := GREATEST(0, COALESCE((p_payload->>'credit_days')::INTEGER, 0));
    v_canal := CASE WHEN (p_payload->>'canal_venta') = 'mercadolibre' THEN 'mercadolibre' ELSE 'tienda' END;
    v_sales_order_id := NULLIF(p_payload->>'sales_order_id', '')::UUID;
    IF v_sales_order_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.sales_orders WHERE id = v_sales_order_id) THEN
        v_sales_order_id := NULL;
    END IF;
    v_seller_id := COALESCE(NULLIF(p_payload->>'seller_id', '')::UUID, v_uid);
    v_com_pct := ROUND(GREATEST(0, COALESCE((p_payload->>'comision_vendedor_pct')::NUMERIC, 0)), 2);
    v_com_usd := ROUND(GREATEST(0, COALESCE((p_payload->>'comision_vendedor_usd')::NUMERIC, 0)), 2);

    INSERT INTO public.invoices (
        id,
        client_op_id,
        customer_id,
        seller_id,
        invoice_number,
        issued_at,
        due_date,
        status,
        currency_code,
        fx_rate_applied,
        subtotal_original,
        tax_original,
        total_original,
        balance_due,
        payment_currency_mode,
        ves_surcharge_pct,
        credit_days,
        canal_venta,
        sales_order_id,
        comision_vendedor_pct,
        comision_vendedor_usd,
        notes,
        synced_at
    ) VALUES (
        v_invoice_id,
        v_client_op_id,
        (p_payload->>'customer_id')::UUID,
        v_seller_id,
        p_payload->>'invoice_number',
        COALESCE((p_payload->>'issued_at')::TIMESTAMPTZ, NOW()),
        NULLIF(p_payload->>'due_date', '')::DATE,
        COALESCE(NULLIF(p_payload->>'status', ''), 'issued'),
        COALESCE(NULLIF(p_payload->>'currency_code', ''), 'USD'),
        (p_payload->>'fx_rate_applied')::NUMERIC,
        v_subtotal,
        v_tax,
        v_total,
        v_total,
        v_pay_mode,
        v_surcharge,
        v_credit_days,
        v_canal,
        v_sales_order_id,
        v_com_pct,
        v_com_usd,
        NULLIF(p_payload->>'notes', ''),
        NOW()
    );

    IF v_sales_order_id IS NOT NULL THEN
        UPDATE public.sales_orders
        SET status = 'billed',
            converted_invoice_id = v_invoice_id,
            updated_at = NOW()
        WHERE id = v_sales_order_id
          AND status <> 'cancelled';
    END IF;

    IF jsonb_typeof(p_payload->'items') = 'array' THEN
        FOR v_item IN SELECT * FROM jsonb_array_elements(p_payload->'items')
        LOOP
            INSERT INTO public.invoice_items (
                id,
                invoice_id,
                product_id,
                qty,
                unit_price,
                line_total
            ) VALUES (
                COALESCE((v_item->>'id')::UUID, gen_random_uuid()),
                v_invoice_id,
                (v_item->>'product_id')::UUID,
                (v_item->>'qty')::NUMERIC,
                (v_item->>'unit_price')::NUMERIC,
                (v_item->>'line_total')::NUMERIC
            );

            UPDATE public.productos
            SET stock = stock - ROUND((v_item->>'qty')::NUMERIC)::INTEGER
            WHERE id = (v_item->>'product_id')::UUID;
        END LOOP;
    END IF;

    RETURN jsonb_build_object(
        'invoice_id', v_invoice_id,
        'invoice_number', p_payload->>'invoice_number',
        'balance_due', v_total,
        'status', COALESCE(NULLIF(p_payload->>'status', ''), 'issued'),
        'idempotent_hit', FALSE
    );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_registrar_factura_cxc(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_registrar_factura_cxc(JSONB) TO authenticated;
