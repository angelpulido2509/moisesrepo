import { useEffect, useMemo, useState } from 'react';
import { Lock, RotateCcw, Wallet, X } from 'lucide-react';
import {
  formatearUsd,
  redondear,
  resolverMonedaOperacion,
} from '@/services/currencyService';
import { cxcSyncService } from '@/services/cxcSyncService';
import {
  METODOS_PAGO_CATALOGO,
  type CustomerStatementRow,
  type InvoiceItem,
  type MetodoPago,
  type Producto,
} from '@/types';

export type AllocationModalMode = 'payment' | 'credit_note';

interface AllocationModalProps {
  open: boolean;
  mode: AllocationModalMode;
  initialInvoiceId: string | null;
  facturasOperables: CustomerStatementRow[];
  productos: Producto[];
  tasaBcvActual: number;
  onClose: () => void;
  onCompleted: (mensaje: string) => Promise<void>;
}

export function AllocationModal({
  open,
  mode,
  initialInvoiceId,
  facturasOperables,
  productos,
  tasaBcvActual,
  onClose,
  onCompleted,
}: AllocationModalProps) {
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string>('');
  const [metodoPago, setMetodoPago] = useState<MetodoPago>('pago_movil');
  const [tasaMovimiento, setTasaMovimiento] = useState<string>(String(tasaBcvActual));
  const [montoRecibido, setMontoRecibido] = useState<string>('');
  const [referenceCode, setReferenceCode] = useState<string>('');

  // Campos para nota de crédito / devolución
  const [reason, setReason] = useState<string>('Devolución de mercancía');
  const [restockItems, setRestockItems] = useState<boolean>(true);
  const [invoiceItems, setInvoiceItems] = useState<InvoiceItem[]>([]);
  const [returnQtyByItemId, setReturnQtyByItemId] = useState<Record<string, number>>({});

  const [procesando, setProcesando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const productoMap = useMemo(
    () => new Map(productos.map((p) => [p.id, p])),
    [productos]
  );

  useEffect(() => {
    if (!open) return;
    setError(null);
    setTasaMovimiento(String(tasaBcvActual));
    setReferenceCode('');
    setReason('Devolución de mercancía');
    setRestockItems(true);
    setReturnQtyByItemId({});

    const fallbackId = initialInvoiceId ?? facturasOperables[0]?.invoice_id ?? '';
    setSelectedInvoiceId(fallbackId);
  }, [open, initialInvoiceId, facturasOperables, tasaBcvActual]);

  const facturaSeleccionada = useMemo(
    () => facturasOperables.find((f) => f.invoice_id === selectedInvoiceId) ?? null,
    [facturasOperables, selectedInvoiceId]
  );

  useEffect(() => {
    if (!open || !selectedInvoiceId) {
      setInvoiceItems([]);
      return;
    }

    void cxcSyncService.obtenerItemsFacturaLocal(selectedInvoiceId).then((items) => {
      setInvoiceItems(items);
      setReturnQtyByItemId({});
    });
  }, [open, selectedInvoiceId]);

  // Calcular equivalente en moneda base de la factura (USD) para abono
  const monedaCobro = resolverMonedaOperacion(metodoPago);
  const tasaNum = Number(tasaMovimiento) > 0 ? Number(tasaMovimiento) : tasaBcvActual;
  const montoRecibidoNum = Number(montoRecibido) > 0 ? Number(montoRecibido) : 0;

  const montoBaseEqUsd = useMemo(() => {
    if (monedaCobro === 'USD') return redondear(montoRecibidoNum, 2);
    return tasaNum > 0 ? redondear(montoRecibidoNum / tasaNum, 2) : 0;
  }, [monedaCobro, montoRecibidoNum, tasaNum]);

  // Calcular monto total de devolución según ítems marcados
  const totalNotaCredito = useMemo(() => {
    const sum = invoiceItems.reduce((acc, item) => {
      const qty = returnQtyByItemId[item.id] ?? 0;
      return acc + qty * item.unit_price;
    }, 0);
    return redondear(sum, 2);
  }, [invoiceItems, returnQtyByItemId]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!facturaSeleccionada) {
      setError('Debes seleccionar explícitamente una factura.');
      return;
    }

    setProcesando(true);
    try {
      if (mode === 'payment') {
        if (montoBaseEqUsd <= 0) {
          throw new Error('Ingresa un monto recibido mayor a 0.');
        }
        if (montoBaseEqUsd > facturaSeleccionada.balance_due) {
          throw new Error(
            `El equivalente (${formatearUsd(montoBaseEqUsd)}) supera el saldo pendiente (${formatearUsd(facturaSeleccionada.balance_due)}).`
          );
        }

        await cxcSyncService.registrarAbono({
          invoice_id: facturaSeleccionada.invoice_id,
          payment_method: metodoPago,
          currency_code: monedaCobro,
          amount_received: montoRecibidoNum,
          fx_rate_applied: tasaNum,
          amount_base_eq: montoBaseEqUsd,
          reference_code: referenceCode,
        });

        await onCompleted(
          `Abono de ${formatearUsd(montoBaseEqUsd)} aplicado a ${facturaSeleccionada.invoice_number}.`
        );
      } else {
        const itemsDevueltos = invoiceItems
          .filter((it) => (returnQtyByItemId[it.id] ?? 0) > 0)
          .map((it) => ({
            invoice_item_id: it.id,
            product_id: it.product_id,
            qty: returnQtyByItemId[it.id],
            unit_price: it.unit_price,
          }));

        if (itemsDevueltos.length === 0) {
          throw new Error('Selecciona al menos un artículo a devolver en la factura.');
        }
        if (totalNotaCredito > facturaSeleccionada.balance_due) {
          throw new Error(
            `La nota (${formatearUsd(totalNotaCredito)}) supera el saldo pendiente (${formatearUsd(facturaSeleccionada.balance_due)}).`
          );
        }

        await cxcSyncService.registrarNotaCredito({
          invoice_id: facturaSeleccionada.invoice_id,
          reason,
          restock_items: restockItems,
          fx_rate_applied: tasaNum,
          items: itemsDevueltos,
        });

        await onCompleted(
          `Nota de crédito por ${formatearUsd(totalNotaCredito)} aplicada a ${facturaSeleccionada.invoice_number}${restockItems ? ' (stock repuesto)' : ''}.`
        );
      }

      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error registrando operación CxC.');
    } finally {
      setProcesando(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-sidebar-bg/60 p-4 backdrop-blur-[2px]">
      <form
        onSubmit={handleSubmit}
        className="my-auto w-full max-w-xl rounded-2xl border border-light-outline-variant bg-light-surface p-6 text-light-on-surface shadow-2xl"
      >
        <div className="mb-4 flex items-center justify-between border-b border-light-outline-variant pb-3">
          <div className="flex items-center gap-2.5">
            <div
              className={`flex h-9 w-9 items-center justify-center rounded-lg ${
                mode === 'payment'
                  ? 'bg-success-container text-on-success-container'
                  : 'bg-light-primary-container text-light-on-primary-container'
              }`}
            >
              {mode === 'payment' ? (
                <Wallet className="h-5 w-5" />
              ) : (
                <RotateCcw className="h-5 w-5" />
              )}
            </div>
            <div>
              <h3 className="font-headline text-lg font-bold text-light-secondary">
                {mode === 'payment'
                  ? 'Registrar Abono / Cobro a Factura'
                  : 'Emitir Devolución / Nota de Crédito'}
              </h3>
              <p className="text-xs text-light-on-surface-variant">
                Asignación explícita obligatoria (sin FIFO ciego)
              </p>
            </div>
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
          {/* Selector explícito de factura */}
          <div>
            <label className="mb-1 block text-xs font-semibold text-light-on-surface-variant">
              Factura destino (obligatorio)
            </label>
            <select
              required
              value={selectedInvoiceId}
              onChange={(e) => setSelectedInvoiceId(e.target.value)}
              className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2.5 text-sm text-light-on-surface"
            >
              <option value="" disabled>
                Selecciona una factura con saldo pendiente...
              </option>
              {facturasOperables.map((f) => (
                <option key={f.invoice_id} value={f.invoice_id}>
                  {f.invoice_number} · {f.customer_name} · Saldo: {formatearUsd(f.balance_due)}
                </option>
              ))}
            </select>
          </div>

          {facturaSeleccionada && (
            <div className="grid grid-cols-3 gap-2 rounded-xl border border-light-outline-variant bg-light-surface-container p-3 text-xs">
              <div>
                <span className="text-light-on-surface-variant">Total Orig.</span>
                <p className="font-mono font-bold text-light-secondary">
                  {formatearUsd(facturaSeleccionada.total_original)}
                </p>
              </div>
              <div>
                <span className="text-light-on-surface-variant">FX Factura</span>
                <p className="font-mono font-semibold text-light-on-surface">
                  Bs. {Number(facturaSeleccionada.fx_rate_applied).toFixed(2)}
                </p>
              </div>
              <div className="text-right">
                <span className="text-light-on-surface-variant">Saldo Máximo</span>
                <p className="font-mono font-extrabold text-on-warm-container">
                  {formatearUsd(facturaSeleccionada.balance_due)}
                </p>
              </div>
            </div>
          )}

          {mode === 'payment' ? (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 flex items-center justify-between text-xs font-semibold text-light-on-surface-variant">
                    <span>Método de Pago</span>
                    <span className="inline-flex items-center gap-1 font-mono text-[11px] text-light-primary">
                      <Lock className="h-3 w-3" /> {monedaCobro}
                    </span>
                  </label>
                  <select
                    value={metodoPago}
                    onChange={(e) => setMetodoPago(e.target.value as MetodoPago)}
                    className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 text-sm"
                  >
                    {METODOS_PAGO_CATALOGO.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.etiqueta} ({m.moneda})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-light-on-surface-variant">
                    Tasa FX del movimiento (congelada)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={tasaMovimiento}
                    onChange={(e) => setTasaMovimiento(e.target.value)}
                    className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 font-mono text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-light-on-surface-variant">
                    Monto Recibido ({monedaCobro})
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={montoRecibido}
                    onChange={(e) => setMontoRecibido(e.target.value)}
                    placeholder={
                      facturaSeleccionada
                        ? monedaCobro === 'USD'
                          ? facturaSeleccionada.balance_due.toFixed(2)
                          : (facturaSeleccionada.balance_due * tasaNum).toFixed(2)
                        : '0.00'
                    }
                    className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 font-mono text-sm font-bold"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-light-on-surface-variant">
                    Referencia / Comprobante
                  </label>
                  <input
                    type="text"
                    value={referenceCode}
                    onChange={(e) => setReferenceCode(e.target.value)}
                    placeholder="Ej: PM-984312"
                    className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="rounded-xl border border-emerald-300 bg-success-container px-4 py-2.5 text-xs text-on-success-container">
                Equivalente aplicado a la factura:{' '}
                <strong className="font-mono text-sm">
                  {formatearUsd(montoBaseEqUsd)}
                </strong>
              </div>
            </>
          ) : (
            <>
              <div>
                <label className="mb-1 block text-xs font-semibold text-light-on-surface-variant">
                  Motivo de devolución / nota de crédito
                </label>
                <input
                  type="text"
                  required
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 text-sm"
                />
              </div>

              <label className="flex items-center gap-2 rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2.5 text-xs">
                <input
                  type="checkbox"
                  checked={restockItems}
                  onChange={(e) => setRestockItems(e.target.checked)}
                  className="h-4 w-4 accent-light-primary"
                />
                <span>
                  <strong>restock_items:</strong> Reingresar cantidades devueltas al inventario
                </span>
              </label>

              <div className="max-h-52 space-y-2 overflow-y-auto rounded-xl border border-light-outline-variant bg-light-surface-container p-3">
                <p className="text-[11px] font-semibold uppercase text-light-on-surface-variant">
                  Ítems facturados disponibles para devolución
                </p>
                {invoiceItems.map((item) => {
                  const prod = productoMap.get(item.product_id);
                  const qtyDev = returnQtyByItemId[item.id] ?? 0;
                  return (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-2 border-b border-light-outline-variant pb-2 text-xs last:border-none last:pb-0"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold text-light-on-surface">
                          {prod?.nombre ?? item.product_id}
                        </p>
                        <p className="font-mono text-[11px] text-light-on-surface-variant">
                          Facturado: {item.qty} · {formatearUsd(item.unit_price)} c/u
                        </p>
                      </div>
                      <input
                        type="number"
                        min={0}
                        max={item.qty}
                        step="1"
                        value={qtyDev}
                        onChange={(e) => {
                          const val = Math.min(
                            item.qty,
                            Math.max(0, Number(e.target.value) || 0)
                          );
                          setReturnQtyByItemId((prev) => ({ ...prev, [item.id]: val }));
                        }}
                        className="w-20 rounded-lg border border-light-outline-variant bg-light-surface px-2 py-1 text-center font-mono text-xs font-bold"
                      />
                    </div>
                  );
                })}

                {invoiceItems.length === 0 && (
                  <p className="py-3 text-center text-xs text-light-on-surface-variant">
                    Sin líneas en caché para esta factura. Sincroniza para cargar sus ítems.
                  </p>
                )}
              </div>

              <div className="rounded-xl border border-accent bg-light-primary-container px-4 py-2.5 text-xs text-light-on-primary-container">
                Total Nota de Crédito a descontar:{' '}
                <strong className="font-mono text-sm">
                  {formatearUsd(totalNotaCredito)}
                </strong>
              </div>
            </>
          )}

          {error && (
            <div className="rounded-lg border border-red-300 bg-light-error-container px-3 py-2 text-xs text-light-on-error-container">
              {error}
            </div>
          )}
        </div>

        <button
          type="submit"
          disabled={procesando || !facturaSeleccionada}
          className="mt-5 w-full rounded-lg bg-light-primary py-2.5 text-sm font-bold text-light-on-primary hover:bg-light-secondary disabled:opacity-45"
        >
          {procesando
            ? 'Guardando...'
            : mode === 'payment'
              ? 'Aplicar Abono a Factura'
              : 'Emitir Nota de Crédito'}
        </button>
      </form>
    </div>
  );
}
