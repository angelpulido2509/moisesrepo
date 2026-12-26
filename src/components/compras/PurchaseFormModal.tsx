import { useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { calcularCostoPromedioPonderado, cxpSyncService } from '@/services/cxpSyncService';
import { formatearUsd } from '@/services/currencyService';
import type { Producto, PurchaseType, Supplier } from '@/types';

interface PurchaseFormModalProps {
  open: boolean;
  proveedores: Supplier[];
  productos: Producto[];
  tasaBcv: number;
  onClose: () => void;
  onSaved: (msg: string) => Promise<void>;
}

interface LineaCompraDraft {
  key: string;
  product_id: string;
  qty: number;
  unit_cost_usd: number;
  new_sale_price_usd: string;
}

export function PurchaseFormModal({
  open,
  proveedores,
  productos,
  tasaBcv,
  onClose,
  onSaved,
}: PurchaseFormModalProps) {
  const [supplierId, setSupplierId] = useState(proveedores[0]?.id ?? '');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [purchaseType, setPurchaseType] = useState<PurchaseType>('stock_reception');
  const [createPayable, setCreatePayable] = useState(true);
  const [dueDate, setDueDate] = useState(
    new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10)
  );
  const [notes, setNotes] = useState('');
  const [lineas, setLineas] = useState<LineaCompraDraft[]>(() =>
    productos[0]
      ? [
          {
            key: crypto.randomUUID(),
            product_id: productos[0].id,
            qty: 1,
            unit_cost_usd: productos[0].costo_usd ?? productos[0].precio_usd * 0.7,
            new_sale_price_usd: '',
          },
        ]
      : []
  );
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const totalUsd = lineas.reduce(
    (acc, l) => acc + Math.max(0, l.qty) * Math.max(0, l.unit_cost_usd),
    0
  );

  const agregarLinea = () => {
    const prod = productos[0];
    if (!prod) return;
    setLineas((prev) => [
      ...prev,
      {
        key: crypto.randomUUID(),
        product_id: prod.id,
        qty: 1,
        unit_cost_usd: prod.costo_usd ?? 0,
        new_sale_price_usd: '',
      },
    ]);
  };

  const actualizarLinea = (key: string, patch: Partial<LineaCompraDraft>) => {
    setLineas((prev) =>
      prev.map((l) => (l.key === key ? { ...l, ...patch } : l))
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const activeSupplierId = supplierId || proveedores[0]?.id;
    if (!activeSupplierId) {
      setError('Selecciona o crea un proveedor primero.');
      return;
    }
    if (lineas.length === 0) {
      setError('Agrega al menos un artículo.');
      return;
    }

    setGuardando(true);
    try {
      const compra = await cxpSyncService.registrarCompraRecepcion({
        supplier_id: activeSupplierId,
        invoice_number: invoiceNumber,
        purchase_type: purchaseType,
        currency_code: 'USD',
        fx_rate_applied: tasaBcv,
        notes,
        create_payable: createPayable,
        due_date: createPayable ? dueDate : undefined,
        items: lineas.map((l) => ({
          product_id: l.product_id,
          qty: Number(l.qty),
          unit_cost_usd: Number(l.unit_cost_usd),
          new_sale_price_usd:
            l.new_sale_price_usd.trim() !== '' ? Number(l.new_sale_price_usd) : null,
        })),
      });

      await onSaved(
        compra.status === 'backorder_pending'
          ? `Contra-pedido ${compra.invoice_number} registrado (pendiente de recepción, sin sumar stock aún).`
          : `Compra ${compra.invoice_number} recibida: stock y costo promedio ponderado actualizados${createPayable ? ' + CxP pendiente creada' : ''}.`
      );
      setInvoiceNumber('');
      setNotes('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error guardando compra.');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-sidebar-bg/60 p-4 backdrop-blur-[2px]">
      <form
        onSubmit={handleSubmit}
        className="my-auto w-full max-w-3xl rounded-2xl border border-light-outline-variant bg-light-surface p-6 text-light-on-surface shadow-2xl"
      >
        <div className="mb-4 flex items-center justify-between border-b border-light-outline-variant pb-3">
          <div>
            <h3 className="font-headline text-xl font-bold text-light-secondary">
              Registrar Compra / Recepción
            </h3>
            <p className="text-xs text-light-on-surface-variant">
              Desacoplada del pago · Costo actualizado por <strong>promedio ponderado</strong>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-light-on-surface-variant hover:bg-light-surface-container"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-light-on-surface-variant">
                Proveedor
              </label>
              <select
                required
                value={supplierId || proveedores[0]?.id || ''}
                onChange={(e) => setSupplierId(e.target.value)}
                className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 text-sm"
              >
                {proveedores.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.document})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-light-on-surface-variant">
                N° Factura Compra
              </label>
              <input
                type="text"
                required
                value={invoiceNumber}
                onChange={(e) => setInvoiceNumber(e.target.value)}
                placeholder="FAC-PROV-001"
                className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-light-on-surface-variant">
                Tipo de Registro
              </label>
              <select
                value={purchaseType}
                onChange={(e) => setPurchaseType(e.target.value as PurchaseType)}
                className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 text-sm"
              >
                <option value="stock_reception">Recepción inmediata (+stock)</option>
                <option value="backorder">Contra-pedido (pendiente recibir)</option>
              </select>
            </div>
          </div>

          <div className="space-y-2 rounded-xl border border-light-outline-variant bg-light-surface-container p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase text-light-on-surface-variant">
                Artículos en la Factura
              </span>
              <button
                type="button"
                onClick={agregarLinea}
                className="inline-flex items-center gap-1 rounded-lg bg-light-primary-container px-2.5 py-1 text-xs font-semibold text-light-on-primary-container hover:opacity-85"
              >
                <Plus className="h-3.5 w-3.5" />
                Agregar Línea
              </button>
            </div>

            <div className="space-y-2">
              {lineas.map((linea) => {
                const prod = productos.find((p) => p.id === linea.product_id);
                const costoPrev = prod?.costo_usd ?? 0;
                const nuevoProm = prod
                  ? calcularCostoPromedioPonderado(
                      prod.stock,
                      costoPrev,
                      linea.qty,
                      linea.unit_cost_usd
                    )
                  : linea.unit_cost_usd;

                return (
                  <div
                    key={linea.key}
                    className="grid grid-cols-1 gap-2 rounded-lg border border-light-outline-variant bg-light-surface p-2.5 sm:grid-cols-12 sm:items-end"
                  >
                    <div className="sm:col-span-4">
                      <label className="mb-0.5 block text-[10px] font-semibold text-light-on-surface-variant">
                        Artículo
                      </label>
                      <select
                        value={linea.product_id}
                        onChange={(e) =>
                          actualizarLinea(linea.key, { product_id: e.target.value })
                        }
                        className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-2 py-1.5 text-xs"
                      >
                        {productos.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.codigo} · {p.nombre} (Stock {p.stock})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="sm:col-span-2">
                      <label className="mb-0.5 block text-[10px] font-semibold text-light-on-surface-variant">
                        Cant.
                      </label>
                      <input
                        type="number"
                        min="1"
                        step="1"
                        value={linea.qty}
                        onChange={(e) =>
                          actualizarLinea(linea.key, {
                            qty: Math.max(1, Number(e.target.value) || 1),
                          })
                        }
                        className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-2 py-1.5 font-mono text-xs"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="mb-0.5 block text-[10px] font-semibold text-light-on-surface-variant">
                        Costo Unit. USD
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={linea.unit_cost_usd}
                        onChange={(e) =>
                          actualizarLinea(linea.key, {
                            unit_cost_usd: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-2 py-1.5 font-mono text-xs"
                      />
                    </div>

                    <div className="sm:col-span-3">
                      <label className="mb-0.5 block text-[10px] font-semibold text-light-on-surface-variant">
                        Nuevo Precio Venta (opc.)
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        placeholder={prod ? `Actual: ${prod.precio_usd.toFixed(2)}` : ''}
                        value={linea.new_sale_price_usd}
                        onChange={(e) =>
                          actualizarLinea(linea.key, { new_sale_price_usd: e.target.value })
                        }
                        className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-2 py-1.5 font-mono text-xs"
                      />
                    </div>

                    <div className="flex justify-end sm:col-span-1">
                      <button
                        type="button"
                        onClick={() =>
                          setLineas((prev) => prev.filter((l) => l.key !== linea.key))
                        }
                        className="rounded-lg p-1.5 text-light-on-surface-variant hover:bg-light-error-container hover:text-light-on-error-container"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>

                    {purchaseType === 'stock_reception' && prod && (
                      <p className="text-[11px] text-light-primary sm:col-span-12">
                        Costo actual: {formatearUsd(costoPrev)} → Costo promedio proyectado:{' '}
                        <strong className="font-mono">{formatearUsd(nuevoProm)}</strong>
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-light-outline-variant bg-light-surface-container px-4 py-3 text-xs">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={createPayable}
                onChange={(e) => setCreatePayable(e.target.checked)}
                className="h-4 w-4 accent-light-primary"
              />
              <span>
                Crear cuenta por pagar (CxP) <strong>pendiente</strong> sin exigir pago ahora
              </span>
            </label>

            {createPayable && (
              <div className="flex items-center gap-2">
                <span className="text-light-on-surface-variant">Vence:</span>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="rounded-lg border border-light-outline-variant bg-light-surface px-2 py-1 text-xs"
                />
              </div>
            )}
          </div>

          <input
            type="text"
            placeholder="Notas de recepción (opcional)"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 text-xs"
          />

          <div className="flex items-center justify-between border-t border-light-outline-variant pt-3">
            <span className="text-sm text-light-on-surface-variant">
              Total Factura:{' '}
              <strong className="font-mono text-lg text-light-secondary">
                {formatearUsd(totalUsd)}
              </strong>
            </span>
            <span className="font-mono text-xs text-light-on-surface-variant">
              FX congelado: Bs. {tasaBcv.toFixed(2)}
            </span>
          </div>

          {error && (
            <div className="rounded-lg border border-red-300 bg-light-error-container px-3 py-2 text-xs text-light-on-error-container">
              {error}
            </div>
          )}
        </div>

        <button
          type="submit"
          disabled={guardando}
          className="mt-4 w-full rounded-lg bg-light-primary py-2.5 text-sm font-bold text-light-on-primary hover:bg-light-secondary disabled:opacity-50"
        >
          {guardando
            ? 'Guardando...'
            : purchaseType === 'backorder'
              ? 'Registrar Contra-Pedido'
              : 'Confirmar Recepción de Inventario'}
        </button>
      </form>
    </div>
  );
}
