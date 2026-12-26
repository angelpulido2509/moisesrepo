-- ============================================================================
-- Slice 3: Caja/POS Multimoneda (USD/VES/COP + Pagos Mixtos), Cotizaciones -> Venta,
--          Sesiones de Caja (Cortes X y Z con ajuste explícito de redondeo ±$0.01)
--          y Evaluación segura de `overdue` sin pisar `partially_paid`.
-- NO modifica archivos de migración previos.
-- ============================================================================

-- 1. Campos enriquecidos de búsqueda en productos (OEM, alterno, marca)
ALTER TABLE public.productos
    ADD COLUMN IF NOT EXISTS oem_code TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS alt_code TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS brand TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_productos_oem ON public.productos (oem_code);
CREATE INDEX IF NOT EXISTS idx_productos_brand ON public.productos (brand);

-- Actualizar datos semilla con códigos OEM/marca para facilitar búsqueda rápida
UPDATE public.productos SET oem_code = '90915-YZZF2', alt_code = 'PH3614', brand = 'Bosch'
WHERE codigo = 'REP-FIL-001' AND oem_code = '';
UPDATE public.productos SET oem_code = '04465-02220', alt_code = 'D1210', brand = 'Wagner'
WHERE codigo = 'REP-FRE-002' AND oem_code = '';
UPDATE public.productos SET oem_code = '90919-01210', alt_code = 'BKR6EIX', brand = 'NGK'
WHERE codigo = 'REP-BUJ-003' AND oem_code = '';
UPDATE public.productos SET oem_code = '13568-19046', alt_code = 'T282', brand = 'Gates'
WHERE codigo = 'REP-COR-004' AND oem_code = '';

-- ----------------------------------------------------------------------------
-- 2. TABLA: tasa_cop (Tasa manual/configurada COP por 1 USD, independiente de BCV)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.tasa_cop (
    id SERIAL PRIMARY KEY,
    tasa_cop NUMERIC(14, 2) NOT NULL CHECK (tasa_cop > 0),
    fecha_actualizacion TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.tasa_cop (tasa_cop)
SELECT 4200.00
WHERE NOT EXISTS (SELECT 1 FROM public.tasa_cop);

-- ----------------------------------------------------------------------------
-- 3. TABLA: cash_sessions (Apertura de turno, Corte X en vivo y Corte Z definitivo)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cash_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    client_op_id UUID UNIQUE NOT NULL,
    cashier_id UUID REFERENCES public.perfiles_usuario(id) ON DELETE SET NULL,
    cashier_email TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'open'
        CHECK (status IN ('open', 'closed')),
    opening_usd NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (opening_usd >= 0),
    opening_ves NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (opening_ves >= 0),
    opening_cop NUMERIC(16, 2) NOT NULL DEFAULT 0 CHECK (opening_cop >= 0),
    expected_usd NUMERIC(14, 2) NOT NULL DEFAULT 0,
    expected_ves NUMERIC(14, 2) NOT NULL DEFAULT 0,
    expected_cop NUMERIC(16, 2) NOT NULL DEFAULT 0,
    declared_usd NUMERIC(14, 2),
    declared_ves NUMERIC(14, 2),
    declared_cop NUMERIC(16, 2),
    diff_usd NUMERIC(14, 2),
    diff_ves NUMERIC(14, 2),
    diff_cop NUMERIC(16, 2),
    rounding_adjustment_total_usd NUMERIC(14, 4) NOT NULL DEFAULT 0,
    sales_count INTEGER NOT NULL DEFAULT 0,
    had_pending_queue_on_close BOOLEAN NOT NULL DEFAULT FALSE,
    notes TEXT,
    opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    closed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cash_sessions_status_opened
    ON public.cash_sessions (status, opened_at DESC);

-- ----------------------------------------------------------------------------
-- 4. EXTENSIÓN DE public.ventas + TABLA public.sale_payments (Pagos COP y Mixtos)
-- ----------------------------------------------------------------------------
ALTER TABLE public.ventas
    ADD COLUMN IF NOT EXISTS cash_session_id UUID REFERENCES public.cash_sessions(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS tasa_cop_aplicada NUMERIC(14, 2),
    ADD COLUMN IF NOT EXISTS total_cop NUMERIC(16, 2) NOT NULL DEFAULT 0 CHECK (total_cop >= 0),
    ADD COLUMN IF NOT EXISTS rounding_adjustment_usd NUMERIC(10, 4) NOT NULL DEFAULT 0
        CHECK (ABS(rounding_adjustment_usd) <= 0.05);

ALTER TABLE public.ventas DROP CONSTRAINT IF EXISTS chk_metodo_pago_moneda;
ALTER TABLE public.ventas DROP CONSTRAINT IF EXISTS ventas_metodo_pago_check;
ALTER TABLE public.ventas DROP CONSTRAINT IF EXISTS ventas_moneda_operacion_check;

ALTER TABLE public.ventas
    ADD CONSTRAINT ventas_metodo_pago_check CHECK (
        metodo_pago IN (
            'pago_movil',
            'punto_venta',
            'efectivo_bs',
            'binance',
            'zelle',
            'cash_usd',
            'efectivo_cop',
            'transferencia_cop',
            'mixto'
        )
    ),
    ADD CONSTRAINT ventas_moneda_operacion_check CHECK (
        moneda_operacion IN ('VES', 'USD', 'COP')
    ),
    ADD CONSTRAINT chk_metodo_pago_moneda CHECK (
        (moneda_operacion = 'VES' AND metodo_pago IN ('pago_movil', 'punto_venta', 'efectivo_bs'))
        OR
        (moneda_operacion = 'USD' AND metodo_pago IN ('binance', 'zelle', 'cash_usd', 'mixto'))
        OR
        (moneda_operacion = 'COP' AND metodo_pago IN ('efectivo_cop', 'transferencia_cop'))
    );

CREATE INDEX IF NOT EXISTS idx_ventas_cash_session ON public.ventas (cash_session_id);

CREATE TABLE IF NOT EXISTS public.sale_payments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    venta_id UUID NOT NULL REFERENCES public.ventas(id) ON DELETE CASCADE,
    payment_method VARCHAR(30) NOT NULL CHECK (
        payment_method IN (
            'pago_movil',
            'punto_venta',
            'efectivo_bs',
            'binance',
            'zelle',
            'cash_usd',
            'efectivo_cop',
            'transferencia_cop'
        )
    ),
    currency_code VARCHAR(3) NOT NULL CHECK (currency_code IN ('VES', 'USD', 'COP')),
    amount_original NUMERIC(16, 2) NOT NULL CHECK (amount_original > 0),
    fx_rate_applied NUMERIC(18, 6) NOT NULL CHECK (fx_rate_applied > 0),
    amount_usd_eq NUMERIC(14, 4) NOT NULL CHECK (amount_usd_eq > 0),
    reference_code TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sale_payments_venta_id ON public.sale_payments (venta_id);

-- ----------------------------------------------------------------------------
-- 5. TABLAS: quotes y quote_items (Cotizaciones sin descuento de stock)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.quotes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    client_op_id UUID UNIQUE NOT NULL,
    quote_number TEXT UNIQUE NOT NULL,
    customer_id UUID REFERENCES public.customers(id) ON DELETE SET NULL,
    customer_name TEXT NOT NULL DEFAULT 'Consumidor Final',
    customer_document TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'open'
        CHECK (status IN ('open', 'converted', 'expired', 'voided')),
    fx_bcv_snapshot NUMERIC(14, 4) NOT NULL CHECK (fx_bcv_snapshot > 0),
    fx_cop_snapshot NUMERIC(14, 2) NOT NULL CHECK (fx_cop_snapshot > 0),
    subtotal_usd NUMERIC(14, 2) NOT NULL CHECK (subtotal_usd >= 0),
    total_usd NUMERIC(14, 2) NOT NULL CHECK (total_usd >= 0),
    valid_until DATE,
    converted_sale_id UUID REFERENCES public.ventas(id) ON DELETE SET NULL,
    converted_invoice_id UUID REFERENCES public.invoices(id) ON DELETE SET NULL,
    notes TEXT,
    created_by UUID REFERENCES public.perfiles_usuario(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_quotes_status_created ON public.quotes (status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.quote_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    quote_id UUID NOT NULL REFERENCES public.quotes(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES public.productos(id) ON DELETE RESTRICT,
    qty NUMERIC(14, 3) NOT NULL CHECK (qty > 0),
    unit_price_usd NUMERIC(14, 2) NOT NULL CHECK (unit_price_usd >= 0),
    line_total_usd NUMERIC(14, 2) NOT NULL CHECK (line_total_usd >= 0)
);

CREATE INDEX IF NOT EXISTS idx_quote_items_quote_id ON public.quote_items (quote_id);

-- ----------------------------------------------------------------------------
-- 6. RLS para tablas nuevas
-- ----------------------------------------------------------------------------
ALTER TABLE public.tasa_cop ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cash_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sale_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quote_items ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Personal lee tasa_cop"
    ON public.tasa_cop FOR SELECT
    TO authenticated
    USING (private.obtener_rol_usuario() IN ('admin', 'cajero'));

CREATE POLICY "Admin gestiona tasa_cop"
    ON public.tasa_cop FOR ALL
    TO authenticated
    USING (private.obtener_rol_usuario() = 'admin')
    WITH CHECK (private.obtener_rol_usuario() = 'admin');

CREATE POLICY "Personal lee sesiones de caja"
    ON public.cash_sessions FOR SELECT
    TO authenticated
    USING (private.obtener_rol_usuario() IN ('admin', 'cajero'));

CREATE POLICY "Personal registra sesiones de caja"
    ON public.cash_sessions FOR INSERT
    TO authenticated
    WITH CHECK (private.obtener_rol_usuario() IN ('admin', 'cajero'));

CREATE POLICY "Personal cierra su sesion o admin"
    ON public.cash_sessions FOR UPDATE
    TO authenticated
    USING (
        private.obtener_rol_usuario() = 'admin'
        OR cashier_id = (SELECT auth.uid())
    )
    WITH CHECK (
        private.obtener_rol_usuario() = 'admin'
        OR cashier_id = (SELECT auth.uid())
    );

CREATE POLICY "Personal lee sale_payments"
    ON public.sale_payments FOR SELECT
    TO authenticated
    USING (private.obtener_rol_usuario() IN ('admin', 'cajero'));

CREATE POLICY "Personal inserta sale_payments"
    ON public.sale_payments FOR INSERT
    TO authenticated
    WITH CHECK (private.obtener_rol_usuario() IN ('admin', 'cajero'));

CREATE POLICY "Personal gestiona cotizaciones"
    ON public.quotes FOR ALL
    TO authenticated
    USING (private.obtener_rol_usuario() IN ('admin', 'cajero'))
    WITH CHECK (private.obtener_rol_usuario() IN ('admin', 'cajero'));

CREATE POLICY "Personal gestiona items de cotizaciones"
    ON public.quote_items FOR ALL
    TO authenticated
    USING (private.obtener_rol_usuario() IN ('admin', 'cajero'))
    WITH CHECK (private.obtener_rol_usuario() IN ('admin', 'cajero'));

-- ----------------------------------------------------------------------------
-- 7. VISTA CxC actualizada: proyecta `overdue` SOLO si `status = 'issued'`
--    (NUNCA pisa `partially_paid`) y expone `is_past_due` al final
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.v_customer_statement_by_invoice
WITH (security_invoker = true) AS
SELECT
    i.id AS invoice_id,
    i.client_op_id,
    i.invoice_number,
    i.customer_id,
    c.document AS customer_document,
    c.name AS customer_name,
    c.phone AS customer_phone,
    c.price_tier AS customer_price_tier,
    i.seller_id,
    i.issued_at,
    i.due_date,
    CASE
        WHEN i.status = 'issued'
             AND i.balance_due > 0
             AND i.due_date IS NOT NULL
             AND i.due_date < CURRENT_DATE
        THEN 'overdue'::TEXT
        ELSE i.status
    END AS status,
    i.currency_code,
    i.fx_rate_applied,
    i.subtotal_original,
    i.tax_original,
    i.total_original,
    COALESCE(SUM(pa.amount_applied) FILTER (WHERE pa.target_type = 'payment'), 0)::NUMERIC(14, 2) AS abonos_aplicados,
    COALESCE(SUM(pa.amount_applied) FILTER (WHERE pa.target_type = 'credit_note'), 0)::NUMERIC(14, 2) AS notas_credito_aplicadas,
    COALESCE(SUM(pa.amount_applied), 0)::NUMERIC(14, 2) AS total_aplicado,
    i.balance_due,
    i.notes,
    i.synced_at,
    (
        i.balance_due > 0
        AND i.status NOT IN ('paid', 'voided', 'draft')
        AND i.due_date IS NOT NULL
        AND i.due_date < CURRENT_DATE
    ) AS is_past_due
FROM public.invoices i
JOIN public.customers c ON c.id = i.customer_id
LEFT JOIN public.payment_allocations pa
    ON pa.invoice_id = i.id
    AND pa.status = 'active'
GROUP BY
    i.id,
    c.id;

-- ----------------------------------------------------------------------------
-- 8. RPC: Actualizar facturas vencidas (SOLO `issued` -> `overdue`, jamás `partially_paid`)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_actualizar_facturas_vencidas()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid UUID;
    v_rol VARCHAR;
    v_actualizadas INTEGER := 0;
BEGIN
    v_uid := (SELECT auth.uid());
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Acceso denegado: sesión no autenticada';
    END IF;

    v_rol := private.obtener_rol_usuario();
    IF v_rol IS NULL OR v_rol NOT IN ('admin', 'cajero') THEN
        RAISE EXCEPTION 'Acceso denegado: rol operativo requerido';
    END IF;

    UPDATE public.invoices
    SET status = 'overdue'
    WHERE status = 'issued'
      AND balance_due > 0
      AND due_date IS NOT NULL
      AND due_date < CURRENT_DATE;

    GET DIAGNOSTICS v_actualizadas = ROW_COUNT;

    RETURN jsonb_build_object('actualizadas_a_overdue', v_actualizadas);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_actualizar_facturas_vencidas() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_actualizar_facturas_vencidas() TO authenticated;

-- ----------------------------------------------------------------------------
-- 9. RPC actualizado: sincronizar_lote_ventas (soporta COP, pagos mixtos,
--    cash_session_id y rounding_adjustment_usd ±$0.01)
-- ----------------------------------------------------------------------------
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

            INSERT INTO public.ventas (
                id,
                cliente_nombre,
                cliente_documento,
                subtotal_usd,
                total_usd,
                total_bs,
                total_cop,
                tasa_aplicada,
                tasa_cop_aplicada,
                metodo_pago,
                moneda_operacion,
                cash_session_id,
                rounding_adjustment_usd,
                estado_sincronizacion,
                created_at
            ) VALUES (
                v_venta_id,
                COALESCE(NULLIF(v_venta->>'cliente_nombre', ''), 'Consumidor Final'),
                COALESCE(v_venta->>'cliente_documento', ''),
                (v_venta->>'subtotal_usd')::NUMERIC,
                (v_venta->>'total_usd')::NUMERIC,
                (v_venta->>'total_bs')::NUMERIC,
                COALESCE((v_venta->>'total_cop')::NUMERIC, 0),
                (v_venta->>'tasa_aplicada')::NUMERIC,
                NULLIF(v_venta->>'tasa_cop_aplicada', '')::NUMERIC,
                v_venta->>'metodo_pago',
                v_venta->>'moneda_operacion',
                v_session_id,
                COALESCE((v_venta->>'rounding_adjustment_usd')::NUMERIC, 0),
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
                        WHEN (v_venta->>'moneda_operacion') = 'COP' THEN COALESCE((v_venta->>'total_cop')::NUMERIC, 1)
                        ELSE (v_venta->>'total_usd')::NUMERIC
                    END,
                    CASE
                        WHEN (v_venta->>'moneda_operacion') = 'COP' THEN COALESCE(NULLIF(v_venta->>'tasa_cop_aplicada', '')::NUMERIC, 4200)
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

-- ----------------------------------------------------------------------------
-- 10. RPC: Guardar cotización y actualizar estado (sin tocar stock)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_guardar_cotizacion(p_payload JSONB)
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
    v_quote_id UUID;
    v_item JSONB;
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
        RAISE EXCEPTION 'client_op_id es obligatorio';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended(v_client_op_id::TEXT, 0));

    SELECT id, quote_number, status INTO v_existing
    FROM public.quotes
    WHERE client_op_id = v_client_op_id;

    IF FOUND THEN
        IF NULLIF(p_payload->>'status', '') IS NOT NULL AND (p_payload->>'status') <> v_existing.status THEN
            UPDATE public.quotes
            SET status = p_payload->>'status',
                converted_sale_id = COALESCE(NULLIF(p_payload->>'converted_sale_id', '')::UUID, converted_sale_id),
                converted_invoice_id = COALESCE(NULLIF(p_payload->>'converted_invoice_id', '')::UUID, converted_invoice_id)
            WHERE id = v_existing.id;
        END IF;

        RETURN jsonb_build_object(
            'quote_id', v_existing.id,
            'quote_number', v_existing.quote_number,
            'status', COALESCE(NULLIF(p_payload->>'status', ''), v_existing.status),
            'idempotent_hit', TRUE
        );
    END IF;

    v_quote_id := COALESCE(NULLIF(p_payload->>'id', '')::UUID, gen_random_uuid());

    INSERT INTO public.quotes (
        id,
        client_op_id,
        quote_number,
        customer_id,
        customer_name,
        customer_document,
        status,
        fx_bcv_snapshot,
        fx_cop_snapshot,
        subtotal_usd,
        total_usd,
        valid_until,
        notes,
        created_by
    ) VALUES (
        v_quote_id,
        v_client_op_id,
        BTRIM(p_payload->>'quote_number'),
        NULLIF(p_payload->>'customer_id', '')::UUID,
        COALESCE(NULLIF(BTRIM(p_payload->>'customer_name'), ''), 'Consumidor Final'),
        COALESCE(BTRIM(p_payload->>'customer_document'), ''),
        COALESCE(NULLIF(p_payload->>'status', ''), 'open'),
        (p_payload->>'fx_bcv_snapshot')::NUMERIC,
        (p_payload->>'fx_cop_snapshot')::NUMERIC,
        ROUND((p_payload->>'subtotal_usd')::NUMERIC, 2),
        ROUND((p_payload->>'total_usd')::NUMERIC, 2),
        NULLIF(p_payload->>'valid_until', '')::DATE,
        NULLIF(BTRIM(p_payload->>'notes'), ''),
        v_uid
    );

    IF jsonb_typeof(p_payload->'items') = 'array' THEN
        FOR v_item IN SELECT * FROM jsonb_array_elements(p_payload->'items')
        LOOP
            INSERT INTO public.quote_items (
                id,
                quote_id,
                product_id,
                qty,
                unit_price_usd,
                line_total_usd
            ) VALUES (
                COALESCE(NULLIF(v_item->>'id', '')::UUID, gen_random_uuid()),
                v_quote_id,
                (v_item->>'product_id')::UUID,
                (v_item->>'qty')::NUMERIC,
                ROUND((v_item->>'unit_price_usd')::NUMERIC, 2),
                ROUND((v_item->>'line_total_usd')::NUMERIC, 2)
            );
        END LOOP;
    END IF;

    RETURN jsonb_build_object(
        'quote_id', v_quote_id,
        'quote_number', p_payload->>'quote_number',
        'status', COALESCE(NULLIF(p_payload->>'status', ''), 'open'),
        'idempotent_hit', FALSE
    );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_guardar_cotizacion(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_guardar_cotizacion(JSONB) TO authenticated;

-- ----------------------------------------------------------------------------
-- 11. RPC: Sincronizar apertura / Corte Z de sesión de caja
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_sincronizar_sesion_caja(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid UUID;
    v_rol VARCHAR;
    v_client_op_id UUID;
    v_session_id UUID;
    v_existing RECORD;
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
        RAISE EXCEPTION 'client_op_id es obligatorio';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended(v_client_op_id::TEXT, 0));

    SELECT * INTO v_existing
    FROM public.cash_sessions
    WHERE client_op_id = v_client_op_id;

    IF FOUND THEN
        IF (p_payload->>'status') = 'closed' AND v_existing.status <> 'closed' THEN
            UPDATE public.cash_sessions
            SET status = 'closed',
                expected_usd = COALESCE((p_payload->>'expected_usd')::NUMERIC, expected_usd),
                expected_ves = COALESCE((p_payload->>'expected_ves')::NUMERIC, expected_ves),
                expected_cop = COALESCE((p_payload->>'expected_cop')::NUMERIC, expected_cop),
                declared_usd = NULLIF(p_payload->>'declared_usd', '')::NUMERIC,
                declared_ves = NULLIF(p_payload->>'declared_ves', '')::NUMERIC,
                declared_cop = NULLIF(p_payload->>'declared_cop', '')::NUMERIC,
                diff_usd = NULLIF(p_payload->>'diff_usd', '')::NUMERIC,
                diff_ves = NULLIF(p_payload->>'diff_ves', '')::NUMERIC,
                diff_cop = NULLIF(p_payload->>'diff_cop', '')::NUMERIC,
                rounding_adjustment_total_usd = COALESCE((p_payload->>'rounding_adjustment_total_usd')::NUMERIC, 0),
                sales_count = COALESCE((p_payload->>'sales_count')::INTEGER, sales_count),
                had_pending_queue_on_close = COALESCE((p_payload->>'had_pending_queue_on_close')::BOOLEAN, FALSE),
                notes = COALESCE(NULLIF(p_payload->>'notes', ''), notes),
                closed_at = COALESCE(NULLIF(p_payload->>'closed_at', '')::TIMESTAMPTZ, NOW())
            WHERE id = v_existing.id;
        END IF;

        RETURN jsonb_build_object(
            'session_id', v_existing.id,
            'status', COALESCE(NULLIF(p_payload->>'status', ''), v_existing.status),
            'idempotent_hit', TRUE
        );
    END IF;

    v_session_id := COALESCE(NULLIF(p_payload->>'id', '')::UUID, gen_random_uuid());

    INSERT INTO public.cash_sessions (
        id,
        client_op_id,
        cashier_id,
        cashier_email,
        status,
        opening_usd,
        opening_ves,
        opening_cop,
        expected_usd,
        expected_ves,
        expected_cop,
        declared_usd,
        declared_ves,
        declared_cop,
        diff_usd,
        diff_ves,
        diff_cop,
        rounding_adjustment_total_usd,
        sales_count,
        had_pending_queue_on_close,
        notes,
        opened_at,
        closed_at
    ) VALUES (
        v_session_id,
        v_client_op_id,
        v_uid,
        COALESCE(p_payload->>'cashier_email', ''),
        COALESCE(NULLIF(p_payload->>'status', ''), 'open'),
        COALESCE((p_payload->>'opening_usd')::NUMERIC, 0),
        COALESCE((p_payload->>'opening_ves')::NUMERIC, 0),
        COALESCE((p_payload->>'opening_cop')::NUMERIC, 0),
        COALESCE((p_payload->>'expected_usd')::NUMERIC, 0),
        COALESCE((p_payload->>'expected_ves')::NUMERIC, 0),
        COALESCE((p_payload->>'expected_cop')::NUMERIC, 0),
        NULLIF(p_payload->>'declared_usd', '')::NUMERIC,
        NULLIF(p_payload->>'declared_ves', '')::NUMERIC,
        NULLIF(p_payload->>'declared_cop', '')::NUMERIC,
        NULLIF(p_payload->>'diff_usd', '')::NUMERIC,
        NULLIF(p_payload->>'diff_ves', '')::NUMERIC,
        NULLIF(p_payload->>'diff_cop', '')::NUMERIC,
        COALESCE((p_payload->>'rounding_adjustment_total_usd')::NUMERIC, 0),
        COALESCE((p_payload->>'sales_count')::INTEGER, 0),
        COALESCE((p_payload->>'had_pending_queue_on_close')::BOOLEAN, FALSE),
        NULLIF(p_payload->>'notes', ''),
        COALESCE(NULLIF(p_payload->>'opened_at', '')::TIMESTAMPTZ, NOW()),
        NULLIF(p_payload->>'closed_at', '')::TIMESTAMPTZ
    );

    RETURN jsonb_build_object(
        'session_id', v_session_id,
        'status', COALESCE(NULLIF(p_payload->>'status', ''), 'open'),
        'idempotent_hit', FALSE
    );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_sincronizar_sesion_caja(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_sincronizar_sesion_caja(JSONB) TO authenticated;
