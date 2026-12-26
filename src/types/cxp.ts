export interface Supplier {
  id: string;
  client_op_id: string;
  document: string;
  name: string;
  phone: string;
  email: string;
  notes?: string | null;
  created_at: string;
  updated_at: string;
}

export type PurchaseType = 'stock_reception' | 'backorder';
export type PurchaseStatus = 'draft' | 'received' | 'backorder_pending' | 'voided';

export interface Purchase {
  id: string;
  client_op_id: string;
  supplier_id: string;
  invoice_number: string;
  purchase_type: PurchaseType;
  status: PurchaseStatus;
  currency_code: string;
  fx_rate_applied: number;
  total_amount_usd: number;
  received_at: string;
  notes?: string | null;
  created_by?: string | null;
  synced_at?: string | null;
  created_at: string;
}

export interface PurchaseItem {
  id: string;
  purchase_id: string;
  product_id: string;
  qty: number;
  unit_cost_usd: number;
  new_sale_price_usd?: number | null;
  line_total_usd: number;
  is_backorder: boolean;
}

export type AccountPayableStatus =
  | 'pendiente'
  | 'pagado_anticipado'
  | 'abonado'
  | 'conciliado'
  | 'voided';

export interface AccountPayable {
  id: string;
  client_op_id: string;
  supplier_id: string;
  purchase_id?: string | null;
  reference_number: string;
  status: AccountPayableStatus;
  currency_code: string;
  fx_rate_applied: number;
  total_amount_usd: number;
  amount_paid_usd: number;
  balance_due_usd: number;
  due_date?: string | null;
  notes?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export type SupplierPaymentStatus = 'posted' | 'reversed';

export interface SupplierPayment {
  id: string;
  client_op_id: string;
  payable_id: string;
  supplier_id: string;
  payment_method: string;
  currency_code: string;
  amount_paid: number;
  fx_rate_applied: number;
  amount_base_eq_usd: number;
  reference_code?: string | null;
  paid_at: string;
  status: SupplierPaymentStatus;
  created_by?: string | null;
  created_at: string;
}

export type ExpenseCategory =
  | 'flete'
  | 'servicios'
  | 'nomina'
  | 'mantenimiento'
  | 'impuestos'
  | 'otros';

export type ExpenseStatus =
  | 'pendiente'
  | 'pagado_anticipado'
  | 'abonado'
  | 'conciliado'
  | 'reversed';

export interface Expense {
  id: string;
  client_op_id: string;
  supplier_id?: string | null;
  payable_id?: string | null;
  category: ExpenseCategory;
  description: string;
  payment_method: string;
  currency_code: string;
  amount_original: number;
  fx_rate_applied: number;
  amount_base_eq_usd: number;
  reference_code?: string | null;
  status: ExpenseStatus;
  expense_date: string;
  created_by?: string | null;
  created_at: string;
}

export type CxpQueueOpType =
  | 'create_supplier'
  | 'create_purchase'
  | 'confirm_backorder'
  | 'create_payable'
  | 'apply_supplier_payment'
  | 'create_expense';

export type CxpQueueStatus = 'pending' | 'syncing' | 'error';

export interface CxpSyncQueueItem {
  id: string;
  client_op_id: string;
  op_type: CxpQueueOpType;
  entity_id: string;
  supplier_id?: string;
  payload: Record<string, unknown>;
  created_at: string;
  status: CxpQueueStatus;
  attempts: number;
  last_error?: string;
}
