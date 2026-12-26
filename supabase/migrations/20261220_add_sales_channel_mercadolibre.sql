-- Clasificación de canal de venta: Mercado Libre vs Fuera de Mercado Libre (Tienda)
-- y comisión de plataforma congelada por venta

ALTER TABLE public.ventas
    ADD COLUMN IF NOT EXISTS canal_venta VARCHAR(20) NOT NULL DEFAULT 'tienda',
    ADD COLUMN IF NOT EXISTS comision_ml_pct NUMERIC(6,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS comision_ml_usd NUMERIC(12,2) NOT NULL DEFAULT 0;

ALTER TABLE public.ventas
    DROP CONSTRAINT IF EXISTS ventas_canal_venta_check;

ALTER TABLE public.ventas
    ADD CONSTRAINT ventas_canal_venta_check CHECK (canal_venta IN ('mercadolibre', 'tienda'));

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
