export type MonedaOperacion = 'VES' | 'USD';

export type MetodoPagoVES = 'pago_movil' | 'punto_venta' | 'efectivo_bs';
export type MetodoPagoUSD = 'binance' | 'zelle' | 'cash_usd';
export type MetodoPagoSimple = MetodoPagoVES | MetodoPagoUSD;
export type MetodoPago = MetodoPagoSimple | 'mixto';

export interface TasaCambio {
  id: number;
  tasa_bcv: number;
  fecha_actualizacion: string;
}

export interface MetodoPagoMetadata {
  id: MetodoPagoSimple;
  etiqueta: string;
  moneda: MonedaOperacion;
}

export const METODO_PAGO_A_MONEDA: Record<MetodoPago, MonedaOperacion> = {
  pago_movil: 'VES',
  punto_venta: 'VES',
  efectivo_bs: 'VES',
  binance: 'USD',
  zelle: 'USD',
  cash_usd: 'USD',
  mixto: 'USD',
};

export const METODOS_PAGO_CATALOGO: readonly MetodoPagoMetadata[] = [
  { id: 'pago_movil', etiqueta: 'Pago Móvil', moneda: 'VES' },
  { id: 'punto_venta', etiqueta: 'Punto de Venta', moneda: 'VES' },
  { id: 'efectivo_bs', etiqueta: 'Efectivo (Bs.)', moneda: 'VES' },
  { id: 'binance', etiqueta: 'Binance Pay / USDT', moneda: 'USD' },
  { id: 'zelle', etiqueta: 'Zelle', moneda: 'USD' },
  { id: 'cash_usd', etiqueta: 'Efectivo (USD)', moneda: 'USD' },
] as const;

export function obtenerMonedaPorMetodo(metodo: MetodoPago): MonedaOperacion {
  return METODO_PAGO_A_MONEDA[metodo];
}
