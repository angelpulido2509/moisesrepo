-- ============================================================================
-- Slice 1: CxC (Cuentas por Cobrar), Devoluciones, Notas de Crédito y Abonos
-- Offline-first con idempotencia por client_op_id y asignación explícita por factura
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. TABLA: customers (Directorio de clientes y niveles de precio)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.customers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    client_op_id UUID UNIQUE NOT NULL DEFAULT gen_random_uuid(),
    document TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    price_tier TEXT NOT NULL DEFAULT 'natural'
        CHECK (price_tier IN ('natural', 'mecanico', 'mayorista')),
    credit_limit_usd NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (credit_limit_usd >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_customers_name ON public.customers (name);

-- ----------------------------------------------------------------------------
-- 2. TABLA: invoices (Facturas emitidas con congelamiento FX)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.invoices (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    client_op_id UUID UNIQUE NOT NULL,
    customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
    seller_id UUID REFERENCES public.perfiles_usuario(id) ON DELETE SET NULL,
    invoice_number TEXT UNIQUE NOT NULL,
    issued_at TIMESTAMPTZ NOT NULL,
    due_date DATE,
    status TEXT NOT NULL
        CHECK (status IN ('draft', 'issued', 'partially_paid', 'paid', 'overdue', 'voided')),
    currency_code TEXT NOT NULL DEFAULT 'USD',
    fx_rate_applied NUMERIC(18, 6) NOT NULL CHECK (fx_rate_applied > 0),
    subtotal_original NUMERIC(14, 2) NOT NULL CHECK (subtotal_original >= 0),
    tax_original NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (tax_original >= 0),
    total_original NUMERIC(14, 2) NOT NULL CHECK (total_original >= 0),
    balance_due NUMERIC(14, 2) NOT NULL CHECK (balance_due >= 0),
    notes TEXT,
    synced_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_invoices_customer_status_date
    ON public.invoices (customer_id, status, issued_at DESC);

-- ----------------------------------------------------------------------------
-- 3. TABLA: invoice_items (Líneas de repuestos por factura)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.invoice_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    invoice_id UUID NOT NULL REFERENCES public.invoices(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES public.productos(id) ON DELETE RESTRICT,
    qty NUMERIC(14, 3) NOT NULL CHECK (qty > 0),
    unit_price NUMERIC(14, 2) NOT NULL CHECK (unit_price >= 0),
    line_total NUMERIC(14, 2) NOT NULL CHECK (line_total >= 0)
);

CREATE INDEX IF NOT EXISTS idx_invoice_items_invoice_id ON public.invoice_items (invoice_id);
CREATE INDEX IF NOT EXISTS idx_invoice_items_product_id ON public.invoice_items (product_id);

-- ----------------------------------------------------------------------------
-- 4. TABLA: credit_notes (Notas de crédito / devoluciones ligadas a factura)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.credit_notes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    client_op_id UUID UNIQUE NOT NULL,
    invoice_id UUID NOT NULL REFERENCES public.invoices(id) ON DELETE RESTRICT,
    customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
    note_number TEXT UNIQUE NOT NULL,
    reason TEXT NOT NULL,
    restock_items BOOLEAN NOT NULL DEFAULT TRUE,
    status TEXT NOT NULL
        CHECK (status IN ('draft', 'issued', 'applied', 'voided')),
    currency_code TEXT NOT NULL DEFAULT 'USD',
    fx_rate_applied NUMERIC(18, 6) NOT NULL CHECK (fx_rate_applied > 0),
    amount_total NUMERIC(14, 2) NOT NULL CHECK (amount_total > 0),
    issued_at TIMESTAMPTZ NOT NULL,
    created_by UUID REFERENCES public.perfiles_usuario(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_credit_notes_invoice_id ON public.credit_notes (invoice_id);
CREATE INDEX IF NOT EXISTS idx_credit_notes_customer_status ON public.credit_notes (customer_id, status);

-- ----------------------------------------------------------------------------
-- 5. TABLA: credit_note_items
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.credit_note_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    credit_note_id UUID NOT NULL REFERENCES public.credit_notes(id) ON DELETE CASCADE,
    invoice_item_id UUID REFERENCES public.invoice_items(id) ON DELETE SET NULL,
    product_id UUID NOT NULL REFERENCES public.productos(id) ON DELETE RESTRICT,
    qty NUMERIC(14, 3) NOT NULL CHECK (qty > 0),
    unit_price NUMERIC(14, 2) NOT NULL CHECK (unit_price >= 0),
    line_total NUMERIC(14, 2) NOT NULL CHECK (line_total >= 0)
);

CREATE INDEX IF NOT EXISTS idx_credit_note_items_note_id ON public.credit_note_items (credit_note_id);
CREATE INDEX IF NOT EXISTS idx_credit_note_items_invoice_item ON public.credit_note_items (invoice_item_id);

-- ----------------------------------------------------------------------------
-- 6. TABLA: payments (Cobros / Abonos recibidos con tasa congelada del movimiento)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.payments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    client_op_id UUID UNIQUE NOT NULL,
    customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
    payment_method TEXT NOT NULL,
    currency_code TEXT NOT NULL,
    amount_received NUMERIC(14, 2) NOT NULL CHECK (amount_received > 0),
    fx_rate_applied NUMERIC(18, 6) NOT NULL CHECK (fx_rate_applied > 0),
    amount_base_eq NUMERIC(14, 2) NOT NULL CHECK (amount_base_eq > 0),
    reference_code TEXT,
    received_at TIMESTAMPTZ NOT NULL,
    status TEXT NOT NULL
        CHECK (status IN ('pending_sync', 'posted', 'reversed')),
    created_by UUID REFERENCES public.perfiles_usuario(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payments_customer_status ON public.payments (customer_id, status, received_at DESC);

-- ----------------------------------------------------------------------------
-- 7. TABLA: payment_allocations (Asignación explícita de cobro/nota a factura)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.payment_allocations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    client_op_id UUID UNIQUE NOT NULL,
    target_type TEXT NOT NULL CHECK (target_type IN ('payment', 'credit_note')),
    source_id UUID NOT NULL,
    invoice_id UUID NOT NULL REFERENCES public.invoices(id) ON DELETE RESTRICT,
    amount_applied NUMERIC(14, 2) NOT NULL CHECK (amount_applied > 0),
    status TEXT NOT NULL CHECK (status IN ('active', 'reversed')),
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by UUID REFERENCES public.perfiles_usuario(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_allocations_invoice
    ON public.payment_allocations (invoice_id)
    WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_allocations_source
    ON public.payment_allocations (target_type, source_id);

-- ============================================================================
-- VISTA: v_customer_statement_by_invoice (Estado de cuenta por factura)
-- ============================================================================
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
    i.status,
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
    i.synced_at
FROM public.invoices i
JOIN public.customers c ON c.id = i.customer_id
LEFT JOIN public.payment_allocations pa
    ON pa.invoice_id = i.id
    AND pa.status = 'active'
GROUP BY
    i.id,
    c.id;

-- ============================================================================
-- SEGURIDAD: RLS en todas las tablas del slice CxC
-- ============================================================================
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoice_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.credit_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.credit_note_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_allocations ENABLE ROW LEVEL SECURITY;

-- customers
CREATE POLICY "Personal lee clientes"
    ON public.customers FOR SELECT
    TO authenticated
    USING (private.obtener_rol_usuario() IN ('admin', 'cajero'));

CREATE POLICY "Personal registra clientes"
    ON public.customers FOR INSERT
    TO authenticated
    WITH CHECK (private.obtener_rol_usuario() IN ('admin', 'cajero'));

CREATE POLICY "Personal actualiza clientes"
    ON public.customers FOR UPDATE
    TO authenticated
    USING (private.obtener_rol_usuario() IN ('admin', 'cajero'))
    WITH CHECK (private.obtener_rol_usuario() IN ('admin', 'cajero'));

-- invoices
CREATE POLICY "Personal lee facturas"
    ON public.invoices FOR SELECT
    TO authenticated
    USING (private.obtener_rol_usuario() IN ('admin', 'cajero'));

CREATE POLICY "Personal emite facturas"
    ON public.invoices FOR INSERT
    TO authenticated
    WITH CHECK (private.obtener_rol_usuario() IN ('admin', 'cajero'));

CREATE POLICY "Admin actualiza facturas"
    ON public.invoices FOR UPDATE
    TO authenticated
    USING (private.obtener_rol_usuario() = 'admin')
    WITH CHECK (private.obtener_rol_usuario() = 'admin');

-- invoice_items
CREATE POLICY "Personal lee lineas de factura"
    ON public.invoice_items FOR SELECT
    TO authenticated
    USING (private.obtener_rol_usuario() IN ('admin', 'cajero'));

CREATE POLICY "Personal registra lineas de factura"
    ON public.invoice_items FOR INSERT
    TO authenticated
    WITH CHECK (private.obtener_rol_usuario() IN ('admin', 'cajero'));

-- credit_notes
CREATE POLICY "Personal lee notas de credito"
    ON public.credit_notes FOR SELECT
    TO authenticated
    USING (private.obtener_rol_usuario() IN ('admin', 'cajero'));

CREATE POLICY "Personal registra notas de credito"
    ON public.credit_notes FOR INSERT
    TO authenticated
    WITH CHECK (private.obtener_rol_usuario() IN ('admin', 'cajero'));

-- credit_note_items
CREATE POLICY "Personal lee items de nota de credito"
    ON public.credit_note_items FOR SELECT
    TO authenticated
    USING (private.obtener_rol_usuario() IN ('admin', 'cajero'));

CREATE POLICY "Personal registra items de nota de credito"
    ON public.credit_note_items FOR INSERT
    TO authenticated
    WITH CHECK (private.obtener_rol_usuario() IN ('admin', 'cajero'));

-- payments
CREATE POLICY "Personal lee cobros"
    ON public.payments FOR SELECT
    TO authenticated
    USING (private.obtener_rol_usuario() IN ('admin', 'cajero'));

CREATE POLICY "Personal registra cobros"
    ON public.payments FOR INSERT
    TO authenticated
    WITH CHECK (private.obtener_rol_usuario() IN ('admin', 'cajero'));

-- payment_allocations
CREATE POLICY "Personal lee asignaciones"
    ON public.payment_allocations FOR SELECT
    TO authenticated
    USING (private.obtener_rol_usuario() IN ('admin', 'cajero'));

CREATE POLICY "Personal registra asignaciones"
    ON public.payment_allocations FOR INSERT
    TO authenticated
    WITH CHECK (private.obtener_rol_usuario() IN ('admin', 'cajero'));

-- ============================================================================
-- RPC 1: Registrar factura CxC (idempotente por client_op_id)
-- ============================================================================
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

    -- Idempotencia por client_op_id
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

-- ============================================================================
-- RPC 2: Aplicar Payment o Credit Note sobre invoice_id explícito
-- Idempotente por client_op_id; valida tope <= total_original; recalcula balance
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_aplicar_asignacion_cxc(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid UUID;
    v_rol VARCHAR;
    v_alloc_client_op_id UUID;
    v_source_client_op_id UUID;
    v_target_type TEXT;
    v_invoice_id UUID;
    v_amount_applied NUMERIC(14, 2);
    v_invoice RECORD;
    v_existing_alloc RECORD;
    v_source_id UUID;
    v_ya_aplicado NUMERIC(14, 2);
    v_nuevo_balance NUMERIC(14, 2);
    v_nuevo_status TEXT;
    v_alloc_id UUID;
    v_restock BOOLEAN;
    v_item JSONB;
    v_orig_qty NUMERIC(14, 3);
    v_prev_returned NUMERIC(14, 3);
    v_note_exists BOOLEAN;
    v_pay_exists BOOLEAN;
BEGIN
    v_uid := (SELECT auth.uid());
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Acceso denegado: sesión no autenticada';
    END IF;

    v_rol := private.obtener_rol_usuario();
    IF v_rol IS NULL OR v_rol NOT IN ('admin', 'cajero') THEN
        RAISE EXCEPTION 'Acceso denegado: rol operativo requerido';
    END IF;

    v_alloc_client_op_id := (p_payload->>'client_op_id')::UUID;
    v_target_type := p_payload->>'target_type';
    v_invoice_id := (p_payload->>'invoice_id')::UUID;
    v_amount_applied := ROUND((p_payload->>'amount_applied')::NUMERIC, 2);

    IF v_alloc_client_op_id IS NULL THEN
        RAISE EXCEPTION 'client_op_id de la asignación es obligatorio';
    END IF;
    IF v_invoice_id IS NULL THEN
        RAISE EXCEPTION 'invoice_id explícito es obligatorio (prohibido FIFO ciego)';
    END IF;
    IF v_target_type NOT IN ('payment', 'credit_note') THEN
        RAISE EXCEPTION 'target_type inválido: debe ser payment o credit_note';
    END IF;
    IF v_amount_applied IS NULL OR v_amount_applied <= 0 THEN
        RAISE EXCEPTION 'amount_applied debe ser mayor a 0';
    END IF;

    -- Idempotencia: si esta operación ya fue aplicada, retornar estado actual sin duplicar
    SELECT pa.id, pa.source_id, pa.invoice_id, i.balance_due, i.status
    INTO v_existing_alloc
    FROM public.payment_allocations pa
    JOIN public.invoices i ON i.id = pa.invoice_id
    WHERE pa.client_op_id = v_alloc_client_op_id;

    IF FOUND THEN
        RETURN jsonb_build_object(
            'allocation_id', v_existing_alloc.id,
            'source_id', v_existing_alloc.source_id,
            'invoice_id', v_existing_alloc.invoice_id,
            'balance_due', v_existing_alloc.balance_due,
            'status', v_existing_alloc.status,
            'idempotent_hit', TRUE
        );
    END IF;

    -- Bloqueo pesimista sobre la factura para evitar sobre-aplicación concurrente
    SELECT *
    INTO v_invoice
    FROM public.invoices
    WHERE id = v_invoice_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Factura % no encontrada', v_invoice_id;
    END IF;

    IF v_invoice.status IN ('voided', 'draft') THEN
        RAISE EXCEPTION 'No se pueden aplicar movimientos a una factura en estado %', v_invoice.status;
    END IF;

    SELECT COALESCE(SUM(amount_applied), 0)::NUMERIC(14, 2)
    INTO v_ya_aplicado
    FROM public.payment_allocations
    WHERE invoice_id = v_invoice_id
      AND status = 'active';

    -- Regla de negocio: notas_aplicadas + abonos_aplicados <= total_original
    IF (v_ya_aplicado + v_amount_applied) > v_invoice.total_original THEN
        RAISE EXCEPTION 'Tope excedido: aplicado actual (%) + nuevo (%) supera total_original (%)',
            v_ya_aplicado, v_amount_applied, v_invoice.total_original;
    END IF;

    v_source_client_op_id := COALESCE(
        (p_payload->'source'->>'client_op_id')::UUID,
        v_alloc_client_op_id
    );

    IF v_target_type = 'payment' THEN
        SELECT id INTO v_source_id
        FROM public.payments
        WHERE client_op_id = v_source_client_op_id;

        v_pay_exists := FOUND;

        IF NOT v_pay_exists THEN
            v_source_id := COALESCE((p_payload->'source'->>'id')::UUID, gen_random_uuid());

            INSERT INTO public.payments (
                id,
                client_op_id,
                customer_id,
                payment_method,
                currency_code,
                amount_received,
                fx_rate_applied,
                amount_base_eq,
                reference_code,
                received_at,
                status,
                created_by
            ) VALUES (
                v_source_id,
                v_source_client_op_id,
                v_invoice.customer_id,
                p_payload->'source'->>'payment_method',
                COALESCE(NULLIF(p_payload->'source'->>'currency_code', ''), 'USD'),
                ROUND((p_payload->'source'->>'amount_received')::NUMERIC, 2),
                (p_payload->'source'->>'fx_rate_applied')::NUMERIC,
                ROUND(COALESCE((p_payload->'source'->>'amount_base_eq')::NUMERIC, v_amount_applied), 2),
                NULLIF(p_payload->'source'->>'reference_code', ''),
                COALESCE((p_payload->'source'->>'received_at')::TIMESTAMPTZ, NOW()),
                'posted',
                v_uid
            );
        END IF;
    ELSE
        -- target_type = 'credit_note'
        SELECT id INTO v_source_id
        FROM public.credit_notes
        WHERE client_op_id = v_source_client_op_id;

        v_note_exists := FOUND;
        v_restock := COALESCE((p_payload->'source'->>'restock_items')::BOOLEAN, TRUE);

        IF NOT v_note_exists THEN
            v_source_id := COALESCE((p_payload->'source'->>'id')::UUID, gen_random_uuid());

            INSERT INTO public.credit_notes (
                id,
                client_op_id,
                invoice_id,
                customer_id,
                note_number,
                reason,
                restock_items,
                status,
                currency_code,
                fx_rate_applied,
                amount_total,
                issued_at,
                created_by
            ) VALUES (
                v_source_id,
                v_source_client_op_id,
                v_invoice_id,
                v_invoice.customer_id,
                p_payload->'source'->>'note_number',
                COALESCE(NULLIF(p_payload->'source'->>'reason', ''), 'Devolución sobre factura'),
                v_restock,
                'applied',
                COALESCE(NULLIF(p_payload->'source'->>'currency_code', ''), v_invoice.currency_code),
                COALESCE((p_payload->'source'->>'fx_rate_applied')::NUMERIC, v_invoice.fx_rate_applied),
                v_amount_applied,
                COALESCE((p_payload->'source'->>'issued_at')::TIMESTAMPTZ, NOW()),
                v_uid
            );

            IF jsonb_typeof(p_payload->'source'->'items') = 'array' THEN
                FOR v_item IN SELECT * FROM jsonb_array_elements(p_payload->'source'->'items')
                LOOP
                    IF NULLIF(v_item->>'invoice_item_id', '') IS NOT NULL THEN
                        SELECT qty INTO v_orig_qty
                        FROM public.invoice_items
                        WHERE id = (v_item->>'invoice_item_id')::UUID
                          AND invoice_id = v_invoice_id;

                        IF NOT FOUND THEN
                            RAISE EXCEPTION 'El ítem % no pertenece a la factura %',
                                v_item->>'invoice_item_id', v_invoice_id;
                        END IF;

                        SELECT COALESCE(SUM(cni.qty), 0)
                        INTO v_prev_returned
                        FROM public.credit_note_items cni
                        JOIN public.credit_notes cn ON cn.id = cni.credit_note_id
                        WHERE cni.invoice_item_id = (v_item->>'invoice_item_id')::UUID
                          AND cn.status <> 'voided';

                        IF (v_prev_returned + (v_item->>'qty')::NUMERIC) > v_orig_qty THEN
                            RAISE EXCEPTION 'Cantidad devuelta supera la cantidad original facturada';
                        END IF;
                    END IF;

                    INSERT INTO public.credit_note_items (
                        id,
                        credit_note_id,
                        invoice_item_id,
                        product_id,
                        qty,
                        unit_price,
                        line_total
                    ) VALUES (
                        COALESCE((v_item->>'id')::UUID, gen_random_uuid()),
                        v_source_id,
                        NULLIF(v_item->>'invoice_item_id', '')::UUID,
                        (v_item->>'product_id')::UUID,
                        (v_item->>'qty')::NUMERIC,
                        (v_item->>'unit_price')::NUMERIC,
                        (v_item->>'line_total')::NUMERIC
                    );

                    IF v_restock THEN
                        UPDATE public.productos
                        SET stock = stock + ROUND((v_item->>'qty')::NUMERIC)::INTEGER
                        WHERE id = (v_item->>'product_id')::UUID;
                    END IF;
                END LOOP;
            END IF;
        END IF;
    END IF;

    v_alloc_id := COALESCE((p_payload->>'id')::UUID, gen_random_uuid());

    INSERT INTO public.payment_allocations (
        id,
        client_op_id,
        target_type,
        source_id,
        invoice_id,
        amount_applied,
        status,
        applied_at,
        created_by
    ) VALUES (
        v_alloc_id,
        v_alloc_client_op_id,
        v_target_type,
        v_source_id,
        v_invoice_id,
        v_amount_applied,
        'active',
        COALESCE((p_payload->>'applied_at')::TIMESTAMPTZ, NOW()),
        v_uid
    );

    -- Recalcular saldo y estado de factura
    v_nuevo_balance := GREATEST(0, ROUND(v_invoice.total_original - (v_ya_aplicado + v_amount_applied), 2));

    IF v_nuevo_balance = 0 THEN
        v_nuevo_status := 'paid';
    ELSIF v_nuevo_balance < v_invoice.total_original THEN
        v_nuevo_status := 'partially_paid';
    ELSIF v_invoice.due_date IS NOT NULL AND v_invoice.due_date < CURRENT_DATE THEN
        v_nuevo_status := 'overdue';
    ELSE
        v_nuevo_status := 'issued';
    END IF;

    UPDATE public.invoices
    SET balance_due = v_nuevo_balance,
        status = v_nuevo_status,
        synced_at = NOW()
    WHERE id = v_invoice_id;

    RETURN jsonb_build_object(
        'allocation_id', v_alloc_id,
        'source_id', v_source_id,
        'invoice_id', v_invoice_id,
        'balance_due', v_nuevo_balance,
        'status', v_nuevo_status,
        'idempotent_hit', FALSE
    );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_aplicar_asignacion_cxc(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_aplicar_asignacion_cxc(JSONB) TO authenticated;

-- ============================================================================
-- RPC 3: Anulación limpia de factura (voided + contra-asiento reversed, sin borrar historial)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_anular_factura_cxc(
    p_invoice_id UUID,
    p_reason TEXT DEFAULT 'Anulación administrativa'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid UUID;
    v_rol VARCHAR;
    v_invoice RECORD;
    v_item RECORD;
    v_already_restocked NUMERIC(14, 3);
    v_net_restock INTEGER;
BEGIN
    v_uid := (SELECT auth.uid());
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Acceso denegado: sesión no autenticada';
    END IF;

    v_rol := private.obtener_rol_usuario();
    IF v_rol IS NULL OR v_rol <> 'admin' THEN
        RAISE EXCEPTION 'Solo un administrador puede anular facturas emitidas';
    END IF;

    SELECT * INTO v_invoice
    FROM public.invoices
    WHERE id = p_invoice_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Factura % no encontrada', p_invoice_id;
    END IF;

    IF v_invoice.status = 'voided' THEN
        RETURN jsonb_build_object(
            'invoice_id', p_invoice_id,
            'status', 'voided',
            'idempotent_hit', TRUE
        );
    END IF;

    -- Reponer inventario neto (descontando lo ya devuelto por notas de crédito con restock)
    FOR v_item IN
        SELECT ii.id, ii.product_id, ii.qty
        FROM public.invoice_items ii
        WHERE ii.invoice_id = p_invoice_id
    LOOP
        SELECT COALESCE(SUM(cni.qty), 0)
        INTO v_already_restocked
        FROM public.credit_note_items cni
        JOIN public.credit_notes cn ON cn.id = cni.credit_note_id
        WHERE cni.invoice_item_id = v_item.id
          AND cn.restock_items = TRUE
          AND cn.status <> 'voided';

        v_net_restock := GREATEST(0, ROUND(v_item.qty - v_already_restocked)::INTEGER);
        IF v_net_restock > 0 THEN
            UPDATE public.productos
            SET stock = stock + v_net_restock
            WHERE id = v_item.product_id;
        END IF;
    END LOOP;

    -- Contra-asiento: marcar allocations y pagos asociados como reversed, notas como voided
    UPDATE public.payments p
    SET status = 'reversed'
    WHERE p.id IN (
        SELECT pa.source_id
        FROM public.payment_allocations pa
        WHERE pa.invoice_id = p_invoice_id
          AND pa.target_type = 'payment'
          AND pa.status = 'active'
    );

    UPDATE public.credit_notes
    SET status = 'voided'
    WHERE invoice_id = p_invoice_id
      AND status <> 'voided';

    UPDATE public.payment_allocations
    SET status = 'reversed'
    WHERE invoice_id = p_invoice_id
      AND status = 'active';

    UPDATE public.invoices
    SET status = 'voided',
        balance_due = 0,
        notes = TRIM(BOTH ' | ' FROM COALESCE(notes, '') || ' | ANULADA: ' || COALESCE(NULLIF(p_reason, ''), 'Sin motivo')),
        synced_at = NOW()
    WHERE id = p_invoice_id;

    RETURN jsonb_build_object(
        'invoice_id', p_invoice_id,
        'status', 'voided',
        'idempotent_hit', FALSE
    );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_anular_factura_cxc(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_anular_factura_cxc(UUID, TEXT) TO authenticated;
