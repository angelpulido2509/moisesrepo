import type { MetodoPago, MonedaOperacion } from './payment';
import type { SalePaymentLine } from './pos';

export type EstadoSincronizacion = 'sincronizado' | 'pendiente';
export type CanalVenta = 'mercadolibre' | 'tienda';

export interface DetalleVenta {
  id: string;
  venta_id: string;
  producto_id: string;
  cantidad: number;
  precio_unitario_usd: number;
  subtotal_usd: number;
}

export interface DetalleNotaEntrega extends DetalleVenta {
  codigo_producto: string;
  nombre_producto: string;
}

export interface Venta {
  id: string;
  numero_nota?: number;
  cliente_nombre: string;
  cliente_documento: string;
  subtotal_usd: number;
  total_usd: number;
  total_bs: number;
  tasa_aplicada: number;
  metodo_pago: MetodoPago;
  moneda_operacion: MonedaOperacion;
  cash_session_id?: string | null;
  rounding_adjustment_usd?: number;
  canal_venta?: CanalVenta;
  comision_ml_pct?: number;
  comision_ml_usd?: number;
  vendedor_id?: string | null;
  sales_order_id?: string | null;
  comision_vendedor_pct?: number;
  comision_vendedor_usd?: number;
  pagos?: SalePaymentLine[];
  estado_sincronizacion: EstadoSincronizacion;
  created_at: string;
}

export interface VentaConDetalles extends Venta {
  detalles: DetalleNotaEntrega[];
}

export interface VentaPendiente extends Venta {
  estado_sincronizacion: 'pendiente';
  detalles: DetalleVenta[];
  intentos_sync: number;
  ultimo_error?: string;
}

export interface DetalleVentaInput {
  producto_id: string;
  cantidad: number;
  precio_unitario_usd: number;
}

export interface NuevaVentaInput {
  cliente_nombre: string;
  cliente_documento: string;
  metodo_pago: MetodoPago;
  tasa_aplicada: number;
  margen_ves_pct?: number;
  cash_session_id?: string | null;
  rounding_adjustment_usd?: number;
  canal_venta?: CanalVenta;
  comision_ml_pct?: number;
  vendedor_id?: string | null;
  sales_order_id?: string | null;
  comision_vendedor_pct?: number;
  pagos?: SalePaymentLine[];
  items: DetalleVentaInput[];
}

export interface ResultadoSincronizacion {
  sincronizadas: number;
  fallidas: number;
  pendientesRestantes: number;
  errores: string[];
  timestamp: string;
}
