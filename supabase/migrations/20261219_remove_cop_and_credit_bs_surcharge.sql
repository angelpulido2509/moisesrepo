-- ============================================================================
-- Migración: Eliminar COP + Incremento Bs (VES) + Campos de Crédito en Facturas
-- NO modifica migraciones previas.
-- ============================================================================

-- 1. Eliminar tabla tasa_cop y columnas COP en ventas, cash_sessions, quotes
DROP TABLE IF EXISTS public.tasa_cop;

ALTER TABLE public.ventas
    DROP COLUMN IF EXISTS tasa_cop_aplicada,
    DROP COLUMN IF EXISTS total_cop;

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
            'mixto'
        )
    ),
    ADD CONSTRAINT ventas_moneda_operacion_check CHECK (
        moneda_operacion IN ('VES', 'USD')
    ),
    ADD CONSTRAINT chk_metodo_pago_moneda CHECK (
        (moneda_operacion = 'VES' AND metodo_pago IN ('pago_movil', 'punto_venta', 'efectivo_bs'))
        OR
        (moneda_operacion = 'USD' AND metodo_pago IN ('binance', 'zelle', 'cash_usd', 'mixto'))
    );

ALTER TABLE public.sale_payments DROP CONSTRAINT IF EXISTS sale_payments_payment_method_check;
ALTER TABLE public.sale_payments DROP CONSTRAINT IF EXISTS sale_payments_currency_code_check;

ALTER TABLE public.sale_payments
    ADD CONSTRAINT sale_payments_payment_method_check CHECK (
        payment_method IN (
            'pago_movil',
            'punto_venta',
            'efectivo_bs',
            'binance',
            'zelle',
            'cash_usd'
        )
    ),
    ADD CONSTRAINT sale_payments_currency_code_check CHECK (
        currency_code IN ('VES', 'USD')
    );

ALTER TABLE public.cash_sessions
    DROP COLUMN IF EXISTS opening_cop,
    DROP COLUMN IF EXISTS expected_cop,
    DROP COLUMN IF EXISTS declared_cop,
    DROP COLUMN IF EXISTS diff_cop;

ALTER TABLE public.quotes
    DROP COLUMN IF EXISTS fx_cop_snapshot;

-- 2. Campos aditivos de modo de pago futuro (USD/VES), % incremento Bs y días de crédito en invoices
ALTER TABLE public.invoices
    ADD COLUMN IF NOT EXISTS payment_currency_mode TEXT NOT NULL DEFAULT 'USD'
        CHECK (payment_currency_mode IN ('USD', 'VES')),
    ADD COLUMN IF NOT EXISTS ves_surcharge_pct NUMERIC(6, 2) NOT NULL DEFAULT 0
        CHECK (ves_surcharge_pct >= 0),
    ADD COLUMN IF NOT EXISTS credit_days INTEGER NOT NULL DEFAULT 0
        CHECK (credit_days >= 0);

-- 3. Actualizar vista v_customer_statement_by_invoice (manteniendo columnas previas + nuevas al final)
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
    ) AS is_past_due,
    i.payment_currency_mode,
    i.ves_surcharge_pct,
    i.credit_days
FROM public.invoices i
JOIN public.customers c ON c.id = i.customer_id
LEFT JOIN public.payment_allocations pa
    ON pa.invoice_id = i.id
    AND pa.status = 'active'
GROUP BY
    i.id,
    c.id;

-- 4. RPCs actualizados sin COP + con soporte de campos de crédito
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
                tasa_aplicada,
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
                (v_venta->>'tasa_aplicada')::NUMERIC,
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
        id, client_op_id, quote_number, customer_id, customer_name, customer_document,
        status, fx_bcv_snapshot, subtotal_usd, total_usd,
        valid_until, notes, created_by
    ) VALUES (
        v_quote_id, v_client_op_id, BTRIM(p_payload->>'quote_number'),
        NULLIF(p_payload->>'customer_id', '')::UUID,
        COALESCE(NULLIF(BTRIM(p_payload->>'customer_name'), ''), 'Consumidor Final'),
        COALESCE(BTRIM(p_payload->>'customer_document'), ''),
        COALESCE(NULLIF(p_payload->>'status', ''), 'open'),
        (p_payload->>'fx_bcv_snapshot')::NUMERIC,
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
                id, quote_id, product_id, qty, unit_price_usd, line_total_usd
            ) VALUES (
                COALESCE(NULLIF(v_item->>'id', '')::UUID, gen_random_uuid()),
                v_quote_id, (v_item->>'product_id')::UUID, (v_item->>'qty')::NUMERIC,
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
                declared_usd = NULLIF(p_payload->>'declared_usd', '')::NUMERIC,
                declared_ves = NULLIF(p_payload->>'declared_ves', '')::NUMERIC,
                diff_usd = NULLIF(p_payload->>'diff_usd', '')::NUMERIC,
                diff_ves = NULLIF(p_payload->>'diff_ves', '')::NUMERIC,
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
        id, client_op_id, cashier_id, cashier_email, status,
        opening_usd, opening_ves,
        expected_usd, expected_ves,
        declared_usd, declared_ves,
        diff_usd, diff_ves,
        rounding_adjustment_total_usd, sales_count, had_pending_queue_on_close,
        notes, opened_at, closed_at
    ) VALUES (
        v_session_id, v_client_op_id, v_uid,
        COALESCE(p_payload->>'cashier_email', ''),
        COALESCE(NULLIF(p_payload->>'status', ''), 'open'),
        COALESCE((p_payload->>'opening_usd')::NUMERIC, 0),
        COALESCE((p_payload->>'opening_ves')::NUMERIC, 0),
        COALESCE((p_payload->>'expected_usd')::NUMERIC, 0),
        COALESCE((p_payload->>'expected_ves')::NUMERIC, 0),
        NULLIF(p_payload->>'declared_usd', '')::NUMERIC,
        NULLIF(p_payload->>'declared_ves', '')::NUMERIC,
        NULLIF(p_payload->>'diff_usd', '')::NUMERIC,
        NULLIF(p_payload->>'diff_ves', '')::NUMERIC,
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
        notes,
        synced_at
    ) VALUES (
        v_invoice_id,
        v_client_op_id,
        (p_payload->>'customer_id')::UUID,
        COALESCE((p_payload->>'seller_id')::UUID, v_uid),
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
        NULLIF(p_payload->>'notes', ''),
        NOW()
    );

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
