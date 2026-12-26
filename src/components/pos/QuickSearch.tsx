import { useMemo, useState } from 'react';
import { Package, Plus, Search } from 'lucide-react';
import {
  convertirUsdABs,
  formatearBs,
  formatearUsd,
} from '@/services/currencyService';
import type { ItemCarrito, Producto } from '@/types';

interface QuickSearchProps {
  productos: Producto[];
  tasaBcv: number;
  itemsEnCarrito: ItemCarrito[];
  onSelectProducto: (producto: Producto) => void;
}

export function QuickSearch({
  productos,
  tasaBcv,
  itemsEnCarrito,
  onSelectProducto,
}: QuickSearchProps) {
  const [query, setQuery] = useState('');

  const cantidadEnCarritoPorId = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of itemsEnCarrito) {
      map.set(item.producto.id, item.cantidad);
    }
    return map;
  }, [itemsEnCarrito]);

  const filtrados = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return productos;
    return productos.filter(
      (p) =>
        p.codigo.toLowerCase().includes(q) ||
        (p.oem_code ?? '').toLowerCase().includes(q) ||
        (p.alt_code ?? '').toLowerCase().includes(q) ||
        (p.brand ?? '').toLowerCase().includes(q) ||
        p.nombre.toLowerCase().includes(q) ||
        p.descripcion.toLowerCase().includes(q)
    );
  }, [productos, query]);

  return (
    <section className="flex flex-col gap-4">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-light-on-surface-variant" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Buscar por SKU, modelo, código, marca (Pioneer, DS18, LED...) o artículo..."
          className="w-full rounded-xl border border-light-outline-variant bg-light-surface py-3 pl-10 pr-4 text-sm text-light-on-surface placeholder:text-light-outline shadow-xs focus:border-light-primary focus:outline-none focus:ring-2 focus:ring-accent/30"
        />
      </div>

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
        {filtrados.map((producto) => {
          const enCarrito = cantidadEnCarritoPorId.get(producto.id) ?? 0;
          const stockDisponibleRestante = Math.max(0, producto.stock - enCarrito);
          const agotado = stockDisponibleRestante <= 0;

          return (
            <button
              key={producto.id}
              type="button"
              disabled={agotado}
              onClick={() => onSelectProducto(producto)}
              className="group flex flex-col overflow-hidden rounded-2xl border border-light-outline-variant bg-light-surface text-left shadow-xs transition hover:border-light-primary hover:shadow-sm disabled:cursor-not-allowed disabled:opacity-45"
            >
              {/* Imagen grande centrada arriba */}
              <div className="flex h-40 w-full items-center justify-center overflow-hidden border-b border-light-outline-variant bg-white p-2.5">
                {producto.imagen_url ? (
                  <img
                    src={producto.imagen_url}
                    alt={producto.nombre}
                    className="max-h-full max-w-full object-contain transition-transform duration-200 group-hover:scale-105"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center rounded-xl bg-light-surface-container text-light-on-surface-variant/40">
                    <Package className="h-12 w-12" />
                  </div>
                )}
              </div>

              {/* Información del producto debajo */}
              <div className="flex flex-1 flex-col justify-between p-3.5">
                <div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded bg-light-primary-container px-1.5 py-0.5 font-mono text-[10px] font-semibold text-light-on-primary-container">
                      {producto.codigo}
                    </span>
                    {producto.brand && (
                      <span className="rounded border border-light-outline-variant bg-light-surface-container px-1.5 py-0.5 text-[10px] font-semibold text-light-on-surface-variant">
                        {producto.brand}
                      </span>
                    )}
                    {producto.oem_code && (
                      <span className="font-mono text-[10px] text-light-on-surface-variant">
                        OEM: {producto.oem_code}
                      </span>
                    )}
                  </div>
                  <p className="mt-1.5 line-clamp-2 text-sm font-bold leading-snug text-light-on-surface">
                    {producto.nombre}
                  </p>
                  <p
                    className={`mt-1 text-[11px] font-semibold ${
                      stockDisponibleRestante <= 3
                        ? 'text-on-warm-container'
                        : 'text-light-on-surface-variant'
                    }`}
                  >
                    Stock: {producto.stock}
                    {enCarrito > 0 ? ` (${stockDisponibleRestante} disp.)` : ''}
                  </p>
                </div>

                <div className="mt-3 flex items-center justify-between gap-2 border-t border-light-outline-variant pt-2.5">
                  <div>
                    <span className="block font-mono text-base font-bold text-light-secondary tabular-nums leading-tight">
                      {formatearUsd(producto.precio_usd)}
                    </span>
                    <span className="block font-mono text-[11px] font-medium text-light-on-surface-variant tabular-nums">
                      {formatearBs(convertirUsdABs(producto.precio_usd, tasaBcv))}
                    </span>
                  </div>

                  <span className="inline-flex items-center gap-1 rounded-full bg-light-primary px-3 py-1.5 text-xs font-bold text-light-on-primary transition group-hover:bg-light-secondary">
                    <Plus className="h-3.5 w-3.5" />
                    Agregar
                  </span>
                </div>
              </div>
            </button>
          );
        })}

        {filtrados.length === 0 && (
          <div className="col-span-full flex flex-col items-center justify-center rounded-xl border border-dashed border-light-outline-variant bg-light-surface py-12 text-center">
            <Package className="mb-2 h-8 w-8 text-light-outline" />
            <p className="text-sm text-light-on-surface-variant">
              No se encontraron artículos de sonido o decoración en el catálogo local.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
