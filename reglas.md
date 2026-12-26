# Especificación Técnica: `pos-repuestos` (PWA Offline-First)

## 1. Stack y enfoque
- **Frontend:** React, Vite, TypeScript, Tailwind CSS.
- **Offline-first:** Workbox + IndexedDB (cola de sincronización idempotente).
- **Backend / DB:** Supabase (PostgreSQL, Auth, RLS, RPC/triggers).
- **Principio clave:** Cero mutación destructiva de facturas emitidas; toda operación local lleva `client_op_id` (UUID).

## 2. Módulos del sistema
1. **Caja y POS:** venta rápida (código de barras, OEM, alterno, marca, nombre), multimoneda (USD, Bs a tasa BCV, COP, Pago Móvil, Zelle, USDT, mixtos), cotizaciones -> venta, arqueo/cortes X y Z, devoluciones/anulaciones.
2. **Inventario y Catálogo:** SKU, OEM, códigos alternos, ubicación física, compatibilidad vehicular (marca/modelo/año/motor), stock mínimo, kardex, ajustes de inventario, recepción rápida y contra-pedido desacoplado del pago.
3. **Compras y Proveedores (separado de CxP):** directorio, facturas de compra (actualiza costo y precios sin obligar a registrar pago en el mismo paso).
4. **Cuentas por Pagar (CxP) y Gastos:** estados (`pendiente`, `pagado_anticipado`, `abonado`, `conciliado`), registro de transferencias/gastos diarios sin duplicar entrada de inventario.
5. **Clientes y CxC:** listas de precios (natural, mecánico, mayorista), crédito, abonos/cobros, devoluciones y notas de crédito vinculadas a factura específica, reporte por factura para vendedores.
6. **Reportes y Dashboard:** ventas, margen real, valoración de inventario, logs de auditoría.
7. **Configuración y Seguridad:** tasa BCV (con historial), RBAC (admin, cajero/vendedor, almacenista), widget de estado de sincronización (online/offline, cola pendiente, forzar sync).

## 3. Reglas de negocio críticas (CxC, devoluciones y cobros)
- **Prohibido FIFO ciego por defecto:** Toda devolución o nota de crédito debe requerir `invoice_id` explícita (solo admin con motivo puede emitir anticipo/saldo a favor).
- **Tope por factura:** `notas_aplicadas + abonos_aplicados <= total_original` (salvo reverso auditado).
- **Congelamiento FX:** Guardar `currency_code`, `fx_rate_applied` y montos base/ref en cada documento; al abonar o emitir nota, registrar la tasa del movimiento sin reescribir la factura original.
- **Anulación vs. Devolución:** `voided` para reverso limpio; `credit_note` con `restock_items` para devoluciones parciales o posteriores.
- **Nunca borrar historial:** Reversos mediante contra-asiento (`reversed`).

## 4. Estados
- **Facturas (`invoices`):** `draft`, `issued`, `partially_paid`, `paid`, `overdue`, `voided`.
- **Notas/Devoluciones (`credit_notes`):** `draft`, `issued`, `applied`, `voided`.
- **Cobros (`payments`):** `pending_sync`, `posted`, `reversed`.
- **Asignaciones (`payment_allocations`):** `active`, `reversed`.

## 5. Esquema SQL base (Supabase / PostgreSQL)
```sql
create table invoices (
  id uuid primary key default gen_random_uuid(),
  client_op_id uuid unique not null,
  customer_id uuid not null references customers(id),
  seller_id uuid references profiles(id),
  invoice_number text unique not null,
  issued_at timestamptz not null,
  due_date date,
  status text not null check (status in ('draft','issued','partially_paid','paid','overdue','voided')),
  currency_code text not null default 'USD',
  fx_rate_applied numeric(18,6) not null,
  subtotal_original numeric(14,2) not null,
  tax_original numeric(14,2) not null default 0,
  total_original numeric(14,2) not null,
  balance_due numeric(14,2) not null,
  notes text,
  synced_at timestamptz,
  created_at timestamptz not null default now()
);

create table credit_notes (
  id uuid primary key default gen_random_uuid(),
  client_op_id uuid unique not null,
  invoice_id uuid not null references invoices(id),
  customer_id uuid not null references customers(id),
  note_number text unique not null,
  reason text not null,
  restock_items boolean not null default true,
  status text not null check (status in ('draft','issued','applied','voided')),
  currency_code text not null default 'USD',
  fx_rate_applied numeric(18,6) not null,
  amount_total numeric(14,2) not null,
  issued_at timestamptz not null,
  created_by uuid references profiles(id),
  created_at timestamptz not null default now()
);

create table credit_note_items (
  id uuid primary key default gen_random_uuid(),
  credit_note_id uuid not null references credit_notes(id) on delete cascade,
  invoice_item_id uuid references invoice_items(id),
  product_id uuid not null references products(id),
  qty numeric(14,3) not null check (qty > 0),
  unit_price numeric(14,2) not null,
  line_total numeric(14,2) not null
);

create table payments (
  id uuid primary key default gen_random_uuid(),
  client_op_id uuid unique not null,
  customer_id uuid not null references customers(id),
  payment_method text not null,
  currency_code text not null,
  amount_received numeric(14,2) not null,
  fx_rate_applied numeric(18,6) not null,
  amount_base_eq numeric(14,2) not null,
  reference_code text,
  received_at timestamptz not null,
  status text not null check (status in ('pending_sync','posted','reversed')),
  created_by uuid references profiles(id),
  created_at timestamptz not null default now()
);

create table payment_allocations (
  id uuid primary key default gen_random_uuid(),
  client_op_id uuid unique not null,
  target_type text not null check (target_type in ('payment','credit_note')),
  source_id uuid not null,
  invoice_id uuid not null references invoices(id),
  amount_applied numeric(14,2) not null check (amount_applied > 0),
  status text not null check (status in ('active','reversed')),
  applied_at timestamptz not null default now(),
  created_by uuid references profiles(id)
);

create index idx_invoices_customer_status_date on invoices (customer_id, status, issued_at desc);
create index idx_allocations_invoice on payment_allocations (invoice_id) where status = 'active';