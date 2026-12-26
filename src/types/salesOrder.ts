import type { CanalVenta } from './sale';

export type SalesOrderStatus = 'pending_billing' | 'billed' | 'cancelled';

export interface SalesOrder {
  id: string;
  client_op_id: string;
  order_number: string;
  vendedor_id: string;
  vendedor_email: string;
  vendedor_name: string;
  canal_venta: CanalVenta;
  status: SalesOrderStatus;
  customer_id?: string | null;
  customer_name: string;
  customer_id_number: string;
  customer_phone: string;
  subtotal_usd: number;
  notes?: string | null;
  converted_sale_id?: string | null;
  converted_invoice_id?: string | null;
  created_at: string;
  updated_at: string;
  pending_sync?: boolean;
}

export interface SalesOrderItem {
  id: string;
  sales_order_id: string;
  product_id: string;
  qty: number;
  unit_price_usd: number;
  subtotal_usd: number;
}

export type SalesOrderSyncOpType = 'create_order' | 'cancel_order' | 'mark_billed';

export interface SalesOrderSyncQueueItem {
  id: string;
  client_op_id: string;
  op_type: SalesOrderSyncOpType;
  entity_id: string;
  payload: Record<string, unknown>;
  status: 'pending' | 'error';
  attempts: number;
  last_error?: string;
  created_at: string;
}

export interface VendedorPerfil {
  id: string;
  email: string;
  rol: 'admin' | 'cajero' | 'vendedor';
  display_name?: string | null;
  comision_pct: number;
}
