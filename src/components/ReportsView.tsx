import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  ChevronDown,
  ChevronRight,
  Download,
  Printer,
  RefreshCw,
  Search,
} from 'lucide-react';
import {
  obtenerPerfilEmpresa,
  type CompanyProfile,
} from '@/services/companyProfileService';
import {
  formatearBs,
  formatearUsd,
  obtenerEtiquetaMetodoPago,
} from '@/services/currencyService';
import {
  generarReportesAnaliticos,
  type DatosReportesCompletos,
  type ProductoAnaliticaRow,
} from '@/services/reportsService';
import type { CanalVenta } from '@/types';

type ReporteTab =
  | 'ventas'
  | 'compras'
  | 'deudas'
  | 'top_clientes'
  | 'vendedores'
  | 'productos';

type ProductoModo =
  | 'rotacion'
  | 'mas_vendidos'
  | 'menos_vendidos'
  | 'mas_comprados'
  | 'menos_comprados'
  | 'stock_bajo';

export function ReportsView() {
  const [tab, setTab] = useState<ReporteTab>('productos');
  const [productoModo, setProductoModo] = useState<ProductoModo>('rotacion');

  const [fechaDesde, setFechaDesde] = useState('');
  const [fechaHasta, setFechaHasta] = useState('');
  const [canalVenta, setCanalVenta] = useState<'todos' | CanalVenta>('todos');
  const [busqueda, setBusqueda] = useState('');
  const [umbralStockBajo, setUmbralStockBajo] = useState(5);

  const [datos, setDatos] = useState<DatosReportesCompletos | null>(null);
  const [cargando, setCargando] = useState(false);
  const [vendedorExpandidoId, setVendedorExpandidoId] = useState<string | null>(null);
  const [empresa, setEmpresa] = useState<CompanyProfile>(() => obtenerPerfilEmpresa());

  useEffect(() => {
    const onProfileChange = () => setEmpresa(obtenerPerfilEmpresa());
    window.addEventListener('pos:company-profile-changed', onProfileChange);
    return () => window.removeEventListener('pos:company-profile-changed', onProfileChange);
  }, []);

  const cargarReportes = useCallback(async () => {
    setCargando(true);
    try {
      const res = await generarReportesAnaliticos({
        fechaDesde: fechaDesde || undefined,
        fechaHasta: fechaHasta || undefined,
        canalVenta,
        busqueda,
        umbralStockBajo,
      });
      setDatos(res);
    } finally {
      setCargando(false);
    }
  }, [fechaDesde, fechaHasta, canalVenta, busqueda, umbralStockBajo]);

  useEffect(() => {
    void cargarReportes();
  }, [cargarReportes]);

  const aplicarRangoRapido = (dias: number | null) => {
    if (dias === null) {
      setFechaDesde('');
      setFechaHasta('');
      return;
    }
    const hoy = new Date().toISOString().slice(0, 10);
    const desde = new Date(Date.now() - dias * 86400000).toISOString().slice(0, 10);
    setFechaDesde(desde);
    setFechaHasta(hoy);
  };

  const productosActivos: ProductoAnaliticaRow[] = !datos
    ? []
    : productoModo === 'rotacion'
      ? datos.productosMayorRotacion
      : productoModo === 'mas_vendidos'
        ? datos.productosMasVendidos
        : productoModo === 'menos_vendidos'
          ? datos.productosMenosVendidos
          : productoModo === 'mas_comprados'
            ? datos.productosMasComprados
            : productoModo === 'menos_comprados'
              ? datos.productosMenosComprados
              : datos.productosStockBajo;

  const exportarCsvActivo = () => {
    if (!datos) return;
    let headers: string[] = [];
    let rows: Array<Array<string | number>> = [];
    let filename = 'reporte.csv';

    if (tab === 'ventas') {
      filename = 'reporte-ventas.csv';
      headers = [
        'Fecha',
        'Nota',
        'Canal',
        'Cliente',
        'Documento',
        'Metodo',
        'Moneda',
        'Total_USD',
        'Comision_ML_USD',
        'Neto_USD',
      ];
      rows = datos.ventas.map((v) => [
        v.created_at.slice(0, 10),
        v.numero_nota ?? v.id.slice(0, 8),
        v.canal_venta ?? 'tienda',
        v.cliente_nombre,
        v.cliente_documento,
        v.metodo_pago,
        v.moneda_operacion,
        v.total_usd.toFixed(2),
        Number(v.comision_ml_usd ?? 0).toFixed(2),
        (v.total_usd - Number(v.comision_ml_usd ?? 0)).toFixed(2),
      ]);
    } else if (tab === 'compras') {
      filename = 'reporte-compras.csv';
      headers = ['Fecha', 'Factura', 'Proveedor', 'RIF', 'Tipo', 'Estado', 'Total_USD'];
      rows = datos.compras.map((c) => [
        c.received_at.slice(0, 10),
        c.invoice_number,
        c.supplier_name,
        c.supplier_document,
        c.purchase_type,
        c.status,
        c.total_amount_usd.toFixed(2),
      ]);
    } else if (tab === 'deudas') {
      filename = 'reporte-clientes-deudas.csv';
      headers = [
        'Cliente',
        'Documento',
        'Facturas_Con_Deuda',
        'Facturado_USD',
        'Abonado_USD',
        'Saldo_Pendiente_USD',
      ];
      rows = datos.clientesConDeuda.map((c) => [
        c.customer_name,
        c.customer_document,
        c.facturas_con_deuda,
        c.total_facturado_usd.toFixed(2),
        c.total_abonado_usd.toFixed(2),
        c.saldo_pendiente_usd.toFixed(2),
      ]);
    } else if (tab === 'top_clientes') {
      filename = 'reporte-clientes-mas-compras.csv';
      headers = [
        'Cliente',
        'Documento',
        'Operaciones',
        'Contado_USD',
        'Credito_USD',
        'Total_Comprado_USD',
        'Saldo_Pendiente_USD',
      ];
      rows = datos.clientesTopCompras.map((c) => [
        c.nombre,
        c.documento,
        c.operaciones,
        c.totalContadoUsd.toFixed(2),
        c.totalCreditoUsd.toFixed(2),
        c.totalCompradoUsd.toFixed(2),
        c.saldoPendienteUsd.toFixed(2),
      ]);
    } else if (tab === 'vendedores') {
      filename = 'reporte-ventas-por-vendedor.csv';
      headers = [
        'Vendedor',
        'Cantidad_Ventas',
        'ML_USD',
        'Tienda_USD',
        'Total_Vendido_USD',
        'Neto_Tras_ML_USD',
        'Comision_Vendedor_USD',
      ];
      rows = datos.ventasPorVendedor.map((v) => [
        v.vendedor_nombre,
        v.cantidad_ventas,
        v.ventas_ml_usd.toFixed(2),
        v.ventas_tienda_usd.toFixed(2),
        v.total_vendido_usd.toFixed(2),
        v.neto_tras_ml_usd.toFixed(2),
        v.comision_vendedor_usd.toFixed(2),
      ]);
    } else {
      filename = `reporte-productos-${productoModo}.csv`;
      headers = [
        'SKU',
        'Artículo',
        'Marca',
        'OEM',
        'Stock_Actual',
        'Unidades_Vendidas',
        'Monto_Vendido_USD',
        'Unidades_Compradas',
        'Monto_Comprado_USD',
        'Rotacion_Pct',
      ];
      rows = productosActivos.map((p) => [
        p.codigo,
        p.nombre,
        p.brand,
        p.oem_code,
        p.stock_actual,
        p.unidades_vendidas,
        p.monto_vendido_usd.toFixed(2),
        p.unidades_compradas,
        p.monto_comprado_usd.toFixed(2),
        p.indice_rotacion_pct.toFixed(1),
      ]);
    }

    const csv =
      '\uFEFF' +
      [
        headers.join(','),
        ...rows.map((r) =>
          r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')
        ),
      ].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const tituloReporteActivo =
    tab === 'ventas'
      ? 'Reporte de Ventas Realizadas'
      : tab === 'compras'
        ? 'Reporte de Compras Realizadas'
        : tab === 'deudas'
          ? 'Reporte de Clientes con Deudas Pendientes'
          : tab === 'top_clientes'
            ? 'Reporte de Clientes con Más Compras'
            : tab === 'vendedores'
              ? 'Reporte de Ventas por Vendedor y Comisiones'
              : productoModo === 'rotacion'
              ? 'Reporte de Productos — Mayor Rotación'
              : productoModo === 'mas_vendidos'
                ? 'Reporte de Productos — Más Vendidos'
                : productoModo === 'menos_vendidos'
                  ? 'Reporte de Productos — Menos Vendidos'
                  : productoModo === 'mas_comprados'
                    ? 'Reporte de Productos — Más Comprados'
                    : productoModo === 'menos_comprados'
                      ? 'Reporte de Productos — Menos Comprados'
                      : `Reporte de Productos — Stock Bajo (≤${umbralStockBajo})`;

  return (
    <section className="space-y-5">
      {/* Cabecera */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3 border-b border-light-outline-variant pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-accent/50 bg-light-primary-container text-light-on-primary-container">
            <BarChart3 className="h-5 w-5" />
          </div>
          <div>
            <h2 className="font-headline text-2xl font-bold text-light-secondary">
              Reportes y Analítica de Ventas
            </h2>
            <p className="text-xs text-light-on-surface-variant">
              Deudas, compras, ventas, top clientes, rotación y stock bajo con filtros en vivo
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void cargarReportes()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-light-outline-variant bg-light-surface px-3 py-1.5 text-xs font-semibold text-light-on-surface hover:border-light-primary"
          >
            <RefreshCw className={`h-3.5 w-3.5 text-light-primary ${cargando ? 'animate-spin' : ''}`} />
            Actualizar
          </button>
          <button
            type="button"
            onClick={exportarCsvActivo}
            disabled={!datos}
            className="inline-flex items-center gap-1.5 rounded-lg border border-light-outline-variant bg-light-surface px-3 py-1.5 text-xs font-semibold text-light-on-surface hover:border-light-primary disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            Exportar CSV
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-light-primary px-3 py-1.5 text-xs font-semibold text-light-on-primary hover:bg-light-secondary"
          >
            <Printer className="h-3.5 w-3.5" />
            Imprimir
          </button>
        </div>
      </div>

      {/* Barra de filtros */}
      <div className="no-print space-y-3 rounded-xl border border-light-outline-variant bg-light-surface p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="font-semibold text-light-on-surface-variant">Período:</span>
            <button
              type="button"
              onClick={() => aplicarRangoRapido(0)}
              className="rounded-md border border-light-outline-variant bg-light-surface-container px-2.5 py-1 font-semibold hover:border-light-primary"
            >
              Hoy
            </button>
            <button
              type="button"
              onClick={() => aplicarRangoRapido(7)}
              className="rounded-md border border-light-outline-variant bg-light-surface-container px-2.5 py-1 font-semibold hover:border-light-primary"
            >
              7 días
            </button>
            <button
              type="button"
              onClick={() => aplicarRangoRapido(30)}
              className="rounded-md border border-light-outline-variant bg-light-surface-container px-2.5 py-1 font-semibold hover:border-light-primary"
            >
              30 días
            </button>
            <button
              type="button"
              onClick={() => aplicarRangoRapido(null)}
              className="rounded-md border border-light-outline-variant bg-light-surface-container px-2.5 py-1 font-semibold hover:border-light-primary"
            >
              Todo
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="text-light-on-surface-variant">Stock bajo &le;</label>
            <input
              type="number"
              min="0"
              value={umbralStockBajo}
              onChange={(e) => setUmbralStockBajo(Math.max(0, Number(e.target.value) || 0))}
              className="w-16 rounded-lg border border-light-outline-variant bg-light-surface-container px-2 py-1 text-center font-mono font-bold"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-4">
          <div className="relative sm:col-span-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-light-on-surface-variant" />
            <input
              type="text"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              placeholder="Buscar cliente, SKU, marca..."
              className="w-full rounded-lg border border-light-outline-variant bg-light-surface-container py-2 pl-8 pr-3 text-xs focus:border-light-primary focus:bg-light-surface focus:outline-none"
            />
          </div>

          <select
            value={canalVenta}
            onChange={(e) => setCanalVenta(e.target.value as 'todos' | CanalVenta)}
            className="rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 text-xs"
          >
            <option value="todos">Canal: Todos (ML + Tienda)</option>
            <option value="mercadolibre">Solo Mercado Libre</option>
            <option value="tienda">Solo Fuera de ML / Tienda</option>
          </select>

          <input
            type="date"
            value={fechaDesde}
            onChange={(e) => setFechaDesde(e.target.value)}
            className="rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 text-xs"
            title="Fecha desde"
          />

          <input
            type="date"
            value={fechaHasta}
            onChange={(e) => setFechaHasta(e.target.value)}
            className="rounded-lg border border-light-outline-variant bg-light-surface-container px-3 py-2 text-xs"
            title="Fecha hasta"
          />
        </div>
      </div>

      {/* KPIs ejecutivos */}
      {datos && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <div className="rounded-xl border border-light-outline-variant bg-light-surface p-3.5 shadow-xs">
            <p className="text-[11px] font-bold uppercase text-light-on-surface-variant">
              Ventas ({datos.kpis.cantidadVentas})
            </p>
            <p className="mt-1 font-mono text-xl font-bold text-light-secondary">
              {formatearUsd(datos.kpis.totalVentasUsd)}
            </p>
          </div>

          <div className="rounded-xl border border-warm-accent bg-warm-container p-3.5 shadow-xs">
            <p className="text-[11px] font-bold uppercase text-on-warm-container">
              Neto (tras Com. ML)
            </p>
            <p className="mt-1 font-mono text-xl font-bold text-on-warm-container">
              {formatearUsd(datos.kpis.netoVentasUsd)}
            </p>
            <p className="font-mono text-[11px] text-on-warm-container/80">
              Com. ML: -{formatearUsd(datos.kpis.comisionMlTotalUsd)}
            </p>
          </div>

          <div className="rounded-xl border border-light-outline-variant bg-light-surface p-3.5 shadow-xs">
            <p className="text-[11px] font-bold uppercase text-light-on-surface-variant">
              Compras ({datos.kpis.cantidadCompras})
            </p>
            <p className="mt-1 font-mono text-xl font-bold text-light-primary">
              {formatearUsd(datos.kpis.totalComprasUsd)}
            </p>
          </div>

          <div className="rounded-xl border border-light-outline-variant bg-light-surface p-3.5 shadow-xs">
            <p className="text-[11px] font-bold uppercase text-light-on-surface-variant">
              Deudas CxC ({datos.kpis.clientesConDeudaCount})
            </p>
            <p className="mt-1 font-mono text-xl font-bold text-warning">
              {formatearUsd(datos.kpis.carteraPendienteUsd)}
            </p>
          </div>

          <div className="rounded-xl border border-light-outline-variant bg-light-surface p-3.5 shadow-xs">
            <p className="text-[11px] font-bold uppercase text-light-on-surface-variant">
              Stock Bajo (&le;{umbralStockBajo})
            </p>
            <p className="mt-1 font-mono text-xl font-bold text-light-error">
              {datos.kpis.productosStockBajoCount} artículo(s)
            </p>
          </div>
        </div>
      )}

      {/* Pestañas de reporte */}
      <div className="no-print flex flex-wrap gap-1.5 rounded-xl border border-light-outline-variant bg-light-surface p-1.5 text-xs">
        {[
          { id: 'productos', label: 'Productos (Rotación / Ventas / Compras / Stock)' },
          { id: 'ventas', label: 'Ventas Realizadas' },
          { id: 'compras', label: 'Compras Realizadas' },
          { id: 'deudas', label: 'Clientes con Deudas' },
          { id: 'top_clientes', label: 'Clientes con Más Compras' },
          { id: 'vendedores', label: 'Ventas por Vendedor' },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id as ReporteTab)}
            className={`rounded-lg px-3 py-1.5 font-semibold transition-colors ${
              tab === item.id
                ? 'bg-light-secondary text-light-on-secondary'
                : 'text-light-on-surface-variant hover:bg-light-surface-container hover:text-light-on-surface'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Área imprimible con encabezado corporativo */}
      <div
        id="reports-printable"
        className="space-y-4 rounded-xl border border-light-outline-variant bg-light-surface p-4 shadow-xs"
      >
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-light-outline-variant pb-3">
          <div className="flex items-center gap-3">
            <img
              src={empresa.logoDataUrl}
              alt={empresa.nombre}
              className="h-12 w-16 shrink-0 object-contain"
            />
            <div>
              <h3 className="font-headline text-lg font-bold text-light-secondary">
                {empresa.nombre}
              </h3>
              <p className="font-mono text-xs text-light-on-surface-variant">
                RIF: {empresa.rif} · Tel: {empresa.telefono}
              </p>
              <p className="text-xs text-light-on-surface-variant">{empresa.direccion}</p>
            </div>
          </div>

          <div className="text-left sm:text-right">
            <p className="font-headline text-base font-bold text-light-primary">
              {tituloReporteActivo}
            </p>
            <p className="font-mono text-xs text-light-on-surface-variant">
              Generado: {new Date().toLocaleString('es-VE')}
            </p>
            <p className="text-[11px] text-light-on-surface-variant">
              Período: {fechaDesde || 'Inicio'} al {fechaHasta || 'Hoy'} · Canal:{' '}
              {canalVenta === 'todos'
                ? 'Todos'
                : canalVenta === 'mercadolibre'
                  ? 'Mercado Libre'
                  : 'Fuera de ML'}
            </p>
          </div>
        </header>
        {tab === 'productos' && (
          <>
            <div className="no-print flex flex-wrap items-center gap-1.5 border-b border-light-outline-variant pb-3 text-xs">
              {[
                { id: 'rotacion', label: 'Mayor Rotación' },
                { id: 'mas_vendidos', label: 'Más Vendidos' },
                { id: 'menos_vendidos', label: 'Menos Vendidos' },
                { id: 'mas_comprados', label: 'Más Comprados' },
                { id: 'menos_comprados', label: 'Menos Comprados' },
                { id: 'stock_bajo', label: `Stock Bajo (≤${umbralStockBajo})` },
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setProductoModo(m.id as ProductoModo)}
                  className={`rounded-full border px-3 py-1 font-semibold transition ${
                    productoModo === m.id
                      ? 'border-light-primary bg-light-primary-container text-light-on-primary-container'
                      : 'border-light-outline-variant bg-light-surface-container text-light-on-surface-variant hover:border-light-primary'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-light-outline-variant bg-light-surface-container text-[11px] uppercase text-light-on-surface-variant">
                  <tr>
                    <th className="px-2.5 py-1.5">SKU</th>
                    <th className="px-2.5 py-1.5">Artículo / Marca</th>
                    <th className="px-2.5 py-1.5 text-right">Stock</th>
                    <th className="px-2.5 py-1.5 text-right">Vendidos</th>
                    <th className="px-2.5 py-1.5 text-right">Vendido USD</th>
                    <th className="px-2.5 py-1.5 text-right">Comprados</th>
                    <th className="px-2.5 py-1.5 text-right">Comprado USD</th>
                    <th className="px-2.5 py-1.5 text-right">Rotación</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-outline-variant">
                  {productosActivos.map((p) => (
                    <tr key={p.producto_id} className="hover:bg-light-surface-container/60">
                      <td className="px-2.5 py-1.5 font-mono text-xs font-semibold text-light-primary">
                        {p.codigo}
                      </td>
                      <td className="px-2.5 py-1.5">
                        <p className="font-semibold text-light-on-surface">{p.nombre}</p>
                        <p className="text-[10px] text-light-on-surface-variant">
                          {[p.brand, p.oem_code ? `OEM: ${p.oem_code}` : '']
                            .filter(Boolean)
                            .join(' · ') || '—'}
                        </p>
                      </td>
                      <td className="px-2.5 py-1.5 text-right font-mono">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                            p.stock_actual <= umbralStockBajo
                              ? 'bg-light-error-container text-light-on-error-container'
                              : 'bg-success-container text-on-success-container'
                          }`}
                        >
                          {p.stock_actual <= umbralStockBajo && (
                            <AlertTriangle className="h-3 w-3" />
                          )}
                          {p.stock_actual}
                        </span>
                      </td>
                      <td className="px-2.5 py-1.5 text-right font-mono font-bold text-light-secondary">
                        {p.unidades_vendidas}
                      </td>
                      <td className="px-2.5 py-1.5 text-right font-mono text-success">
                        {formatearUsd(p.monto_vendido_usd)}
                      </td>
                      <td className="px-2.5 py-1.5 text-right font-mono font-semibold text-light-primary">
                        {p.unidades_compradas}
                      </td>
                      <td className="px-2.5 py-1.5 text-right font-mono text-light-on-surface-variant">
                        {formatearUsd(p.monto_comprado_usd)}
                      </td>
                      <td className="px-2.5 py-1.5 text-right font-mono font-bold text-on-warm-container">
                        {p.indice_rotacion_pct.toFixed(1)}%
                      </td>
                    </tr>
                  ))}
                  {productosActivos.length === 0 && (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-light-on-surface-variant">
                        No hay productos para los filtros seleccionados.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}

        {tab === 'ventas' && datos && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="border-b border-light-outline-variant bg-light-surface-container text-[11px] uppercase text-light-on-surface-variant">
                <tr>
                  <th className="px-3 py-2.5">Fecha</th>
                  <th className="px-3 py-2.5">Nota</th>
                  <th className="px-3 py-2.5">Canal</th>
                  <th className="px-3 py-2.5">Cliente</th>
                  <th className="px-3 py-2.5">Método</th>
                  <th className="px-3 py-2.5 text-right">Total USD</th>
                  <th className="px-3 py-2.5 text-right">Com. ML</th>
                  <th className="px-3 py-2.5 text-right">Total Bs.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant">
                {datos.ventas.map((v) => (
                  <tr key={v.id} className="hover:bg-light-surface-container/60">
                    <td className="px-3 py-2 font-mono text-xs text-light-on-surface-variant">
                      {v.created_at.slice(0, 10)}
                    </td>
                    <td className="px-3 py-2 font-mono text-xs font-semibold text-light-primary">
                      {v.numero_nota ? `#${v.numero_nota}` : `OFF-${v.id.slice(0, 6)}`}
                    </td>
                    <td className="px-3 py-2">
                      {v.canal_venta === 'mercadolibre' ? (
                        <span className="rounded-full bg-warm-container px-2 py-0.5 text-[11px] font-semibold text-on-warm-container">
                          ML (-{Number(v.comision_ml_pct ?? 0)}%)
                        </span>
                      ) : (
                        <span className="rounded-full bg-light-primary-container px-2 py-0.5 text-[11px] font-semibold text-light-on-primary-container">
                          Tienda
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 font-medium">{v.cliente_nombre}</td>
                    <td className="px-3 py-2 text-xs text-light-on-surface-variant">
                      {obtenerEtiquetaMetodoPago(v.metodo_pago)} ({v.moneda_operacion})
                    </td>
                    <td className="px-3 py-2 text-right font-mono font-bold text-light-secondary">
                      {formatearUsd(v.total_usd)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-on-warm-container">
                      {Number(v.comision_ml_usd ?? 0) > 0
                        ? `-${formatearUsd(Number(v.comision_ml_usd))}`
                        : '—'}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-light-on-surface-variant">
                      {formatearBs(v.total_bs)}
                    </td>
                  </tr>
                ))}
                {datos.ventas.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-light-on-surface-variant">
                      No hay ventas registradas para este filtro.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'compras' && datos && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="border-b border-light-outline-variant bg-light-surface-container text-[11px] uppercase text-light-on-surface-variant">
                <tr>
                  <th className="px-3 py-2.5">Fecha</th>
                  <th className="px-3 py-2.5">Factura</th>
                  <th className="px-3 py-2.5">Proveedor</th>
                  <th className="px-3 py-2.5">Estado</th>
                  <th className="px-3 py-2.5 text-right">Total USD</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant">
                {datos.compras.map((c) => (
                  <tr key={c.id} className="hover:bg-light-surface-container/60">
                    <td className="px-3 py-2 font-mono text-xs text-light-on-surface-variant">
                      {c.received_at.slice(0, 10)}
                    </td>
                    <td className="px-3 py-2 font-mono text-xs font-semibold text-light-primary">
                      {c.invoice_number}
                    </td>
                    <td className="px-3 py-2">
                      <p className="font-semibold">{c.supplier_name}</p>
                      <p className="font-mono text-[11px] text-light-on-surface-variant">
                        {c.supplier_document}
                      </p>
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          c.status === 'backorder_pending'
                            ? 'bg-warning-container text-on-warning-container'
                            : 'bg-success-container text-on-success-container'
                        }`}
                      >
                        {c.status === 'backorder_pending' ? 'Contra-pedido' : 'Recibida'}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right font-mono font-bold text-light-secondary">
                      {formatearUsd(c.total_amount_usd)}
                    </td>
                  </tr>
                ))}
                {datos.compras.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-light-on-surface-variant">
                      No hay compras registradas para este filtro.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'deudas' && datos && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="border-b border-light-outline-variant bg-light-surface-container text-[11px] uppercase text-light-on-surface-variant">
                <tr>
                  <th className="px-3 py-2.5">Cliente</th>
                  <th className="px-3 py-2.5">Documento</th>
                  <th className="px-3 py-2.5 text-center">Fact. Pend.</th>
                  <th className="px-3 py-2.5 text-right">Facturado</th>
                  <th className="px-3 py-2.5 text-right">Abonado</th>
                  <th className="px-3 py-2.5 text-right">Saldo Pendiente</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant">
                {datos.clientesConDeuda.map((c) => (
                  <tr key={c.customer_id} className="hover:bg-light-surface-container/60">
                    <td className="px-3 py-2 font-semibold">{c.customer_name}</td>
                    <td className="px-3 py-2 font-mono text-xs text-light-on-surface-variant">
                      {c.customer_document}
                    </td>
                    <td className="px-3 py-2 text-center font-mono">{c.facturas_con_deuda}</td>
                    <td className="px-3 py-2 text-right font-mono">
                      {formatearUsd(c.total_facturado_usd)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-success">
                      {formatearUsd(c.total_abonado_usd)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono font-bold text-warning">
                      {formatearUsd(c.saldo_pendiente_usd)}
                    </td>
                  </tr>
                ))}
                {datos.clientesConDeuda.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-light-on-surface-variant">
                      No hay clientes con deudas pendientes.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'top_clientes' && datos && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="border-b border-light-outline-variant bg-light-surface-container text-[11px] uppercase text-light-on-surface-variant">
                <tr>
                  <th className="px-3 py-2.5">Cliente</th>
                  <th className="px-3 py-2.5">Documento</th>
                  <th className="px-3 py-2.5 text-center">Operaciones</th>
                  <th className="px-3 py-2.5 text-right">Contado</th>
                  <th className="px-3 py-2.5 text-right">Crédito</th>
                  <th className="px-3 py-2.5 text-right">Total Comprado</th>
                  <th className="px-3 py-2.5 text-right">Deuda Actual</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant">
                {datos.clientesTopCompras.map((c) => (
                  <tr key={c.clave} className="hover:bg-light-surface-container/60">
                    <td className="px-3 py-2 font-semibold">{c.nombre}</td>
                    <td className="px-3 py-2 font-mono text-xs text-light-on-surface-variant">
                      {c.documento}
                    </td>
                    <td className="px-3 py-2 text-center font-mono font-bold">{c.operaciones}</td>
                    <td className="px-3 py-2 text-right font-mono">
                      {formatearUsd(c.totalContadoUsd)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-light-primary">
                      {formatearUsd(c.totalCreditoUsd)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono font-bold text-light-secondary">
                      {formatearUsd(c.totalCompradoUsd)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-on-warm-container">
                      {formatearUsd(c.saldoPendienteUsd)}
                    </td>
                  </tr>
                ))}
                {datos.clientesTopCompras.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-light-on-surface-variant">
                      No hay compras de clientes registradas para este filtro.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'vendedores' && datos && (
          <div className="space-y-2.5">
            {datos.ventasPorVendedor.map((v) => {
              const expandido = vendedorExpandidoId === v.vendedor_id;
              return (
                <div
                  key={v.vendedor_id}
                  className="rounded-lg border border-light-outline-variant bg-light-surface-container"
                >
                  <button
                    type="button"
                    onClick={() =>
                      setVendedorExpandidoId(expandido ? null : v.vendedor_id)
                    }
                    className="flex w-full flex-wrap items-center justify-between gap-3 px-3 py-2.5 text-left text-xs hover:bg-light-surface-container-high/50"
                  >
                    <div className="flex items-center gap-2">
                      {expandido ? (
                        <ChevronDown className="no-print h-4 w-4 text-light-primary" />
                      ) : (
                        <ChevronRight className="no-print h-4 w-4 text-light-on-surface-variant" />
                      )}
                      <div>
                        <p className="text-sm font-bold text-light-secondary">
                          {v.vendedor_nombre}
                        </p>
                        <p className="text-[11px] text-light-on-surface-variant">
                          {v.cantidad_ventas} venta(s) · ML: {formatearUsd(v.ventas_ml_usd)} ·
                          Tienda: {formatearUsd(v.ventas_tienda_usd)}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-4 text-right font-mono">
                      <div>
                        <span className="block text-[10px] text-light-on-surface-variant">
                          Total Vendido
                        </span>
                        <strong className="text-sm text-light-secondary">
                          {formatearUsd(v.total_vendido_usd)}
                        </strong>
                      </div>
                      <div>
                        <span className="block text-[10px] text-light-on-surface-variant">
                          Neto (tras ML)
                        </span>
                        <strong className="text-sm text-light-primary">
                          {formatearUsd(v.neto_tras_ml_usd)}
                        </strong>
                      </div>
                      <div>
                        <span className="block text-[10px] text-light-on-surface-variant">
                          Comisión Vendedor
                        </span>
                        <strong className="text-sm text-success">
                          {formatearUsd(v.comision_vendedor_usd)}
                        </strong>
                      </div>
                    </div>
                  </button>

                  {expandido && (
                    <div className="space-y-2 border-t border-light-outline-variant bg-light-surface p-3">
                      {v.operaciones.map((op) => (
                        <div
                          key={op.id}
                          className="rounded border border-light-outline-variant p-2 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-light-outline-variant pb-1.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono font-bold text-light-primary">
                                {op.referencia}
                              </span>
                              <span className="rounded bg-light-surface-container px-1.5 py-0.5 text-[10px] font-semibold">
                                {op.tipo}
                              </span>
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                  op.canal_venta === 'mercadolibre'
                                    ? 'bg-warm-container text-on-warm-container'
                                    : 'bg-light-primary-container text-light-on-primary-container'
                                }`}
                              >
                                {op.canal_venta === 'mercadolibre' ? 'ML' : 'Tienda'}
                              </span>
                              <span className="font-medium">{op.cliente_nombre}</span>
                              <span className="font-mono text-[10px] text-light-on-surface-variant">
                                {op.fecha.slice(0, 10)}
                              </span>
                            </div>

                            <div className="flex items-center gap-3 font-mono">
                              <span>Total: {formatearUsd(op.total_usd)}</span>
                              <span className="text-success">
                                Com. ({op.comision_vendedor_pct}%):{' '}
                                {formatearUsd(op.comision_vendedor_usd)}
                              </span>
                            </div>
                          </div>

                          {op.items.length > 0 && (
                            <table className="mt-1.5 w-full text-left text-[11px]">
                              <thead>
                                <tr className="text-light-on-surface-variant">
                                  <th className="py-0.5">SKU</th>
                                  <th className="py-0.5">Artículo</th>
                                  <th className="py-0.5 text-right">Cant.</th>
                                  <th className="py-0.5 text-right">P. Unit</th>
                                  <th className="py-0.5 text-right">Subtotal</th>
                                </tr>
                              </thead>
                              <tbody>
                                {op.items.map((it, idx) => (
                                  <tr key={idx} className="border-t border-light-outline-variant/50">
                                    <td className="py-0.5 font-mono">{it.codigo}</td>
                                    <td className="py-0.5">{it.nombre}</td>
                                    <td className="py-0.5 text-right font-mono">{it.cantidad}</td>
                                    <td className="py-0.5 text-right font-mono">
                                      {formatearUsd(it.precio_unitario_usd)}
                                    </td>
                                    <td className="py-0.5 text-right font-mono font-semibold">
                                      {formatearUsd(it.subtotal_usd)}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}

            {datos.ventasPorVendedor.length === 0 && (
              <p className="py-8 text-center text-xs text-light-on-surface-variant">
                No hay ventas registradas para este filtro.
              </p>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
