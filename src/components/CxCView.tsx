import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FileBarChart2,
  RefreshCw,
  RotateCcw,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react';
import { AllocationModal, type AllocationModalMode } from '@/components/cxc/AllocationModal';
import { CustomerStatementTable } from '@/components/cxc/CustomerStatementTable';
import { PortfolioReportPanel } from '@/components/cxc/PortfolioReportPanel';
import {
  cxcSyncService,
  type MovimientoFacturaHistorial,
  type ResumenClienteCartera,
} from '@/services/cxcSyncService';
import { syncService } from '@/services/syncService';
import type {
  Customer,
  CustomerPriceTier,
  CustomerStatementRow,
  CxcSyncQueueItem,
  Producto,
} from '@/types';

interface CxCViewProps {
  tasaBcv: number;
  ultimaSincronizacion: string | null;
}

export function CxCView({ tasaBcv, ultimaSincronizacion }: CxCViewProps) {
  const [subTab, setSubTab] = useState<'estado_cuenta' | 'reporte_cartera'>('estado_cuenta');
  const [clientes, setClientes] = useState<Customer[]>([]);
  const [productos, setProductos] = useState<Producto[]>([]);
  const [statementRows, setStatementRows] = useState<CustomerStatementRow[]>([]);
  const [resumenClientes, setResumenClientes] = useState<ResumenClienteCartera[]>([]);
  const [movimientosPorFactura, setMovimientosPorFactura] = useState<
    Record<string, MovimientoFacturaHistorial[]>
  >({});
  const [colaCxc, setColaCxc] = useState<CxcSyncQueueItem[]>([]);
  const [clienteFiltroId, setClienteFiltroId] = useState<string>('');

  const [mostrarFormCliente, setMostrarFormCliente] = useState(false);
  const [modalAllocOpen, setModalAllocOpen] = useState(false);
  const [modalAllocMode, setModalAllocMode] = useState<AllocationModalMode>('payment');
  const [modalInvoiceId, setModalInvoiceId] = useState<string | null>(null);

  const [formCliente, setFormCliente] = useState({
    document: '',
    name: '',
    phone: '',
    price_tier: 'natural' as CustomerPriceTier,
    credit_limit_usd: '500',
  });

  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);

  const cargarVistaCxc = useCallback(async () => {
    setCargando(true);
    try {
      if (navigator.onLine) {
        await cxcSyncService.refrescarCacheCxcDesdeSupabase();
      }
      const [listaClientes, listaProductos, reporte, cola] = await Promise.all([
        cxcSyncService.obtenerClientesLocal(),
        syncService.obtenerCatalogoLocal(),
        cxcSyncService.obtenerReporteCartera(clienteFiltroId || undefined),
        cxcSyncService.obtenerColaCxc(),
      ]);

      setClientes(listaClientes);
      setProductos(listaProductos);
      setStatementRows(reporte.facturas);
      setResumenClientes(reporte.resumenClientes);
      setMovimientosPorFactura(reporte.movimientosPorFactura);
      setColaCxc(cola);
    } finally {
      setCargando(false);
    }
  }, [clienteFiltroId]);

  useEffect(() => {
    void cargarVistaCxc();
  }, [cargarVistaCxc, ultimaSincronizacion]);

  const facturasOperables = useMemo(
    () =>
      statementRows.filter(
        (r) => r.balance_due > 0 && r.status !== 'voided' && r.status !== 'draft'
      ),
    [statementRows]
  );

  const clienteFiltroNombre = useMemo(() => {
    if (!clienteFiltroId) return 'Todos los clientes';
    return clientes.find((c) => c.id === clienteFiltroId)?.name ?? 'Cliente';
  }, [clientes, clienteFiltroId]);

  const handleCrearCliente = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      const nuevo = await cxcSyncService.crearCliente({
        document: formCliente.document,
        name: formCliente.name,
        phone: formCliente.phone,
        price_tier: formCliente.price_tier,
        credit_limit_usd: Number(formCliente.credit_limit_usd) || 0,
      });
      setFormCliente({
        document: '',
        name: '',
        phone: '',
        price_tier: 'natural',
        credit_limit_usd: '500',
      });
      setMostrarFormCliente(false);
      setFeedback(`Cliente ${nuevo.name} guardado correctamente.`);
      await cargarVistaCxc();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error creando cliente.');
    }
  };

  const abrirModal = (mode: AllocationModalMode, invoiceId: string | null = null) => {
    setModalAllocMode(mode);
    setModalInvoiceId(invoiceId);
    setModalAllocOpen(true);
  };

  const reintentarSyncCxc = async () => {
    setError(null);
    const res = await cxcSyncService.procesarColaCxc();
    await cargarVistaCxc();
    if (res.errores.length > 0) {
      setError(res.errores[0]);
    } else {
      setFeedback(`Cola CxC procesada (${res.procesadas} operaciones sincronizadas).`);
    }
  };

  return (
    <section className="space-y-5">
      <div className="no-print flex flex-wrap items-center justify-between gap-3 border-b border-light-outline-variant pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-accent/50 bg-light-primary-container text-light-on-primary-container">
            <Users className="h-5 w-5" />
          </div>
          <div>
            <h2 className="font-headline text-2xl font-bold text-light-secondary">
              Cuentas por Cobrar (CxC) y Cartera
            </h2>
            <p className="text-xs text-light-on-surface-variant">
              Las facturas a crédito se emiten desde el carrito de Punto de Venta
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-light-outline-variant bg-light-surface p-1 text-xs">
            <button
              type="button"
              onClick={() => setSubTab('estado_cuenta')}
              className={`rounded-md px-3 py-1.5 font-semibold transition-colors ${
                subTab === 'estado_cuenta'
                  ? 'bg-light-secondary text-light-on-secondary'
                  : 'text-light-on-surface-variant hover:text-light-on-surface'
              }`}
            >
              Estado por Factura
            </button>
            <button
              type="button"
              onClick={() => setSubTab('reporte_cartera')}
              className={`inline-flex items-center gap-1 rounded-md px-3 py-1.5 font-semibold transition-colors ${
                subTab === 'reporte_cartera'
                  ? 'border border-warm-accent bg-warm-container text-on-warm-container'
                  : 'text-light-on-surface-variant hover:text-light-on-surface'
              }`}
            >
              <FileBarChart2 className="h-3.5 w-3.5" />
              Reporte de Cartera
            </button>
          </div>

          <select
            value={clienteFiltroId}
            onChange={(e) => setClienteFiltroId(e.target.value)}
            className="rounded-lg border border-light-outline-variant bg-light-surface px-3 py-2 text-xs text-light-on-surface"
          >
            <option value="">Todos los clientes ({clientes.length})</option>
            {clientes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.document})
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setMostrarFormCliente((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-light-outline-variant bg-light-surface px-3 py-2 text-xs font-semibold text-light-on-surface hover:border-light-primary"
          >
            <UserPlus className="h-3.5 w-3.5 text-light-primary" />
            Nuevo Cliente
          </button>

          <button
            type="button"
            disabled={facturasOperables.length === 0}
            onClick={() => abrirModal('payment')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-success px-3 py-2 text-xs font-semibold text-on-success hover:opacity-90 disabled:opacity-40"
          >
            <Wallet className="h-3.5 w-3.5" />
            Registrar Abono
          </button>

          <button
            type="button"
            disabled={facturasOperables.length === 0}
            onClick={() => abrirModal('credit_note')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-light-primary px-3 py-2 text-xs font-semibold text-light-on-primary hover:bg-light-secondary disabled:opacity-40"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Devolución / Nota
          </button>
        </div>
      </div>

      {feedback && (
        <div className="no-print rounded-xl border border-emerald-300 bg-success-container px-4 py-2.5 text-sm font-medium text-on-success-container">
          {feedback}
        </div>
      )}

      {error && (
        <div className="no-print rounded-xl border border-red-300 bg-light-error-container px-4 py-2.5 text-sm font-medium text-light-on-error-container">
          {error}
        </div>
      )}

      {colaCxc.length > 0 && (
        <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-warning-container px-4 py-2.5 text-xs text-on-warning-container">
          <div>
            <strong>{colaCxc.length} operación(es) CxC en cola local</strong> (orden FIFO por
            created_at).
            {colaCxc.some((q) => q.last_error) && (
              <span className="ml-2 font-semibold text-light-error">
                Último error: {colaCxc.find((q) => q.last_error)?.last_error}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => void reintentarSyncCxc()}
            disabled={!navigator.onLine}
            className="inline-flex items-center gap-1 rounded-lg bg-warning px-2.5 py-1 font-bold text-on-warning hover:opacity-90 disabled:opacity-40"
          >
            <RefreshCw className="h-3 w-3" />
            Sincronizar Cola CxC
          </button>
        </div>
      )}

      {mostrarFormCliente && (
        <form
          onSubmit={handleCrearCliente}
          className="no-print grid grid-cols-1 gap-3 rounded-xl border border-light-outline-variant bg-light-surface p-4 shadow-xs sm:grid-cols-5"
        >
          <input
            type="text"
            required
            placeholder="RIF / Cédula (V-12345678)"
            value={formCliente.document}
            onChange={(e) => setFormCliente({ ...formCliente, document: e.target.value })}
            className="rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 text-xs"
          />
          <input
            type="text"
            required
            placeholder="Nombre, Cliente o Instalador"
            value={formCliente.name}
            onChange={(e) => setFormCliente({ ...formCliente, name: e.target.value })}
            className="rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 text-xs sm:col-span-2"
          />
          <select
            value={formCliente.price_tier}
            onChange={(e) =>
              setFormCliente({
                ...formCliente,
                price_tier: e.target.value as CustomerPriceTier,
              })
            }
            className="rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 text-xs"
          >
            <option value="natural">Tarifa Natural</option>
            <option value="mecanico">Tarifa Mecánico</option>
            <option value="mayorista">Tarifa Mayorista</option>
          </select>
          <button
            type="submit"
            className="rounded-lg bg-light-primary px-3 py-2 text-xs font-semibold text-light-on-primary hover:bg-light-secondary"
          >
            Guardar Cliente
          </button>
        </form>
      )}

      {cargando && statementRows.length === 0 ? (
        <p className="py-8 text-center text-sm text-light-on-surface-variant">
          Cargando estado de cuenta...
        </p>
      ) : subTab === 'estado_cuenta' ? (
        <CustomerStatementTable
          rows={statementRows}
          clienteFiltroNombre={clienteFiltroNombre}
          onAbonarFactura={(id) => abrirModal('payment', id)}
          onNotaCreditoFactura={(id) => abrirModal('credit_note', id)}
        />
      ) : (
        <PortfolioReportPanel
          resumenClientes={resumenClientes}
          facturas={statementRows}
          movimientosPorFactura={movimientosPorFactura}
        />
      )}

      <AllocationModal
        open={modalAllocOpen}
        mode={modalAllocMode}
        initialInvoiceId={modalInvoiceId}
        facturasOperables={facturasOperables}
        productos={productos}
        tasaBcvActual={tasaBcv}
        onClose={() => setModalAllocOpen(false)}
        onCompleted={async (msg) => {
          setFeedback(msg);
          await cargarVistaCxc();
        }}
      />
    </section>
  );
}
