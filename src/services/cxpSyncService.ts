import { db } from './db';
import { isSupabaseConfigured, supabase } from './supabaseClient';
import { redondear } from './currencyService';
import type {
  AccountPayable,
  AccountPayableStatus,
  CxpSyncQueueItem,
  Expense,
  ExpenseCategory,
  ExpenseStatus,
  Purchase,
  PurchaseItem,
  PurchaseType,
  Supplier,
  SupplierPayment,
} from '@/types';

export interface CrearProveedorInput {
  document: string;
  name: string;
  phone?: string;
  email?: string;
  notes?: string;
}

export interface CrearCompraInput {
  supplier_id: string;
  invoice_number: string;
  purchase_type: PurchaseType;
  currency_code?: string;
  fx_rate_applied: number;
  notes?: string;
  create_payable: boolean;
  due_date?: string;
  items: Array<{
    product_id: string;
    qty: number;
    unit_cost_usd: number;
    new_sale_price_usd?: number | null;
  }>;
}

export interface CrearCxpInput {
  supplier_id: string;
  reference_number: string;
  status: 'pendiente' | 'pagado_anticipado';
  currency_code?: string;
  fx_rate_applied: number;
  total_amount_usd: number;
  due_date?: string;
  notes?: string;
}

export interface RegistrarAbonoProveedorInput {
  payable_id: string;
  payment_method: string;
  currency_code: string;
  amount_paid: number;
  fx_rate_applied: number;
  amount_base_eq_usd: number;
  reference_code?: string;
}

export interface RegistrarGastoInput {
  supplier_id?: string | null;
  category: ExpenseCategory;
  description: string;
  payment_method: string;
  currency_code: string;
  amount_original: number;
  fx_rate_applied: number;
  amount_base_eq_usd: number;
  reference_code?: string;
  status: 'pendiente' | 'pagado_anticipado';
  expense_date?: string;
  allow_duplicate_ref?: boolean;
}

export interface ResultadoSyncCxp {
  procesadas: number;
  fallidas: number;
  pendientes: number;
  errores: string[];
}

/**
 * Política de costo: PROMEDIO PONDERADO si hay existencia previa > 0 y costo previo > 0;
 * en caso contrario, se asigna el ÚLTIMO COSTO.
 */
export function calcularCostoPromedioPonderado(
  stockActual: number,
  costoActual: number,
  qtyRecibida: number,
  unitCostUsd: number
): number {
  if (stockActual > 0 && costoActual > 0) {
    return redondear(
      (stockActual * costoActual + qtyRecibida * unitCostUsd) /
        Math.max(1, stockActual + qtyRecibida),
      2
    );
  }
  return redondear(unitCostUsd, 2);
}

class CxpSyncService {
  private syncEnCurso: Promise<ResultadoSyncCxp> | null = null;

  private notificarCambioCola(): void {
    window.dispatchEvent(new CustomEvent('pos:cxp-queue-changed'));
  }

  public async obtenerProveedoresLocal(): Promise<Supplier[]> {
    return db.suppliers.orderBy('name').toArray();
  }

  public async obtenerComprasLocal(): Promise<Purchase[]> {
    return db.purchases.orderBy('received_at').reverse().toArray();
  }

  public async obtenerItemsCompraLocal(purchaseId: string): Promise<PurchaseItem[]> {
    return db.purchase_items.where('purchase_id').equals(purchaseId).toArray();
  }

  public async obtenerCxpLocal(): Promise<AccountPayable[]> {
    const lista = await db.accounts_payable.toArray();
    return lista.sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  public async obtenerGastosLocal(): Promise<Expense[]> {
    return db.expenses.orderBy('expense_date').reverse().toArray();
  }

  public async obtenerColaCxp(): Promise<CxpSyncQueueItem[]> {
    return db.cxp_sync_queue.orderBy('created_at').toArray();
  }

  public async verificarReferenciaGastoDuplicada(
    referenceCode: string
  ): Promise<Expense[]> {
    const limpia = referenceCode.trim().toLowerCase();
    if (!limpia) return [];
    const [todos, cola] = await Promise.all([
      db.expenses.toArray(),
      db.cxp_sync_queue.where('op_type').equals('create_expense').toArray(),
    ]);
    const enDexie = todos.filter(
      (e) =>
        e.status !== 'reversed' &&
        (e.reference_code ?? '').trim().toLowerCase() === limpia
    );
    // Respaldo: gastos aún en cola offline cuyo registro local no esté en Dexie
    const idsLocales = new Set(enDexie.map((e) => e.id));
    const enCola = cola
      .filter(
        (q) =>
          !idsLocales.has(q.entity_id) &&
          String(q.payload.reference_code ?? '').trim().toLowerCase() === limpia
      )
      .map((q) => q.payload as unknown as Expense);
    return [...enDexie, ...enCola];
  }

  public async crearProveedor(input: CrearProveedorInput): Promise<Supplier> {
    const ahora = new Date().toISOString();
    const id = crypto.randomUUID();
    const clientOpId = crypto.randomUUID();
    const supplier: Supplier = {
      id,
      client_op_id: clientOpId,
      document: input.document.trim().toUpperCase(),
      name: input.name.trim(),
      phone: input.phone?.trim() ?? '',
      email: input.email?.trim() ?? '',
      notes: input.notes?.trim() || null,
      created_at: ahora,
      updated_at: ahora,
    };

    const queueItem: CxpSyncQueueItem = {
      id: crypto.randomUUID(),
      client_op_id: clientOpId,
      op_type: 'create_supplier',
      entity_id: id,
      supplier_id: id,
      payload: {
        id: supplier.id,
        client_op_id: supplier.client_op_id,
        document: supplier.document,
        name: supplier.name,
        phone: supplier.phone,
        email: supplier.email,
        notes: supplier.notes ?? '',
      },
      created_at: ahora,
      status: 'pending',
      attempts: 0,
    };

    await db.transaction('rw', [db.suppliers, db.cxp_sync_queue], async () => {
      await db.suppliers.put(supplier);
      await db.cxp_sync_queue.put(queueItem);
    });

    if (navigator.onLine && isSupabaseConfigured) {
      await this.procesarColaCxp();
    } else {
      this.notificarCambioCola();
    }

    return supplier;
  }

  /**
   * Registra recepción de compra o contra-pedido desacoplado del pago.
   * Si `purchase_type === 'stock_reception'`, suma stock y actualiza costo promedio ponderado en local.
   */
  public async registrarCompraRecepcion(input: CrearCompraInput): Promise<Purchase> {
    if (input.items.length === 0) {
      throw new Error('Agrega al menos un artículo a la factura de compra.');
    }

    const ahora = new Date().toISOString();
    const purchaseId = crypto.randomUUID();
    const clientOpId = crypto.randomUUID();
    const esContraPedido = input.purchase_type === 'backorder';
    const status = esContraPedido ? 'backorder_pending' : 'received';

    const items: PurchaseItem[] = input.items.map((i) => ({
      id: crypto.randomUUID(),
      purchase_id: purchaseId,
      product_id: i.product_id,
      qty: i.qty,
      unit_cost_usd: redondear(i.unit_cost_usd, 2),
      new_sale_price_usd:
        i.new_sale_price_usd !== undefined && i.new_sale_price_usd !== null
          ? redondear(i.new_sale_price_usd, 2)
          : null,
      line_total_usd: redondear(i.qty * i.unit_cost_usd, 2),
      is_backorder: esContraPedido,
    }));

    const totalUsd = redondear(
      items.reduce((acc, i) => acc + i.line_total_usd, 0),
      2
    );

    const purchase: Purchase = {
      id: purchaseId,
      client_op_id: clientOpId,
      supplier_id: input.supplier_id,
      invoice_number: input.invoice_number.trim(),
      purchase_type: input.purchase_type,
      status,
      currency_code: input.currency_code ?? 'USD',
      fx_rate_applied: input.fx_rate_applied,
      total_amount_usd: totalUsd,
      received_at: ahora,
      notes: input.notes?.trim() || null,
      synced_at: null,
      created_at: ahora,
    };

    const payableId = input.create_payable && totalUsd > 0 ? crypto.randomUUID() : null;
    const payableClientOpId = payableId ? crypto.randomUUID() : null;

    const queueItem: CxpSyncQueueItem = {
      id: crypto.randomUUID(),
      client_op_id: clientOpId,
      op_type: 'create_purchase',
      entity_id: purchaseId,
      supplier_id: input.supplier_id,
      payload: {
        id: purchase.id,
        client_op_id: purchase.client_op_id,
        supplier_id: purchase.supplier_id,
        invoice_number: purchase.invoice_number,
        purchase_type: purchase.purchase_type,
        status: purchase.status,
        currency_code: purchase.currency_code,
        fx_rate_applied: purchase.fx_rate_applied,
        total_amount_usd: purchase.total_amount_usd,
        received_at: purchase.received_at,
        notes: purchase.notes ?? '',
        create_payable: input.create_payable,
        payable_id: payableId ?? '',
        payable_client_op_id: payableClientOpId ?? '',
        due_date: input.due_date ?? '',
        items: items.map((it) => ({
          id: it.id,
          product_id: it.product_id,
          qty: it.qty,
          unit_cost_usd: it.unit_cost_usd,
          new_sale_price_usd: it.new_sale_price_usd ?? '',
        })),
      },
      created_at: ahora,
      status: 'pending',
      attempts: 0,
    };

    await db.transaction(
      'rw',
      [
        db.purchases,
        db.purchase_items,
        db.productos,
        db.accounts_payable,
        db.cxp_sync_queue,
      ],
      async () => {
        await db.purchases.put(purchase);
        await db.purchase_items.bulkPut(items);

        if (!esContraPedido) {
          for (const it of items) {
            const prod = await db.productos.get(it.product_id);
            if (prod) {
              const qtyInt = Math.round(it.qty);
              const nuevoCosto = calcularCostoPromedioPonderado(
                prod.stock,
                prod.costo_usd ?? 0,
                qtyInt,
                it.unit_cost_usd
              );
              await db.productos.update(it.product_id, {
                stock: prod.stock + qtyInt,
                costo_usd: nuevoCosto,
                precio_usd:
                  it.new_sale_price_usd !== null && it.new_sale_price_usd !== undefined
                    ? it.new_sale_price_usd
                    : prod.precio_usd,
                updated_at: ahora,
              });
            }
          }
        }

        if (payableId && payableClientOpId) {
          const ap: AccountPayable = {
            id: payableId,
            client_op_id: payableClientOpId,
            supplier_id: input.supplier_id,
            purchase_id: purchaseId,
            reference_number: purchase.invoice_number,
            status: 'pendiente',
            currency_code: purchase.currency_code,
            fx_rate_applied: purchase.fx_rate_applied,
            total_amount_usd: totalUsd,
            amount_paid_usd: 0,
            balance_due_usd: totalUsd,
            due_date: input.due_date || null,
            notes: purchase.notes,
            created_at: ahora,
            updated_at: ahora,
          };
          await db.accounts_payable.put(ap);
        }

        await db.cxp_sync_queue.put(queueItem);
      }
    );

    if (navigator.onLine && isSupabaseConfigured) {
      await this.procesarColaCxp();
    } else {
      this.notificarCambioCola();
    }

    return purchase;
  }

  public async confirmarRecepcionContraPedido(purchaseId: string): Promise<void> {
    const ahora = new Date().toISOString();
    const clientOpId = crypto.randomUUID();

    await db.transaction(
      'rw',
      [db.purchases, db.purchase_items, db.productos, db.cxp_sync_queue],
      async () => {
        const purchase = await db.purchases.get(purchaseId);
        if (!purchase) throw new Error('Contra-pedido no encontrado.');
        if (purchase.status === 'received') return;
        if (purchase.status !== 'backorder_pending') {
          throw new Error(`Estado inválido para confirmar: ${purchase.status}`);
        }

        const items = await db.purchase_items
          .where('purchase_id')
          .equals(purchaseId)
          .toArray();

        for (const it of items) {
          const prod = await db.productos.get(it.product_id);
          if (prod) {
            const qtyInt = Math.round(it.qty);
            const nuevoCosto = calcularCostoPromedioPonderado(
              prod.stock,
              prod.costo_usd ?? 0,
              qtyInt,
              it.unit_cost_usd
            );
            await db.productos.update(it.product_id, {
              stock: prod.stock + qtyInt,
              costo_usd: nuevoCosto,
              precio_usd:
                it.new_sale_price_usd !== null && it.new_sale_price_usd !== undefined
                  ? it.new_sale_price_usd
                  : prod.precio_usd,
              updated_at: ahora,
            });
          }
          await db.purchase_items.update(it.id, { is_backorder: false });
        }

        await db.purchases.update(purchaseId, {
          status: 'received',
          purchase_type: 'stock_reception',
          received_at: ahora,
        });

        await db.cxp_sync_queue.put({
          id: crypto.randomUUID(),
          client_op_id: clientOpId,
          op_type: 'confirm_backorder',
          entity_id: purchaseId,
          supplier_id: purchase.supplier_id,
          payload: {
            purchase_id: purchaseId,
            client_op_id: clientOpId,
          },
          created_at: ahora,
          status: 'pending',
          attempts: 0,
        });
      }
    );

    if (navigator.onLine && isSupabaseConfigured) {
      await this.procesarColaCxp();
    } else {
      this.notificarCambioCola();
    }
  }

  public async crearObligacionCxp(input: CrearCxpInput): Promise<AccountPayable> {
    const ahora = new Date().toISOString();
    const id = crypto.randomUUID();
    const clientOpId = crypto.randomUUID();
    const total = redondear(input.total_amount_usd, 2);
    const pagado = input.status === 'pagado_anticipado' ? total : 0;

    const ap: AccountPayable = {
      id,
      client_op_id: clientOpId,
      supplier_id: input.supplier_id,
      reference_number: input.reference_number.trim(),
      status: input.status,
      currency_code: input.currency_code ?? 'USD',
      fx_rate_applied: input.fx_rate_applied,
      total_amount_usd: total,
      amount_paid_usd: pagado,
      balance_due_usd: redondear(total - pagado, 2),
      due_date: input.due_date || null,
      notes: input.notes?.trim() || null,
      created_at: ahora,
      updated_at: ahora,
    };

    await db.transaction('rw', [db.accounts_payable, db.cxp_sync_queue], async () => {
      await db.accounts_payable.put(ap);
      await db.cxp_sync_queue.put({
        id: crypto.randomUUID(),
        client_op_id: clientOpId,
        op_type: 'create_payable',
        entity_id: id,
        supplier_id: input.supplier_id,
        payload: {
          mode: 'create_payable',
          id: ap.id,
          client_op_id: ap.client_op_id,
          supplier_id: ap.supplier_id,
          reference_number: ap.reference_number,
          status: ap.status,
          currency_code: ap.currency_code,
          fx_rate_applied: ap.fx_rate_applied,
          total_amount_usd: ap.total_amount_usd,
          due_date: ap.due_date ?? '',
          notes: ap.notes ?? '',
        },
        created_at: ahora,
        status: 'pending',
        attempts: 0,
      });
    });

    if (navigator.onLine && isSupabaseConfigured) {
      await this.procesarColaCxp();
    } else {
      this.notificarCambioCola();
    }

    return ap;
  }

  public async registrarAbonoProveedor(
    input: RegistrarAbonoProveedorInput
  ): Promise<SupplierPayment> {
    const ahora = new Date().toISOString();
    const payId = crypto.randomUUID();
    const clientOpId = crypto.randomUUID();
    const eqUsd = redondear(input.amount_base_eq_usd, 2);

    let payment!: SupplierPayment;

    await db.transaction(
      'rw',
      [db.accounts_payable, db.supplier_payments, db.cxp_sync_queue],
      async () => {
        const ap = await db.accounts_payable.get(input.payable_id);
        if (!ap) throw new Error('Obligación CxP no encontrada.');
        if (ap.status === 'voided' || ap.status === 'conciliado' || ap.status === 'pagado_anticipado') {
          throw new Error(`No se puede abonar una CxP en estado ${ap.status}.`);
        }
        if (redondear(ap.amount_paid_usd + eqUsd, 2) > ap.total_amount_usd) {
          throw new Error(
            `El abono (${eqUsd.toFixed(2)}) supera el saldo pendiente (${ap.balance_due_usd.toFixed(2)}).`
          );
        }

        payment = {
          id: payId,
          client_op_id: clientOpId,
          payable_id: ap.id,
          supplier_id: ap.supplier_id,
          payment_method: input.payment_method,
          currency_code: input.currency_code,
          amount_paid: redondear(input.amount_paid, 2),
          fx_rate_applied: input.fx_rate_applied,
          amount_base_eq_usd: eqUsd,
          reference_code: input.reference_code?.trim() || null,
          paid_at: ahora,
          status: 'posted',
          created_at: ahora,
        };

        const nuevoPagado = redondear(ap.amount_paid_usd + eqUsd, 2);
        const nuevoBalance = Math.max(0, redondear(ap.total_amount_usd - nuevoPagado, 2));
        const nuevoStatus: AccountPayableStatus =
          nuevoBalance === 0 ? 'conciliado' : 'abonado';

        await db.supplier_payments.put(payment);
        await db.accounts_payable.update(ap.id, {
          amount_paid_usd: nuevoPagado,
          balance_due_usd: nuevoBalance,
          status: nuevoStatus,
          updated_at: ahora,
        });
        await db.cxp_sync_queue.put({
          id: crypto.randomUUID(),
          client_op_id: clientOpId,
          op_type: 'apply_supplier_payment',
          entity_id: ap.id,
          supplier_id: ap.supplier_id,
          payload: {
            mode: 'apply_payment',
            id: payment.id,
            client_op_id: payment.client_op_id,
            payable_id: payment.payable_id,
            payment_method: payment.payment_method,
            currency_code: payment.currency_code,
            amount_paid: payment.amount_paid,
            fx_rate_applied: payment.fx_rate_applied,
            amount_base_eq_usd: payment.amount_base_eq_usd,
            reference_code: payment.reference_code ?? '',
            paid_at: payment.paid_at,
          },
          created_at: ahora,
          status: 'pending',
          attempts: 0,
        });
      }
    );

    if (navigator.onLine && isSupabaseConfigured) {
      await this.procesarColaCxp();
    } else {
      this.notificarCambioCola();
    }

    return payment;
  }

  public async registrarGastoDiario(input: RegistrarGastoInput): Promise<Expense> {
    const ref = input.reference_code?.trim() || null;
    if (ref && !input.allow_duplicate_ref) {
      const duplicados = await this.verificarReferenciaGastoDuplicada(ref);
      if (duplicados.length > 0) {
        throw new Error(
          `REFERENCIA_DUPLICADA: Ya existe ${duplicados.length} gasto(s) activo(s) con la referencia "${ref}".`
        );
      }
    }

    const ahora = new Date().toISOString();
    const id = crypto.randomUUID();
    const clientOpId = crypto.randomUUID();
    const expense: Expense = {
      id,
      client_op_id: clientOpId,
      supplier_id: input.supplier_id ?? null,
      category: input.category,
      description: input.description.trim(),
      payment_method: input.payment_method,
      currency_code: input.currency_code,
      amount_original: redondear(input.amount_original, 2),
      fx_rate_applied: input.fx_rate_applied,
      amount_base_eq_usd: redondear(input.amount_base_eq_usd, 2),
      reference_code: ref,
      status: input.status,
      expense_date: input.expense_date || ahora.slice(0, 10),
      created_at: ahora,
    };

    await db.transaction('rw', [db.expenses, db.cxp_sync_queue], async () => {
      await db.expenses.put(expense);
      await db.cxp_sync_queue.put({
        id: crypto.randomUUID(),
        client_op_id: clientOpId,
        op_type: 'create_expense',
        entity_id: id,
        supplier_id: input.supplier_id ?? undefined,
        payload: {
          id: expense.id,
          client_op_id: expense.client_op_id,
          supplier_id: expense.supplier_id ?? '',
          category: expense.category,
          description: expense.description,
          payment_method: expense.payment_method,
          currency_code: expense.currency_code,
          amount_original: expense.amount_original,
          fx_rate_applied: expense.fx_rate_applied,
          amount_base_eq_usd: expense.amount_base_eq_usd,
          reference_code: expense.reference_code ?? '',
          status: expense.status,
          expense_date: expense.expense_date,
          allow_duplicate_ref: Boolean(input.allow_duplicate_ref),
        },
        created_at: ahora,
        status: 'pending',
        attempts: 0,
      });
    });

    if (navigator.onLine && isSupabaseConfigured) {
      await this.procesarColaCxp();
    } else {
      this.notificarCambioCola();
    }

    return expense;
  }

  public async reversarOConciliarAdmin(
    targetType: 'expense' | 'payable',
    targetId: string,
    action: 'reconcile' | 'reverse',
    reason = 'Ajuste administrativo'
  ): Promise<void> {
    if (!navigator.onLine || !isSupabaseConfigured) {
      throw new Error('Se requiere conexión a internet para conciliar o reversar.');
    }

    const { data, error } = await supabase.rpc('rpc_reversar_o_conciliar_cxp', {
      p_target_type: targetType,
      p_target_id: targetId,
      p_action: action,
      p_reason: reason,
    });

    if (error) throw new Error(error.message);

    if (targetType === 'expense') {
      await db.expenses.update(targetId, {
        status: (data?.status as ExpenseStatus) ?? (action === 'reconcile' ? 'conciliado' : 'reversed'),
      });
    } else {
      await db.accounts_payable.update(targetId, {
        status: (data?.status as AccountPayableStatus) ?? (action === 'reconcile' ? 'conciliado' : 'voided'),
        ...(action === 'reverse' ? { balance_due_usd: 0 } : {}),
      });
    }
  }

  public async procesarColaCxp(): Promise<ResultadoSyncCxp> {
    if (this.syncEnCurso) return this.syncEnCurso;
    this.syncEnCurso = this.ejecutarColaOrdenada().finally(() => {
      this.syncEnCurso = null;
    });
    return this.syncEnCurso;
  }

  private async ejecutarColaOrdenada(): Promise<ResultadoSyncCxp> {
    const cola = await db.cxp_sync_queue.orderBy('created_at').toArray();
    if (cola.length === 0) {
      return { procesadas: 0, fallidas: 0, pendientes: 0, errores: [] };
    }

    if (!navigator.onLine || !isSupabaseConfigured) {
      return {
        procesadas: 0,
        fallidas: 0,
        pendientes: cola.length,
        errores: ['Sin conexión a internet'],
      };
    }

    let procesadas = 0;
    let fallidas = 0;
    const errores: string[] = [];
    const proveedoresBloqueados = new Set<string>();
    const entidadesBloqueadas = new Set<string>();

    for (const item of cola) {
      if (
        (item.supplier_id && proveedoresBloqueados.has(item.supplier_id)) ||
        entidadesBloqueadas.has(item.entity_id)
      ) {
        continue;
      }

      await db.cxp_sync_queue.update(item.id, { status: 'syncing' });

      try {
        let errorMsg: string | null = null;

        if (item.op_type === 'create_supplier') {
          const { error } = await supabase.rpc('rpc_crear_proveedor', {
            p_payload: item.payload,
          });
          errorMsg = error?.message ?? null;
        } else if (item.op_type === 'create_purchase') {
          const { error } = await supabase.rpc('rpc_registrar_compra_recepcion', {
            p_payload: item.payload,
          });
          errorMsg = error?.message ?? null;
        } else if (item.op_type === 'confirm_backorder') {
          const { error } = await supabase.rpc('rpc_confirmar_recepcion_contrapedido', {
            p_purchase_id: item.payload.purchase_id,
            p_client_op_id: item.payload.client_op_id,
          });
          errorMsg = error?.message ?? null;
        } else if (
          item.op_type === 'create_payable' ||
          item.op_type === 'apply_supplier_payment'
        ) {
          const { error } = await supabase.rpc('rpc_registrar_cxp_o_abono', {
            p_payload: item.payload,
          });
          errorMsg = error?.message ?? null;
        } else if (item.op_type === 'create_expense') {
          const { error } = await supabase.rpc('rpc_registrar_gasto_diario', {
            p_payload: item.payload,
          });
          errorMsg = error?.message ?? null;
        }

        if (errorMsg) {
          throw new Error(errorMsg);
        }

        await db.cxp_sync_queue.delete(item.id);
        procesadas += 1;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Error sincronizando operación CxP';
        fallidas += 1;
        errores.push(`${item.op_type}: ${msg}`);
        entidadesBloqueadas.add(item.entity_id);
        if (item.supplier_id && item.op_type === 'create_supplier') {
          proveedoresBloqueados.add(item.supplier_id);
        }

        await db.cxp_sync_queue.update(item.id, {
          status: 'error',
          attempts: item.attempts + 1,
          last_error: msg,
        });
      }
    }

    const pendientes = await db.cxp_sync_queue.count();
    this.notificarCambioCola();
    return { procesadas, fallidas, pendientes, errores };
  }

  public async refrescarCacheCxpDesdeSupabase(esAdmin: boolean): Promise<void> {
    if (!navigator.onLine || !isSupabaseConfigured) return;

    const cola = await db.cxp_sync_queue.toArray();
    const entidadesPendientes = new Set(cola.map((q) => q.entity_id));

    const expRes = await supabase
      .from('expenses')
      .select('*')
      .order('expense_date', { ascending: false })
      .limit(200);

    if (!expRes.error && expRes.data) {
      const seguros = (expRes.data as Expense[]).filter(
        (e) => !entidadesPendientes.has(e.id)
      );
      if (seguros.length > 0) await db.expenses.bulkPut(seguros);
    }

    if (!esAdmin) return;

    const [supRes, purRes, purItemsRes, apRes, payRes] = await Promise.all([
      supabase.from('suppliers').select('*').order('name'),
      supabase.from('purchases').select('*').order('received_at', { ascending: false }).limit(200),
      supabase.from('purchase_items').select('*').limit(1000),
      supabase.from('accounts_payable').select('*').order('created_at', { ascending: false }).limit(200),
      supabase.from('supplier_payments').select('*').order('paid_at', { ascending: false }).limit(300),
    ]);

    await db.transaction(
      'rw',
      [db.suppliers, db.purchases, db.purchase_items, db.accounts_payable, db.supplier_payments],
      async () => {
        if (!supRes.error && supRes.data) {
          await db.suppliers.bulkPut(
            (supRes.data as Supplier[]).filter((s) => !entidadesPendientes.has(s.id))
          );
        }
        if (!purRes.error && purRes.data) {
          await db.purchases.bulkPut(
            (purRes.data as Purchase[]).filter((p) => !entidadesPendientes.has(p.id))
          );
        }
        if (!purItemsRes.error && purItemsRes.data) {
          await db.purchase_items.bulkPut(
            (purItemsRes.data as PurchaseItem[]).filter(
              (pi) => !entidadesPendientes.has(pi.purchase_id)
            )
          );
        }
        if (!apRes.error && apRes.data) {
          await db.accounts_payable.bulkPut(
            (apRes.data as AccountPayable[]).filter((ap) => !entidadesPendientes.has(ap.id))
          );
        }
        if (!payRes.error && payRes.data) {
          await db.supplier_payments.bulkPut(
            (payRes.data as SupplierPayment[]).filter(
              (sp) => !entidadesPendientes.has(sp.payable_id)
            )
          );
        }
      }
    );
  }
}

export const cxpSyncService = new CxpSyncService();
