import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, PackagePlus, Truck, UserPlus } from 'lucide-react';
import { PurchaseFormModal } from '@/components/compras/PurchaseFormModal';
import { cxpSyncService } from '@/services/cxpSyncService';
import { formatearUsd } from '@/services/currencyService';
import { syncService } from '@/services/syncService';
import type { Producto, Purchase, Supplier } from '@/types';

interface ComprasViewProps {
  tasaBcv: number;
  ultimaSincronizacion: string | null;
}

export function ComprasView({ tasaBcv, ultimaSincronizacion }: ComprasViewProps) {
  const [proveedores, setProveedores] = useState<Supplier[]>([]);
  const [compras, setCompras] = useState<Purchase[]>([]);
  const [productos, setProductos] = useState<Producto[]>([]);
  const [mostrarFormProv, setMostrarFormProv] = useState(false);
  const [modalCompraOpen, setModalCompraOpen] = useState(false);
  const [formProv, setFormProv] = useState({ document: '', name: '', phone: '' });
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    if (navigator.onLine) {
      await cxpSyncService.refrescarCacheCxpDesdeSupabase(true);
    }
    const [sups, purs, prods] = await Promise.all([
      cxpSyncService.obtenerProveedoresLocal(),
      cxpSyncService.obtenerComprasLocal(),
      syncService.obtenerCatalogoLocal(),
    ]);
    setProveedores(sups);
    setCompras(purs);
    setProductos(prods);
  }, []);

  useEffect(() => {
    void cargar();
  }, [cargar, ultimaSincronizacion]);

  const proveedorMap = useMemo(
    () => new Map(proveedores.map((p) => [p.id, p])),
    [proveedores]
  );

  const handleCrearProveedor = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      const sup = await cxpSyncService.crearProveedor(formProv);
      setFormProv({ document: '', name: '', phone: '' });
      setMostrarFormProv(false);
      setFeedback(`Proveedor ${sup.name} registrado.`);
      await cargar();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error registrando proveedor.');
    }
  };

  const handleConfirmarContraPedido = async (purchaseId: string) => {
    setError(null);
    setFeedback(null);
    try {
      await cxpSyncService.confirmarRecepcionContraPedido(purchaseId);
      setFeedback('Contra-pedido confirmado: stock y costo promedio actualizados.');
      await cargar();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error confirmando recepción.');
    }
  };

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-light-outline-variant pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-accent/50 bg-light-primary-container text-light-on-primary-container">
            <Truck className="h-5 w-5" />
          </div>
          <div>
            <h2 className="font-headline text-2xl font-bold text-light-secondary">
              Compras y Recepción de Inventario
            </h2>
            <p className="text-xs text-light-on-surface-variant">
              Exclusivo admin · Desacoplado del pago · Costo promedio ponderado
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setMostrarFormProv((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-light-outline-variant bg-light-surface px-3 py-2 text-xs font-semibold text-light-on-surface hover:border-light-primary"
          >
            <UserPlus className="h-3.5 w-3.5 text-light-primary" />
            Nuevo Proveedor
          </button>

          <button
            type="button"
            disabled={proveedores.length === 0 || productos.length === 0}
            onClick={() => setModalCompraOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-light-primary px-3.5 py-2 text-xs font-semibold text-light-on-primary hover:bg-light-secondary disabled:opacity-40"
          >
            <PackagePlus className="h-3.5 w-3.5" />
            Registrar Compra / Recepción
          </button>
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

      {mostrarFormProv && (
        <form
          onSubmit={handleCrearProveedor}
          className="grid grid-cols-1 gap-3 rounded-xl border border-light-outline-variant bg-light-surface p-4 shadow-xs sm:grid-cols-4"
        >
          <input
            type="text"
            required
            placeholder="RIF (J-12345678-9)"
            value={formProv.document}
            onChange={(e) => setFormProv({ ...formProv, document: e.target.value })}
            className="rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 text-xs"
          />
          <input
            type="text"
            required
            placeholder="Razón Social / Proveedor"
            value={formProv.name}
            onChange={(e) => setFormProv({ ...formProv, name: e.target.value })}
            className="rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 text-xs"
          />
          <input
            type="text"
            placeholder="Teléfono"
            value={formProv.phone}
            onChange={(e) => setFormProv({ ...formProv, phone: e.target.value })}
            className="rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 text-xs"
          />
          <button
            type="submit"
            className="rounded-lg bg-light-primary px-3 py-2 text-xs font-semibold text-light-on-primary hover:bg-light-secondary"
          >
            Guardar Proveedor
          </button>
        </form>
      )}

      <div className="overflow-x-auto rounded-xl border border-light-outline-variant bg-light-surface shadow-xs">
        <table className="w-full text-left text-xs sm:text-sm">
          <thead className="border-b border-light-outline-variant bg-light-surface-container text-xs uppercase text-light-on-surface-variant">
            <tr>
              <th className="px-4 py-3">Factura</th>
              <th className="px-4 py-3">Proveedor</th>
              <th className="px-4 py-3">Tipo / Estado</th>
              <th className="px-4 py-3 text-right">FX</th>
              <th className="px-4 py-3 text-right">Total USD</th>
              <th className="px-4 py-3 text-center">Acción</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-light-outline-variant">
            {compras.map((c) => {
              const sup = proveedorMap.get(c.supplier_id);
              const esBackorder = c.status === 'backorder_pending';
              return (
                <tr key={c.id} className="hover:bg-light-surface-container/60">
                  <td className="px-4 py-3 font-mono text-xs font-semibold text-light-primary">
                    {c.invoice_number}
                  </td>
                  <td className="px-4 py-3">
                    <p className="font-semibold text-light-on-surface">{sup?.name ?? 'Proveedor'}</p>
                    <p className="font-mono text-[11px] text-light-on-surface-variant">
                      {sup?.document ?? ''}
                    </p>
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                        esBackorder
                          ? 'bg-warning-container text-on-warning-container'
                          : 'bg-success-container text-on-success-container'
                      }`}
                    >
                      {esBackorder ? 'Contra-pedido pend.' : 'Recibida'}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-xs text-light-on-surface-variant">
                    {c.currency_code} · {Number(c.fx_rate_applied).toFixed(2)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono font-bold text-light-secondary">
                    {formatearUsd(c.total_amount_usd)}
                  </td>
                  <td className="px-4 py-3 text-center">
                    {esBackorder ? (
                      <button
                        type="button"
                        onClick={() => void handleConfirmarContraPedido(c.id)}
                        className="inline-flex items-center gap-1 rounded-lg bg-success-container px-2.5 py-1 text-xs font-semibold text-on-success-container hover:opacity-85"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Confirmar Recepción
                      </button>
                    ) : (
                      <span className="text-xs text-light-outline">—</span>
                    )}
                  </td>
                </tr>
              );
            })}

            {compras.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-light-on-surface-variant">
                  No hay compras ni contra-pedidos registrados todavía.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <PurchaseFormModal
        open={modalCompraOpen}
        proveedores={proveedores}
        productos={productos}
        tasaBcv={tasaBcv}
        onClose={() => setModalCompraOpen(false)}
        onSaved={async (msg) => {
          setFeedback(msg);
          await cargar();
        }}
      />
    </section>
  );
}
