import { redondear } from '@/services/currencyService';
import { cxcSyncService, type ResumenClienteCartera } from '@/services/cxcSyncService';
import { cxpSyncService } from '@/services/cxpSyncService';
import { db } from '@/services/db';
import { salesOrderService } from '@/services/salesOrderService';
import { isSupabaseConfigured, supabase } from '@/services/supabaseClient';
import { syncService } from '@/services/syncService';
import type {
  CanalVenta,
  DetalleVenta,
  Producto,
  Purchase,
  PurchaseItem,
  Supplier,
  Venta,
} from '@/types';

export interface FiltroReportes {
  fechaDesde?: string;
  fechaHasta?: string;
  canalVenta?: 'todos' | CanalVenta;
  busqueda?: string;
  umbralStockBajo?: number;
}

export interface ClienteRankingCompra {
  clave: string;
  nombre: string;
  documento: string;
  operaciones: number;
  totalContadoUsd: number;
  totalCreditoUsd: number;
  totalCompradoUsd: number;
  saldoPendienteUsd: number;
}

export interface ProductoAnaliticaRow {
  producto_id: string;
  codigo: string;
  nombre: string;
  brand: string;
  oem_code: string;
  stock_actual: number;
  costo_usd: number;
  precio_usd: number;
  unidades_vendidas: number;
  monto_vendido_usd: number;
  unidades_compradas: number;
  monto_comprado_usd: number;
  indice_rotacion_pct: number;
}

export interface CompraReporteRow {
  id: string;
  invoice_number: string;
  supplier_name: string;
  supplier_document: string;
  purchase_type: string;
  status: string;
  total_amount_usd: number;
  received_at: string;
}

export interface VendedorItemDetalle {
  codigo: string;
  nombre: string;
  cantidad: number;
  precio_unitario_usd: number;
  subtotal_usd: number;
}

export interface VendedorVentaDetalle {
  id: string;
  fecha: string;
  referencia: string;
  tipo: 'Contado' | 'Crédito CxC';
  canal_venta: CanalVenta;
  cliente_nombre: string;
  total_usd: number;
  comision_ml_usd: number;
  comision_vendedor_pct: number;
  comision_vendedor_usd: number;
  items: VendedorItemDetalle[];
}

export interface VendedorReporteRow {
  vendedor_id: string;
  vendedor_nombre: string;
  cantidad_ventas: number;
  ventas_ml_usd: number;
  ventas_tienda_usd: number;
  total_vendido_usd: number;
  neto_tras_ml_usd: number;
  comision_vendedor_usd: number;
  operaciones: VendedorVentaDetalle[];
}

export interface DatosReportesCompletos {
  ventas: Venta[];
  compras: CompraReporteRow[];
  clientesConDeuda: ResumenClienteCartera[];
  clientesTopCompras: ClienteRankingCompra[];
  ventasPorVendedor: VendedorReporteRow[];
  productosAnalitica: ProductoAnaliticaRow[];
  productosMasVendidos: ProductoAnaliticaRow[];
  productosMenosVendidos: ProductoAnaliticaRow[];
  productosMayorRotacion: ProductoAnaliticaRow[];
  productosMasComprados: ProductoAnaliticaRow[];
  productosMenosComprados: ProductoAnaliticaRow[];
  productosStockBajo: ProductoAnaliticaRow[];
  kpis: {
    totalVentasUsd: number;
    cantidadVentas: number;
    comisionMlTotalUsd: number;
    netoVentasUsd: number;
    totalComprasUsd: number;
    cantidadCompras: number;
    carteraPendienteUsd: number;
    clientesConDeudaCount: number;
    productosStockBajoCount: number;
  };
}

function dentroDeRango(isoFecha: string, desde?: string, hasta?: string): boolean {
  const fecha = isoFecha.slice(0, 10);
  if (desde && fecha < desde) return false;
  if (hasta && fecha > hasta) return false;
  return true;
}

async function obtenerDetallesVentas(ventas: Venta[]): Promise<DetalleVenta[]> {
  const pendientes = await db.ventas_pendientes.toArray();
  const detallesLocales: DetalleVenta[] = pendientes.flatMap((v) => v.detalles ?? []);
  const idsVentasLocales = new Set(pendientes.map((v) => v.id));

  if (!navigator.onLine || !isSupabaseConfigured) {
    return detallesLocales;
  }

  const idsRemotos = ventas
    .map((v) => v.id)
    .filter((id) => !idsVentasLocales.has(id));

  if (idsRemotos.length === 0) {
    return detallesLocales;
  }

  const { data, error } = await supabase
    .from('detalle_ventas')
    .select('*')
    .in('venta_id', idsRemotos);

  if (error) {
    return detallesLocales;
  }

  return [...detallesLocales, ...((data ?? []) as DetalleVenta[])];
}

export async function generarReportesAnaliticos(
  filtros: FiltroReportes
): Promise<DatosReportesCompletos> {
  if (navigator.onLine && isSupabaseConfigured) {
    await Promise.all([
      cxcSyncService.refrescarCacheCxcDesdeSupabase().catch(() => undefined),
      cxpSyncService.refrescarCacheCxpDesdeSupabase(true).catch(() => undefined),
      salesOrderService.refrescarPedidosYVendedoresDesdeSupabase().catch(() => undefined),
    ]);
  }

  const [
    productos,
    ventasTodas,
    cartera,
    comprasRaw,
    purchaseItemsRaw,
    suppliers,
    invoiceItemsAll,
    vendedoresLista,
    invoicesRaw,
  ] = await Promise.all([
    syncService.obtenerCatalogoLocal(),
    syncService.obtenerHistorialVentas(500),
    cxcSyncService.obtenerReporteCartera(),
    cxpSyncService.obtenerComprasLocal(),
    db.purchase_items.toArray(),
    cxpSyncService.obtenerProveedoresLocal(),
    db.invoice_items.toArray(),
    salesOrderService.obtenerVendedoresLocal(),
    db.invoices.toArray(),
  ]);

  const detallesVentasAll = await obtenerDetallesVentas(ventasTodas);
  const q = (filtros.busqueda ?? '').trim().toLowerCase();
  const umbralStock = Math.max(0, filtros.umbralStockBajo ?? 5);

  // 1. Filtrar ventas (contado)
  const ventasFiltradas = ventasTodas.filter((v) => {
    if (!dentroDeRango(v.created_at, filtros.fechaDesde, filtros.fechaHasta)) {
      return false;
    }
    const canal = v.canal_venta ?? 'tienda';
    if (filtros.canalVenta && filtros.canalVenta !== 'todos' && canal !== filtros.canalVenta) {
      return false;
    }
    if (q) {
      const match =
        v.cliente_nombre.toLowerCase().includes(q) ||
        v.cliente_documento.toLowerCase().includes(q) ||
        String(v.numero_nota ?? '').includes(q);
      if (!match) return false;
    }
    return true;
  });

  const idsVentasFiltradas = new Set(ventasFiltradas.map((v) => v.id));

  // 2. Filtrar facturas a crédito (CxC) para sumarlas a rotación y top clientes
  const facturasActivasFiltradas = cartera.facturas.filter((f) => {
    if (f.status === 'voided' || f.status === 'draft') return false;
    if (!dentroDeRango(f.issued_at, filtros.fechaDesde, filtros.fechaHasta)) {
      return false;
    }
    // Las facturas CxC son ventas directas (tienda), así que si filtran solo ML no entran
    if (filtros.canalVenta === 'mercadolibre') return false;
    if (q) {
      const match =
        f.customer_name.toLowerCase().includes(q) ||
        f.customer_document.toLowerCase().includes(q) ||
        f.invoice_number.toLowerCase().includes(q);
      if (!match) return false;
    }
    return true;
  });
  const idsFacturasFiltradas = new Set(facturasActivasFiltradas.map((f) => f.invoice_id));

  // 3. Filtrar compras
  const supMap = new Map<string, Supplier>(suppliers.map((s) => [s.id, s]));
  const comprasFiltradasRaw: Purchase[] = comprasRaw.filter((c) => {
    if (!dentroDeRango(c.received_at, filtros.fechaDesde, filtros.fechaHasta)) {
      return false;
    }
    const sup = supMap.get(c.supplier_id);
    if (q) {
      const match =
        c.invoice_number.toLowerCase().includes(q) ||
        (sup?.name ?? '').toLowerCase().includes(q) ||
        (sup?.document ?? '').toLowerCase().includes(q);
      if (!match) return false;
    }
    return true;
  });
  const idsComprasFiltradas = new Set(comprasFiltradasRaw.map((c) => c.id));

  const comprasReporte: CompraReporteRow[] = comprasFiltradasRaw.map((c) => {
    const sup = supMap.get(c.supplier_id);
    return {
      id: c.id,
      invoice_number: c.invoice_number,
      supplier_name: sup?.name ?? 'Proveedor',
      supplier_document: sup?.document ?? '',
      purchase_type: c.purchase_type,
      status: c.status,
      total_amount_usd: c.total_amount_usd,
      received_at: c.received_at,
    };
  });

  // 4. Clientes con deuda pendiente
  const clientesConDeuda = cartera.resumenClientes
    .filter((c) => {
      if (c.saldo_pendiente_usd <= 0) return false;
      if (q) {
        return (
          c.customer_name.toLowerCase().includes(q) ||
          c.customer_document.toLowerCase().includes(q)
        );
      }
      return true;
    })
    .sort((a, b) => b.saldo_pendiente_usd - a.saldo_pendiente_usd);

  // 5. Ranking clientes con más compras (contado + crédito)
  const clientesMap = new Map<string, ClienteRankingCompra>();
  const deudaPorDoc = new Map<string, number>();
  for (const c of cartera.resumenClientes) {
    deudaPorDoc.set(c.customer_document.trim().toUpperCase(), c.saldo_pendiente_usd);
  }

  for (const v of ventasFiltradas) {
    const doc = v.cliente_documento.trim().toUpperCase();
    const nombre = v.cliente_nombre.trim() || 'Consumidor Final';
    const clave = doc || `NOMBRE:${nombre.toUpperCase()}`;
    const prev = clientesMap.get(clave) ?? {
      clave,
      nombre,
      documento: doc || 'N/D',
      operaciones: 0,
      totalContadoUsd: 0,
      totalCreditoUsd: 0,
      totalCompradoUsd: 0,
      saldoPendienteUsd: deudaPorDoc.get(doc) ?? 0,
    };
    prev.operaciones += 1;
    prev.totalContadoUsd = redondear(prev.totalContadoUsd + v.total_usd, 2);
    prev.totalCompradoUsd = redondear(prev.totalContadoUsd + prev.totalCreditoUsd, 2);
    clientesMap.set(clave, prev);
  }

  for (const f of facturasActivasFiltradas) {
    const doc = f.customer_document.trim().toUpperCase();
    const clave = doc || `NOMBRE:${f.customer_name.toUpperCase()}`;
    const prev = clientesMap.get(clave) ?? {
      clave,
      nombre: f.customer_name,
      documento: doc || 'N/D',
      operaciones: 0,
      totalContadoUsd: 0,
      totalCreditoUsd: 0,
      totalCompradoUsd: 0,
      saldoPendienteUsd: deudaPorDoc.get(doc) ?? 0,
    };
    prev.operaciones += 1;
    prev.totalCreditoUsd = redondear(prev.totalCreditoUsd + f.total_original, 2);
    prev.totalCompradoUsd = redondear(prev.totalContadoUsd + prev.totalCreditoUsd, 2);
    clientesMap.set(clave, prev);
  }

  const clientesTopCompras = Array.from(clientesMap.values()).sort(
    (a, b) => b.totalCompradoUsd - a.totalCompradoUsd
  );

  // 6. Agregación de productos (ventas contado + crédito + compras + stock)
  const ventasPorProd = new Map<string, { qty: number; usd: number }>();
  for (const d of detallesVentasAll) {
    if (!idsVentasFiltradas.has(d.venta_id)) continue;
    const prev = ventasPorProd.get(d.producto_id) ?? { qty: 0, usd: 0 };
    prev.qty += d.cantidad;
    prev.usd = redondear(prev.usd + d.subtotal_usd, 2);
    ventasPorProd.set(d.producto_id, prev);
  }

  for (const it of invoiceItemsAll) {
    if (!idsFacturasFiltradas.has(it.invoice_id)) continue;
    const prev = ventasPorProd.get(it.product_id) ?? { qty: 0, usd: 0 };
    prev.qty += it.qty;
    prev.usd = redondear(prev.usd + it.qty * it.unit_price, 2);
    ventasPorProd.set(it.product_id, prev);
  }

  const comprasPorProd = new Map<string, { qty: number; usd: number }>();
  for (const pi of purchaseItemsRaw as PurchaseItem[]) {
    if (!idsComprasFiltradas.has(pi.purchase_id)) continue;
    const prev = comprasPorProd.get(pi.product_id) ?? { qty: 0, usd: 0 };
    prev.qty += pi.qty;
    prev.usd = redondear(prev.usd + pi.qty * pi.unit_cost_usd, 2);
    comprasPorProd.set(pi.product_id, prev);
  }

  const productosFiltrados: Producto[] = q
    ? productos.filter(
        (p) =>
          p.codigo.toLowerCase().includes(q) ||
          p.nombre.toLowerCase().includes(q) ||
          (p.brand ?? '').toLowerCase().includes(q) ||
          (p.oem_code ?? '').toLowerCase().includes(q)
      )
    : productos;

  const productosAnalitica: ProductoAnaliticaRow[] = productosFiltrados.map((p) => {
    const vStats = ventasPorProd.get(p.id) ?? { qty: 0, usd: 0 };
    const cStats = comprasPorProd.get(p.id) ?? { qty: 0, usd: 0 };
    const baseMovil = Math.max(1, p.stock + vStats.qty);
    const indiceRotacion = redondear((vStats.qty / baseMovil) * 100, 1);

    return {
      producto_id: p.id,
      codigo: p.codigo,
      nombre: p.nombre,
      brand: p.brand ?? '',
      oem_code: p.oem_code ?? '',
      stock_actual: p.stock,
      costo_usd: p.costo_usd ?? 0,
      precio_usd: p.precio_usd,
      unidades_vendidas: vStats.qty,
      monto_vendido_usd: vStats.usd,
      unidades_compradas: cStats.qty,
      monto_comprado_usd: cStats.usd,
      indice_rotacion_pct: indiceRotacion,
    };
  });

  const productosMasVendidos = [...productosAnalitica].sort(
    (a, b) =>
      b.unidades_vendidas - a.unidades_vendidas ||
      b.monto_vendido_usd - a.monto_vendido_usd
  );
  const productosMenosVendidos = [...productosAnalitica].sort(
    (a, b) =>
      a.unidades_vendidas - b.unidades_vendidas ||
      a.monto_vendido_usd - b.monto_vendido_usd
  );
  const productosMayorRotacion = [...productosAnalitica].sort(
    (a, b) =>
      b.indice_rotacion_pct - a.indice_rotacion_pct ||
      b.unidades_vendidas - a.unidades_vendidas
  );
  const productosMasComprados = [...productosAnalitica].sort(
    (a, b) =>
      b.unidades_compradas - a.unidades_compradas ||
      b.monto_comprado_usd - a.monto_comprado_usd
  );
  const productosMenosComprados = [...productosAnalitica].sort(
    (a, b) =>
      a.unidades_compradas - b.unidades_compradas ||
      a.monto_comprado_usd - b.monto_comprado_usd
  );
  const productosStockBajo = productosAnalitica
    .filter((p) => p.stock_actual <= umbralStock)
    .sort((a, b) => a.stock_actual - b.stock_actual);

  const totalVentasContado = ventasFiltradas.reduce((acc, v) => acc + v.total_usd, 0);
  const totalVentasCredito = facturasActivasFiltradas.reduce(
    (acc, f) => acc + f.total_original,
    0
  );
  const comisionMlTotalUsd = redondear(
    ventasFiltradas.reduce((acc, v) => acc + Number(v.comision_ml_usd ?? 0), 0),
    2
  );
  const totalVentasUsd = redondear(totalVentasContado + totalVentasCredito, 2);
  const totalComprasUsd = redondear(
    comprasReporte.reduce((acc, c) => acc + c.total_amount_usd, 0),
    2
  );
  const carteraPendienteUsd = redondear(
    clientesConDeuda.reduce((acc, c) => acc + c.saldo_pendiente_usd, 0),
    2
  );

  // 7. Ventas por Vendedor (consolidando Contado + Crédito CxC con detalle de ítems)
  const prodPorId = new Map(productos.map((p) => [p.id, p]));
  const vendedorNombrePorId = new Map(
    vendedoresLista.map((v) => [v.id, v.display_name || v.email])
  );
  const invoiceRawPorId = new Map(invoicesRaw.map((inv) => [inv.id, inv]));

  const detallesPorVenta = new Map<string, VendedorItemDetalle[]>();
  for (const d of detallesVentasAll) {
    if (!idsVentasFiltradas.has(d.venta_id)) continue;
    const prod = prodPorId.get(d.producto_id);
    const list = detallesPorVenta.get(d.venta_id) ?? [];
    list.push({
      codigo: prod?.codigo ?? 'REP',
      nombre: prod?.nombre ?? 'Artículo',
      cantidad: d.cantidad,
      precio_unitario_usd: d.precio_unitario_usd,
      subtotal_usd: d.subtotal_usd,
    });
    detallesPorVenta.set(d.venta_id, list);
  }

  const detallesPorFactura = new Map<string, VendedorItemDetalle[]>();
  for (const it of invoiceItemsAll) {
    if (!idsFacturasFiltradas.has(it.invoice_id)) continue;
    const prod = prodPorId.get(it.product_id);
    const list = detallesPorFactura.get(it.invoice_id) ?? [];
    list.push({
      codigo: prod?.codigo ?? 'REP',
      nombre: prod?.nombre ?? 'Artículo',
      cantidad: it.qty,
      precio_unitario_usd: it.unit_price,
      subtotal_usd: redondear(it.qty * it.unit_price, 2),
    });
    detallesPorFactura.set(it.invoice_id, list);
  }

  const vendedorMap = new Map<string, VendedorReporteRow>();
  const ensureVendedorRow = (vendId: string): VendedorReporteRow => {
    const existing = vendedorMap.get(vendId);
    if (existing) return existing;
    const creado: VendedorReporteRow = {
      vendedor_id: vendId,
      vendedor_nombre:
        vendId === 'sin_asignar'
          ? 'Caja Directa / Sin Vendedor'
          : vendedorNombrePorId.get(vendId) ?? `Vendedor (${vendId.slice(0, 6)})`,
      cantidad_ventas: 0,
      ventas_ml_usd: 0,
      ventas_tienda_usd: 0,
      total_vendido_usd: 0,
      neto_tras_ml_usd: 0,
      comision_vendedor_usd: 0,
      operaciones: [],
    };
    vendedorMap.set(vendId, creado);
    return creado;
  };

  for (const v of ventasFiltradas) {
    const vendId = v.vendedor_id || 'sin_asignar';
    const row = ensureVendedorRow(vendId);
    const canal = v.canal_venta ?? 'tienda';
    const comMl = Number(v.comision_ml_usd ?? 0);
    const comVend = Number(v.comision_vendedor_usd ?? 0);

    row.cantidad_ventas += 1;
    if (canal === 'mercadolibre') {
      row.ventas_ml_usd = redondear(row.ventas_ml_usd + v.total_usd, 2);
    } else {
      row.ventas_tienda_usd = redondear(row.ventas_tienda_usd + v.total_usd, 2);
    }
    row.total_vendido_usd = redondear(row.total_vendido_usd + v.total_usd, 2);
    row.neto_tras_ml_usd = redondear(row.neto_tras_ml_usd + (v.total_usd - comMl), 2);
    row.comision_vendedor_usd = redondear(row.comision_vendedor_usd + comVend, 2);
    row.operaciones.push({
      id: v.id,
      fecha: v.created_at,
      referencia: v.numero_nota ? `#${v.numero_nota}` : `OFF-${v.id.slice(0, 6)}`,
      tipo: 'Contado',
      canal_venta: canal,
      cliente_nombre: v.cliente_nombre,
      total_usd: v.total_usd,
      comision_ml_usd: comMl,
      comision_vendedor_pct: Number(v.comision_vendedor_pct ?? 0),
      comision_vendedor_usd: comVend,
      items: detallesPorVenta.get(v.id) ?? [],
    });
  }

  for (const f of facturasActivasFiltradas) {
    const invRaw = invoiceRawPorId.get(f.invoice_id);
    const vendId = f.seller_id || invRaw?.seller_id || 'sin_asignar';
    const row = ensureVendedorRow(vendId);
    const canal = invRaw?.canal_venta ?? 'tienda';
    const comVend = Number(invRaw?.comision_vendedor_usd ?? 0);

    row.cantidad_ventas += 1;
    if (canal === 'mercadolibre') {
      row.ventas_ml_usd = redondear(row.ventas_ml_usd + f.total_original, 2);
    } else {
      row.ventas_tienda_usd = redondear(row.ventas_tienda_usd + f.total_original, 2);
    }
    row.total_vendido_usd = redondear(row.total_vendido_usd + f.total_original, 2);
    row.neto_tras_ml_usd = redondear(row.neto_tras_ml_usd + f.total_original, 2);
    row.comision_vendedor_usd = redondear(row.comision_vendedor_usd + comVend, 2);
    row.operaciones.push({
      id: f.invoice_id,
      fecha: f.issued_at,
      referencia: f.invoice_number,
      tipo: 'Crédito CxC',
      canal_venta: canal,
      cliente_nombre: f.customer_name,
      total_usd: f.total_original,
      comision_ml_usd: 0,
      comision_vendedor_pct: Number(invRaw?.comision_vendedor_pct ?? 0),
      comision_vendedor_usd: comVend,
      items: detallesPorFactura.get(f.invoice_id) ?? [],
    });
  }

  const ventasPorVendedor = Array.from(vendedorMap.values()).sort(
    (a, b) => b.total_vendido_usd - a.total_vendido_usd
  );

  return {
    ventas: ventasFiltradas,
    compras: comprasReporte,
    clientesConDeuda,
    clientesTopCompras,
    ventasPorVendedor,
    productosAnalitica,
    productosMasVendidos,
    productosMenosVendidos,
    productosMayorRotacion,
    productosMasComprados,
    productosMenosComprados,
    productosStockBajo,
    kpis: {
      totalVentasUsd,
      cantidadVentas: ventasFiltradas.length + facturasActivasFiltradas.length,
      comisionMlTotalUsd,
      netoVentasUsd: redondear(totalVentasUsd - comisionMlTotalUsd, 2),
      totalComprasUsd,
      cantidadCompras: comprasReporte.length,
      carteraPendienteUsd,
      clientesConDeudaCount: clientesConDeuda.length,
      productosStockBajoCount: productosStockBajo.length,
    },
  };
}
