import { AlertTriangle, FileText, Minus, Plus, ShoppingCart, Trash2 } from 'lucide-react';
import { CustomerSearchSelect } from '@/components/common/CustomerSearchSelect';
import { formatearBs, formatearUsd } from '@/services/currencyService';
import type { Customer, ItemCarrito } from '@/types';

export type ModoFacturacionPos = 'contado' | 'credito';

interface CartPanelProps {
  items: ItemCarrito[];
  clientes: Customer[];
  totalUsd: number;
  totalBs: number;
  turnoAbierto: boolean;
  modoFacturacion: ModoFacturacionPos;
  onModoFacturacionChange: (modo: ModoFacturacionPos) => void;
  cotizacionActivaNum?: string | null;
  clienteNombre: string;
  clienteDocumento: string;
  onClienteNombreChange: (valor: string) => void;
  onClienteDocumentoChange: (valor: string) => void;
  onUpdateQty: (productoId: string, cantidad: number) => void;
  onRemove: (productoId: string) => void;
  onSaveQuote: () => void;
  onCheckout: () => void;
}

export function CartPanel({
  items,
  clientes,
  totalUsd,
  totalBs,
  turnoAbierto,
  modoFacturacion,
  onModoFacturacionChange,
  cotizacionActivaNum,
  clienteNombre,
  clienteDocumento,
  onClienteNombreChange,
  onClienteDocumentoChange,
  onUpdateQty,
  onRemove,
  onSaveQuote,
  onCheckout,
}: CartPanelProps) {
  const esCredito = modoFacturacion === 'credito';

  return (
    <aside className="flex flex-col justify-between rounded-xl border border-light-outline-variant bg-light-surface p-4 shadow-xs">
      <div>
        <div className="mb-3 flex items-center justify-between border-b border-light-outline-variant pb-3">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-light-primary-container text-light-on-primary-container">
              <ShoppingCart className="h-4 w-4" />
            </div>
            <div>
              <h2 className="font-headline text-base font-bold text-light-secondary">
                Orden / Carrito
              </h2>
              {cotizacionActivaNum && (
                <p className="text-[11px] font-semibold text-on-warm-container">
                  Convirtiendo {cotizacionActivaNum}
                </p>
              )}
            </div>
          </div>
          <span className="rounded-full border border-light-outline-variant bg-light-surface-container px-2.5 py-0.5 font-mono text-xs font-semibold text-light-on-surface-variant">
            {items.reduce((acc, i) => acc + i.cantidad, 0)} und.
          </span>
        </div>

        {/* Selector Contado vs Crédito */}
        <div className="mb-3 grid grid-cols-2 gap-1 rounded-lg border border-light-outline-variant bg-light-surface-container p-1 text-xs">
          <button
            type="button"
            onClick={() => onModoFacturacionChange('contado')}
            className={`rounded-md py-1.5 font-semibold transition-colors ${
              !esCredito
                ? 'bg-light-secondary text-light-on-secondary'
                : 'text-light-on-surface-variant hover:text-light-on-surface'
            }`}
          >
            Pago al Contado
          </button>
          <button
            type="button"
            onClick={() => onModoFacturacionChange('credito')}
            className={`rounded-md py-1.5 font-semibold transition-colors ${
              esCredito
                ? 'border border-warm-accent bg-warm-container text-on-warm-container'
                : 'text-light-on-surface-variant hover:text-light-on-surface'
            }`}
          >
            Factura a Crédito (CxC)
          </button>
        </div>

        {!esCredito && (
          <div className="mb-3">
            <CustomerSearchSelect
              clientes={clientes}
              compact
              textValue={clienteNombre}
              selectedPreview={
                clienteDocumento
                  ? {
                      name: clienteNombre || 'Consumidor Final',
                      document: clienteDocumento,
                    }
                  : null
              }
              placeholder="Buscar cliente (Razón Social o RIF/Cédula)..."
              onTextChange={(texto) => {
                onClienteNombreChange(texto);
                if (clienteDocumento) {
                  onClienteDocumentoChange('');
                }
              }}
              onSelect={(c) => {
                if (c) {
                  onClienteNombreChange(c.name);
                  onClienteDocumentoChange(c.document);
                } else {
                  onClienteNombreChange('');
                  onClienteDocumentoChange('');
                }
              }}
            />
          </div>
        )}

        <div className="flex max-h-64 flex-col gap-2 overflow-y-auto pr-0.5">
          {items.map((item) => {
            const enLimiteStock = item.cantidad >= item.producto.stock;

            return (
              <div
                key={item.producto.id}
                className="rounded-lg border border-light-outline-variant bg-light-surface-container p-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-light-on-surface">
                      {item.producto.nombre}
                    </p>
                    <p className="font-mono text-[11px] text-light-on-surface-variant">
                      {formatearUsd(item.precio_unitario_usd)} c/u · Stock máx: {item.producto.stock}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onRemove(item.producto.id)}
                    className="rounded-md p-1 text-light-on-surface-variant hover:bg-light-error-container hover:text-light-on-error-container"
                    aria-label="Eliminar producto"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>

                <div className="mt-2 flex items-center justify-between">
                  <div className="inline-flex items-center rounded-lg border border-light-outline-variant bg-light-surface">
                    <button
                      type="button"
                      onClick={() => onUpdateQty(item.producto.id, item.cantidad - 1)}
                      className="px-2 py-1 text-light-on-surface-variant hover:text-light-on-surface"
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </button>
                    <input
                      type="number"
                      min={1}
                      max={item.producto.stock}
                      value={item.cantidad}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (Number.isFinite(val)) {
                          onUpdateQty(item.producto.id, Math.max(1, val));
                        }
                      }}
                      className="w-12 bg-transparent text-center font-mono text-xs font-semibold text-light-on-surface focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={enLimiteStock}
                      onClick={() => onUpdateQty(item.producto.id, item.cantidad + 1)}
                      className="px-2 py-1 text-light-on-surface-variant hover:text-light-on-surface disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <span className="font-mono text-sm font-bold text-light-secondary tabular-nums">
                    {formatearUsd(item.subtotal_usd)}
                  </span>
                </div>

                {enLimiteStock && (
                  <p className="mt-1.5 flex items-center gap-1 text-[11px] font-medium text-on-warm-container">
                    <AlertTriangle className="h-3 w-3" />
                    Stock máximo alcanzado ({item.producto.stock})
                  </p>
                )}
              </div>
            );
          })}

          {items.length === 0 && (
            <p className="py-10 text-center text-sm text-light-on-surface-variant">
              Selecciona artículos de sonido o decoración para vender o cotizar.
            </p>
          )}
        </div>
      </div>

      <div className="mt-4 border-t border-light-outline-variant pt-4">
        <div className="space-y-1 rounded-lg border border-light-outline-variant bg-light-surface-container p-3">
          <div className="flex items-baseline justify-between">
            <span className="text-[11px] font-semibold uppercase text-light-on-surface-variant">
              Subtotal Lista USD
            </span>
            <span className="font-mono text-base font-bold text-light-secondary tabular-nums">
              {formatearUsd(totalUsd)}
            </span>
          </div>
          <div className="flex items-baseline justify-between text-xs">
            <span className="text-light-on-surface-variant">Ref. BCV (VES)</span>
            <span className="font-mono font-semibold text-light-primary tabular-nums">
              {formatearBs(totalBs)}
            </span>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={items.length === 0}
            onClick={onSaveQuote}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-light-outline-variant bg-light-surface py-2.5 text-xs font-semibold text-light-on-surface hover:border-light-primary hover:bg-light-surface-container disabled:opacity-40"
          >
            <FileText className="h-3.5 w-3.5 text-light-primary" />
            Cotizar (Sin Stock)
          </button>

          <button
            type="button"
            disabled={items.length === 0 || (!esCredito && !turnoAbierto)}
            onClick={onCheckout}
            title={!esCredito && !turnoAbierto ? 'Abre un turno de caja primero' : ''}
            className={`rounded-lg py-2.5 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-40 ${
              esCredito
                ? 'border border-warm-accent bg-warm-container text-on-warm-container hover:bg-warm-accent/30'
                : 'bg-light-primary text-light-on-primary hover:bg-light-secondary'
            }`}
          >
            {esCredito
              ? 'Emitir Factura a Crédito'
              : turnoAbierto
                ? 'Ir a Cobrar'
                : 'Abre Caja p/ Cobrar'}
          </button>
        </div>
      </div>
    </aside>
  );
}
