import { db } from './db';
import { isSupabaseConfigured, supabase } from './supabaseClient';
import { calcularTotalFacturaCredito, redondear } from './currencyService';
import type {
  CreditNote,
  CreditNoteItem,
  Customer,
  CustomerPriceTier,
  CustomerStatementRow,
  CxcSyncQueueItem,
  Invoice,
  InvoiceItem,
  InvoiceStatus,
  Payment,
  PaymentAllocation,
} from '@/types';

export interface CrearClienteInput {
  document: string;
  name: string;
  phone?: string;
  price_tier?: CustomerPriceTier;
  credit_limit_usd?: number;
  created_by?: string | null;
}

export interface CrearFacturaCxcInput {
  customer_id: string;
  seller_id?: string | null;
  canal_venta?: 'mercadolibre' | 'tienda';
  sales_order_id?: string | null;
  comision_vendedor_pct?: number;
  invoice_number?: string;
  due_date?: string;
  currency_code?: string;
  fx_rate_applied: number;
  payment_currency_mode?: 'USD' | 'VES';
  ves_surcharge_pct?: number;
  credit_days?: number;
  notes?: string;
  items: Array<{
    product_id: string;
    qty: number;
    unit_price: number;
  }>;
}

export interface MovimientoFacturaHistorial {
  id: string;
  invoice_id: string;
  fecha: string;
  tipo: 'emision' | 'abono' | 'nota_credito' | 'reverso';
  descripcion: string;
  metodo?: string;
  moneda?: string;
  fx_rate?: number;
  referencia?: string;
  monto_usd: number;
  estado: string;
}

export interface ResumenClienteCartera {
  customer_id: string;
  customer_name: string;
  customer_document: string;
  customer_phone: string;
  credit_limit_usd: number;
  facturas_totales: number;
  facturas_con_deuda: number;
  facturas_pagadas: number;
  total_facturado_usd: number;
  total_abonado_usd: number;
  total_notas_usd: number;
  saldo_pendiente_usd: number;
  estado_cartera: 'con_deuda' | 'abonado_parcial' | 'cancelado';
}

export interface RegistrarAbonoCxcInput {
  invoice_id: string;
  payment_method: string;
  currency_code: string;
  amount_received: number;
  fx_rate_applied: number;
  amount_base_eq: number;
  reference_code?: string;
}

export interface RegistrarNotaCreditoCxcInput {
  invoice_id: string;
  reason: string;
  restock_items: boolean;
  fx_rate_applied: number;
  items: Array<{
    invoice_item_id?: string;
    product_id: string;
    qty: number;
    unit_price: number;
  }>;
}

export interface ResultadoSyncCxc {
  procesadas: number;
  fallidas: number;
  pendientes: number;
  errores: string[];
}

class CxcSyncService {
  private syncEnCurso: Promise<ResultadoSyncCxc> | null = null;

  public async obtenerClientesLocal(vendedorId?: string): Promise<Customer[]> {
    if (vendedorId !== undefined && !vendedorId.trim()) {
      return [];
    }
    const lista = await db.customers.orderBy('name').toArray();
    if (vendedorId) {
      return lista.filter((c) => c.created_by === vendedorId);
    }
    return lista;
  }

  public async obtenerItemsFacturaLocal(invoiceId: string): Promise<InvoiceItem[]> {
    return db.invoice_items.where('invoice_id').equals(invoiceId).toArray();
  }

  public async obtenerFacturasClientePorEstado(
    customerId: string,
    status: InvoiceStatus
  ): Promise<Invoice[]> {
    return db.invoices.where('[customer_id+status]').equals([customerId, status]).toArray();
  }

  public async contarColaCxcPendiente(): Promise<number> {
    return db.cxc_sync_queue.count();
  }

  public async obtenerColaCxc(): Promise<CxcSyncQueueItem[]> {
    return db.cxc_sync_queue.orderBy('created_at').toArray();
  }

  public async crearCliente(input: CrearClienteInput): Promise<Customer> {
    const ahora = new Date().toISOString();
    const cliente: Customer = {
      id: crypto.randomUUID(),
      client_op_id: crypto.randomUUID(),
      document: input.document.trim().toUpperCase(),
      name: input.name.trim(),
      phone: input.phone?.trim() ?? '',
      price_tier: input.price_tier ?? 'natural',
      credit_limit_usd: redondear(input.credit_limit_usd ?? 0, 2),
      created_by: input.created_by ?? null,
      created_at: ahora,
      updated_at: ahora,
    };

    if (navigator.onLine && isSupabaseConfigured) {
      const payload = {
        id: cliente.id,
        client_op_id: cliente.client_op_id,
        document: cliente.document,
        name: cliente.name,
        phone: cliente.phone,
        price_tier: cliente.price_tier,
        credit_limit_usd: cliente.credit_limit_usd,
        ...(cliente.created_by ? { created_by: cliente.created_by } : {}),
      };

      const query = cliente.created_by
        ? supabase.from('customers').insert(payload).select().single()
        : supabase
            .from('customers')
            .upsert(payload, { onConflict: 'document' })
            .select()
            .single();

      const { data, error } = await query;

      if (error) {
        if (error.code === '23505') {
          throw new Error(
            `Ya existe un cliente registrado con el documento ${cliente.document}.`
          );
        }
        throw new Error(`No se pudo guardar cliente: ${error.message}`);
      }

      const guardado = data as Customer;
      await db.customers.put(guardado);
      return guardado;
    }

    await db.customers.put(cliente);
    return cliente;
  }

  /**
   * Emite una factura CxC offline-first con `client_op_id` único y descuento optimista de stock.
   */
  public async registrarFacturaCredito(input: CrearFacturaCxcInput): Promise<Invoice> {
    if (input.items.length === 0) {
      throw new Error('La factura debe tener al menos un artículo.');
    }

    const ahora = new Date().toISOString();
    const invoiceId = crypto.randomUUID();
    const clientOpId = crypto.randomUUID();
    const numeroGenerado =
      input.invoice_number?.trim() ||
      `FAC-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${invoiceId
        .slice(0, 4)
        .toUpperCase()}`;

    const items: InvoiceItem[] = input.items.map((item) => ({
      id: crypto.randomUUID(),
      invoice_id: invoiceId,
      product_id: item.product_id,
      qty: item.qty,
      unit_price: redondear(item.unit_price, 2),
      line_total: redondear(item.qty * item.unit_price, 2),
    }));

    const subtotal = redondear(
      items.reduce((acc, i) => acc + i.line_total, 0),
      2
    );

    const payMode = input.payment_currency_mode ?? 'USD';
    const calculoCredito = calcularTotalFacturaCredito({
      subtotalUsd: subtotal,
      paymentCurrencyMode: payMode,
      margenVesPct: input.ves_surcharge_pct,
    });

    const comPct = redondear(Math.max(0, input.comision_vendedor_pct ?? 0), 2);
    const comUsd = input.seller_id
      ? redondear((calculoCredito.totalOriginalUsd * comPct) / 100, 2)
      : 0;

    const invoice: Invoice = {
      id: invoiceId,
      client_op_id: clientOpId,
      customer_id: input.customer_id,
      seller_id: input.seller_id ?? null,
      invoice_number: numeroGenerado,
      issued_at: ahora,
      due_date: input.due_date || null,
      status: 'issued',
      currency_code: input.currency_code ?? 'USD',
      fx_rate_applied: input.fx_rate_applied,
      subtotal_original: calculoCredito.subtotalUsd,
      tax_original: calculoCredito.recargoUsd,
      total_original: calculoCredito.totalOriginalUsd,
      balance_due: calculoCredito.totalOriginalUsd,
      payment_currency_mode: payMode,
      ves_surcharge_pct: calculoCredito.vesSurchargePct,
      credit_days: input.credit_days ?? 0,
      canal_venta: input.canal_venta ?? 'tienda',
      sales_order_id: input.sales_order_id ?? null,
      comision_vendedor_pct: comPct,
      comision_vendedor_usd: comUsd,
      notes: input.notes?.trim() || null,
      synced_at: null,
      created_at: ahora,
    };

    const queueItem: CxcSyncQueueItem = {
      id: crypto.randomUUID(),
      client_op_id: clientOpId,
      op_type: 'create_invoice',
      invoice_id: invoiceId,
      customer_id: input.customer_id,
      payload: {
        id: invoice.id,
        client_op_id: invoice.client_op_id,
        customer_id: invoice.customer_id,
        seller_id: invoice.seller_id ?? '',
        invoice_number: invoice.invoice_number,
        issued_at: invoice.issued_at,
        due_date: invoice.due_date ?? '',
        status: invoice.status,
        currency_code: invoice.currency_code,
        fx_rate_applied: invoice.fx_rate_applied,
        subtotal_original: invoice.subtotal_original,
        tax_original: invoice.tax_original,
        total_original: invoice.total_original,
        payment_currency_mode: invoice.payment_currency_mode,
        ves_surcharge_pct: invoice.ves_surcharge_pct,
        credit_days: invoice.credit_days,
        canal_venta: invoice.canal_venta,
        sales_order_id: invoice.sales_order_id ?? '',
        comision_vendedor_pct: invoice.comision_vendedor_pct,
        comision_vendedor_usd: invoice.comision_vendedor_usd,
        notes: invoice.notes ?? '',
        items: items.map((i) => ({
          id: i.id,
          product_id: i.product_id,
          qty: i.qty,
          unit_price: i.unit_price,
          line_total: i.line_total,
        })),
      },
      created_at: ahora,
      status: 'pending',
      attempts: 0,
    };

    await db.transaction(
      'rw',
      [db.invoices, db.invoice_items, db.productos, db.cxc_sync_queue],
      async () => {
        await db.invoices.put(invoice);
        await db.invoice_items.bulkPut(items);
        await db.cxc_sync_queue.put(queueItem);

        for (const item of items) {
          const prod = await db.productos.get(item.product_id);
          if (prod) {
            await db.productos.update(item.product_id, {
              stock: Math.max(0, prod.stock - Math.round(item.qty)),
              updated_at: ahora,
            });
          }
        }
      }
    );

    if (navigator.onLine && isSupabaseConfigured) {
      await this.procesarColaCxc();
      const actualizada = await db.invoices.get(invoiceId);
      window.dispatchEvent(new CustomEvent('pos:cxc-queue-changed'));
      if (actualizada) return actualizada;
    }

    window.dispatchEvent(new CustomEvent('pos:cxc-queue-changed'));
    return invoice;
  }

  /**
   * Registra un abono explícito sobre `invoice_id` (prohibido FIFO ciego).
   * Congela la tasa de cambio en el cobro sin mutar la factura original.
   */
  public async registrarAbono(input: RegistrarAbonoCxcInput): Promise<PaymentAllocation> {
    if (!input.invoice_id) {
      throw new Error('Debes seleccionar explícitamente una factura (invoice_id).');
    }

    const ahora = new Date().toISOString();
    const paymentId = crypto.randomUUID();
    const paymentClientOpId = crypto.randomUUID();
    const allocId = crypto.randomUUID();
    const allocClientOpId = crypto.randomUUID();
    const amountApplied = redondear(input.amount_base_eq, 2);

    if (amountApplied <= 0) {
      throw new Error('El monto aplicado debe ser mayor a 0.');
    }

    let allocation!: PaymentAllocation;

    await db.transaction(
      'rw',
      [db.invoices, db.payments, db.payment_allocations, db.cxc_sync_queue],
      async () => {
        const invoice = await db.invoices.get(input.invoice_id);
        if (!invoice) {
          throw new Error('La factura seleccionada no existe en caché local.');
        }
        if (invoice.status === 'voided' || invoice.status === 'draft') {
          throw new Error(`No se puede abonar a una factura en estado ${invoice.status}.`);
        }

        const activas = await db.payment_allocations
          .where('invoice_id')
          .equals(invoice.id)
          .filter((a) => a.status === 'active')
          .toArray();

        const yaAplicado = redondear(
          activas.reduce((acc, a) => acc + a.amount_applied, 0),
          2
        );

        if (redondear(yaAplicado + amountApplied, 2) > invoice.total_original) {
          throw new Error(
            `El abono (${amountApplied.toFixed(2)}) supera el saldo pendiente (${invoice.balance_due.toFixed(2)}).`
          );
        }

        const payment: Payment = {
          id: paymentId,
          client_op_id: paymentClientOpId,
          customer_id: invoice.customer_id,
          payment_method: input.payment_method,
          currency_code: input.currency_code,
          amount_received: redondear(input.amount_received, 2),
          fx_rate_applied: input.fx_rate_applied,
          amount_base_eq: amountApplied,
          reference_code: input.reference_code?.trim() || null,
          received_at: ahora,
          status: navigator.onLine ? 'posted' : 'pending_sync',
          created_at: ahora,
        };

        allocation = {
          id: allocId,
          client_op_id: allocClientOpId,
          target_type: 'payment',
          source_id: paymentId,
          invoice_id: invoice.id,
          amount_applied: amountApplied,
          status: 'active',
          applied_at: ahora,
        };

        const nuevoBalance = Math.max(
          0,
          redondear(invoice.total_original - (yaAplicado + amountApplied), 2)
        );
        const nuevoStatus = this.calcularEstadoFactura(
          nuevoBalance,
          invoice.total_original,
          invoice.due_date
        );

        const queueItem: CxcSyncQueueItem = {
          id: crypto.randomUUID(),
          client_op_id: allocClientOpId,
          op_type: 'apply_payment',
          invoice_id: invoice.id,
          customer_id: invoice.customer_id,
          payload: {
            id: allocId,
            client_op_id: allocClientOpId,
            target_type: 'payment',
            invoice_id: invoice.id,
            amount_applied: amountApplied,
            applied_at: ahora,
            source: {
              id: payment.id,
              client_op_id: payment.client_op_id,
              payment_method: payment.payment_method,
              currency_code: payment.currency_code,
              amount_received: payment.amount_received,
              fx_rate_applied: payment.fx_rate_applied,
              amount_base_eq: payment.amount_base_eq,
              reference_code: payment.reference_code ?? '',
              received_at: payment.received_at,
            },
          },
          created_at: ahora,
          status: 'pending',
          attempts: 0,
        };

        await db.payments.put(payment);
        await db.payment_allocations.put(allocation);
        await db.invoices.update(invoice.id, {
          balance_due: nuevoBalance,
          status: nuevoStatus,
        });
        await db.cxc_sync_queue.put(queueItem);
      }
    );

    if (navigator.onLine && isSupabaseConfigured) {
      await this.procesarColaCxc();
    }

    window.dispatchEvent(new CustomEvent('pos:cxc-queue-changed'));
    return allocation;
  }

  /**
   * Registra una devolución / nota de crédito vinculada explícitamente a `invoice_id`.
   * Re-ingresa inventario en IndexedDB si `restock_items = true`.
   */
  public async registrarNotaCredito(
    input: RegistrarNotaCreditoCxcInput
  ): Promise<PaymentAllocation> {
    if (!input.invoice_id) {
      throw new Error('Toda nota de crédito o devolución requiere un invoice_id explícito.');
    }
    if (input.items.length === 0) {
      throw new Error('Selecciona al menos un ítem a devolver.');
    }

    const ahora = new Date().toISOString();
    const noteId = crypto.randomUUID();
    const noteClientOpId = crypto.randomUUID();
    const allocId = crypto.randomUUID();
    const allocClientOpId = crypto.randomUUID();
    const noteNumber = `NC-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${noteId
      .slice(0, 4)
      .toUpperCase()}`;

    const noteItems: CreditNoteItem[] = input.items.map((i) => ({
      id: crypto.randomUUID(),
      credit_note_id: noteId,
      invoice_item_id: i.invoice_item_id ?? null,
      product_id: i.product_id,
      qty: i.qty,
      unit_price: redondear(i.unit_price, 2),
      line_total: redondear(i.qty * i.unit_price, 2),
    }));

    const amountTotal = redondear(
      noteItems.reduce((acc, i) => acc + i.line_total, 0),
      2
    );
    if (amountTotal <= 0) {
      throw new Error('El monto de la nota de crédito debe ser mayor a 0.');
    }

    let allocation!: PaymentAllocation;

    await db.transaction(
      'rw',
      [
        db.invoices,
        db.credit_notes,
        db.credit_note_items,
        db.payment_allocations,
        db.productos,
        db.cxc_sync_queue,
      ],
      async () => {
        const invoice = await db.invoices.get(input.invoice_id);
        if (!invoice) {
          throw new Error('La factura seleccionada no existe en caché local.');
        }
        if (invoice.status === 'voided' || invoice.status === 'draft') {
          throw new Error(`No se puede emitir nota sobre una factura en estado ${invoice.status}.`);
        }

        const activas = await db.payment_allocations
          .where('invoice_id')
          .equals(invoice.id)
          .filter((a) => a.status === 'active')
          .toArray();

        const yaAplicado = redondear(
          activas.reduce((acc, a) => acc + a.amount_applied, 0),
          2
        );

        if (redondear(yaAplicado + amountTotal, 2) > invoice.total_original) {
          throw new Error(
            `La nota (${amountTotal.toFixed(2)}) supera el saldo pendiente de la factura (${invoice.balance_due.toFixed(2)}).`
          );
        }

        const note: CreditNote = {
          id: noteId,
          client_op_id: noteClientOpId,
          invoice_id: invoice.id,
          customer_id: invoice.customer_id,
          note_number: noteNumber,
          reason: input.reason.trim() || 'Devolución sobre factura',
          restock_items: input.restock_items,
          status: 'applied',
          currency_code: invoice.currency_code,
          fx_rate_applied: input.fx_rate_applied,
          amount_total: amountTotal,
          issued_at: ahora,
          created_at: ahora,
        };

        allocation = {
          id: allocId,
          client_op_id: allocClientOpId,
          target_type: 'credit_note',
          source_id: noteId,
          invoice_id: invoice.id,
          amount_applied: amountTotal,
          status: 'active',
          applied_at: ahora,
        };

        const nuevoBalance = Math.max(
          0,
          redondear(invoice.total_original - (yaAplicado + amountTotal), 2)
        );
        const nuevoStatus = this.calcularEstadoFactura(
          nuevoBalance,
          invoice.total_original,
          invoice.due_date
        );

        const queueItem: CxcSyncQueueItem = {
          id: crypto.randomUUID(),
          client_op_id: allocClientOpId,
          op_type: 'apply_credit_note',
          invoice_id: invoice.id,
          customer_id: invoice.customer_id,
          payload: {
            id: allocId,
            client_op_id: allocClientOpId,
            target_type: 'credit_note',
            invoice_id: invoice.id,
            amount_applied: amountTotal,
            applied_at: ahora,
            source: {
              id: note.id,
              client_op_id: note.client_op_id,
              note_number: note.note_number,
              reason: note.reason,
              restock_items: note.restock_items,
              currency_code: note.currency_code,
              fx_rate_applied: note.fx_rate_applied,
              issued_at: note.issued_at,
              items: noteItems.map((ni) => ({
                id: ni.id,
                invoice_item_id: ni.invoice_item_id ?? '',
                product_id: ni.product_id,
                qty: ni.qty,
                unit_price: ni.unit_price,
                line_total: ni.line_total,
              })),
            },
          },
          created_at: ahora,
          status: 'pending',
          attempts: 0,
        };

        await db.credit_notes.put(note);
        await db.credit_note_items.bulkPut(noteItems);
        await db.payment_allocations.put(allocation);
        await db.invoices.update(invoice.id, {
          balance_due: nuevoBalance,
          status: nuevoStatus,
        });

        if (input.restock_items) {
          for (const ni of noteItems) {
            const prod = await db.productos.get(ni.product_id);
            if (prod) {
              await db.productos.update(ni.product_id, {
                stock: prod.stock + Math.round(ni.qty),
                updated_at: ahora,
              });
            }
          }
        }

        await db.cxc_sync_queue.put(queueItem);
      }
    );

    if (navigator.onLine && isSupabaseConfigured) {
      await this.procesarColaCxc();
    }

    window.dispatchEvent(new CustomEvent('pos:cxc-queue-changed'));
    return allocation;
  }

  /**
   * Procesa la cola `cxc_sync_queue` estrictamente ordenada por `created_at` ascendente,
   * preservando `invoice_id` y usando RPCs idempotentes por `client_op_id`.
   */
  public async procesarColaCxc(): Promise<ResultadoSyncCxc> {
    if (this.syncEnCurso) {
      return this.syncEnCurso;
    }

    this.syncEnCurso = this.ejecutarColaOrdenada().finally(() => {
      this.syncEnCurso = null;
    });

    return this.syncEnCurso;
  }

  private async ejecutarColaOrdenada(): Promise<ResultadoSyncCxc> {
    const cola = await db.cxc_sync_queue.orderBy('created_at').toArray();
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
    const facturasBloqueadas = new Set<string>();

    for (const item of cola) {
      // Si una operación previa sobre el mismo invoice_id falló, no adelantamos asignaciones dependientes
      if (facturasBloqueadas.has(item.invoice_id)) {
        continue;
      }

      await db.cxc_sync_queue.update(item.id, { status: 'syncing' });

      try {
        const rpcName =
          item.op_type === 'create_invoice'
            ? 'rpc_registrar_factura_cxc'
            : 'rpc_aplicar_asignacion_cxc';

        const { data, error } = await supabase.rpc(rpcName, {
          p_payload: item.payload,
        });

        if (error) {
          throw new Error(error.message);
        }

        await db.transaction(
          'rw',
          [db.cxc_sync_queue, db.invoices, db.payments],
          async () => {
            await db.cxc_sync_queue.delete(item.id);
            if (data?.invoice_id) {
              await db.invoices.update(data.invoice_id as string, {
                balance_due: Number(data.balance_due),
                status: data.status as InvoiceStatus,
                synced_at: new Date().toISOString(),
              });
            }
            if (item.op_type === 'apply_payment' && data?.source_id) {
              await db.payments.update(data.source_id as string, {
                status: 'posted',
              });
            }
          }
        );

        procesadas += 1;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Error sincronizando operación CxC';
        fallidas += 1;
        errores.push(`${item.op_type} (${item.invoice_id.slice(0, 8)}): ${msg}`);
        facturasBloqueadas.add(item.invoice_id);

        await db.cxc_sync_queue.update(item.id, {
          status: 'error',
          attempts: item.attempts + 1,
          last_error: msg,
        });
      }
    }

    const pendientes = await db.cxc_sync_queue.count();
    window.dispatchEvent(new CustomEvent('pos:cxc-queue-changed'));
    return { procesadas, fallidas, pendientes, errores };
  }

  /**
   * Descarga datos frescos de CxC desde Supabase hacia IndexedDB respetando registros con cambios pendientes en cola.
   */
  public async refrescarCacheCxcDesdeSupabase(): Promise<void> {
    if (!navigator.onLine || !isSupabaseConfigured) return;

    const colaPendiente = await db.cxc_sync_queue.toArray();
    const facturasConPendientes = new Set(colaPendiente.map((q) => q.invoice_id));

    const [custRes, invRes, invItemsRes, cnRes, payRes, allocRes] = await Promise.all([
      supabase.from('customers').select('*').order('name'),
      supabase.from('invoices').select('*').order('issued_at', { ascending: false }).limit(200),
      supabase.from('invoice_items').select('*').limit(1000),
      supabase.from('credit_notes').select('*').order('issued_at', { ascending: false }).limit(200),
      supabase.from('payments').select('*').order('received_at', { ascending: false }).limit(200),
      supabase.from('payment_allocations').select('*').order('applied_at', { ascending: false }).limit(500),
    ]);

    if (custRes.error || invRes.error) return;

    await db.transaction(
      'rw',
      [
        db.customers,
        db.invoices,
        db.invoice_items,
        db.credit_notes,
        db.payments,
        db.payment_allocations,
      ],
      async () => {
        if (custRes.data) {
          await db.customers.bulkPut(custRes.data as Customer[]);
        }
        if (invRes.data) {
          const seguras = (invRes.data as Invoice[]).filter(
            (inv) => !facturasConPendientes.has(inv.id)
          );
          if (seguras.length > 0) {
            await db.invoices.bulkPut(seguras);
          }
        }
        if (invItemsRes.data) {
          const seguros = (invItemsRes.data as InvoiceItem[]).filter(
            (it) => !facturasConPendientes.has(it.invoice_id)
          );
          if (seguros.length > 0) {
            await db.invoice_items.bulkPut(seguros);
          }
        }
        if (cnRes.data) {
          const seguras = (cnRes.data as CreditNote[]).filter(
            (cn) => !facturasConPendientes.has(cn.invoice_id)
          );
          if (seguras.length > 0) {
            await db.credit_notes.bulkPut(seguras);
          }
        }
        if (payRes.data) {
          await db.payments.bulkPut(payRes.data as Payment[]);
        }
        if (allocRes.data) {
          const seguras = (allocRes.data as PaymentAllocation[]).filter(
            (al) => !facturasConPendientes.has(al.invoice_id)
          );
          if (seguras.length > 0) {
            await db.payment_allocations.bulkPut(seguras);
          }
        }
      }
    );
  }

  /**
   * Obtiene el estado de cuenta por factura (`v_customer_statement_by_invoice` en línea
   * o reconstruido desde IndexedDB cuando hay operaciones offline pendientes o sin red).
   */
  public async obtenerEstadoCuentaPorFactura(
    customerId?: string
  ): Promise<CustomerStatementRow[]> {
    const cola = await db.cxc_sync_queue.toArray();
    const facturasPendientes = new Set(cola.map((c) => c.invoice_id));

    if (navigator.onLine && isSupabaseConfigured && cola.length === 0) {
      let query = supabase
        .from('v_customer_statement_by_invoice')
        .select('*')
        .order('issued_at', { ascending: false });

      if (customerId) {
        query = query.eq('customer_id', customerId);
      }

      const { data, error } = await query;
      if (!error && data) {
        return (data as CustomerStatementRow[]).map((row) => ({
          ...row,
          pending_offline: false,
        }));
      }
    }

    // Cálculo offline / híbrido desde IndexedDB
    const [clientes, facturas, asignaciones] = await Promise.all([
      db.customers.toArray(),
      customerId
        ? db.invoices.where('customer_id').equals(customerId).toArray()
        : db.invoices.toArray(),
      db.payment_allocations.where('status').equals('active').toArray(),
    ]);

    const clienteMap = new Map(clientes.map((c) => [c.id, c]));
    const allocPorFactura = new Map<string, PaymentAllocation[]>();

    for (const al of asignaciones) {
      const lista = allocPorFactura.get(al.invoice_id) ?? [];
      lista.push(al);
      allocPorFactura.set(al.invoice_id, lista);
    }

    const hoyIso = new Date().toISOString().slice(0, 10);

    return facturas
      .sort((a, b) => b.issued_at.localeCompare(a.issued_at))
      .map((inv) => {
        const cust = clienteMap.get(inv.customer_id);
        const allocs = allocPorFactura.get(inv.id) ?? [];
        const abonos = redondear(
          allocs
            .filter((a) => a.target_type === 'payment')
            .reduce((acc, a) => acc + a.amount_applied, 0),
          2
        );
        const notas = redondear(
          allocs
            .filter((a) => a.target_type === 'credit_note')
            .reduce((acc, a) => acc + a.amount_applied, 0),
          2
        );

        const isPastDue =
          inv.balance_due > 0 &&
          inv.status !== 'paid' &&
          inv.status !== 'voided' &&
          inv.status !== 'draft' &&
          Boolean(inv.due_date && inv.due_date < hoyIso);

        // Evaluación segura de overdue: SOLO si el estado base es 'issued' (jamás pisa 'partially_paid')
        const effectiveStatus: InvoiceStatus =
          inv.status === 'issued' && isPastDue ? 'overdue' : inv.status;

        return {
          invoice_id: inv.id,
          client_op_id: inv.client_op_id,
          invoice_number: inv.invoice_number,
          customer_id: inv.customer_id,
          customer_document: cust?.document ?? 'N/D',
          customer_name: cust?.name ?? 'Cliente en caché',
          customer_phone: cust?.phone ?? '',
          customer_price_tier: cust?.price_tier ?? 'natural',
          seller_id: inv.seller_id ?? null,
          issued_at: inv.issued_at,
          due_date: inv.due_date ?? null,
          status: effectiveStatus,
          currency_code: inv.currency_code,
          fx_rate_applied: inv.fx_rate_applied,
          subtotal_original: inv.subtotal_original,
          tax_original: inv.tax_original,
          total_original: inv.total_original,
          abonos_aplicados: abonos,
          notas_credito_aplicadas: notas,
          total_aplicado: redondear(abonos + notas, 2),
          balance_due: inv.balance_due,
          notes: inv.notes ?? null,
          synced_at: inv.synced_at ?? null,
          is_past_due: isPastDue,
          payment_currency_mode: inv.payment_currency_mode ?? 'USD',
          ves_surcharge_pct: inv.ves_surcharge_pct ?? 0,
          credit_days: inv.credit_days ?? 0,
          pending_offline: facturasPendientes.has(inv.id),
        };
      });
  }

  /**
   * Construye el Reporte de Cartera por Cliente + línea de tiempo completa de acciones
   * por factura (emisión, abonos con tasa/referencia, notas de crédito y reversos).
   */
  public async obtenerReporteCartera(customerId?: string): Promise<{
    resumenClientes: ResumenClienteCartera[];
    movimientosPorFactura: Record<string, MovimientoFacturaHistorial[]>;
    facturas: CustomerStatementRow[];
  }> {
    const [clientes, facturas, payments, creditNotes, allocations] = await Promise.all([
      db.customers.toArray(),
      this.obtenerEstadoCuentaPorFactura(customerId),
      db.payments.toArray(),
      db.credit_notes.toArray(),
      db.payment_allocations.toArray(),
    ]);

    const paymentMap = new Map(payments.map((p) => [p.id, p]));
    const noteMap = new Map(creditNotes.map((n) => [n.id, n]));
    const clienteMap = new Map(clientes.map((c) => [c.id, c]));

    const movimientosPorFactura: Record<string, MovimientoFacturaHistorial[]> = {};
    const acumPorCliente = new Map<string, ResumenClienteCartera>();

    for (const f of facturas) {
      const lista: MovimientoFacturaHistorial[] = [
        {
          id: `emision-${f.invoice_id}`,
          invoice_id: f.invoice_id,
          fecha: f.issued_at,
          tipo: f.status === 'voided' ? 'reverso' : 'emision',
          descripcion: `Emisión ${f.invoice_number} · Modo pago: ${
            f.payment_currency_mode === 'VES'
              ? `Bolívares (+${f.ves_surcharge_pct ?? 0}%)`
              : 'Divisas (USD)'
          }`,
          moneda: f.currency_code,
          fx_rate: f.fx_rate_applied,
          monto_usd: f.total_original,
          estado: f.status,
        },
      ];

      const allocsFactura = allocations.filter((a) => a.invoice_id === f.invoice_id);
      for (const al of allocsFactura) {
        if (al.target_type === 'payment') {
          const p = paymentMap.get(al.source_id);
          lista.push({
            id: al.id,
            invoice_id: f.invoice_id,
            fecha: p?.received_at ?? al.applied_at,
            tipo: al.status === 'reversed' ? 'reverso' : 'abono',
            descripcion:
              al.status === 'reversed'
                ? 'Abono reversado'
                : `Abono recibido (${p?.payment_method ?? 'pago'})`,
            metodo: p?.payment_method,
            moneda: p?.currency_code,
            fx_rate: p?.fx_rate_applied,
            referencia: p?.reference_code ?? undefined,
            monto_usd: al.amount_applied,
            estado: al.status,
          });
        } else {
          const cn = noteMap.get(al.source_id);
          lista.push({
            id: al.id,
            invoice_id: f.invoice_id,
            fecha: cn?.issued_at ?? al.applied_at,
            tipo: al.status === 'reversed' ? 'reverso' : 'nota_credito',
            descripcion:
              al.status === 'reversed'
                ? `Nota ${cn?.note_number ?? ''} anulada`
                : `Nota ${cn?.note_number ?? ''}: ${cn?.reason ?? 'Devolución'}${
                    cn?.restock_items ? ' (con reingreso de stock)' : ''
                  }`,
            moneda: cn?.currency_code,
            fx_rate: cn?.fx_rate_applied,
            referencia: cn?.note_number,
            monto_usd: al.amount_applied,
            estado: al.status,
          });
        }
      }

      lista.sort((a, b) => a.fecha.localeCompare(b.fecha));
      movimientosPorFactura[f.invoice_id] = lista;

      if (f.status === 'voided') continue;

      const cust = clienteMap.get(f.customer_id);
      const actual = acumPorCliente.get(f.customer_id) ?? {
        customer_id: f.customer_id,
        customer_name: f.customer_name,
        customer_document: f.customer_document,
        customer_phone: f.customer_phone,
        credit_limit_usd: cust?.credit_limit_usd ?? 0,
        facturas_totales: 0,
        facturas_con_deuda: 0,
        facturas_pagadas: 0,
        total_facturado_usd: 0,
        total_abonado_usd: 0,
        total_notas_usd: 0,
        saldo_pendiente_usd: 0,
        estado_cartera: 'cancelado' as const,
      };

      actual.facturas_totales += 1;
      if (f.balance_due > 0) {
        actual.facturas_con_deuda += 1;
      } else {
        actual.facturas_pagadas += 1;
      }
      actual.total_facturado_usd = redondear(actual.total_facturado_usd + f.total_original, 2);
      actual.total_abonado_usd = redondear(actual.total_abonado_usd + f.abonos_aplicados, 2);
      actual.total_notas_usd = redondear(actual.total_notas_usd + f.notas_credito_aplicadas, 2);
      actual.saldo_pendiente_usd = redondear(actual.saldo_pendiente_usd + f.balance_due, 2);

      if (actual.saldo_pendiente_usd <= 0) {
        actual.estado_cartera = 'cancelado';
      } else if (actual.total_abonado_usd > 0 || actual.total_notas_usd > 0) {
        actual.estado_cartera = 'abonado_parcial';
      } else {
        actual.estado_cartera = 'con_deuda';
      }

      acumPorCliente.set(f.customer_id, actual);
    }

    const resumenClientes = Array.from(acumPorCliente.values()).sort(
      (a, b) => b.saldo_pendiente_usd - a.saldo_pendiente_usd
    );

    return {
      resumenClientes,
      movimientosPorFactura,
      facturas,
    };
  }

  private calcularEstadoFactura(
    balance: number,
    totalOriginal: number,
    dueDate?: string | null
  ): InvoiceStatus {
    if (balance <= 0) return 'paid';
    if (balance < totalOriginal) return 'partially_paid';
    if (dueDate && dueDate < new Date().toISOString().slice(0, 10)) {
      return 'overdue';
    }
    return 'issued';
  }
}

export const cxcSyncService = new CxcSyncService();
