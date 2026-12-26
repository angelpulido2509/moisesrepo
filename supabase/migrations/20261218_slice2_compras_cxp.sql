-- ============================================================================
-- Slice 2: Proveedores, Recepción de Compras (Inventario), CxP y Gastos Diarios
-- NO modifica 20261218_slice1_cxc.sql
--
-- Política de costo en public.productos.costo_usd:
--   PROMEDIO PONDERADO cuando stock_actual > 0 y costo_actual > 0:
--     nuevo_costo = ((stock_actual * costo_actual) + (qty_recibida * unit_cost_usd))
--                   / (stock_actual + qty_recibida)
--   ÚLTIMO COSTO cuando stock_actual <= 0 o costo_actual = 0.
-- ============================================================================

-- Extensión aditiva en public.productos para tracking de costo promedio ponderado
ALTER TABLE public.productos
    ADD COLUMN IF NOT EXISTS costo_usd NUMERIC(14, 2) NOT NULL DEFAULT 0
    CHECK (costo_usd >= 0);

-- ----------------------------------------------------------------------------
-- 1. TABLA: suppliers (Directorio de proveedores)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.suppliers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    client_op_id UUID UNIQUE NOT NULL DEFAULT gen_random_uuid(),
    document TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_suppliers_name ON public.suppliers (name);

-- ----------------------------------------------------------------------------
-- 2. TABLA: purchases (Recepción / Factura de compra desacoplada del pago)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.purchases (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    client_op_id UUID UNIQUE NOT NULL,
    supplier_id UUID NOT NULL REFERENCES public.suppliers(id) ON DELETE RESTRICT,
    invoice_number TEXT NOT NULL,
    purchase_type TEXT NOT NULL DEFAULT 'stock_reception'
        CHECK (purchase_type IN ('stock_reception', 'backorder')),
    status TEXT NOT NULL DEFAULT 'received'
        CHECK (status IN ('draft', 'received', 'backorder_pending', 'voided')),
    currency_code TEXT NOT NULL DEFAULT 'USD',
    fx_rate_applied NUMERIC(18, 6) NOT NULL CHECK (fx_rate_applied > 0),
    total_amount_usd NUMERIC(14, 2) NOT NULL CHECK (total_amount_usd >= 0),
    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    notes TEXT,
    created_by UUID REFERENCES public.perfiles_usuario(id) ON DELETE SET NULL,
    synced_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (supplier_id, invoice_number)
);

CREATE INDEX IF NOT EXISTS idx_purchases_supplier_status_date
    ON public.purchases (supplier_id, status, received_at DESC);

-- ----------------------------------------------------------------------------
-- 3. TABLA: purchase_items (Líneas de compra / contra-pedido)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.purchase_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    purchase_id UUID NOT NULL REFERENCES public.purchases(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES public.productos(id) ON DELETE RESTRICT,
    qty NUMERIC(14, 3) NOT NULL CHECK (qty > 0),
    unit_cost_usd NUMERIC(14, 2) NOT NULL CHECK (unit_cost_usd >= 0),
    new_sale_price_usd NUMERIC(14, 2) CHECK (new_sale_price_usd IS NULL OR new_sale_price_usd >= 0),
    line_total_usd NUMERIC(14, 2) NOT NULL CHECK (line_total_usd >= 0),
    is_backorder BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS idx_purchase_items_purchase_id ON public.purchase_items (purchase_id);
CREATE INDEX IF NOT EXISTS idx_purchase_items_product_id ON public.purchase_items (product_id);

-- ----------------------------------------------------------------------------
-- 4. TABLA: accounts_payable (CxP con congelamiento FX)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.accounts_payable (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    client_op_id UUID UNIQUE NOT NULL,
    supplier_id UUID NOT NULL REFERENCES public.suppliers(id) ON DELETE RESTRICT,
    purchase_id UUID REFERENCES public.purchases(id) ON DELETE SET NULL,
    reference_number TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pendiente'
        CHECK (status IN ('pendiente', 'pagado_anticipado', 'abonado', 'conciliado', 'voided')),
    currency_code TEXT NOT NULL DEFAULT 'USD',
    fx_rate_applied NUMERIC(18, 6) NOT NULL CHECK (fx_rate_applied > 0),
    total_amount_usd NUMERIC(14, 2) NOT NULL CHECK (total_amount_usd > 0),
    amount_paid_usd NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (amount_paid_usd >= 0),
    balance_due_usd NUMERIC(14, 2) NOT NULL CHECK (balance_due_usd >= 0),
    due_date DATE,
    notes TEXT,
    created_by UUID REFERENCES public.perfiles_usuario(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ap_supplier_status
    ON public.accounts_payable (supplier_id, status, due_date);

-- ----------------------------------------------------------------------------
-- 5. TABLA: supplier_payments (Pagos / abonos a proveedores con FX del movimiento)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.supplier_payments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    client_op_id UUID UNIQUE NOT NULL,
    payable_id UUID NOT NULL REFERENCES public.accounts_payable(id) ON DELETE RESTRICT,
    supplier_id UUID NOT NULL REFERENCES public.suppliers(id) ON DELETE RESTRICT,
    payment_method TEXT NOT NULL,
    currency_code TEXT NOT NULL DEFAULT 'USD',
    amount_paid NUMERIC(14, 2) NOT NULL CHECK (amount_paid > 0),
    fx_rate_applied NUMERIC(18, 6) NOT NULL CHECK (fx_rate_applied > 0),
    amount_base_eq_usd NUMERIC(14, 2) NOT NULL CHECK (amount_base_eq_usd > 0),
    reference_code TEXT,
    paid_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    status TEXT NOT NULL DEFAULT 'posted'
        CHECK (status IN ('posted', 'reversed')),
    created_by UUID REFERENCES public.perfiles_usuario(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_supplier_payments_payable
    ON public.supplier_payments (payable_id)
    WHERE status = 'posted';
CREATE INDEX IF NOT EXISTS idx_supplier_payments_supplier_status
    ON public.supplier_payments (supplier_id, status, paid_at DESC);

-- ----------------------------------------------------------------------------
-- 6. TABLA: expenses (Gastos diarios / transferencias SIN entrada de inventario)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.expenses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    client_op_id UUID UNIQUE NOT NULL,
    supplier_id UUID REFERENCES public.suppliers(id) ON DELETE SET NULL,
    payable_id UUID REFERENCES public.accounts_payable(id) ON DELETE SET NULL,
    category TEXT NOT NULL DEFAULT 'otros'
        CHECK (category IN ('flete', 'servicios', 'nomina', 'mantenimiento', 'impuestos', 'otros')),
    description TEXT NOT NULL,
    payment_method TEXT NOT NULL,
    currency_code TEXT NOT NULL DEFAULT 'USD',
    amount_original NUMERIC(14, 2) NOT NULL CHECK (amount_original > 0),
    fx_rate_applied NUMERIC(18, 6) NOT NULL CHECK (fx_rate_applied > 0),
    amount_base_eq_usd NUMERIC(14, 2) NOT NULL CHECK (amount_base_eq_usd > 0),
    reference_code TEXT,
    status TEXT NOT NULL DEFAULT 'pendiente'
        CHECK (status IN ('pendiente', 'pagado_anticipado', 'abonado', 'conciliado', 'reversed')),
    expense_date DATE NOT NULL DEFAULT CURRENT_DATE,
    created_by UUID REFERENCES public.perfiles_usuario(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_expenses_date_status
    ON public.expenses (expense_date DESC, status);
-- Índice para detección rápida de referencias duplicadas activas
CREATE INDEX IF NOT EXISTS idx_expenses_reference_code
    ON public.expenses (LOWER(BTRIM(reference_code)))
    WHERE reference_code IS NOT NULL AND BTRIM(reference_code) <> '' AND status <> 'reversed';

-- ============================================================================
-- VISTA: v_accounts_payable_summary (security_invoker = true)
-- ============================================================================
CREATE OR REPLACE VIEW public.v_accounts_payable_summary
WITH (security_invoker = true) AS
SELECT
    ap.id AS payable_id,
    ap.client_op_id,
    ap.supplier_id,
    s.document AS supplier_document,
    s.name AS supplier_name,
    ap.purchase_id,
    p.invoice_number AS purchase_invoice_number,
    ap.reference_number,
    ap.status,
    ap.currency_code,
    ap.fx_rate_applied,
    ap.total_amount_usd,
    COALESCE(SUM(sp.amount_base_eq_usd) FILTER (WHERE sp.status = 'posted'), 0)::NUMERIC(14, 2) AS total_pagado_ledger_usd,
    ap.amount_paid_usd,
    ap.balance_due_usd,
    ap.due_date,
    ap.notes,
    ap.created_at,
    ap.updated_at
FROM public.accounts_payable ap
JOIN public.suppliers s ON s.id = ap.supplier_id
LEFT JOIN public.purchases p ON p.id = ap.purchase_id
LEFT JOIN public.supplier_payments sp ON sp.payable_id = ap.id
GROUP BY
    ap.id,
    s.id,
    p.id;

-- ============================================================================
-- RLS (Row Level Security)
-- Compras y CxP: exclusivo admin.
-- Gastos diarios: cajero puede leer y dar de alta gastos operativos (sin reverso/conciliación).
-- ============================================================================
ALTER TABLE public.suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accounts_payable ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.supplier_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;

-- suppliers (admin only)
CREATE POLICY "Admin gestiona proveedores"
    ON public.suppliers FOR ALL
    TO authenticated
    USING (private.obtener_rol_usuario() = 'admin')
    WITH CHECK (private.obtener_rol_usuario() = 'admin');

-- purchases (admin only)
CREATE POLICY "Admin gestiona compras"
    ON public.purchases FOR ALL
    TO authenticated
    USING (private.obtener_rol_usuario() = 'admin')
    WITH CHECK (private.obtener_rol_usuario() = 'admin');

-- purchase_items (admin only)
CREATE POLICY "Admin gestiona items de compra"
    ON public.purchase_items FOR ALL
    TO authenticated
    USING (private.obtener_rol_usuario() = 'admin')
    WITH CHECK (private.obtener_rol_usuario() = 'admin');

-- accounts_payable (admin only)
CREATE POLICY "Admin gestiona cxp"
    ON public.accounts_payable FOR ALL
    TO authenticated
    USING (private.obtener_rol_usuario() = 'admin')
    WITH CHECK (private.obtener_rol_usuario() = 'admin');

-- supplier_payments (admin only)
CREATE POLICY "Admin gestiona pagos a proveedores"
    ON public.supplier_payments FOR ALL
    TO authenticated
    USING (private.obtener_rol_usuario() = 'admin')
    WITH CHECK (private.obtener_rol_usuario() = 'admin');

-- expenses (admin todo; cajero solo lectura y alta en estado pendiente/pagado_anticipado)
CREATE POLICY "Personal autenticado lee gastos"
    ON public.expenses FOR SELECT
    TO authenticated
    USING (private.obtener_rol_usuario() IN ('admin', 'cajero'));

CREATE POLICY "Personal autenticado registra gastos"
    ON public.expenses FOR INSERT
    TO authenticated
    WITH CHECK (
        private.obtener_rol_usuario() = 'admin'
        OR (
            private.obtener_rol_usuario() = 'cajero'
            AND status IN ('pendiente', 'pagado_anticipado')
        )
    );

CREATE POLICY "Admin actualiza gastos"
    ON public.expenses FOR UPDATE
    TO authenticated
    USING (private.obtener_rol_usuario() = 'admin')
    WITH CHECK (private.obtener_rol_usuario() = 'admin');

-- ============================================================================
-- RPC 1: Crear / actualizar proveedor (admin, idempotente por client_op_id)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_crear_proveedor(p_payload JSONB)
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
    v_id UUID;
    v_doc TEXT;
BEGIN
    v_uid := (SELECT auth.uid());
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Acceso denegado: sesión no autenticada';
    END IF;

    v_rol := private.obtener_rol_usuario();
    IF v_rol IS NULL OR v_rol <> 'admin' THEN
        RAISE EXCEPTION 'Acceso denegado: solo admin puede gestionar proveedores';
    END IF;

    v_client_op_id := (p_payload->>'client_op_id')::UUID;
    IF v_client_op_id IS NULL THEN
        RAISE EXCEPTION 'client_op_id es obligatorio';
    END IF;

    SELECT id, document, name INTO v_existing
    FROM public.suppliers
    WHERE client_op_id = v_client_op_id;

    IF FOUND THEN
        RETURN jsonb_build_object(
            'supplier_id', v_existing.id,
            'document', v_existing.document,
            'name', v_existing.name,
            'idempotent_hit', TRUE
        );
    END IF;

    v_doc := UPPER(BTRIM(p_payload->>'document'));
    v_id := COALESCE((p_payload->>'id')::UUID, gen_random_uuid());

    INSERT INTO public.suppliers (
        id,
        client_op_id,
        document,
        name,
        phone,
        email,
        notes,
        updated_at
    ) VALUES (
        v_id,
        v_client_op_id,
        v_doc,
        BTRIM(p_payload->>'name'),
        COALESCE(BTRIM(p_payload->>'phone'), ''),
        COALESCE(BTRIM(p_payload->>'email'), ''),
        NULLIF(BTRIM(p_payload->>'notes'), ''),
        NOW()
    )
    ON CONFLICT (document) DO UPDATE SET
        name = EXCLUDED.name,
        phone = EXCLUDED.phone,
        email = EXCLUDED.email,
        notes = EXCLUDED.notes,
        updated_at = NOW()
    RETURNING id INTO v_id;

    RETURN jsonb_build_object(
        'supplier_id', v_id,
        'document', v_doc,
        'name', BTRIM(p_payload->>'name'),
        'idempotent_hit', FALSE
    );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_crear_proveedor(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_crear_proveedor(JSONB) TO authenticated;

-- ============================================================================
-- RPC 2: Registrar compra / recepción desacoplada del pago (admin)
-- Actualiza costo_usd por PROMEDIO PONDERADO cuando hay stock previo > 0
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_registrar_compra_recepcion(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid UUID;
    v_rol VARCHAR;
    v_client_op_id UUID;
    v_purchase_id UUID;
    v_existing RECORD;
    v_status TEXT;
    v_purchase_type TEXT;
    v_item JSONB;
    v_prod RECORD;
    v_qty_num NUMERIC(14, 3);
    v_qty_int INTEGER;
    v_unit_cost NUMERIC(14, 2);
    v_new_costo NUMERIC(14, 2);
    v_new_sale_price NUMERIC(14, 2);
    v_total_usd NUMERIC(14, 2);
    v_payable_id UUID := NULL;
    v_create_payable BOOLEAN;
BEGIN
    v_uid := (SELECT auth.uid());
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Acceso denegado: sesión no autenticada';
    END IF;

    v_rol := private.obtener_rol_usuario();
    IF v_rol IS NULL OR v_rol <> 'admin' THEN
        RAISE EXCEPTION 'Acceso denegado: solo admin puede registrar compras/recepciones';
    END IF;

    v_client_op_id := (p_payload->>'client_op_id')::UUID;
    IF v_client_op_id IS NULL THEN
        RAISE EXCEPTION 'client_op_id es obligatorio';
    END IF;

    SELECT id, status, total_amount_usd INTO v_existing
    FROM public.purchases
    WHERE client_op_id = v_client_op_id;

    IF FOUND THEN
        RETURN jsonb_build_object(
            'purchase_id', v_existing.id,
            'status', v_existing.status,
            'total_amount_usd', v_existing.total_amount_usd,
            'idempotent_hit', TRUE
        );
    END IF;

    v_purchase_id := COALESCE((p_payload->>'id')::UUID, gen_random_uuid());
    v_purchase_type := COALESCE(NULLIF(p_payload->>'purchase_type', ''), 'stock_reception');
    v_status := CASE
        WHEN v_purchase_type = 'backorder' THEN 'backorder_pending'
        ELSE COALESCE(NULLIF(p_payload->>'status', ''), 'received')
    END;
    v_total_usd := ROUND((p_payload->>'total_amount_usd')::NUMERIC, 2);
    v_create_payable := COALESCE((p_payload->>'create_payable')::BOOLEAN, FALSE);

    INSERT INTO public.purchases (
        id,
        client_op_id,
        supplier_id,
        invoice_number,
        purchase_type,
        status,
        currency_code,
        fx_rate_applied,
        total_amount_usd,
        received_at,
        notes,
        created_by,
        synced_at
    ) VALUES (
        v_purchase_id,
        v_client_op_id,
        (p_payload->>'supplier_id')::UUID,
        BTRIM(p_payload->>'invoice_number'),
        v_purchase_type,
        v_status,
        COALESCE(NULLIF(p_payload->>'currency_code', ''), 'USD'),
        (p_payload->>'fx_rate_applied')::NUMERIC,
        v_total_usd,
        COALESCE((p_payload->>'received_at')::TIMESTAMPTZ, NOW()),
        NULLIF(BTRIM(p_payload->>'notes'), ''),
        v_uid,
        NOW()
    );

    IF jsonb_typeof(p_payload->'items') = 'array' THEN
        FOR v_item IN SELECT * FROM jsonb_array_elements(p_payload->'items')
        LOOP
            v_qty_num := (v_item->>'qty')::NUMERIC;
            v_qty_int := ROUND(v_qty_num)::INTEGER;
            v_unit_cost := ROUND((v_item->>'unit_cost_usd')::NUMERIC, 2);
            v_new_sale_price := NULLIF(v_item->>'new_sale_price_usd', '')::NUMERIC;

            INSERT INTO public.purchase_items (
                id,
                purchase_id,
                product_id,
                qty,
                unit_cost_usd,
                new_sale_price_usd,
                line_total_usd,
                is_backorder
            ) VALUES (
                COALESCE((v_item->>'id')::UUID, gen_random_uuid()),
                v_purchase_id,
                (v_item->>'product_id')::UUID,
                v_qty_num,
                v_unit_cost,
                v_new_sale_price,
                ROUND(v_qty_num * v_unit_cost, 2),
                (v_status = 'backorder_pending')
            );

            -- Solo sumar stock y recalcular costo si la mercancía fue recibida (no contra-pedido pendiente)
            IF v_status = 'received' THEN
                SELECT id, stock, costo_usd, precio_usd
                INTO v_prod
                FROM public.productos
                WHERE id = (v_item->>'product_id')::UUID
                FOR UPDATE;

                IF FOUND THEN
                    IF v_prod.stock > 0 AND v_prod.costo_usd > 0 THEN
                        -- Promedio ponderado
                        v_new_costo := ROUND(
                            ((v_prod.stock * v_prod.costo_usd) + (v_qty_int * v_unit_cost))
                            / GREATEST(1, v_prod.stock + v_qty_int),
                            2
                        );
                    ELSE
                        -- Último costo cuando no hay existencia previa o costo inicial en 0
                        v_new_costo := v_unit_cost;
                    END IF;

                    UPDATE public.productos
                    SET stock = stock + v_qty_int,
                        costo_usd = v_new_costo,
                        precio_usd = COALESCE(v_new_sale_price, precio_usd)
                    WHERE id = v_prod.id;
                END IF;
            END IF;
        END LOOP;
    END IF;

    -- Opcional: generar obligación CxP pendiente desacoplada del pago
    IF v_create_payable AND v_total_usd > 0 THEN
        v_payable_id := COALESCE(NULLIF(p_payload->>'payable_id', '')::UUID, gen_random_uuid());

        INSERT INTO public.accounts_payable (
            id,
            client_op_id,
            supplier_id,
            purchase_id,
            reference_number,
            status,
            currency_code,
            fx_rate_applied,
            total_amount_usd,
            amount_paid_usd,
            balance_due_usd,
            due_date,
            notes,
            created_by
        ) VALUES (
            v_payable_id,
            COALESCE(NULLIF(p_payload->>'payable_client_op_id', '')::UUID, gen_random_uuid()),
            (p_payload->>'supplier_id')::UUID,
            v_purchase_id,
            BTRIM(p_payload->>'invoice_number'),
            'pendiente',
            COALESCE(NULLIF(p_payload->>'currency_code', ''), 'USD'),
            (p_payload->>'fx_rate_applied')::NUMERIC,
            v_total_usd,
            0,
            v_total_usd,
            NULLIF(p_payload->>'due_date', '')::DATE,
            NULLIF(BTRIM(p_payload->>'notes'), ''),
            v_uid
        )
        ON CONFLICT (client_op_id) DO NOTHING;
    END IF;

    RETURN jsonb_build_object(
        'purchase_id', v_purchase_id,
        'payable_id', v_payable_id,
        'status', v_status,
        'total_amount_usd', v_total_usd,
        'idempotent_hit', FALSE
    );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_registrar_compra_recepcion(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_registrar_compra_recepcion(JSONB) TO authenticated;

-- ============================================================================
-- RPC 3: Confirmar recepción de contra-pedido (evita doble ingreso con FOR UPDATE)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_confirmar_recepcion_contrapedido(
    p_purchase_id UUID,
    p_client_op_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid UUID;
    v_rol VARCHAR;
    v_purchase RECORD;
    v_item RECORD;
    v_prod RECORD;
    v_qty_int INTEGER;
    v_new_costo NUMERIC(14, 2);
BEGIN
    v_uid := (SELECT auth.uid());
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Acceso denegado: sesión no autenticada';
    END IF;

    v_rol := private.obtener_rol_usuario();
    IF v_rol IS NULL OR v_rol <> 'admin' THEN
        RAISE EXCEPTION 'Acceso denegado: solo admin puede confirmar recepciones';
    END IF;

    SELECT * INTO v_purchase
    FROM public.purchases
    WHERE id = p_purchase_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Compra/contra-pedido % no encontrado', p_purchase_id;
    END IF;

    -- Idempotencia: si ya fue recibido, no volver a sumar stock
    IF v_purchase.status = 'received' THEN
        RETURN jsonb_build_object(
            'purchase_id', p_purchase_id,
            'status', 'received',
            'idempotent_hit', TRUE
        );
    END IF;

    IF v_purchase.status <> 'backorder_pending' THEN
        RAISE EXCEPTION 'Solo se puede confirmar un contra-pedido en estado backorder_pending (actual: %)',
            v_purchase.status;
    END IF;

    FOR v_item IN
        SELECT * FROM public.purchase_items WHERE purchase_id = p_purchase_id
    LOOP
        v_qty_int := ROUND(v_item.qty)::INTEGER;

        SELECT id, stock, costo_usd
        INTO v_prod
        FROM public.productos
        WHERE id = v_item.product_id
        FOR UPDATE;

        IF FOUND THEN
            IF v_prod.stock > 0 AND v_prod.costo_usd > 0 THEN
                v_new_costo := ROUND(
                    ((v_prod.stock * v_prod.costo_usd) + (v_qty_int * v_item.unit_cost_usd))
                    / GREATEST(1, v_prod.stock + v_qty_int),
                    2
                );
            ELSE
                v_new_costo := v_item.unit_cost_usd;
            END IF;

            UPDATE public.productos
            SET stock = stock + v_qty_int,
                costo_usd = v_new_costo,
                precio_usd = COALESCE(v_item.new_sale_price_usd, precio_usd)
            WHERE id = v_prod.id;
        END IF;

        UPDATE public.purchase_items
        SET is_backorder = FALSE
        WHERE id = v_item.id;
    END LOOP;

    UPDATE public.purchases
    SET status = 'received',
        purchase_type = 'stock_reception',
        received_at = NOW(),
        synced_at = NOW()
    WHERE id = p_purchase_id;

    RETURN jsonb_build_object(
        'purchase_id', p_purchase_id,
        'status', 'received',
        'idempotent_hit', FALSE
    );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_confirmar_recepcion_contrapedido(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_confirmar_recepcion_contrapedido(UUID, UUID) TO authenticated;

-- ============================================================================
-- RPC 4: Registrar obligación CxP o abono a proveedor (admin, FX congelado)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_registrar_cxp_o_abono(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid UUID;
    v_rol VARCHAR;
    v_mode TEXT;
    v_client_op_id UUID;
    v_payable_id UUID;
    v_existing_ap RECORD;
    v_existing_pay RECORD;
    v_ap RECORD;
    v_amount_usd NUMERIC(14, 2);
    v_nuevo_pagado NUMERIC(14, 2);
    v_nuevo_balance NUMERIC(14, 2);
    v_nuevo_status TEXT;
    v_pay_id UUID;
BEGIN
    v_uid := (SELECT auth.uid());
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Acceso denegado: sesión no autenticada';
    END IF;

    v_rol := private.obtener_rol_usuario();
    IF v_rol IS NULL OR v_rol <> 'admin' THEN
        RAISE EXCEPTION 'Acceso denegado: solo admin puede gestionar CxP y pagos a proveedores';
    END IF;

    v_mode := p_payload->>'mode';
    v_client_op_id := (p_payload->>'client_op_id')::UUID;

    IF v_client_op_id IS NULL THEN
        RAISE EXCEPTION 'client_op_id es obligatorio';
    END IF;

    IF v_mode = 'create_payable' THEN
        SELECT id, status, balance_due_usd, amount_paid_usd
        INTO v_existing_ap
        FROM public.accounts_payable
        WHERE client_op_id = v_client_op_id;

        IF FOUND THEN
            RETURN jsonb_build_object(
                'payable_id', v_existing_ap.id,
                'status', v_existing_ap.status,
                'amount_paid_usd', v_existing_ap.amount_paid_usd,
                'balance_due_usd', v_existing_ap.balance_due_usd,
                'idempotent_hit', TRUE
            );
        END IF;

        v_payable_id := COALESCE((p_payload->>'id')::UUID, gen_random_uuid());
        v_amount_usd := ROUND((p_payload->>'total_amount_usd')::NUMERIC, 2);
        v_nuevo_status := COALESCE(NULLIF(p_payload->>'status', ''), 'pendiente');
        IF v_nuevo_status NOT IN ('pendiente', 'pagado_anticipado') THEN
            v_nuevo_status := 'pendiente';
        END IF;

        v_nuevo_pagado := CASE WHEN v_nuevo_status = 'pagado_anticipado' THEN v_amount_usd ELSE 0 END;
        v_nuevo_balance := v_amount_usd - v_nuevo_pagado;

        INSERT INTO public.accounts_payable (
            id,
            client_op_id,
            supplier_id,
            purchase_id,
            reference_number,
            status,
            currency_code,
            fx_rate_applied,
            total_amount_usd,
            amount_paid_usd,
            balance_due_usd,
            due_date,
            notes,
            created_by
        ) VALUES (
            v_payable_id,
            v_client_op_id,
            (p_payload->>'supplier_id')::UUID,
            NULLIF(p_payload->>'purchase_id', '')::UUID,
            BTRIM(p_payload->>'reference_number'),
            v_nuevo_status,
            COALESCE(NULLIF(p_payload->>'currency_code', ''), 'USD'),
            (p_payload->>'fx_rate_applied')::NUMERIC,
            v_amount_usd,
            v_nuevo_pagado,
            v_nuevo_balance,
            NULLIF(p_payload->>'due_date', '')::DATE,
            NULLIF(BTRIM(p_payload->>'notes'), ''),
            v_uid
        );

        RETURN jsonb_build_object(
            'payable_id', v_payable_id,
            'status', v_nuevo_status,
            'amount_paid_usd', v_nuevo_pagado,
            'balance_due_usd', v_nuevo_balance,
            'idempotent_hit', FALSE
        );
    ELSIF v_mode = 'apply_payment' THEN
        SELECT sp.id, sp.payable_id, ap.status, ap.amount_paid_usd, ap.balance_due_usd
        INTO v_existing_pay
        FROM public.supplier_payments sp
        JOIN public.accounts_payable ap ON ap.id = sp.payable_id
        WHERE sp.client_op_id = v_client_op_id;

        IF FOUND THEN
            RETURN jsonb_build_object(
                'payment_id', v_existing_pay.id,
                'payable_id', v_existing_pay.payable_id,
                'status', v_existing_pay.status,
                'amount_paid_usd', v_existing_pay.amount_paid_usd,
                'balance_due_usd', v_existing_pay.balance_due_usd,
                'idempotent_hit', TRUE
            );
        END IF;

        v_payable_id := (p_payload->>'payable_id')::UUID;
        v_amount_usd := ROUND((p_payload->>'amount_base_eq_usd')::NUMERIC, 2);

        SELECT * INTO v_ap
        FROM public.accounts_payable
        WHERE id = v_payable_id
        FOR UPDATE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Obligación CxP % no encontrada', v_payable_id;
        END IF;

        IF v_ap.status IN ('voided', 'conciliado', 'pagado_anticipado') THEN
            RAISE EXCEPTION 'No se pueden aplicar abonos a una CxP en estado %', v_ap.status;
        END IF;

        IF (v_ap.amount_paid_usd + v_amount_usd) > v_ap.total_amount_usd THEN
            RAISE EXCEPTION 'El abono (%) supera el saldo pendiente de la CxP (%)',
                v_amount_usd, v_ap.balance_due_usd;
        END IF;

        v_pay_id := COALESCE((p_payload->>'id')::UUID, gen_random_uuid());

        INSERT INTO public.supplier_payments (
            id,
            client_op_id,
            payable_id,
            supplier_id,
            payment_method,
            currency_code,
            amount_paid,
            fx_rate_applied,
            amount_base_eq_usd,
            reference_code,
            paid_at,
            status,
            created_by
        ) VALUES (
            v_pay_id,
            v_client_op_id,
            v_payable_id,
            v_ap.supplier_id,
            p_payload->>'payment_method',
            COALESCE(NULLIF(p_payload->>'currency_code', ''), 'USD'),
            ROUND((p_payload->>'amount_paid')::NUMERIC, 2),
            (p_payload->>'fx_rate_applied')::NUMERIC,
            v_amount_usd,
            NULLIF(BTRIM(p_payload->>'reference_code'), ''),
            COALESCE((p_payload->>'paid_at')::TIMESTAMPTZ, NOW()),
            'posted',
            v_uid
        );

        v_nuevo_pagado := ROUND(v_ap.amount_paid_usd + v_amount_usd, 2);
        v_nuevo_balance := GREATEST(0, ROUND(v_ap.total_amount_usd - v_nuevo_pagado, 2));
        v_nuevo_status := CASE
            WHEN v_nuevo_balance = 0 THEN 'conciliado'
            ELSE 'abonado'
        END;

        UPDATE public.accounts_payable
        SET amount_paid_usd = v_nuevo_pagado,
            balance_due_usd = v_nuevo_balance,
            status = v_nuevo_status,
            updated_at = NOW()
        WHERE id = v_payable_id;

        RETURN jsonb_build_object(
            'payment_id', v_pay_id,
            'payable_id', v_payable_id,
            'status', v_nuevo_status,
            'amount_paid_usd', v_nuevo_pagado,
            'balance_due_usd', v_nuevo_balance,
            'idempotent_hit', FALSE
        );
    ELSE
        RAISE EXCEPTION 'mode inválido: use create_payable o apply_payment';
    END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_registrar_cxp_o_abono(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_registrar_cxp_o_abono(JSONB) TO authenticated;

-- ============================================================================
-- RPC 5: Registrar gasto diario (admin o cajero; SIN tocar inventario)
-- Incluye control/advertencia de duplicados por reference_code
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_registrar_gasto_diario(p_payload JSONB)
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
    v_ref TEXT;
    v_dup_count INTEGER := 0;
    v_allow_dup BOOLEAN;
    v_status TEXT;
    v_id UUID;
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

    SELECT id, status, reference_code INTO v_existing
    FROM public.expenses
    WHERE client_op_id = v_client_op_id;

    IF FOUND THEN
        RETURN jsonb_build_object(
            'expense_id', v_existing.id,
            'status', v_existing.status,
            'idempotent_hit', TRUE
        );
    END IF;

    v_ref := NULLIF(BTRIM(p_payload->>'reference_code'), '');
    v_allow_dup := COALESCE((p_payload->>'allow_duplicate_ref')::BOOLEAN, FALSE);

    IF v_ref IS NOT NULL AND NOT v_allow_dup THEN
        SELECT COUNT(*) INTO v_dup_count
        FROM public.expenses
        WHERE reference_code IS NOT NULL
          AND LOWER(BTRIM(reference_code)) = LOWER(v_ref)
          AND status <> 'reversed';

        IF v_dup_count > 0 THEN
            RAISE EXCEPTION 'REFERENCIA_DUPLICADA: Ya existe % gasto(s) activo(s) con la referencia "%"',
                v_dup_count, v_ref;
        END IF;
    END IF;

    v_status := COALESCE(NULLIF(p_payload->>'status', ''), 'pendiente');
    -- Cajero no puede registrar gastos ya conciliados ni reversos
    IF v_rol = 'cajero' AND v_status NOT IN ('pendiente', 'pagado_anticipado') THEN
        v_status := 'pendiente';
    END IF;

    v_id := COALESCE((p_payload->>'id')::UUID, gen_random_uuid());

    INSERT INTO public.expenses (
        id,
        client_op_id,
        supplier_id,
        payable_id,
        category,
        description,
        payment_method,
        currency_code,
        amount_original,
        fx_rate_applied,
        amount_base_eq_usd,
        reference_code,
        status,
        expense_date,
        created_by
    ) VALUES (
        v_id,
        v_client_op_id,
        NULLIF(p_payload->>'supplier_id', '')::UUID,
        NULLIF(p_payload->>'payable_id', '')::UUID,
        COALESCE(NULLIF(p_payload->>'category', ''), 'otros'),
        BTRIM(p_payload->>'description'),
        p_payload->>'payment_method',
        COALESCE(NULLIF(p_payload->>'currency_code', ''), 'USD'),
        ROUND((p_payload->>'amount_original')::NUMERIC, 2),
        (p_payload->>'fx_rate_applied')::NUMERIC,
        ROUND((p_payload->>'amount_base_eq_usd')::NUMERIC, 2),
        v_ref,
        v_status,
        COALESCE(NULLIF(p_payload->>'expense_date', '')::DATE, CURRENT_DATE),
        v_uid
    );

    RETURN jsonb_build_object(
        'expense_id', v_id,
        'status', v_status,
        'duplicate_warning', (v_dup_count > 0),
        'idempotent_hit', FALSE
    );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_registrar_gasto_diario(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_registrar_gasto_diario(JSONB) TO authenticated;

-- ============================================================================
-- RPC 6: Reverso / conciliación administrativa (sin borrado físico)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_reversar_o_conciliar_cxp(
    p_target_type TEXT,
    p_target_id UUID,
    p_action TEXT,
    p_reason TEXT DEFAULT 'Ajuste administrativo'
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
        RAISE EXCEPTION 'Acceso denegado: sesión no autenticada';
    END IF;

    v_rol := private.obtener_rol_usuario();
    IF v_rol IS NULL OR v_rol <> 'admin' THEN
        RAISE EXCEPTION 'Solo admin puede conciliar o reversar CxP/gastos';
    END IF;

    IF p_target_type = 'expense' THEN
        IF p_action = 'reconcile' THEN
            UPDATE public.expenses
            SET status = 'conciliado'
            WHERE id = p_target_id AND status <> 'reversed';
            RETURN jsonb_build_object('target_id', p_target_id, 'status', 'conciliado');
        ELSIF p_action = 'reverse' THEN
            UPDATE public.expenses
            SET status = 'reversed',
                description = description || ' [REVERSADO: ' || COALESCE(NULLIF(p_reason, ''), 'Sin motivo') || ']'
            WHERE id = p_target_id;
            RETURN jsonb_build_object('target_id', p_target_id, 'status', 'reversed');
        END IF;
    ELSIF p_target_type = 'payable' THEN
        IF p_action = 'reconcile' THEN
            UPDATE public.accounts_payable
            SET status = 'conciliado', updated_at = NOW()
            WHERE id = p_target_id AND status <> 'voided';
            RETURN jsonb_build_object('target_id', p_target_id, 'status', 'conciliado');
        ELSIF p_action = 'reverse' THEN
            UPDATE public.supplier_payments
            SET status = 'reversed'
            WHERE payable_id = p_target_id AND status = 'posted';

            UPDATE public.accounts_payable
            SET status = 'voided',
                balance_due_usd = 0,
                notes = TRIM(BOTH ' | ' FROM COALESCE(notes, '') || ' | ANULADA: ' || COALESCE(NULLIF(p_reason, ''), 'Sin motivo')),
                updated_at = NOW()
            WHERE id = p_target_id;
            RETURN jsonb_build_object('target_id', p_target_id, 'status', 'voided');
        END IF;
    END IF;

    RAISE EXCEPTION 'Parámetros inválidos (target_type=%, action=%)', p_target_type, p_action;
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_reversar_o_conciliar_cxp(TEXT, UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_reversar_o_conciliar_cxp(TEXT, UUID, TEXT, TEXT) TO authenticated;
