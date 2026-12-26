import { redondear } from '@/services/currencyService';
import { db } from '@/services/db';
import { isSupabaseConfigured, supabase } from '@/services/supabaseClient';
import type {
  CanalVenta,
  SalesOrder,
  SalesOrderItem,
  SalesOrderSyncQueueItem,
  VendedorPerfil,
} from '@/types';

export interface CrearPedidoVendedorInput {
  vendedor_id: string;
  vendedor_email: string;
  vendedor_name?: string;
  canal_venta: CanalVenta;
  customer_id?: string | null;
  customer_name: string;
  customer_id_number: string;
  customer_phone: string;
  notes?: string;
  items: Array<{
    product_id: string;
    qty: number;
    unit_price_usd: number;
  }>;
}

class SalesOrderService {
  private syncEnCurso: Promise<{ procesadas: number; fallidas: number; errores: string[] }> | null =
    null;

  public async obtenerPedidosPendientesLocal(vendedorId?: string): Promise<SalesOrder[]> {
    const todos = vendedorId
      ? await db.sales_orders.where('[vendedor_id+status]').equals([vendedorId, 'pending_billing']).toArray()
      : await db.sales_orders.where('status').equals('pending_billing').toArray();
    return todos.sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  public async obtenerPedidosVendedorLocal(vendedorId: string): Promise<SalesOrder[]> {
    if (!vendedorId.trim()) return [];
    const todos = await db.sales_orders.where('vendedor_id').equals(vendedorId).toArray();
    return todos.sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  public async obtenerItemsPedidoLocal(orderId: string): Promise<SalesOrderItem[]> {
    return db.sales_order_items.where('sales_order_id').equals(orderId).toArray();
  }

  public async obtenerVendedoresLocal(): Promise<VendedorPerfil[]> {
    const lista = await db.vendedores_cache.toArray();
    return lista.sort((a, b) =>
      (a.display_name || a.email).localeCompare(b.display_name || b.email)
    );
  }

  public async obtenerComisionVendedorPct(vendedorId?: string | null): Promise<number> {
    if (!vendedorId) return 0;
    const perf = await db.vendedores_cache.get(vendedorId);
    return perf?.comision_pct ?? 0;
  }

  public async refrescarPedidosYVendedoresDesdeSupabase(): Promise<void> {
    if (!navigator.onLine || !isSupabaseConfigured) return;

    const [ordersRes, itemsRes, perfilesRes] = await Promise.all([
      supabase
        .from('sales_orders')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(200),
      supabase.from('sales_order_items').select('*').limit(1000),
      supabase.from('perfiles_usuario').select('id, rol, display_name, comision_pct'),
    ]);

    if (!ordersRes.error && ordersRes.data) {
      const colaPend = await db.sales_order_sync_queue.toArray();
      const idsPendientes = new Set(colaPend.map((c) => c.entity_id));
      const rem = (ordersRes.data as SalesOrder[]).filter((o) => !idsPendientes.has(o.id));
      await db.sales_orders.bulkPut(
        rem.map((o) => ({ ...o, pending_sync: false }))
      );
    }

    if (!itemsRes.error && itemsRes.data) {
      await db.sales_order_items.bulkPut(itemsRes.data as SalesOrderItem[]);
    }

    if (!perfilesRes.error && perfilesRes.data) {
      const existentes = await db.vendedores_cache.toArray();
      const emailById = new Map(existentes.map((e) => [e.id, e.email]));
      const nuevos: VendedorPerfil[] = (
        perfilesRes.data as Array<{
          id: string;
          rol: 'admin' | 'cajero' | 'vendedor';
          display_name?: string | null;
          comision_pct?: number;
        }>
      ).map((p) => ({
        id: p.id,
        email: emailById.get(p.id) || p.display_name || `Usuario-${p.id.slice(0, 6)}`,
        rol: p.rol,
        display_name: p.display_name ?? null,
        comision_pct: Number(p.comision_pct ?? 0),
      }));
      await db.vendedores_cache.bulkPut(nuevos);
    }
  }

  public async crearPedidoVendedor(
    input: CrearPedidoVendedorInput
  ): Promise<SalesOrder> {
    if (input.items.length === 0) {
      throw new Error('Agrega al menos un artículo para enviar el pedido.');
    }

    const ahora = new Date().toISOString();
    const orderId = crypto.randomUUID();
    const clientOpId = crypto.randomUUID();
    const orderNumber = `PED-${ahora.slice(2, 10).replace(/-/g, '')}-${orderId.slice(0, 4).toUpperCase()}`;

    const items: SalesOrderItem[] = input.items.map((it) => ({
      id: crypto.randomUUID(),
      sales_order_id: orderId,
      product_id: it.product_id,
      qty: Math.max(1, Math.trunc(it.qty)),
      unit_price_usd: redondear(it.unit_price_usd, 4),
      subtotal_usd: redondear(Math.max(1, Math.trunc(it.qty)) * it.unit_price_usd, 4),
    }));

    const subtotalUsd = redondear(
      items.reduce((acc, it) => acc + it.subtotal_usd, 0),
      2
    );

    const perfilLocal = await db.vendedores_cache.get(input.vendedor_id);

    const order: SalesOrder = {
      id: orderId,
      client_op_id: clientOpId,
      order_number: orderNumber,
      vendedor_id: input.vendedor_id,
      vendedor_email: input.vendedor_email,
      vendedor_name:
        input.vendedor_name?.trim() ||
        perfilLocal?.display_name ||
        input.vendedor_email.split('@')[0] ||
        'Vendedor',
      canal_venta: input.canal_venta,
      status: 'pending_billing',
      customer_id: input.customer_id ?? null,
      customer_name: input.customer_name.trim() || 'Consumidor Final',
      customer_id_number: input.customer_id_number.trim(),
      customer_phone: input.customer_phone.trim(),
      subtotal_usd: subtotalUsd,
      notes: input.notes?.trim() || null,
      converted_sale_id: null,
      converted_invoice_id: null,
      created_at: ahora,
      updated_at: ahora,
      pending_sync: true,
    };

    const queueItem: SalesOrderSyncQueueItem = {
      id: crypto.randomUUID(),
      client_op_id: clientOpId,
      op_type: 'create_order',
      entity_id: orderId,
      payload: {
        ...order,
        items,
      },
      status: 'pending',
      attempts: 0,
      created_at: ahora,
    };

    await db.transaction(
      'rw',
      db.sales_orders,
      db.sales_order_items,
      db.sales_order_sync_queue,
      async () => {
        await db.sales_orders.put(order);
        await db.sales_order_items.bulkPut(items);
        await db.sales_order_sync_queue.put(queueItem);
      }
    );

    if (navigator.onLine && isSupabaseConfigured) {
      await this.procesarColaPedidos();
    }

    return (await db.sales_orders.get(orderId)) ?? order;
  }

  public async marcarPedidoFacturadoLocal(
    orderId: string,
    refs: { saleId?: string; invoiceId?: string }
  ): Promise<void> {
    const order = await db.sales_orders.get(orderId);
    if (!order) return;

    const ahora = new Date().toISOString();
    await db.sales_orders.update(orderId, {
      status: 'billed',
      converted_sale_id: refs.saleId ?? order.converted_sale_id ?? null,
      converted_invoice_id: refs.invoiceId ?? order.converted_invoice_id ?? null,
      updated_at: ahora,
    });

    const queueItem: SalesOrderSyncQueueItem = {
      id: crypto.randomUUID(),
      client_op_id: crypto.randomUUID(),
      op_type: 'mark_billed',
      entity_id: orderId,
      payload: {
        order_id: orderId,
        sale_id: refs.saleId ?? null,
        invoice_id: refs.invoiceId ?? null,
      },
      status: 'pending',
      attempts: 0,
      created_at: ahora,
    };

    await db.sales_order_sync_queue.put(queueItem);
    if (navigator.onLine && isSupabaseConfigured) {
      void this.procesarColaPedidos().catch(() => undefined);
    }
  }

  public async cancelarPedido(orderId: string): Promise<void> {
    const order = await db.sales_orders.get(orderId);
    if (!order) return;
    if (order.status === 'billed') {
      throw new Error('No se puede cancelar un pedido que ya fue facturado.');
    }

    const ahora = new Date().toISOString();
    await db.sales_orders.update(orderId, {
      status: 'cancelled',
      updated_at: ahora,
    });

    await db.sales_order_sync_queue.put({
      id: crypto.randomUUID(),
      client_op_id: crypto.randomUUID(),
      op_type: 'cancel_order',
      entity_id: orderId,
      payload: { order_id: orderId },
      status: 'pending',
      attempts: 0,
      created_at: ahora,
    });

    if (navigator.onLine && isSupabaseConfigured) {
      await this.procesarColaPedidos();
    }
  }

  public async actualizarComisionVendedor(
    vendedorId: string,
    comisionPct: number,
    displayName?: string
  ): Promise<void> {
    if (!navigator.onLine || !isSupabaseConfigured) {
      throw new Error('Se requiere conexión a internet para actualizar la comisión del vendedor.');
    }
    const { error } = await supabase.rpc('rpc_actualizar_comision_vendedor', {
      p_vendedor_id: vendedorId,
      p_comision_pct: comisionPct,
      p_display_name: displayName ?? null,
    });
    if (error) throw new Error(error.message);
    await this.refrescarPedidosYVendedoresDesdeSupabase();
  }

  public async procesarColaPedidos(): Promise<{
    procesadas: number;
    fallidas: number;
    errores: string[];
  }> {
    if (this.syncEnCurso) return this.syncEnCurso;
    this.syncEnCurso = this.ejecutarColaPedidos().finally(() => {
      this.syncEnCurso = null;
    });
    return this.syncEnCurso;
  }

  private async ejecutarColaPedidos(): Promise<{
    procesadas: number;
    fallidas: number;
    errores: string[];
  }> {
    if (!navigator.onLine || !isSupabaseConfigured) {
      return { procesadas: 0, fallidas: 0, errores: [] };
    }

    const cola = await db.sales_order_sync_queue.orderBy('created_at').toArray();
    let procesadas = 0;
    let fallidas = 0;
    const errores: string[] = [];

    for (const item of cola) {
      try {
        if (item.op_type === 'create_order') {
          const { error } = await supabase.rpc('rpc_guardar_pedido_vendedor', {
            p_payload: item.payload,
          });
          if (error) throw new Error(error.message);
          await db.sales_orders.update(item.entity_id, { pending_sync: false });
        } else if (item.op_type === 'mark_billed') {
          const { error } = await supabase.rpc('rpc_marcar_pedido_facturado', {
            p_order_id: String(item.payload.order_id),
            p_sale_id: (item.payload.sale_id as string | null) ?? null,
            p_invoice_id: (item.payload.invoice_id as string | null) ?? null,
          });
          if (error) throw new Error(error.message);
        } else if (item.op_type === 'cancel_order') {
          const { error } = await supabase.rpc('rpc_cancelar_pedido_vendedor', {
            p_order_id: String(item.payload.order_id),
          });
          if (error) throw new Error(error.message);
        }

        await db.sales_order_sync_queue.delete(item.id);
        procesadas += 1;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Error sincronizando pedido';
        fallidas += 1;
        errores.push(msg);
        await db.sales_order_sync_queue.update(item.id, {
          status: 'error',
          attempts: item.attempts + 1,
          last_error: msg,
        });
        break;
      }
    }

    return { procesadas, fallidas, errores };
  }
}

export const salesOrderService = new SalesOrderService();
