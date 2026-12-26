import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardList,
  FileDown,
  LogOut,
  Minus,
  Package,
  Plus,
  Search,
  Send,
  ShoppingBag,
  Trash2,
  UserPlus,
  XCircle,
} from 'lucide-react';
import type { AuthSessionContext } from '@/components/AuthGuard';
import { ConnectionStatusBadge } from '@/components/common/ConnectionStatusBadge';
import { CustomerSearchSelect } from '@/components/common/CustomerSearchSelect';
import { obtenerPerfilEmpresa } from '@/services/companyProfileService';
import { convertirUsdABs, formatearBs, formatearUsd } from '@/services/currencyService';
import { cxcSyncService } from '@/services/cxcSyncService';
import { salesOrderService } from '@/services/salesOrderService';
import { syncService } from '@/services/syncService';
import type { CanalVenta, Customer, Producto, SalesOrder } from '@/types';

interface VendorMobileViewProps {
  auth: AuthSessionContext;
  isOnline: boolean;
  pendientes: number;
  sincronizando: boolean;
  tasaBcv: number;
  ultimaSincronizacion: string | null;
  onSyncClick: () => void;
  onVolverPosCentral?: () => void;
}

interface DraftOrderItem {
  producto: Producto;
  qty: number;
}

export function VendorMobileView({
  auth,
  isOnline,
  pendientes,
  sincronizando,
  tasaBcv,
  ultimaSincronizacion,
  onSyncClick,
  onVolverPosCentral,
}: VendorMobileViewProps) {
  const [tab, setTab] = useState<'nuevo' | 'mis_pedidos'>('nuevo');
  const [productos, setProductos] = useState<Producto[]>([]);
  const [clientes, setClientes] = useState<Customer[]>([]);
  const [misPedidos, setMisPedidos] = useState<SalesOrder[]>([]);

  // Cliente existente o alta rápida
  const [customerId, setCustomerId] = useState('');
  const [mostrarNuevoCliente, setMostrarNuevoCliente] = useState(false);
  const [nuevoNombre, setNuevoNombre] = useState('');
  const [nuevoDoc, setNuevoDoc] = useState('');
  const [nuevoTel, setNuevoTel] = useState('');

  // Canal obligatorio + buscador + ítems
  const [canalVenta, setCanalVenta] = useState<CanalVenta | null>(null);
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<DraftOrderItem[]>([]);
  const [notes, setNotes] = useState('');

  const [enviando, setEnviando] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const empresa = obtenerPerfilEmpresa();

  const cargarDatos = useCallback(async () => {
    if (navigator.onLine) {
      await Promise.all([
        cxcSyncService.refrescarCacheCxcDesdeSupabase().catch(() => undefined),
        salesOrderService.refrescarPedidosYVendedoresDesdeSupabase().catch(() => undefined),
      ]);
    }
    const [prods, custs, orders] = await Promise.all([
      syncService.obtenerCatalogoLocal(),
      cxcSyncService.obtenerClientesLocal(auth.userId),
      salesOrderService.obtenerPedidosVendedorLocal(auth.userId),
    ]);
    setProductos(prods);
    setClientes(custs);
    setMisPedidos(orders);
  }, [auth.userId]);

  useEffect(() => {
    void cargarDatos();
  }, [cargarDatos, ultimaSincronizacion]);

  const productosFiltrados = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return productos.slice(0, 20);
    return productos
      .filter(
        (p) =>
          p.codigo.toLowerCase().includes(q) ||
          (p.oem_code ?? '').toLowerCase().includes(q) ||
          (p.brand ?? '').toLowerCase().includes(q) ||
          p.nombre.toLowerCase().includes(q)
      )
      .slice(0, 30);
  }, [productos, query]);

  const totalUsd = useMemo(
    () => items.reduce((acc, it) => acc + it.qty * it.producto.precio_usd, 0),
    [items]
  );

  const agregarProducto = (p: Producto) => {
    setItems((prev) => {
      const idx = prev.findIndex((i) => i.producto.id === p.id);
      if (idx >= 0) {
        return prev.map((it, i) => (i === idx ? { ...it, qty: it.qty + 1 } : it));
      }
      return [...prev, { producto: p, qty: 1 }];
    });
  };

  const actualizarQty = (productId: string, qty: number) => {
    if (qty <= 0) {
      setItems((prev) => prev.filter((i) => i.producto.id !== productId));
      return;
    }
    setItems((prev) =>
      prev.map((i) => (i.producto.id === productId ? { ...i, qty } : i))
    );
  };

  const handleCrearClienteRapido = async () => {
    if (!nuevoNombre.trim() || !nuevoDoc.trim()) {
      setError('Nombre y Cédula/RIF son obligatorios para el cliente.');
      return;
    }
    setError(null);
    try {
      const creado = await cxcSyncService.crearCliente({
        name: nuevoNombre,
        document: nuevoDoc,
        phone: nuevoTel,
        price_tier: 'natural',
        credit_limit_usd: 0,
        created_by: auth.userId,
      });
      const actualizados = await cxcSyncService.obtenerClientesLocal(auth.userId);
      setClientes(actualizados);
      setCustomerId(creado.id);
      setMostrarNuevoCliente(false);
      setNuevoNombre('');
      setNuevoDoc('');
      setNuevoTel('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar el cliente.');
    }
  };

  const handleEnviarPedido = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);

    if (!canalVenta) {
      setError('Selecciona si el pedido proviene de Mercado Libre o Fuera de Mercado Libre.');
      return;
    }
    if (items.length === 0) {
      setError('Agrega al menos un artículo al pedido.');
      return;
    }

    const clienteSel = clientes.find((c) => c.id === customerId) ?? null;
    const customerName =
      clienteSel?.name || nuevoNombre.trim() || 'Consumidor Final';
    const customerDoc =
      clienteSel?.document || nuevoDoc.trim() || '';
    const customerPhone =
      clienteSel?.phone || nuevoTel.trim() || '';

    setEnviando(true);
    try {
      const pedido = await salesOrderService.crearPedidoVendedor({
        vendedor_id: auth.userId,
        vendedor_email: auth.email,
        canal_venta: canalVenta,
        customer_id: clienteSel?.id ?? null,
        customer_name: customerName,
        customer_id_number: customerDoc,
        customer_phone: customerPhone,
        notes,
        items: items.map((it) => ({
          product_id: it.producto.id,
          qty: it.qty,
          unit_price_usd: it.producto.precio_usd,
        })),
      });

      setItems([]);
      setNotes('');
      setCanalVenta(null);
      setFeedback(
        `Pedido ${pedido.order_number} enviado a caja (${pedido.pending_sync ? 'en cola offline' : 'sincronizado'}).`
      );
      await cargarDatos();
      setTab('mis_pedidos');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error enviando pedido.');
    } finally {
      setEnviando(false);
    }
  };

  const handleCancelarPedido = async (orderId: string) => {
    setError(null);
    try {
      await salesOrderService.cancelarPedido(orderId);
      await cargarDatos();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cancelar el pedido.');
    }
  };

  return (
    <div className="min-h-screen bg-canvas-bg text-light-on-surface">
      {/* Cabecera móvil */}
      <header className="no-print sticky top-0 z-20 border-b border-light-outline-variant bg-sidebar-bg px-4 py-3 text-on-sidebar shadow-xs">
        <div className="mx-auto flex max-w-lg items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-accent bg-light-surface p-0.5">
              <img
                src={empresa.logoDataUrl}
                alt={empresa.nombre}
                className="h-full w-full object-contain"
              />
            </div>
            <div className="min-w-0">
              <h1 className="truncate font-headline text-base font-bold">
                {empresa.nombre} · Pedidos
              </h1>
              <p className="truncate text-[11px] text-on-sidebar/80">
                {auth.email} · BCV Bs. {tasaBcv.toFixed(2)}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {onVolverPosCentral && (
              <button
                type="button"
                onClick={onVolverPosCentral}
                className="rounded-lg border border-accent/60 bg-light-primary px-2.5 py-1.5 text-[11px] font-semibold text-on-sidebar"
              >
                POS Central
              </button>
            )}
            <button
              type="button"
              onClick={() => void auth.cerrarSesion()}
              className="rounded-lg border border-on-sidebar/20 p-2 text-on-sidebar/90 hover:bg-light-primary"
              aria-label="Cerrar sesión"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="no-print mx-auto max-w-lg space-y-4 px-3 py-4 pb-20">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <ConnectionStatusBadge
            isOnline={isOnline}
            pendientes={pendientes}
            sincronizando={sincronizando}
            onSyncClick={onSyncClick}
          />
          <button
            type="button"
            onClick={() => window.print()}
            disabled={productos.filter((p) => p.stock > 0).length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-light-primary/30 bg-light-surface px-3 py-1.5 text-xs font-semibold text-light-primary shadow-xs hover:bg-light-primary-container disabled:opacity-50"
          >
            <FileDown className="h-3.5 w-3.5" />
            Catálogo PDF ({productos.filter((p) => p.stock > 0).length})
          </button>
          <div className="inline-flex rounded-lg border border-light-outline-variant bg-light-surface p-1 text-xs">
            <button
              type="button"
              onClick={() => setTab('nuevo')}
              className={`inline-flex items-center gap-1 rounded-md px-3 py-1 font-semibold ${
                tab === 'nuevo'
                  ? 'bg-light-primary text-light-on-primary'
                  : 'text-light-on-surface-variant'
              }`}
            >
              <ShoppingBag className="h-3.5 w-3.5" />
              Nuevo Pedido
            </button>
            <button
              type="button"
              onClick={() => setTab('mis_pedidos')}
              className={`inline-flex items-center gap-1 rounded-md px-3 py-1 font-semibold ${
                tab === 'mis_pedidos'
                  ? 'bg-light-secondary text-light-on-secondary'
                  : 'text-light-on-surface-variant'
              }`}
            >
              <ClipboardList className="h-3.5 w-3.5" />
              Mis Pedidos ({misPedidos.length})
            </button>
          </div>
        </div>

        {feedback && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-success-container px-3.5 py-2.5 text-xs font-semibold text-on-success-container">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{feedback}</span>
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-red-300 bg-light-error-container px-3.5 py-2.5 text-xs font-semibold text-light-on-error-container">
            {error}
          </div>
        )}

        {tab === 'nuevo' ? (
          <form onSubmit={handleEnviarPedido} className="space-y-4">
            {/* 1. Cliente */}
            <div className="space-y-2.5 rounded-xl border border-light-outline-variant bg-light-surface p-3.5 shadow-xs">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase text-light-secondary">
                  1. Datos del Cliente
                </span>
                <button
                  type="button"
                  onClick={() => setMostrarNuevoCliente((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-light-primary"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  {mostrarNuevoCliente ? 'Elegir existente' : 'Nuevo Cliente'}
                </button>
              </div>

              {!mostrarNuevoCliente ? (
                <CustomerSearchSelect
                  clientes={clientes}
                  selectedId={customerId}
                  emptyLabel="Consumidor Final (sin cliente asignado)"
                  placeholder="Buscar cliente por razón social o RIF/Cédula..."
                  onSelect={(c) => setCustomerId(c?.id ?? '')}
                />
              ) : (
                <div className="space-y-2 rounded-lg border border-light-outline-variant bg-light-surface-container p-2.5">
                  <input
                    type="text"
                    placeholder="Nombre, Cliente o Instalador *"
                    value={nuevoNombre}
                    onChange={(e) => setNuevoNombre(e.target.value)}
                    className="w-full rounded-lg border border-light-outline-variant bg-light-surface px-3 py-2 text-xs"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      placeholder="Cédula / RIF *"
                      value={nuevoDoc}
                      onChange={(e) => setNuevoDoc(e.target.value)}
                      className="rounded-lg border border-light-outline-variant bg-light-surface px-3 py-2 text-xs"
                    />
                    <input
                      type="tel"
                      placeholder="Teléfono"
                      value={nuevoTel}
                      onChange={(e) => setNuevoTel(e.target.value)}
                      className="rounded-lg border border-light-outline-variant bg-light-surface px-3 py-2 text-xs"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCrearClienteRapido()}
                    className="w-full rounded-lg bg-light-primary py-2 text-xs font-semibold text-light-on-primary"
                  >
                    Guardar y Seleccionar Cliente
                  </button>
                </div>
              )}
            </div>

            {/* 2. Origen obligatorio */}
            <div className="space-y-2 rounded-xl border border-light-outline-variant bg-light-surface p-3.5 shadow-xs">
              <span className="block text-xs font-bold uppercase text-light-secondary">
                2. Origen de la Venta (Obligatorio)
              </span>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setCanalVenta('mercadolibre')}
                  className={`flex items-center gap-2 rounded-xl border p-3 text-left transition ${
                    canalVenta === 'mercadolibre'
                      ? 'border-warm-accent bg-warm-container text-on-warm-container ring-2 ring-warm-accent'
                      : 'border-light-outline-variant bg-light-surface-container text-light-on-surface'
                  }`}
                >
                  <img
                    src="/icons/mercadolibre-com-brandmark.svg"
                    alt="Mercado Libre"
                    className="h-7 w-7 shrink-0 object-contain"
                  />
                  <span className="text-xs font-bold">Mercado Libre</span>
                </button>

                <button
                  type="button"
                  onClick={() => setCanalVenta('tienda')}
                  className={`flex items-center gap-2 rounded-xl border p-3 text-left transition ${
                    canalVenta === 'tienda'
                      ? 'border-light-primary bg-light-primary-container text-light-on-primary-container ring-2 ring-light-primary'
                      : 'border-light-outline-variant bg-light-surface-container text-light-on-surface'
                  }`}
                >
                  <img
                    src="/icons/tienda.png"
                    alt="Fuera de Mercado Libre"
                    className="h-7 w-7 shrink-0 object-contain"
                  />
                  <span className="text-xs font-bold">Fuera de ML</span>
                </button>
              </div>
            </div>

            {/* 3. Buscador rápido de artículos */}
            <div className="space-y-2.5 rounded-xl border border-light-outline-variant bg-light-surface p-3.5 shadow-xs">
              <span className="block text-xs font-bold uppercase text-light-secondary">
                3. Buscar Sonido &amp; Periquitos
              </span>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-light-on-surface-variant" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="SKU, OEM, marca o nombre..."
                  className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container py-2.5 pl-9 pr-3 text-sm focus:border-light-primary focus:bg-light-surface focus:outline-none"
                />
              </div>

              <div className="grid max-h-[28rem] grid-cols-2 gap-2.5 overflow-y-auto pr-0.5">
                {productosFiltrados.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => agregarProducto(p)}
                    className="flex flex-col overflow-hidden rounded-xl border border-light-outline-variant bg-light-surface-container text-left active:border-light-primary active:bg-light-primary-container"
                  >
                    <div className="flex h-28 w-full items-center justify-center overflow-hidden border-b border-light-outline-variant bg-white p-1.5">
                      {p.imagen_url ? (
                        <img
                          src={p.imagen_url}
                          alt={p.nombre}
                          className="max-h-full max-w-full object-contain"
                        />
                      ) : (
                        <Package className="h-9 w-9 text-light-on-surface-variant/40" />
                      )}
                    </div>

                    <div className="flex flex-1 flex-col justify-between p-2.5">
                      <div>
                        <div className="flex flex-wrap items-center gap-1">
                          <span className="rounded bg-light-primary-container px-1.5 py-0.5 font-mono text-[9px] font-bold text-light-on-primary-container">
                            {p.codigo}
                          </span>
                          {p.brand && (
                            <span className="text-[9px] font-semibold text-light-on-surface-variant">
                              {p.brand}
                            </span>
                          )}
                        </div>
                        <p className="mt-1 line-clamp-2 text-xs font-bold leading-snug text-light-on-surface">
                          {p.nombre}
                        </p>
                        <p className="mt-0.5 text-[10px] text-light-on-surface-variant">
                          Stock: {p.stock}
                        </p>
                      </div>

                      <div className="mt-2 flex items-center justify-between gap-1 border-t border-light-outline-variant pt-2">
                        <span className="font-mono text-xs font-bold text-light-secondary">
                          {formatearUsd(p.precio_usd)}
                        </span>
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-light-primary px-2 py-1 text-[10px] font-bold text-light-on-primary">
                          <Plus className="h-3 w-3" />
                          Agregar
                        </span>
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* 4. Resumen del pedido */}
            <div className="space-y-3 rounded-xl border border-light-outline-variant bg-light-surface p-3.5 shadow-xs">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase text-light-secondary">
                  4. Artículos en el Pedido ({items.reduce((a, i) => a + i.qty, 0)} und.)
                </span>
                <span className="font-mono text-sm font-bold text-light-secondary">
                  {formatearUsd(totalUsd)}
                </span>
              </div>

              <div className="space-y-2">
                {items.map((it) => (
                  <div
                    key={it.producto.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-light-outline-variant bg-light-surface-container p-2.5"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold">{it.producto.nombre}</p>
                      <p className="font-mono text-[11px] text-light-on-surface-variant">
                        {formatearUsd(it.producto.precio_usd)} c/u
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => actualizarQty(it.producto.id, it.qty - 1)}
                        className="rounded border border-light-outline-variant bg-light-surface p-1"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      <span className="w-7 text-center font-mono text-xs font-bold">
                        {it.qty}
                      </span>
                      <button
                        type="button"
                        onClick={() => actualizarQty(it.producto.id, it.qty + 1)}
                        className="rounded border border-light-outline-variant bg-light-surface p-1"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => actualizarQty(it.producto.id, 0)}
                        className="ml-1 rounded p-1 text-light-error"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}

                {items.length === 0 && (
                  <p className="py-4 text-center text-xs text-light-on-surface-variant">
                    Toca artículos arriba para armar el pedido.
                  </p>
                )}
              </div>

              <input
                type="text"
                placeholder="Notas para caja (opcional)"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 text-xs"
              />

              <div className="flex items-center justify-between rounded-lg bg-light-surface-container px-3 py-2 text-xs">
                <span className="text-light-on-surface-variant">Ref. BCV (VES):</span>
                <strong className="font-mono text-light-primary">
                  {formatearBs(convertirUsdABs(totalUsd, tasaBcv))}
                </strong>
              </div>

              <button
                type="submit"
                disabled={enviando || items.length === 0 || !canalVenta}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-light-primary py-3 text-sm font-bold text-light-on-primary hover:bg-light-secondary disabled:opacity-45"
              >
                <Send className="h-4 w-4" />
                {enviando ? 'Enviando pedido...' : 'Enviar Pedido a Facturación'}
              </button>
            </div>
          </form>
        ) : (
          <div className="space-y-2.5">
            {misPedidos.map((o) => (
              <div
                key={o.id}
                className="rounded-xl border border-light-outline-variant bg-light-surface p-3.5 shadow-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-mono text-xs font-bold text-light-primary">
                      {o.order_number}
                    </p>
                    <p className="text-sm font-semibold text-light-on-surface">
                      {o.customer_name}
                    </p>
                    <p className="text-[11px] text-light-on-surface-variant">
                      {new Date(o.created_at).toLocaleString('es-VE', {
                        dateStyle: 'short',
                        timeStyle: 'short',
                      })}
                    </p>
                  </div>
                  <div className="text-right">
                    <span
                      className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                        o.status === 'billed'
                          ? 'bg-success-container text-on-success-container'
                          : o.status === 'cancelled'
                            ? 'bg-light-error-container text-light-on-error-container'
                            : 'bg-warning-container text-on-warning-container'
                      }`}
                    >
                      {o.status === 'billed'
                        ? 'Facturado'
                        : o.status === 'cancelled'
                          ? 'Cancelado'
                          : 'Por facturar'}
                    </span>
                    <p className="mt-1 font-mono text-sm font-bold text-light-secondary">
                      {formatearUsd(o.subtotal_usd)}
                    </p>
                  </div>
                </div>

                <div className="mt-2 flex items-center justify-between border-t border-light-outline-variant pt-2 text-[11px]">
                  <span className="font-semibold text-light-on-surface-variant">
                    {o.canal_venta === 'mercadolibre' ? 'Mercado Libre' : 'Fuera de ML'}
                    {o.pending_sync ? ' · Pendiente sync' : ''}
                  </span>
                  {o.status === 'pending_billing' && (
                    <button
                      type="button"
                      onClick={() => void handleCancelarPedido(o.id)}
                      className="inline-flex items-center gap-1 font-semibold text-light-error"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      Cancelar
                    </button>
                  )}
                </div>
              </div>
            ))}
            {misPedidos.length === 0 && (
              <p className="rounded-xl border border-dashed border-light-outline-variant bg-light-surface py-10 text-center text-xs text-light-on-surface-variant">
                Aún no has enviado pedidos.
              </p>
            )}
          </div>
        )}
      </main>

      {/* Catálogo PDF imprimible para clientes (solo disponibles stock > 0, sin cantidades) */}
      <section id="vendor-catalog-printable" className="hidden print:block bg-white text-black">
        <div className="mb-3 flex items-start justify-between border-b-2 border-slate-800 pb-2.5">
          <div className="flex items-center gap-3">
            <img
              src={empresa.logoDataUrl}
              alt={empresa.nombre}
              className="h-12 w-12 object-contain"
            />
            <div>
              <h2 className="text-base font-bold uppercase tracking-tight text-slate-900">
                {empresa.nombre}
              </h2>
              <p className="text-[11px] text-slate-700">
                RIF: {empresa.rif} · Tel: {empresa.telefono}
              </p>
              <p className="text-[10px] text-slate-600">{empresa.direccion}</p>
            </div>
          </div>
          <div className="text-right">
            <p className="text-xs font-bold uppercase text-slate-900">
              Catálogo de Sonido &amp; Accesorios Disponibles
            </p>
            <p className="text-[10px] text-slate-600">
              Emitido: {new Date().toLocaleDateString('es-VE')}
            </p>
            <p className="text-[10px] text-slate-600">
              {productos.filter((p) => p.stock > 0).length} artículos disponibles
            </p>
          </div>
        </div>

        <table className="w-full border-collapse text-left text-[10px]">
          <thead>
            <tr className="border-b border-slate-400 bg-slate-100 uppercase">
              <th className="w-16">Foto</th>
              <th>SKU</th>
              <th>OEM</th>
              <th>Marca</th>
              <th>Descripción del Artículo</th>
              <th className="text-right">Precio USD</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {productos
              .filter((p) => p.stock > 0)
              .map((p) => (
                <tr key={p.id}>
                  <td>
                    {p.imagen_url ? (
                      <div className="flex h-14 w-14 items-center justify-center overflow-hidden rounded border border-slate-300 bg-white p-0.5">
                        <img
                          src={p.imagen_url}
                          alt={p.nombre}
                          className="h-full w-full object-contain"
                        />
                      </div>
                    ) : (
                      <div className="flex h-14 w-14 items-center justify-center rounded border border-slate-200 bg-slate-50 text-[9px] text-slate-400">
                        Sin foto
                      </div>
                    )}
                  </td>
                  <td className="font-mono font-semibold">{p.codigo}</td>
                  <td className="font-mono">{p.oem_code || '—'}</td>
                  <td>{p.brand || '—'}</td>
                  <td>
                    <p className="font-semibold text-slate-900">{p.nombre}</p>
                    {p.descripcion && (
                      <p className="text-[9px] text-slate-600">{p.descripcion}</p>
                    )}
                  </td>
                  <td className="text-right font-mono font-bold">
                    {formatearUsd(p.precio_usd)}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
