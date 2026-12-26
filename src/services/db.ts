import Dexie, { type Table } from 'dexie';
import type {
  AccountPayable,
  CashSession,
  CreditNote,
  CreditNoteItem,
  Customer,
  CxcSyncQueueItem,
  CxpSyncQueueItem,
  Expense,
  Invoice,
  InvoiceItem,
  Payment,
  PaymentAllocation,
  PosSyncQueueItem,
  Producto,
  Purchase,
  PurchaseItem,
  Quote,
  QuoteItem,
  RolUsuario,
  SalePaymentLine,
  SalesOrder,
  SalesOrderItem,
  SalesOrderSyncQueueItem,
  Supplier,
  SupplierPayment,
  TasaCambio,
  VendedorPerfil,
  VentaPendiente,
} from '@/types';

export interface AuthCacheLocal {
  id: string;
  email: string;
  rol: RolUsuario;
  updated_at: string;
}

/**
 * Base de datos local IndexedDB (Dexie.js) para operación 100% offline-first.
 * v6: Elimina el store `tasa_cop` dejando exclusivamente USD y VES.
 */
export class PosOfflineDatabase extends Dexie {
  productos!: Table<Producto, string>;
  tasa_cambio!: Table<TasaCambio, number>;
  ventas_pendientes!: Table<VentaPendiente, string>;
  auth_cache!: Table<AuthCacheLocal, string>;
  sales_orders!: Table<SalesOrder, string>;
  sales_order_items!: Table<SalesOrderItem, string>;
  sales_order_sync_queue!: Table<SalesOrderSyncQueueItem, string>;
  vendedores_cache!: Table<VendedorPerfil, string>;

  // Slice 1: CxC
  customers!: Table<Customer, string>;
  invoices!: Table<Invoice, string>;
  invoice_items!: Table<InvoiceItem, string>;
  credit_notes!: Table<CreditNote, string>;
  credit_note_items!: Table<CreditNoteItem, string>;
  payments!: Table<Payment, string>;
  payment_allocations!: Table<PaymentAllocation, string>;
  cxc_sync_queue!: Table<CxcSyncQueueItem, string>;

  // Slice 2: Compras / Recepción / CxP / Gastos
  suppliers!: Table<Supplier, string>;
  purchases!: Table<Purchase, string>;
  purchase_items!: Table<PurchaseItem, string>;
  accounts_payable!: Table<AccountPayable, string>;
  supplier_payments!: Table<SupplierPayment, string>;
  expenses!: Table<Expense, string>;
  cxp_sync_queue!: Table<CxpSyncQueueItem, string>;

  // Slice 3: Caja/POS Bimoneda (USD/VES), Cotizaciones y Cortes X/Z
  sale_payments_local!: Table<SalePaymentLine, string>;
  quotes!: Table<Quote, string>;
  quote_items!: Table<QuoteItem, string>;
  cash_sessions!: Table<CashSession, string>;
  pos_sync_queue!: Table<PosSyncQueueItem, string>;

  constructor() {
    super('pos_repuestos_offline_db');

    this.version(1).stores({
      productos: 'id, codigo, nombre, stock, updated_at',
      tasa_cambio: 'id, fecha_actualizacion',
      ventas_pendientes: 'id, created_at, estado_sincronizacion, intentos_sync',
    });

    this.version(2).stores({
      productos: 'id, codigo, nombre, stock, updated_at',
      tasa_cambio: 'id, fecha_actualizacion',
      ventas_pendientes: 'id, created_at, estado_sincronizacion, intentos_sync',
      auth_cache: 'id, updated_at',
    });

    this.version(3).stores({
      productos: 'id, codigo, nombre, stock, updated_at',
      tasa_cambio: 'id, fecha_actualizacion',
      ventas_pendientes: 'id, created_at, estado_sincronizacion, intentos_sync',
      auth_cache: 'id, updated_at',
      customers: 'id, &client_op_id, document, name',
      invoices: 'id, &client_op_id, [customer_id+status], invoice_number, issued_at',
      invoice_items: 'id, invoice_id, product_id',
      credit_notes: 'id, &client_op_id, invoice_id, [customer_id+status], issued_at',
      credit_note_items: 'id, credit_note_id, invoice_item_id, product_id',
      payments: 'id, &client_op_id, [customer_id+status], received_at',
      payment_allocations: 'id, &client_op_id, invoice_id, source_id, status',
      cxc_sync_queue: 'id, &client_op_id, created_at, op_type, invoice_id, status, attempts',
    });

    this.version(4).stores({
      productos: 'id, codigo, nombre, stock, updated_at',
      tasa_cambio: 'id, fecha_actualizacion',
      ventas_pendientes: 'id, created_at, estado_sincronizacion, intentos_sync',
      auth_cache: 'id, updated_at',
      customers: 'id, &client_op_id, document, name',
      invoices: 'id, &client_op_id, [customer_id+status], invoice_number, issued_at',
      invoice_items: 'id, invoice_id, product_id',
      credit_notes: 'id, &client_op_id, invoice_id, [customer_id+status], issued_at',
      credit_note_items: 'id, credit_note_id, invoice_item_id, product_id',
      payments: 'id, &client_op_id, [customer_id+status], received_at',
      payment_allocations: 'id, &client_op_id, invoice_id, source_id, status',
      cxc_sync_queue: 'id, &client_op_id, created_at, op_type, invoice_id, status, attempts',
      suppliers: 'id, &client_op_id, document, name',
      purchases: 'id, &client_op_id, [supplier_id+status], invoice_number, received_at',
      purchase_items: 'id, purchase_id, product_id',
      accounts_payable: 'id, &client_op_id, [supplier_id+status], purchase_id, due_date',
      supplier_payments: 'id, &client_op_id, payable_id, [supplier_id+status], paid_at',
      expenses: 'id, &client_op_id, status, category, reference_code, expense_date',
      cxp_sync_queue: 'id, &client_op_id, created_at, op_type, entity_id, supplier_id, status, attempts',
    });

    this.version(5).stores({
      productos: 'id, codigo, oem_code, alt_code, brand, nombre, stock, updated_at',
      tasa_cambio: 'id, fecha_actualizacion',
      tasa_cop: 'id, fecha_actualizacion',
      ventas_pendientes: 'id, cash_session_id, created_at, estado_sincronizacion, intentos_sync',
      auth_cache: 'id, updated_at',
      customers: 'id, &client_op_id, document, name',
      invoices: 'id, &client_op_id, [customer_id+status], invoice_number, issued_at',
      invoice_items: 'id, invoice_id, product_id',
      credit_notes: 'id, &client_op_id, invoice_id, [customer_id+status], issued_at',
      credit_note_items: 'id, credit_note_id, invoice_item_id, product_id',
      payments: 'id, &client_op_id, [customer_id+status], received_at',
      payment_allocations: 'id, &client_op_id, invoice_id, source_id, status',
      cxc_sync_queue: 'id, &client_op_id, created_at, op_type, invoice_id, status, attempts',
      suppliers: 'id, &client_op_id, document, name',
      purchases: 'id, &client_op_id, [supplier_id+status], invoice_number, received_at',
      purchase_items: 'id, purchase_id, product_id',
      accounts_payable: 'id, &client_op_id, [supplier_id+status], purchase_id, due_date',
      supplier_payments: 'id, &client_op_id, payable_id, [supplier_id+status], paid_at',
      expenses: 'id, &client_op_id, status, category, reference_code, expense_date',
      cxp_sync_queue: 'id, &client_op_id, created_at, op_type, entity_id, supplier_id, status, attempts',
      sale_payments_local: 'id, venta_id, payment_method, currency_code',
      quotes: 'id, &client_op_id, quote_number, status, created_at',
      quote_items: 'id, quote_id, product_id',
      cash_sessions: 'id, &client_op_id, status, opened_at',
      pos_sync_queue: 'id, &client_op_id, created_at, op_type, entity_id, status, attempts',
    });

    this.version(6).stores({
      tasa_cop: null,
    });

    this.version(7).stores({
      sales_orders: 'id, &client_op_id, [vendedor_id+status], status, created_at',
      sales_order_items: 'id, sales_order_id, product_id',
      sales_order_sync_queue: 'id, &client_op_id, created_at, op_type, entity_id, status, attempts',
      vendedores_cache: 'id, rol, email',
    });
  }
}

export const db = new PosOfflineDatabase();
