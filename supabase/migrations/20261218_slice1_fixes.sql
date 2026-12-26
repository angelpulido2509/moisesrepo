-- ============================================================================
-- Fixes de auditoría Slice 1 (CxC) — no modifica 20261218_slice1_cxc.sql
-- 1) rpc_aplicar_asignacion_cxc: serializa reintentos concurrentes del mismo
--    client_op_id con advisory lock (evita doble restock / error de unicidad).
-- 2) rpc_anular_factura_cxc: bloquea anulación si hay payment_allocations
--    activas, salvo reverso explícito (p_force_reverse = true + motivo).
-- Patrón: la función original pasa a schema privado (core) y se expone un
-- wrapper público con el mismo nombre.
-- ============================================================================

-- ---------- 1) Asignaciones: lock por client_op_id ----------
ALTER FUNCTION public.rpc_aplicar_asignacion_cxc(JSONB) SET SCHEMA private;
ALTER FUNCTION private.rpc_aplicar_asignacion_cxc(JSONB) RENAME TO aplicar_asignacion_cxc_core;
REVOKE ALL ON FUNCTION private.aplicar_asignacion_cxc_core(JSONB) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.rpc_aplicar_asignacion_cxc(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF (SELECT auth.uid()) IS NULL THEN
        RAISE EXCEPTION 'Acceso denegado: sesión no autenticada';
    END IF;
    IF NULLIF(p_payload->>'client_op_id', '') IS NULL THEN
        RAISE EXCEPTION 'client_op_id de la asignación es obligatorio';
    END IF;

    -- Serializa reintentos simultáneos del mismo client_op_id: el segundo espera
    -- y luego obtiene idempotent_hit en vez de re-aplicar restock o fallar.
    PERFORM pg_advisory_xact_lock(hashtextextended(p_payload->>'client_op_id', 0));

    RETURN private.aplicar_asignacion_cxc_core(p_payload);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_aplicar_asignacion_cxc(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_aplicar_asignacion_cxc(JSONB) TO authenticated;

-- ---------- 2) Anulación: exigir reverso explícito ----------
ALTER FUNCTION public.rpc_anular_factura_cxc(UUID, TEXT) SET SCHEMA private;
ALTER FUNCTION private.rpc_anular_factura_cxc(UUID, TEXT) RENAME TO anular_factura_cxc_core;
REVOKE ALL ON FUNCTION private.anular_factura_cxc_core(UUID, TEXT) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.rpc_anular_factura_cxc(
    p_invoice_id UUID,
    p_reason TEXT DEFAULT NULL,
    p_force_reverse BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_activas INTEGER;
    v_monto NUMERIC(14, 2);
BEGIN
    IF (SELECT auth.uid()) IS NULL THEN
        RAISE EXCEPTION 'Acceso denegado: sesión no autenticada';
    END IF;
    IF private.obtener_rol_usuario() IS DISTINCT FROM 'admin' THEN
        RAISE EXCEPTION 'Solo un administrador puede anular facturas emitidas';
    END IF;

    -- Bloquea la factura antes de contar asignaciones (mismo lock que usa rpc_aplicar)
    PERFORM 1 FROM public.invoices WHERE id = p_invoice_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Factura % no encontrada', p_invoice_id;
    END IF;

    SELECT COUNT(*), COALESCE(SUM(amount_applied), 0)
    INTO v_activas, v_monto
    FROM public.payment_allocations
    WHERE invoice_id = p_invoice_id
      AND status = 'active';

    IF v_activas > 0 AND NOT COALESCE(p_force_reverse, FALSE) THEN
        RAISE EXCEPTION 'ANULACION_BLOQUEADA: la factura tiene % asignación(es) activa(s) por % . Reverse primero o reintente con p_force_reverse = true y motivo.',
            v_activas, v_monto;
    END IF;

    IF v_activas > 0 AND NULLIF(BTRIM(COALESCE(p_reason, '')), '') IS NULL THEN
        RAISE EXCEPTION 'El reverso forzado de asignaciones exige un motivo (p_reason)';
    END IF;

    RETURN private.anular_factura_cxc_core(
        p_invoice_id,
        COALESCE(NULLIF(BTRIM(p_reason), ''), 'Anulación administrativa')
    );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_anular_factura_cxc(UUID, TEXT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_anular_factura_cxc(UUID, TEXT, BOOLEAN) TO authenticated;
