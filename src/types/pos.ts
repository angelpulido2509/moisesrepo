import type { MetodoPagoSimple, MonedaOperacion } from './payment';

export interface SalePaymentLine {
  id: string;
  venta_id?: string;
  payment_method: MetodoPagoSimple;
  currency_code: MonedaOperacion;
  amount_original: number;
  fx_rate_applied: number;
  amount_usd_eq: number;
  reference_code?: string;
}

export type QuoteStatus = 'open' | 'converted' | 'expired' | 'voided';

export interface QuoteItem {
  id: string;
  quote_id: string;
  product_id: string;
  qty: number;
  unit_price_usd: number;
  line_total_usd: number;
}

export interface Quote {
  id: string;
  client_op_id: string;
  quote_number: string;
  customer_id?: string | null;
  customer_name: string;
  customer_document: string;
  status: QuoteStatus;
  fx_bcv_snapshot: number;
  subtotal_usd: number;
  total_usd: number;
  valid_until?: string | null;
  converted_sale_id?: string | null;
  converted_invoice_id?: string | null;
  notes?: string | null;
  created_by?: string | null;
  created_at: string;
}

export type CashSessionStatus = 'open' | 'closed';

export interface CashSession {
  id: string;
  client_op_id: string;
  cashier_id?: string | null;
  cashier_email: string;
  status: CashSessionStatus;
  opening_usd: number;
  opening_ves: number;
  expected_usd: number;
  expected_ves: number;
  declared_usd?: number | null;
  declared_ves?: number | null;
  diff_usd?: number | null;
  diff_ves?: number | null;
  rounding_adjustment_total_usd: number;
  sales_count: number;
  had_pending_queue_on_close: boolean;
  notes?: string | null;
  opened_at: string;
  closed_at?: string | null;
  created_at: string;
}

export interface QueueHealthSummary {
  pendientesNormales: number;
  erroresReales: number;
  detalleErrores: string[];
}

export interface CorteCajaResumen {
  session: CashSession;
  salesCount: number;
  ingresosPorMoneda: {
    USD: number;
    VES: number;
  };
  ingresosPorMetodo: Record<string, { moneda: MonedaOperacion; monto: number }>;
  gastosEfectivoPorMoneda: {
    USD: number;
    VES: number;
  };
  esperadoEnCaja: {
    USD: number;
    VES: number;
  };
  roundingAdjustmentTotalUsd: number;
  roundingSalesCount: number;
  saludCola: QueueHealthSummary;
}

export type PosQueueOpType = 'sync_quote' | 'sync_cash_session';

export interface PosSyncQueueItem {
  id: string;
  client_op_id: string;
  op_type: PosQueueOpType;
  entity_id: string;
  payload: Record<string, unknown>;
  created_at: string;
  status: 'pending' | 'syncing' | 'error';
  attempts: number;
  last_error?: string;
}
