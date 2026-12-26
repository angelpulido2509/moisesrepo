-- Slice 5: Imágenes de productos en Inventario, POS y Pedidos Móviles

ALTER TABLE public.productos
    ADD COLUMN IF NOT EXISTS imagen_url TEXT NULL;

-- Bucket público para fotos de repuestos (lectura pública, escritura exclusiva admin)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'productos-imagenes',
    'productos-imagenes',
    TRUE,
    5242880,
    ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml']
)
ON CONFLICT (id) DO UPDATE
    SET public = TRUE,
        file_size_limit = 5242880,
        allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml'];

DROP POLICY IF EXISTS "productos_imagenes_select_public" ON storage.objects;
CREATE POLICY "productos_imagenes_select_public"
    ON storage.objects
    FOR SELECT
    TO public
    USING (bucket_id = 'productos-imagenes');

DROP POLICY IF EXISTS "productos_imagenes_insert_admin" ON storage.objects;
CREATE POLICY "productos_imagenes_insert_admin"
    ON storage.objects
    FOR INSERT
    TO authenticated
    WITH CHECK (
        bucket_id = 'productos-imagenes'
        AND private.obtener_rol_usuario() = 'admin'
    );

DROP POLICY IF EXISTS "productos_imagenes_update_admin" ON storage.objects;
CREATE POLICY "productos_imagenes_update_admin"
    ON storage.objects
    FOR UPDATE
    TO authenticated
    USING (
        bucket_id = 'productos-imagenes'
        AND private.obtener_rol_usuario() = 'admin'
    )
    WITH CHECK (
        bucket_id = 'productos-imagenes'
        AND private.obtener_rol_usuario() = 'admin'
    );

DROP POLICY IF EXISTS "productos_imagenes_delete_admin" ON storage.objects;
CREATE POLICY "productos_imagenes_delete_admin"
    ON storage.objects
    FOR DELETE
    TO authenticated
    USING (
        bucket_id = 'productos-imagenes'
        AND private.obtener_rol_usuario() = 'admin'
    );
