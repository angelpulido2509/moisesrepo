import { useCallback, useEffect, useState } from 'react';
import { ArrowRightCircle, Calculator, ClipboardList, FileText, Unlock, X } from 'lucide-react';
import { CashRegisterModal } from '@/components/CashRegisterModal';
import { QuickSearch } from '@/components/pos/QuickSearch';
import { CartPanel, type ModoFacturacionPos } from '@/components/pos/CartPanel';
import { PaymentModal } from '@/components/pos/PaymentModal';
import { CreditCheckoutModal } from '@/components/pos/CreditCheckoutModal';
import {
  DeliveryNoteModal,
  type VentaNotaExtendida,
} from '@/components/DeliveryNoteModal';
import { usePosCart } from '@/hooks/usePosCart';
import { cashSessionService } from '@/services/cashSessionService';
import {
  convertirUsdABs,
  formatearUsd,
  obtenerComisionMlPct,
  obtenerComisionVendedorBasePct,
} from '@/services/currencyService';
import { cxcSyncService } from '@/services/cxcSyncService';
import { salesOrderService } from '@/services/salesOrderService';
import { syncService } from '@/services/syncService';
import type {
  CanalVenta,
  CashSession,
  Customer,
  DetalleNotaEntrega,
  MetodoPago,
  MonedaOperacion,
  Producto,
  Quote,
  SalePaymentLine,
  SalesOrder,
  VentaPendiente,
} from '@/types';

interface POSViewProps {
  cashierEmail: string;
  tasaBcv: number;
  ultimaSincronizacion: string | null;
}

export function POSView({
  cashierEmail,
  tasaBcv,
  ultimaSincronizacion,
}: POSViewProps) {
  const [productos, setProductos] = useState<Producto[]>([]);
  const [clientes, setClientes] = useState<Customer[]>([]);
  const [cotizaciones, setCotizaciones] = useState<Quote[]>([]);
  const [mostrarCotizaciones, setMostrarCotizaciones] = useState(false);
  const [cotizacionEnConversion, setCotizacionEnConversion] = useState<Quote | null>(null);

  const [pedidosPendientes, setPedidosPendientes] = useState<SalesOrder[]>([]);
  const [mostrarPedidos, setMostrarPedidos] = useState(false);
  const [pedidoEnConversion, setPedidoEnConversion] = useState<SalesOrder | null>(null);

  const [activeSession, setActiveSession] = useState<CashSession | null>(null);
  const [modalCajaAbierto, setModalCajaAbierto] = useState(false);

  const [modoFacturacion, setModoFacturacion] = useState<ModoFacturacionPos>('contado');
  const [canalVenta, setCanalVenta] = useState<CanalVenta | null>(null);
  const [modalCanalAbierto, setModalCanalAbierto] = useState(false);
  const [clienteNombre, setClienteNombre] = useState('');
  const [clienteDocumento, setClienteDocumento] = useState('');
  const [modalPagoAbierto, setModalPagoAbierto] = useState(false);
  const [modalCreditoAbierto, setModalCreditoAbierto] = useState(false);
  const [notaGenerada, setNotaGenerada] = useState<VentaNotaExtendida | null>(null);
  const [mensajeFeedback, setMensajeFeedback] = useState<string | null>(null);

  const {
    items,
    totalUsd,
    totalBs,
    agregarProducto,
    cargarDesdeLineas,
    actualizarCantidad,
    eliminarProducto,
    vaciarCarrito,
  } = usePosCart(tasaBcv);

  const cargarDatosLocales = useCallback(async () => {
    if (navigator.onLine) {
      await cxcSyncService.refrescarCacheCxcDesdeSupabase().catch(() => undefined);
    }
    const [listaProd, listaClientes, sesion, listaCot, listaPed] = await Promise.all([
      syncService.obtenerCatalogoLocal(),
      cxcSyncService.obtenerClientesLocal(),
      cashSessionService.obtenerSesionAbierta(),
      cashSessionService.obtenerCotizacionesLocal(),
      salesOrderService.obtenerPedidosPendientesLocal(),
    ]);
    setProductos(listaProd);
    setClientes(listaClientes);
    setActiveSession(sesion);
    setCotizaciones(listaCot);
    setPedidosPendientes(listaPed);
  }, []);

  useEffect(() => {
    void cargarDatosLocales();
  }, [cargarDatosLocales, ultimaSincronizacion, tasaBcv]);

  const handleGuardarCotizacion = async () => {
    if (items.length === 0) return;
    try {
      const cot = await cashSessionService.crearCotizacion({
        customer_name: clienteNombre.trim() || 'Consumidor Final',
        customer_document: clienteDocumento.trim(),
        fx_bcv_snapshot: tasaBcv,
        items: items.map((i) => ({
          product_id: i.producto.id,
          qty: i.cantidad,
          unit_price_usd: i.precio_unitario_usd,
        })),
      });

      vaciarCarrito();
      setCotizacionEnConversion(null);
      await cargarDatosLocales();
      setMensajeFeedback(
        `Cotización ${cot.quote_number} guardada (${formatearUsd(cot.total_usd)}) sin descontar inventario.`
      );
    } catch (err) {
      setMensajeFeedback(
        err instanceof Error ? err.message : 'No se pudo guardar la cotización.'
      );
    }
  };

  const handleCargarCotizacionAlCarrito = async (quote: Quote) => {
    const qItems = await cashSessionService.obtenerItemsCotizacionLocal(quote.id);
    const prodMap = new Map(productos.map((p) => [p.id, p]));

    const lineas = qItems
      .map((qi) => {
        const prod = prodMap.get(qi.product_id);
        if (!prod) return null;
        return {
          producto: prod,
          cantidad: qi.qty,
          precio_unitario_usd: qi.unit_price_usd,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    const res = cargarDesdeLineas(lineas);
    setClienteNombre(quote.customer_name);
    setClienteDocumento(quote.customer_document);
    setCotizacionEnConversion(quote);
    setMostrarCotizaciones(false);

    if (res.omitidosPorStock.length > 0) {
      setMensajeFeedback(
        `Cotización ${quote.quote_number} cargada con ajuste por stock actual: ${res.omitidosPorStock.join(', ')}.`
      );
    } else {
      setMensajeFeedback(
        `Cotización ${quote.quote_number} cargada al carrito. Elige Contado o Crédito para facturar.`
      );
    }
  };

  const confirmarVentaContado = async (datos: {
    cliente_nombre: string;
    cliente_documento: string;
    metodo_pago: MetodoPago;
    margen_ves_pct: number;
    rounding_adjustment_usd: number;
    pagos: SalePaymentLine[];
  }) => {
    if (!activeSession) {
      throw new Error('Debes abrir un turno de caja antes de facturar al contado.');
    }

    const productoPorId = new Map(items.map((i) => [i.producto.id, i.producto]));

    const ventaRegistrada = await syncService.registrarVenta({
      cliente_nombre: datos.cliente_nombre,
      cliente_documento: datos.cliente_documento,
      metodo_pago: datos.metodo_pago,
      tasa_aplicada: tasaBcv,
      margen_ves_pct: datos.margen_ves_pct,
      cash_session_id: activeSession.id,
      rounding_adjustment_usd: datos.rounding_adjustment_usd,
      canal_venta: canalVenta ?? pedidoEnConversion?.canal_venta ?? 'tienda',
      comision_ml_pct:
        (canalVenta ?? pedidoEnConversion?.canal_venta) === 'mercadolibre'
          ? obtenerComisionMlPct()
          : 0,
      vendedor_id: pedidoEnConversion?.vendedor_id ?? null,
      sales_order_id: pedidoEnConversion?.id ?? null,
      pagos: datos.pagos,
      items: items.map((i) => ({
        producto_id: i.producto.id,
        cantidad: i.cantidad,
        precio_unitario_usd: i.precio_unitario_usd,
      })),
    });

    if (cotizacionEnConversion) {
      await cashSessionService.marcarCotizacionConvertida(cotizacionEnConversion.id, {
        saleId: ventaRegistrada.id,
      });
      setCotizacionEnConversion(null);
    }

    if (pedidoEnConversion) {
      await salesOrderService.marcarPedidoFacturadoLocal(pedidoEnConversion.id, {
        saleId: ventaRegistrada.id,
      });
      setPedidoEnConversion(null);
    }

    const detallesOriginales = (ventaRegistrada as VentaPendiente).detalles ?? [];
    const detallesNota: DetalleNotaEntrega[] = detallesOriginales.map((det) => {
      const prod = productoPorId.get(det.producto_id);
      return {
        ...det,
        codigo_producto: prod?.codigo ?? 'REP',
        nombre_producto: prod?.nombre ?? 'Artículo',
      };
    });

    setNotaGenerada({
      ...ventaRegistrada,
      detalles: detallesNota,
    });

    vaciarCarrito();
    setCanalVenta(null);
    setClienteNombre('');
    setClienteDocumento('');
    await cargarDatosLocales();

    setMensajeFeedback(
      ventaRegistrada.estado_sincronizacion === 'pendiente'
        ? 'Venta guardada en cola offline y registrada en el turno de caja local.'
        : 'Venta registrada, sincronizada y sumada al turno de caja actual.'
    );
  };

  const confirmarFacturaCredito = async (datos: {
    customer: Customer;
    credit_days: number;
    due_date: string;
    payment_currency_mode: MonedaOperacion;
    ves_surcharge_pct: number;
    notes: string;
  }) => {
    const productoPorId = new Map(items.map((i) => [i.producto.id, i.producto]));

    const pctVendedor = pedidoEnConversion
      ? (await salesOrderService.obtenerComisionVendedorPct(pedidoEnConversion.vendedor_id)) ||
        obtenerComisionVendedorBasePct()
      : 0;

    const factura = await cxcSyncService.registrarFacturaCredito({
      customer_id: datos.customer.id,
      seller_id: pedidoEnConversion?.vendedor_id ?? null,
      canal_venta: canalVenta ?? pedidoEnConversion?.canal_venta ?? 'tienda',
      sales_order_id: pedidoEnConversion?.id ?? null,
      comision_vendedor_pct: pctVendedor,
      due_date: datos.due_date,
      currency_code: 'USD',
      fx_rate_applied: tasaBcv,
      payment_currency_mode: datos.payment_currency_mode,
      ves_surcharge_pct: datos.ves_surcharge_pct,
      credit_days: datos.credit_days,
      notes: datos.notes,
      items: items.map((i) => ({
        product_id: i.producto.id,
        qty: i.cantidad,
        unit_price: i.precio_unitario_usd,
      })),
    });

    if (cotizacionEnConversion) {
      await cashSessionService.marcarCotizacionConvertida(cotizacionEnConversion.id, {
        invoiceId: factura.id,
      });
      setCotizacionEnConversion(null);
    }

    if (pedidoEnConversion) {
      await salesOrderService.marcarPedidoFacturadoLocal(pedidoEnConversion.id, {
        invoiceId: factura.id,
      });
      setPedidoEnConversion(null);
    }

    const detallesNota: DetalleNotaEntrega[] = items.map((i) => ({
      id: crypto.randomUUID(),
      venta_id: factura.id,
      producto_id: i.producto.id,
      cantidad: i.cantidad,
      precio_unitario_usd: i.precio_unitario_usd,
      subtotal_usd: i.subtotal_usd,
      codigo_producto: productoPorId.get(i.producto.id)?.codigo ?? 'REP',
      nombre_producto: productoPorId.get(i.producto.id)?.nombre ?? 'Artículo',
    }));

    setNotaGenerada({
      id: factura.id,
      invoice_number_ref: factura.invoice_number,
      es_credito: true,
      credit_days: datos.credit_days,
      due_date: datos.due_date,
      payment_currency_mode: datos.payment_currency_mode,
      ves_surcharge_pct: datos.ves_surcharge_pct,
      cliente_nombre: datos.customer.name,
      cliente_documento: datos.customer.document,
      subtotal_usd: factura.subtotal_original,
      total_usd: factura.total_original,
      total_bs: convertirUsdABs(factura.total_original, tasaBcv),
      tasa_aplicada: tasaBcv,
      metodo_pago: 'cash_usd',
      moneda_operacion: 'USD',
      estado_sincronizacion: factura.synced_at ? 'sincronizado' : 'pendiente',
      created_at: factura.issued_at,
      detalles: detallesNota,
    });

    vaciarCarrito();
    setCanalVenta(null);
    await cargarDatosLocales();
    setMensajeFeedback(
      `Factura a crédito ${factura.invoice_number} emitida por ${formatearUsd(factura.total_original)} y enviada a CxC.`
    );
  };

  const handleCargarPedidoAlCarrito = async (order: SalesOrder) => {
    const pItems = await salesOrderService.obtenerItemsPedidoLocal(order.id);
    const prodMap = new Map(productos.map((p) => [p.id, p]));

    const lineas = pItems
      .map((pi) => {
        const prod = prodMap.get(pi.product_id);
        if (!prod) return null;
        return {
          producto: prod,
          cantidad: pi.qty,
          precio_unitario_usd: pi.unit_price_usd,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    const res = cargarDesdeLineas(lineas);
    setClienteNombre(order.customer_name);
    setClienteDocumento(order.customer_id_number);
    setCanalVenta(order.canal_venta);
    setPedidoEnConversion(order);
    setCotizacionEnConversion(null);
    setMostrarPedidos(false);

    if (res.omitidosPorStock.length > 0) {
      setMensajeFeedback(
        `Pedido ${order.order_number} de ${order.vendedor_name} cargado con ajuste de stock real: ${res.omitidosPorStock.join(', ')}.`
      );
    } else {
      setMensajeFeedback(
        `Pedido ${order.order_number} (${order.vendedor_name}) cargado. Canal: ${
          order.canal_venta === 'mercadolibre' ? 'Mercado Libre' : 'Fuera de ML'
        }.`
      );
    }
  };

  const cotizacionesAbiertas = cotizaciones.filter((c) => c.status === 'open');

  return (
    <div className="space-y-4">
      <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-xl border border-light-outline-variant bg-light-surface px-4 py-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-2.5">
          {activeSession ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300 bg-success-container px-3 py-1 text-xs font-semibold text-on-success-container">
              Turno Abierto desde{' '}
              {new Date(activeSession.opened_at).toLocaleTimeString('es-VE', {
                hour: '2-digit',
                minute: '2-digit',
              })}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-warm-accent bg-warm-container px-3 py-1 text-xs font-semibold text-on-warm-container">
              Caja Cerrada (abre turno para cobros de contado)
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              const next = !mostrarPedidos;
              setMostrarPedidos(next);
              if (next && navigator.onLine) {
                void salesOrderService
                  .refrescarPedidosYVendedoresDesdeSupabase()
                  .then(() => cargarDatosLocales());
              }
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
              pedidosPendientes.length > 0
                ? 'border-warm-accent bg-warm-container text-on-warm-container hover:bg-warm-accent/30'
                : 'border-light-outline-variant bg-light-surface text-light-on-surface hover:border-light-primary'
            }`}
          >
            <ClipboardList className="h-3.5 w-3.5" />
            Pedidos Pendientes ({pedidosPendientes.length})
          </button>

          <button
            type="button"
            onClick={() => setMostrarCotizaciones((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-light-outline-variant bg-light-surface px-3 py-1.5 text-xs font-semibold text-light-on-surface transition-colors hover:border-light-primary hover:bg-light-surface-container"
          >
            <FileText className="h-3.5 w-3.5 text-light-primary" />
            Cotizaciones ({cotizacionesAbiertas.length})
          </button>

          <button
            type="button"
            onClick={() => setModalCajaAbierto(true)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              activeSession
                ? 'bg-light-secondary text-light-on-secondary hover:bg-light-primary'
                : 'bg-light-primary text-light-on-primary hover:bg-light-secondary'
            }`}
          >
            {activeSession ? (
              <>
                <Calculator className="h-3.5 w-3.5" />
                Corte X / Corte Z
              </>
            ) : (
              <>
                <Unlock className="h-3.5 w-3.5" />
                Abrir Turno Caja
              </>
            )}
          </button>
        </div>
      </div>

      {mostrarPedidos && (
        <div className="no-print fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-sidebar-bg/60 p-4 backdrop-blur-[2px]">
          <div className="my-auto w-full max-w-2xl rounded-2xl border border-light-outline-variant bg-light-surface text-light-on-surface shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-light-outline-variant bg-light-surface px-5 py-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-warm-accent bg-warm-container text-on-warm-container">
                  <ClipboardList className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="font-headline text-lg font-bold text-light-secondary">
                    Pedidos Móviles Pendientes ({pedidosPendientes.length})
                  </h3>
                  <p className="text-xs text-light-on-surface-variant">
                    Selecciona un pedido para cargarlo al carrito (stock validado al momento)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMostrarPedidos(false)}
                className="rounded-lg p-1.5 text-light-on-surface-variant hover:bg-light-surface-container hover:text-light-on-surface"
                aria-label="Cerrar pedidos pendientes"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="max-h-[65vh] space-y-2.5 overflow-y-auto bg-light-surface-container p-5">
              {pedidosPendientes.map((o) => {
                const fechaStr = new Date(o.created_at).toLocaleString('es-VE', {
                  dateStyle: 'short',
                  timeStyle: 'short',
                });
                return (
                  <div
                    key={o.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-light-outline-variant bg-light-surface p-3.5 text-xs shadow-xs transition hover:border-light-primary"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-light-primary">
                          {o.order_number}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            o.canal_venta === 'mercadolibre'
                              ? 'border border-warm-accent bg-warm-container text-on-warm-container'
                              : 'bg-light-primary-container text-light-on-primary-container'
                          }`}
                        >
                          {o.canal_venta === 'mercadolibre' ? 'Mercado Libre' : 'Fuera de ML'}
                        </span>
                      </div>
                      <p className="mt-1 text-sm font-semibold text-light-on-surface">
                        {o.vendedor_name} — {fechaStr} — {o.customer_name}
                      </p>
                      {o.notes && (
                        <p className="mt-0.5 text-[11px] text-light-on-surface-variant">
                          Nota: {o.notes}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <span className="font-mono text-sm font-bold text-success">
                        {formatearUsd(o.subtotal_usd)}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCargarPedidoAlCarrito(o)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-light-primary px-3.5 py-2 font-semibold text-light-on-primary hover:bg-light-secondary"
                      >
                        <ArrowRightCircle className="h-4 w-4" />
                        Facturar
                      </button>
                    </div>
                  </div>
                );
              })}

              {pedidosPendientes.length === 0 && (
                <p className="py-10 text-center text-sm text-light-on-surface-variant">
                  No hay pedidos móviles pendientes por facturar.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {mostrarCotizaciones && (
        <div className="no-print rounded-xl border border-light-outline-variant bg-light-surface p-4 shadow-xs">
          <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-light-secondary">
            Cotizaciones Abiertas (Convertir a Venta validando stock actual)
          </h3>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {cotizacionesAbiertas.map((q) => (
              <div
                key={q.id}
                className="flex items-center justify-between rounded-lg border border-light-outline-variant bg-light-surface-container p-3 text-xs"
              >
                <div>
                  <p className="font-mono font-bold text-light-primary">{q.quote_number}</p>
                  <p className="font-semibold text-light-on-surface">{q.customer_name}</p>
                  <p className="font-mono text-[11px] font-semibold text-success">
                    {formatearUsd(q.total_usd)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCargarCotizacionAlCarrito(q)}
                  className="inline-flex items-center gap-1 rounded-lg bg-light-primary px-2.5 py-1.5 font-semibold text-light-on-primary hover:bg-light-secondary"
                >
                  <ArrowRightCircle className="h-3.5 w-3.5" />
                  Cargar
                </button>
              </div>
            ))}
            {cotizacionesAbiertas.length === 0 && (
              <p className="col-span-full py-3 text-xs text-light-on-surface-variant">
                No hay cotizaciones abiertas. Usa el botón &quot;Cotizar (Sin Stock)&quot; del carrito.
              </p>
            )}
          </div>
        </div>
      )}

      {mensajeFeedback && (
        <div className="flex items-center justify-between rounded-xl border border-accent bg-light-primary-container px-4 py-2.5 text-sm font-medium text-light-on-primary-container">
          <span>{mensajeFeedback}</span>
          <button
            type="button"
            onClick={() => setMensajeFeedback(null)}
            className="ml-3 text-xs font-bold text-light-secondary underline"
          >
            Ocultar
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <QuickSearch
            productos={productos}
            tasaBcv={tasaBcv}
            itemsEnCarrito={items}
            onSelectProducto={(p) => agregarProducto(p, 1)}
          />
        </div>

        <div>
          <CartPanel
            items={items}
            clientes={clientes}
            totalUsd={totalUsd}
            totalBs={totalBs}
            turnoAbierto={Boolean(activeSession)}
            modoFacturacion={modoFacturacion}
            onModoFacturacionChange={setModoFacturacion}
            cotizacionActivaNum={cotizacionEnConversion?.quote_number ?? null}
            clienteNombre={clienteNombre}
            clienteDocumento={clienteDocumento}
            onClienteNombreChange={setClienteNombre}
            onClienteDocumentoChange={setClienteDocumento}
            onUpdateQty={actualizarCantidad}
            onRemove={eliminarProducto}
            onSaveQuote={() => void handleGuardarCotizacion()}
            onCheckout={() => {
              if (pedidoEnConversion) {
                if (modoFacturacion === 'credito') {
                  setModalCreditoAbierto(true);
                } else {
                  setModalPagoAbierto(true);
                }
                return;
              }
              setModalCanalAbierto(true);
            }}
          />
        </div>
      </div>

      <PaymentModal
        open={modalPagoAbierto}
        subtotalUsd={totalUsd}
        tasaBcv={tasaBcv}
        clienteNombre={clienteNombre}
        clienteDocumento={clienteDocumento}
        onClose={() => setModalPagoAbierto(false)}
        onConfirm={confirmarVentaContado}
      />

      <CreditCheckoutModal
        open={modalCreditoAbierto}
        subtotalUsd={totalUsd}
        tasaBcv={tasaBcv}
        onClose={() => setModalCreditoAbierto(false)}
        onConfirm={confirmarFacturaCredito}
      />

      <DeliveryNoteModal
        venta={notaGenerada}
        onClose={() => setNotaGenerada(null)}
      />

      <CashRegisterModal
        open={modalCajaAbierto}
        cashierEmail={cashierEmail}
        activeSession={activeSession}
        onClose={() => setModalCajaAbierto(false)}
        onSessionChanged={(s) => setActiveSession(s)}
      />

      {modalCanalAbierto && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-sidebar-bg/60 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-md rounded-2xl border border-light-outline-variant bg-light-surface p-6 text-light-on-surface shadow-2xl">
            <h3 className="font-headline text-xl font-bold text-light-secondary">
              ¿De dónde proviene la venta?
            </h3>
            <p className="mt-1 text-xs text-light-on-surface-variant">
              Selecciona el origen antes de pasar al cobro ({formatearUsd(totalUsd)}).
            </p>

            <div className="mt-4 grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => {
                  setCanalVenta('mercadolibre');
                  setModalCanalAbierto(false);
                  if (modoFacturacion === 'credito') {
                    setModalCreditoAbierto(true);
                  } else {
                    setModalPagoAbierto(true);
                  }
                }}
                className="flex flex-col items-center gap-2.5 rounded-xl border border-warm-accent bg-warm-container p-4 text-center transition hover:bg-warm-accent/25"
              >
                <img
                  src="/icons/mercadolibre-com-brandmark.svg"
                  alt="Mercado Libre"
                  className="h-12 w-12 object-contain"
                />
                <div>
                  <p className="text-sm font-bold text-on-warm-container">Mercado Libre</p>
                  <p className="mt-0.5 font-mono text-[11px] text-on-warm-container/80">
                    Comisión: -{obtenerComisionMlPct()}%
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setCanalVenta('tienda');
                  setModalCanalAbierto(false);
                  if (modoFacturacion === 'credito') {
                    setModalCreditoAbierto(true);
                  } else {
                    setModalPagoAbierto(true);
                  }
                }}
                className="flex flex-col items-center gap-2.5 rounded-xl border border-light-primary bg-light-primary-container p-4 text-center transition hover:bg-accent/30"
              >
                <img
                  src="/icons/tienda.png"
                  alt="Fuera de Mercado Libre"
                  className="h-12 w-12 object-contain"
                />
                <div>
                  <p className="text-sm font-bold text-light-on-primary-container">
                    Fuera de Mercado Libre
                  </p>
                  <p className="mt-0.5 font-mono text-[11px] text-light-on-primary-container/80">
                    Sin comisión (0%)
                  </p>
                </div>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setModalCanalAbierto(false)}
              className="mt-4 w-full rounded-lg border border-light-outline-variant py-2 text-xs font-semibold text-light-on-surface-variant hover:bg-light-surface-container"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
