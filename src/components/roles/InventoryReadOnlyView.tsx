import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Edit3,
  Eye,
  FileSpreadsheet,
  ImagePlus,
  Package,
  PlusCircle,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { convertirUsdABs, formatearBs, formatearUsd } from '@/services/currencyService';
import {
  parsearPlantillaInventarioExcel,
  type ResultadoParseoExcel,
} from '@/services/excelImportService';
import { syncService } from '@/services/syncService';
import type { Producto, RolUsuario } from '@/types';

interface InventoryReadOnlyViewProps {
  rol?: RolUsuario;
  tasaBcv: number;
  ultimaSincronizacion: string | null;
}

export function InventoryReadOnlyView({
  rol = 'cajero',
  tasaBcv,
  ultimaSincronizacion,
}: InventoryReadOnlyViewProps) {
  const esAdmin = rol === 'admin';
  const [productos, setProductos] = useState<Producto[]>([]);
  const [query, setQuery] = useState('');

  // Gestión exclusiva admin (alta manual + importación Excel)
  const [editandoId, setEditandoId] = useState<string | null>(null);
  const [mostrarFormManual, setMostrarFormManual] = useState(false);
  const [formProd, setFormProd] = useState({
    codigo: '',
    oem_code: '',
    alt_code: '',
    brand: '',
    nombre: '',
    descripcion: '',
    precio_usd: '',
    margen_ganancia: '25',
    stock: '0',
    imagen_url: '',
  });
  const [guardando, setGuardando] = useState(false);
  const [subiendoImagen, setSubiendoImagen] = useState(false);
  const [previewExcel, setPreviewExcel] = useState<ResultadoParseoExcel | null>(null);
  const [importandoExcel, setImportandoExcel] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);

  const cargarInventario = useCallback(async () => {
    const lista = await syncService.obtenerCatalogoLocal();
    setProductos(lista);
  }, []);

  useEffect(() => {
    void cargarInventario();
  }, [cargarInventario, ultimaSincronizacion]);

  const filtrados = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return productos;
    return productos.filter(
      (p) =>
        p.codigo.toLowerCase().includes(q) ||
        (p.oem_code ?? '').toLowerCase().includes(q) ||
        (p.brand ?? '').toLowerCase().includes(q) ||
        p.nombre.toLowerCase().includes(q) ||
        p.descripcion.toLowerCase().includes(q)
    );
  }, [productos, query]);

  const limpiarFormularioProducto = () => {
    setEditandoId(null);
    setMostrarFormManual(false);
    setFormProd({
      codigo: '',
      oem_code: '',
      alt_code: '',
      brand: '',
      nombre: '',
      descripcion: '',
      precio_usd: '',
      margen_ganancia: '25',
      stock: '0',
      imagen_url: '',
    });
  };

  const seleccionarParaEditar = (p: Producto) => {
    if (!esAdmin) return;
    setEditandoId(p.id);
    setMostrarFormManual(true);
    setFormProd({
      codigo: p.codigo,
      oem_code: p.oem_code ?? '',
      alt_code: p.alt_code ?? '',
      brand: p.brand ?? '',
      nombre: p.nombre,
      descripcion: p.descripcion,
      precio_usd: String(p.precio_usd),
      margen_ganancia: String(p.margen_ganancia),
      stock: String(p.stock),
      imagen_url: p.imagen_url ?? '',
    });
  };

  const handleSubirImagen = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !esAdmin) return;
    setError(null);
    setSubiendoImagen(true);
    try {
      const publicUrl = await syncService.subirImagenProducto(
        file,
        formProd.codigo.trim() || 'articulo',
      );
      setFormProd((prev) => ({ ...prev, imagen_url: publicUrl }));
      setFeedback('Foto optimizada y cargada. Guarda el artículo para aplicarla.');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'No se pudo subir la foto del artículo.',
      );
    } finally {
      setSubiendoImagen(false);
    }
  };

  const handleGuardarProducto = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!esAdmin) return;
    setError(null);
    setFeedback(null);
    setGuardando(true);

    try {
      await syncService.guardarProducto({
        ...(editandoId ? { id: editandoId } : {}),
        codigo: formProd.codigo,
        oem_code: formProd.oem_code,
        alt_code: formProd.alt_code,
        brand: formProd.brand,
        nombre: formProd.nombre,
        descripcion: formProd.descripcion,
        precio_usd: Number(formProd.precio_usd),
        margen_ganancia: Number(formProd.margen_ganancia),
        stock: Number(formProd.stock),
        imagen_url: formProd.imagen_url.trim() || null,
      });

      await cargarInventario();
      setFeedback(
        editandoId
          ? 'Producto actualizado en Supabase e IndexedDB.'
          : 'Nuevo artículo creado en Supabase e IndexedDB.'
      );
      limpiarFormularioProducto();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error guardando producto.');
    } finally {
      setGuardando(false);
    }
  };

  const handleSeleccionarExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !esAdmin) return;
    setError(null);
    setFeedback(null);
    try {
      const resultado = await parsearPlantillaInventarioExcel(file);
      if (resultado.validos.length === 0 && resultado.errores.length === 0) {
        setError('La plantilla no contiene filas de artículos para importar.');
        setPreviewExcel(null);
        return;
      }
      setPreviewExcel(resultado);
    } catch (err) {
      setPreviewExcel(null);
      setError(err instanceof Error ? err.message : 'No se pudo leer el archivo Excel.');
    }
  };

  const handleConfirmarImportacionExcel = async () => {
    if (!esAdmin || !previewExcel || previewExcel.validos.length === 0) return;
    setError(null);
    setFeedback(null);
    setImportandoExcel(true);
    try {
      const guardados = await syncService.importarProductosLote(
        previewExcel.validos.map((v) => ({
          codigo: v.codigo,
          oem_code: v.oem_code,
          alt_code: '',
          brand: v.brand,
          nombre: v.nombre,
          descripcion: v.descripcion,
          costo_usd: v.costo_usd,
          precio_usd: v.precio_usd,
          margen_ganancia: v.margen_ganancia,
          stock: v.stock,
        }))
      );
      await cargarInventario();
      setFeedback(
        `Importación Excel completada: ${guardados.length} artículo(s) creados o actualizados en Supabase e IndexedDB.`
      );
      setPreviewExcel(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error importando artículos desde Excel.');
    } finally {
      setImportandoExcel(false);
    }
  };

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-light-outline-variant pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-accent/50 bg-light-primary-container text-light-on-primary-container">
            {esAdmin ? <Package className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
          </div>
          <div>
            <h2 className="font-headline text-2xl font-bold text-light-secondary">
              {esAdmin ? 'Inventario de Sonido & Periquitos' : 'Consulta de Inventario (Solo Lectura)'}
            </h2>
            <p className="text-xs text-light-on-surface-variant">
              {esAdmin
                ? 'Carga manual, edición e importación masiva desde plantilla Excel (.xlsx)'
                : 'Catálogo en caché local (IndexedDB) disponible sin conexión'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-light-on-surface-variant" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filtrar por código, modelo, marca o artículo..."
              className="w-full rounded-lg border border-light-outline-variant bg-light-surface py-2 pl-9 pr-3 text-xs text-light-on-surface shadow-xs focus:border-light-primary focus:outline-none"
            />
          </div>

          {esAdmin && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={(e) => void handleSeleccionarExcel(e)}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-light-primary px-3 py-2 text-xs font-semibold text-light-on-primary hover:bg-light-secondary"
              >
                <Upload className="h-3.5 w-3.5" />
                Importar Excel (.xlsx)
              </button>

              <button
                type="button"
                onClick={() => {
                  if (mostrarFormManual && !editandoId) {
                    setMostrarFormManual(false);
                  } else {
                    setEditandoId(null);
                    setFormProd({
                      codigo: '',
                      oem_code: '',
                      alt_code: '',
                      brand: '',
                      nombre: '',
                      descripcion: '',
                      precio_usd: '',
                      margen_ganancia: '25',
                      stock: '0',
                      imagen_url: '',
                    });
                    setMostrarFormManual(true);
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-light-outline-variant bg-light-surface px-3 py-2 text-xs font-semibold text-light-on-surface hover:border-light-primary"
              >
                <PlusCircle className="h-3.5 w-3.5 text-light-primary" />
                {mostrarFormManual && !editandoId ? 'Cerrar formulario' : 'Nuevo Artículo'}
              </button>
            </>
          )}
        </div>
      </div>

      {feedback && (
        <div className="rounded-xl border border-emerald-300 bg-success-container px-4 py-2.5 text-sm font-medium text-on-success-container">
          {feedback}
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-red-300 bg-light-error-container px-4 py-2.5 text-sm font-medium text-light-on-error-container">
          {error}
        </div>
      )}

      {esAdmin && previewExcel && (
        <div className="space-y-3 rounded-xl border border-accent bg-light-surface p-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-light-outline-variant pb-3">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="h-5 w-5 text-light-primary" />
              <div>
                <h3 className="font-headline text-base font-bold text-light-secondary">
                  Vista Previa de Importación ({previewExcel.hojaUsada})
                </h3>
                <p className="text-xs text-light-on-surface-variant">
                  {previewExcel.validos.length} válido(s) · {previewExcel.errores.length} con error ·
                  Se crean nuevos o se actualizan por SKU
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPreviewExcel(null)}
                className="inline-flex items-center gap-1 rounded-lg border border-light-outline-variant px-3 py-1.5 text-xs font-semibold text-light-on-surface-variant hover:bg-light-surface-container"
              >
                <X className="h-3.5 w-3.5" />
                Cancelar
              </button>
              <button
                type="button"
                disabled={importandoExcel || previewExcel.validos.length === 0}
                onClick={() => void handleConfirmarImportacionExcel()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-success px-3.5 py-1.5 text-xs font-semibold text-on-success hover:opacity-90 disabled:opacity-45"
              >
                <Upload className="h-3.5 w-3.5" />
                {importandoExcel
                  ? 'Importando...'
                  : `Confirmar Importación (${previewExcel.validos.length})`}
              </button>
            </div>
          </div>

          {previewExcel.errores.length > 0 && (
            <div className="rounded-lg border border-amber-300 bg-warning-container p-3 text-xs text-on-warning-container">
              <p className="font-bold">Filas omitidas por validación:</p>
              <ul className="mt-1 list-disc pl-5">
                {previewExcel.errores.slice(0, 6).map((err, i) => (
                  <li key={i}>
                    Fila {err.filaExcel} ({err.codigo}): {err.motivo}
                  </li>
                ))}
                {previewExcel.errores.length > 6 && (
                  <li>...y {previewExcel.errores.length - 6} más.</li>
                )}
              </ul>
            </div>
          )}

          {previewExcel.validos.length > 0 && (
            <div className="max-h-60 overflow-auto rounded-lg border border-light-outline-variant">
              <table className="w-full text-left text-xs">
                <thead className="bg-light-surface-container text-[11px] uppercase text-light-on-surface-variant">
                  <tr>
                    <th className="px-3 py-2">SKU</th>
                    <th className="px-3 py-2">Descripción</th>
                    <th className="px-3 py-2">N° Parte / Marca</th>
                    <th className="px-3 py-2 text-right">Cant.</th>
                    <th className="px-3 py-2 text-right">Costo</th>
                    <th className="px-3 py-2 text-right">Precio</th>
                    <th className="px-3 py-2">Almacén</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-outline-variant">
                  {previewExcel.validos.map((item) => (
                    <tr key={item.codigo}>
                      <td className="px-3 py-1.5 font-mono font-semibold text-light-primary">
                        {item.codigo}
                      </td>
                      <td className="px-3 py-1.5 font-medium">{item.nombre}</td>
                      <td className="px-3 py-1.5 text-light-on-surface-variant">
                        {[item.oem_code, item.brand].filter(Boolean).join(' · ') || '—'}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono">{item.stock}</td>
                      <td className="px-3 py-1.5 text-right font-mono">
                        {formatearUsd(item.costo_usd)}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono font-bold text-light-secondary">
                        {formatearUsd(item.precio_usd)}
                      </td>
                      <td className="px-3 py-1.5 text-light-on-surface-variant">
                        {item.almacen || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {esAdmin && mostrarFormManual && (
        <form
          onSubmit={handleGuardarProducto}
          className="space-y-3 rounded-xl border border-light-outline-variant bg-light-surface p-4 shadow-xs"
        >
          <div className="flex items-center justify-between">
            <h3 className="flex items-center gap-1.5 font-headline text-base font-bold text-light-secondary">
              <PlusCircle className="h-4 w-4 text-light-primary" />
              {editandoId ? 'Editar Artículo' : 'Agregar Artículo Manualmente'}
            </h3>
            <button
              type="button"
              onClick={limpiarFormularioProducto}
              className="text-xs font-semibold text-light-primary underline"
            >
              Cancelar
            </button>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-4">
            <input
              type="text"
              required
              placeholder="Código SKU (Ej: SND-005)"
              value={formProd.codigo}
              onChange={(e) => setFormProd({ ...formProd, codigo: e.target.value })}
              className="rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 text-xs"
            />
            <input
              type="text"
              placeholder="Modelo / Ref."
              value={formProd.oem_code}
              onChange={(e) => setFormProd({ ...formProd, oem_code: e.target.value })}
              className="rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 text-xs"
            />
            <input
              type="text"
              placeholder="Alterno"
              value={formProd.alt_code}
              onChange={(e) => setFormProd({ ...formProd, alt_code: e.target.value })}
              className="rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 text-xs"
            />
            <input
              type="text"
              placeholder="Marca"
              value={formProd.brand}
              onChange={(e) => setFormProd({ ...formProd, brand: e.target.value })}
              className="rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 text-xs"
            />
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <input
              type="text"
              required
              placeholder="Nombre del artículo (Ej: Bajo 12&quot;, Bombillo LED, Estéreo...)"
              value={formProd.nombre}
              onChange={(e) => setFormProd({ ...formProd, nombre: e.target.value })}
              className="rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 text-xs"
            />
            <input
              type="text"
              placeholder="Descripción / Almacén"
              value={formProd.descripcion}
              onChange={(e) => setFormProd({ ...formProd, descripcion: e.target.value })}
              className="rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 text-xs"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 sm:items-end">
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-light-on-surface-variant">
                Precio USD
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={formProd.precio_usd}
                onChange={(e) => setFormProd({ ...formProd, precio_usd: e.target.value })}
                className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-2.5 py-2 font-mono text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-light-on-surface-variant">
                Margen %
              </label>
              <input
                type="number"
                step="0.1"
                min="0"
                required
                value={formProd.margen_ganancia}
                onChange={(e) => setFormProd({ ...formProd, margen_ganancia: e.target.value })}
                className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-2.5 py-2 font-mono text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-light-on-surface-variant">
                Stock
              </label>
              <input
                type="number"
                min="0"
                required
                value={formProd.stock}
                onChange={(e) => setFormProd({ ...formProd, stock: e.target.value })}
                className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-2.5 py-2 font-mono text-xs"
              />
            </div>
            <button
              type="submit"
              disabled={guardando || subiendoImagen}
              className="rounded-lg bg-light-primary py-2 text-xs font-bold text-light-on-primary hover:bg-light-secondary disabled:opacity-50"
            >
              {guardando
                ? 'Guardando...'
                : editandoId
                  ? 'Actualizar Artículo'
                  : 'Guardar Artículo'}
            </button>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg border border-light-outline-variant bg-light-surface-container/60 p-3">
            {formProd.imagen_url ? (
              <div className="flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-light-outline-variant bg-white p-1">
                <img
                  src={formProd.imagen_url}
                  alt={formProd.nombre || 'Vista previa'}
                  className="h-full w-full object-contain"
                />
              </div>
            ) : (
              <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-xl border border-dashed border-light-outline-variant bg-white text-light-on-surface-variant/60">
                <Package className="h-8 w-8" />
              </div>
            )}
            <div className="flex-1 min-w-[200px]">
              <p className="text-xs font-semibold text-light-on-surface">
                Foto del artículo (visible en POS y Pedidos Móviles)
              </p>
              <p className="text-[11px] text-light-on-surface-variant">
                Formatos JPG, PNG o WebP. Se optimiza automáticamente al subir.
              </p>
            </div>
            <input
              ref={imageInputRef}
              type="file"
              accept="image/*"
              onChange={handleSubirImagen}
              className="hidden"
            />
            <button
              type="button"
              disabled={subiendoImagen}
              onClick={() => imageInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-light-outline-variant bg-light-surface px-3 py-1.5 text-xs font-semibold text-light-primary hover:bg-light-primary-container disabled:opacity-50"
            >
              <ImagePlus className="h-3.5 w-3.5" />
              {subiendoImagen
                ? 'Subiendo foto...'
                : formProd.imagen_url
                  ? 'Cambiar foto'
                  : 'Subir foto'}
            </button>
            {formProd.imagen_url && (
              <button
                type="button"
                onClick={() => setFormProd((prev) => ({ ...prev, imagen_url: '' }))}
                className="inline-flex items-center gap-1 rounded-lg border border-error/30 bg-error-container/50 px-2.5 py-1.5 text-xs font-semibold text-error hover:bg-error-container"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Quitar
              </button>
            )}
          </div>
        </form>
      )}

      <div className="overflow-x-auto rounded-xl border border-light-outline-variant bg-light-surface shadow-xs">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-light-outline-variant bg-light-surface-container text-xs uppercase text-light-on-surface-variant">
            <tr>
              <th className="px-3 py-3 w-20">Foto</th>
              <th className="px-4 py-3">Código</th>
              <th className="px-4 py-3">Artículo</th>
              <th className="px-4 py-3 text-right">Precio USD</th>
              <th className="px-4 py-3 text-right">Precio VES</th>
              <th className="px-4 py-3 text-right">Stock</th>
              {esAdmin && <th className="px-4 py-3 text-center">Editar</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-light-outline-variant">
            {filtrados.map((p) => (
              <tr key={p.id} className="hover:bg-light-surface-container/60">
                <td className="px-3 py-2.5">
                  {p.imagen_url ? (
                    <div className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-xl border border-light-outline-variant bg-white p-1">
                      <img
                        src={p.imagen_url}
                        alt={p.nombre}
                        className="h-full w-full object-contain"
                      />
                    </div>
                  ) : (
                    <div className="flex h-16 w-16 items-center justify-center rounded-xl border border-light-outline-variant bg-light-surface-container text-light-on-surface-variant/50">
                      <Package className="h-6 w-6" />
                    </div>
                  )}
                </td>
                <td className="px-4 py-3 font-mono text-xs font-semibold text-light-primary">
                  {p.codigo}
                </td>
                <td className="px-4 py-3">
                  <p className="font-semibold text-light-on-surface">{p.nombre}</p>
                  <p className="text-xs text-light-on-surface-variant">
                    {[p.oem_code ? `OEM: ${p.oem_code}` : '', p.brand ?? '', p.descripcion]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </td>
                <td className="px-4 py-3 text-right font-mono font-semibold text-light-secondary">
                  {formatearUsd(p.precio_usd)}
                </td>
                <td className="px-4 py-3 text-right font-mono text-light-on-surface-variant">
                  {formatearBs(convertirUsdABs(p.precio_usd, tasaBcv))}
                </td>
                <td className="px-4 py-3 text-right">
                  <span
                    className={`rounded-full px-2.5 py-0.5 font-mono text-xs font-semibold ${
                      p.stock <= 3
                        ? 'bg-warning-container text-on-warning-container'
                        : 'bg-success-container text-on-success-container'
                    }`}
                  >
                    {p.stock}
                  </span>
                </td>
                {esAdmin && (
                  <td className="px-4 py-3 text-center">
                    <button
                      type="button"
                      onClick={() => seleccionarParaEditar(p)}
                      className="rounded-lg p-1.5 text-light-on-surface-variant hover:bg-light-primary-container hover:text-light-on-primary-container"
                      aria-label={`Editar ${p.nombre}`}
                    >
                      <Edit3 className="h-4 w-4" />
                    </button>
                  </td>
                )}
              </tr>
            ))}

            {filtrados.length === 0 && (
              <tr>
                <td
                  colSpan={esAdmin ? 7 : 6}
                  className="px-4 py-8 text-center text-light-on-surface-variant"
                >
                  Sin productos coincidentes en inventario.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
