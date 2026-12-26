import type { CanalVenta } from './sale';

export type CustomerPriceTier = 'natural' | 'mecanico' | 'mayorista';

export interface Customer {
  id: string;
  client_op_id: string;
  document: string;
  name: string;
  phone: string;
  price_tier: CustomerPriceTier;
  credit_limit_usd: number;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export type InvoiceStatus =
  | 'draft'
  | 'issued'
  | 'partially_paid'
  | 'paid'
  | 'overdue'
  | 'voided';

export interface Invoice {
  id: string;
  client_op_id: string;
  customer_id: string;
  seller_id?: string | null;
  invoice_number: string;
  issued_at: string;
  due_date?: string | null;
  status: InvoiceStatus;
  currency_code: string;
  fx_rate_applied: number;
  subtotal_original: number;
  tax_original: number;
  total_original: number;
  balance_due: number;
  notes?: string | null;
  payment_currency_mode?: 'USD' | 'VES';
  ves_surcharge_pct?: number;
  credit_days?: number;
  canal_venta?: CanalVenta;
  sales_order_id?: string | null;
  comision_vendedor_pct?: number;
  comision_vendedor_usd?: number;
  synced_at?: string | null;
  created_at: string;
}

export interface InvoiceItem {
  id: string;
  invoice_id: string;
  product_id: string;
  qty: number;
  unit_price: number;
  line_total: number;
}

export type CreditNoteStatus = 'draft' | 'issued' | 'applied' | 'voided';

export interface CreditNote {
  id: string;
  client_op_id: string;
  invoice_id: string;
  customer_id: string;
  note_number: string;
  reason: string;
  restock_items: boolean;
  status: CreditNoteStatus;
  currency_code: string;
  fx_rate_applied: number;
  amount_total: number;
  issued_at: string;
  created_by?: string | null;
  created_at: string;
}

export interface CreditNoteItem {
  id: string;
  credit_note_id: string;
  invoice_item_id?: string | null;
  product_id: string;
  qty: number;
  unit_price: number;
  line_total: number;
}

export type PaymentStatus = 'pending_sync' | 'posted' | 'reversed';

export interface Payment {
  id: string;
  client_op_id: string;
  customer_id: string;
  payment_method: string;
  currency_code: string;
  amount_received: number;
  fx_rate_applied: number;
  amount_base_eq: number;
  reference_code?: string | null;
  received_at: string;
  status: PaymentStatus;
  created_by?: string | null;
  created_at: string;
}

export type AllocationTargetType = 'payment' | 'credit_note';
export type AllocationStatus = 'active' | 'reversed';

export interface PaymentAllocation {
  id: string;
  client_op_id: string;
  target_type: AllocationTargetType;
  source_id: string;
  invoice_id: string;
  amount_applied: number;
  status: AllocationStatus;
  applied_at: string;
  created_by?: string | null;
}

export interface CustomerStatementRow {
  invoice_id: string;
  client_op_id: string;
  invoice_number: string;
  customer_id: string;
  customer_document: string;
  customer_name: string;
  customer_phone: string;
  customer_price_tier: CustomerPriceTier;
  seller_id?: string | null;
  issued_at: string;
  due_date?: string | null;
  status: InvoiceStatus;
  currency_code: string;
  fx_rate_applied: number;
  subtotal_original: number;
  tax_original: number;
  total_original: number;
  abonos_aplicados: number;
  notas_credito_aplicadas: number;
  total_aplicado: number;
  balance_due: number;
  notes?: string | null;
  synced_at?: string | null;
  is_past_due?: boolean;
  payment_currency_mode?: 'USD' | 'VES';
  ves_surcharge_pct?: number;
  credit_days?: number;
  pending_offline?: boolean;
}

export type CxcQueueOpType =
  | 'create_invoice'
  | 'apply_payment'
  | 'apply_credit_note';

export type CxcQueueStatus = 'pending' | 'syncing' | 'error';

export interface CxcSyncQueueItem {
  id: string;
  client_op_id: string;
  op_type: CxcQueueOpType;
  invoice_id: string;
  customer_id: string;
  payload: Record<string, unknown>;
  created_at: string;
  status: CxcQueueStatus;
  attempts: number;
  last_error?: string;
}
