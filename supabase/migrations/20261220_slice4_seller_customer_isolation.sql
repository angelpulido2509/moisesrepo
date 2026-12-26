-- Aislamiento estricto de cartera de clientes por vendedor
-- Cada vendedor solo ve, crea y edita sus propios clientes; admin/cajero ven toda la cartera.

ALTER TABLE public.customers
    ADD COLUMN IF NOT EXISTS created_by UUID NULL REFERENCES public.perfiles_usuario(id) ON DELETE SET NULL DEFAULT auth.uid();

CREATE INDEX IF NOT EXISTS idx_customers_created_by ON public.customers(created_by);

-- Reemplazar políticas abiertas de vendedor por políticas aisladas por created_by = auth.uid()
DROP POLICY IF EXISTS "customers_select_vendedor" ON public.customers;
CREATE POLICY "customers_select_vendedor"
    ON public.customers
    FOR SELECT
    TO authenticated
    USING (
        private.obtener_rol_usuario() = 'vendedor'
        AND created_by = (SELECT auth.uid())
    );

DROP POLICY IF EXISTS "customers_insert_vendedor" ON public.customers;
CREATE POLICY "customers_insert_vendedor"
    ON public.customers
    FOR INSERT
    TO authenticated
    WITH CHECK (
        private.obtener_rol_usuario() = 'vendedor'
        AND created_by = (SELECT auth.uid())
    );

DROP POLICY IF EXISTS "customers_update_vendedor" ON public.customers;
CREATE POLICY "customers_update_vendedor"
    ON public.customers
    FOR UPDATE
    TO authenticated
    USING (
        private.obtener_rol_usuario() = 'vendedor'
        AND created_by = (SELECT auth.uid())
    )
    WITH CHECK (
        private.obtener_rol_usuario() = 'vendedor'
        AND created_by = (SELECT auth.uid())
    );
