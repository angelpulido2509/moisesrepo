import {
  METODOS_PAGO_CATALOGO,
  obtenerMonedaPorMetodo,
  type CanalVenta,
  type MetodoPago,
  type MonedaOperacion,
  type SalePaymentLine,
} from '@/types';

const MARGEN_VES_STORAGE_KEY = 'pos_margen_incremento_ves_pct';
const COMISION_ML_STORAGE_KEY = 'pos_comision_mercadolibre_pct';
const COMISION_VENDEDOR_BASE_STORAGE_KEY = 'pos_comision_vendedor_base_pct';

/** Tolerancia máxima permitida para ajuste de redondeo multimoneda (±$0.01 USD) */
export const TOLERANCIA_REDONDEO_USD = 0.01;

export interface ResultadoCalculoMoneda {
  monedaOperacion: MonedaOperacion;
  subtotalUsd: number;
  margenVesAplicadoPct: number;
  recargoUsd: number;
  totalUsd: number;
  totalBs: number;
  montoLiquidar: number;
}

export interface ValidacionPagoMixto {
  valido: boolean;
  sumaUsdEq: number;
  diferenciaUsd: number;
  ajusteRedondeoUsd: number;
  mensaje?: string;
}

export function redondear(valor: number, decimales = 2): number {
  const factor = 10 ** decimales;
  return Math.round((valor + Number.EPSILON) * factor) / factor;
}

export function convertirUsdABs(montoUsd: number, tasaBcv: number): number {
  if (tasaBcv <= 0) return 0;
  return redondear(montoUsd * tasaBcv, 2);
}

export function convertirMontoOriginalAUsd(
  montoOriginal: number,
  moneda: MonedaOperacion,
  fxRate: number
): number {
  if (montoOriginal <= 0) return 0;
  if (moneda === 'USD') return redondear(montoOriginal, 4);
  if (fxRate <= 0) return 0;
  return redondear(montoOriginal / fxRate, 4);
}

export function calcularPrecioFinalUsd(
  precioBaseUsd: number,
  margenGananciaPct: number
): number {
  return redondear(precioBaseUsd * (1 + margenGananciaPct / 100), 4);
}

export function resolverMonedaOperacion(metodoPago: MetodoPago): MonedaOperacion {
  return obtenerMonedaPorMetodo(metodoPago);
}

export function obtenerEtiquetaMetodoPago(metodoPago: MetodoPago | string): string {
  if (metodoPago === 'mixto') return 'Pago Mixto (USD + VES)';
  return (
    METODOS_PAGO_CATALOGO.find((m) => m.id === metodoPago)?.etiqueta ?? metodoPago
  );
}

export function obtenerMargenVesPct(): number {
  if (typeof window === 'undefined') return 0;
  const raw = window.localStorage.getItem(MARGEN_VES_STORAGE_KEY);
  const parsed = raw ? Number(raw) : 0;
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

export function guardarMargenVesPct(porcentaje: number): number {
  const limpio = Number.isFinite(porcentaje) && porcentaje >= 0 ? redondear(porcentaje, 2) : 0;
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(MARGEN_VES_STORAGE_KEY, String(limpio));
  }
  return limpio;
}

export function obtenerComisionMlPct(): number {
  if (typeof window === 'undefined') return 0;
  const raw = window.localStorage.getItem(COMISION_ML_STORAGE_KEY);
  const parsed = raw ? Number(raw) : 0;
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

export function guardarComisionMlPct(porcentaje: number): number {
  const limpio =
    Number.isFinite(porcentaje) && porcentaje >= 0
      ? Math.min(100, redondear(porcentaje, 2))
      : 0;
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(COMISION_ML_STORAGE_KEY, String(limpio));
  }
  return limpio;
}

export function calcularComisionMercadoLibre(
  totalUsd: number,
  canal: CanalVenta,
  comisionMlPct?: number
): {
  canal: CanalVenta;
  comisionMlPct: number;
  comisionMlUsd: number;
  netoUsd: number;
} {
  if (canal !== 'mercadolibre') {
    return {
      canal: 'tienda',
      comisionMlPct: 0,
      comisionMlUsd: 0,
      netoUsd: redondear(totalUsd, 2),
    };
  }
  const pct = Math.max(0, comisionMlPct ?? obtenerComisionMlPct());
  const comisionUsd = redondear((totalUsd * pct) / 100, 2);
  return {
    canal: 'mercadolibre',
    comisionMlPct: pct,
    comisionMlUsd: comisionUsd,
    netoUsd: redondear(Math.max(0, totalUsd - comisionUsd), 2),
  };
}

export function obtenerComisionVendedorBasePct(): number {
  if (typeof window === 'undefined') return 0;
  const raw = window.localStorage.getItem(COMISION_VENDEDOR_BASE_STORAGE_KEY);
  const parsed = raw ? Number(raw) : 0;
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

export function guardarComisionVendedorBasePct(porcentaje: number): number {
  const limpio =
    Number.isFinite(porcentaje) && porcentaje >= 0
      ? Math.min(100, redondear(porcentaje, 2))
      : 0;
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(COMISION_VENDEDOR_BASE_STORAGE_KEY, String(limpio));
  }
  return limpio;
}

export function calcularComisionVendedor(
  totalUsd: number,
  vendedorId?: string | null,
  comisionPct?: number
): { comisionVendedorPct: number; comisionVendedorUsd: number } {
  if (!vendedorId) {
    return { comisionVendedorPct: 0, comisionVendedorUsd: 0 };
  }
  const pct = Math.max(0, comisionPct ?? obtenerComisionVendedorBasePct());
  return {
    comisionVendedorPct: redondear(pct, 2),
    comisionVendedorUsd: redondear((totalUsd * pct) / 100, 2),
  };
}

/**
 * Motor bimoneda (USD / VES):
 * - USD ('binance', 'zelle', 'cash_usd', 'mixto'): precio de lista directo sin recargo.
 * - VES ('pago_movil', 'punto_venta', 'efectivo_bs'): aplica % de incremento configurable para Bolívares y multiplica por tasa BCV.
 */
export function calcularTotalesOperacion(params: {
  subtotalUsd: number;
  metodoPago: MetodoPago;
  tasaBcv: number;
  margenVesPct?: number;
}): ResultadoCalculoMoneda {
  const { subtotalUsd, metodoPago, tasaBcv } = params;
  const monedaOperacion = resolverMonedaOperacion(metodoPago);
  const subtotalLimpio = redondear(subtotalUsd, 2);

  if (monedaOperacion === 'USD' || metodoPago === 'mixto') {
    const totalBs = convertirUsdABs(subtotalLimpio, tasaBcv);
    return {
      monedaOperacion: 'USD',
      subtotalUsd: subtotalLimpio,
      margenVesAplicadoPct: 0,
      recargoUsd: 0,
      totalUsd: subtotalLimpio,
      totalBs,
      montoLiquidar: subtotalLimpio,
    };
  }

  const margenVes = Math.max(0, params.margenVesPct ?? obtenerMargenVesPct());
  const recargoUsd = redondear(subtotalLimpio * (margenVes / 100), 2);
  const totalUsd = redondear(subtotalLimpio + recargoUsd, 2);
  const totalBs = convertirUsdABs(totalUsd, tasaBcv);

  return {
    monedaOperacion: 'VES',
    subtotalUsd: subtotalLimpio,
    margenVesAplicadoPct: margenVes,
    recargoUsd,
    totalUsd,
    totalBs,
    montoLiquidar: totalBs,
  };
}

/**
 * Calcula el total congelado al emitir una factura a crédito según su modo de pago futuro:
 * - 'USD': precio de lista (sin incremento).
 * - 'VES': aplica % de incremento en Bolívares y lo congela en el total de la factura.
 */
export function calcularTotalFacturaCredito(params: {
  subtotalUsd: number;
  paymentCurrencyMode: MonedaOperacion;
  margenVesPct?: number;
}): {
  subtotalUsd: number;
  vesSurchargePct: number;
  recargoUsd: number;
  totalOriginalUsd: number;
} {
  const subtotalLimpio = redondear(params.subtotalUsd, 2);
  if (params.paymentCurrencyMode === 'USD') {
    return {
      subtotalUsd: subtotalLimpio,
      vesSurchargePct: 0,
      recargoUsd: 0,
      totalOriginalUsd: subtotalLimpio,
    };
  }

  const pct = Math.max(0, params.margenVesPct ?? obtenerMargenVesPct());
  const recargoUsd = redondear(subtotalLimpio * (pct / 100), 2);
  return {
    subtotalUsd: subtotalLimpio,
    vesSurchargePct: pct,
    recargoUsd,
    totalOriginalUsd: redondear(subtotalLimpio + recargoUsd, 2),
  };
}

/**
 * Valida las fracciones de un pago mixto (USD + VES) y calcula explícitamente el ajuste
 * de redondeo (±$0.01 USD) para registrarlo en la venta y en los cortes X/Z.
 */
export function validarPagosMixtos(params: {
  totalUsdObjetivo: number;
  lineas: SalePaymentLine[];
}): ValidacionPagoMixto {
  const { totalUsdObjetivo, lineas } = params;
  if (lineas.length === 0) {
    return {
      valido: false,
      sumaUsdEq: 0,
      diferenciaUsd: redondear(totalUsdObjetivo, 4),
      ajusteRedondeoUsd: 0,
      mensaje: 'Agrega al menos una línea de pago.',
    };
  }

  const sumaExacta = redondear(
    lineas.reduce((acc, l) => acc + l.amount_usd_eq, 0),
    4
  );
  const diferencia = redondear(sumaExacta - totalUsdObjetivo, 4);

  if (Math.abs(diferencia) <= TOLERANCIA_REDONDEO_USD) {
    return {
      valido: true,
      sumaUsdEq: redondear(sumaExacta, 2),
      diferenciaUsd: diferencia,
      ajusteRedondeoUsd: diferencia,
    };
  }

  if (diferencia < -TOLERANCIA_REDONDEO_USD) {
    return {
      valido: false,
      sumaUsdEq: redondear(sumaExacta, 2),
      diferenciaUsd: diferencia,
      ajusteRedondeoUsd: 0,
      mensaje: `Faltan ${formatearUsd(Math.abs(diferencia))} por cubrir.`,
    };
  }

  return {
    valido: false,
    sumaUsdEq: redondear(sumaExacta, 2),
    diferenciaUsd: diferencia,
    ajusteRedondeoUsd: 0,
    mensaje: `El monto ingresado excede el total por ${formatearUsd(diferencia)}.`,
  };
}

export function formatearUsd(monto: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(monto);
}

export function formatearBs(monto: number): string {
  return `Bs. ${new Intl.NumberFormat('es-VE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(monto)}`;
}

export function formatearPorMoneda(monto: number, moneda: MonedaOperacion): string {
  if (moneda === 'USD') return formatearUsd(monto);
  return formatearBs(monto);
}
