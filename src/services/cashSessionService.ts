import { db } from './db';
import { isSupabaseConfigured, supabase } from './supabaseClient';
import { redondear } from './currencyService';
import type {
  CashSession,
  CorteCajaResumen,
  MonedaOperacion,
  PosSyncQueueItem,
  QueueHealthSummary,
  Quote,
  QuoteItem,
  SalePaymentLine,
} from '@/types';

const SESSION_SALES_LEDGER_KEY = 'pos_local_session_sales_ledger_v1';

export interface LocalSessionSaleRecord {
  venta_id: string;
  cash_session_id: string;
  total_usd: number;
  rounding_adjustment_usd: number;
  pagos: SalePaymentLine[];
  created_at: string;
}

export interface AbrirCajaInput {
  cashier_email: string;
  opening_usd: number;
  opening_ves: number;
  notes?: string;
}

export interface CerrarCorteZInput {
  session_id: string;
  declared_usd: number;
  declared_ves: number;
  notes?: string;
  confirmarConPendientesOffline?: boolean;
}

export interface CrearCotizacionInput {
  customer_name: string;
  customer_document: string;
  customer_id?: string | null;
  fx_bcv_snapshot: number;
  valid_until?: string;
  notes?: string;
  items: Array<{
    product_id: string;
    qty: number;
    unit_price_usd: number;
  }>;
}

class CashSessionService {
  private syncEnCurso: Promise<{ procesadas: number; fallidas: number; errores: string[] }> | null =
    null;

  private notificarCambioCola(): void {
    window.dispatchEvent(new CustomEvent('pos:pos-queue-changed'));
  }

  private leerLedgerLocalVentas(): LocalSessionSaleRecord[] {
    if (typeof window === 'undefined') return [];
    try {
      const raw = window.localStorage.getItem(SESSION_SALES_LEDGER_KEY);
      return raw ? (JSON.parse(raw) as LocalSessionSaleRecord[]) : [];
    } catch {
      return [];
    }
  }

  public registrarVentaEnLedgerTurnoLocal(record: LocalSessionSaleRecord): void {
    if (typeof window === 'undefined') return;
    const actual = this.leerLedgerLocalVentas();
    if (actual.some((r) => r.venta_id === record.venta_id)) return;
    actual.push(record);
    // Conservar últimas 500 ventas de turno en ledger rápido local
    const recortado = actual.slice(-500);
    window.localStorage.setItem(SESSION_SALES_LEDGER_KEY, JSON.stringify(recortado));
  }

  public async obtenerSesionAbierta(): Promise<CashSession | null> {
    const abiertas = await db.cash_sessions.where('status').equals('open').toArray();
    if (abiertas.length === 0) return null;
    abiertas.sort((a, b) => b.opened_at.localeCompare(a.opened_at));
    return abiertas[0];
  }

  public async obtenerHistorialSesiones(limite = 15): Promise<CashSession[]> {
    const todas = await db.cash_sessions.orderBy('opened_at').reverse().limit(limite).toArray();
    return todas;
  }

  /**
   * Inspecciona todas las colas offline para distinguir:
   * - `erroresReales`: operaciones rechazadas o con error real de sincronización (bloquean Corte Z).
   * - `pendientesNormales`: operaciones offline aún sin enviar pero sin error (exigen confirmación explícita).
   */
  public async evaluarSaludColasOffline(): Promise<QueueHealthSummary> {
    const [ventasPend, cxcCola, cxpCola, posCola] = await Promise.all([
      db.ventas_pendientes.toArray(),
      db.cxc_sync_queue.toArray(),
      db.cxp_sync_queue.toArray(),
      db.pos_sync_queue.toArray(),
    ]);

    const detalleErrores: string[] = [];
    let erroresReales = 0;
    let pendientesNormales = 0;

    for (const v of ventasPend) {
      if ((v.intentos_sync ?? 0) > 0 && v.ultimo_error) {
        erroresReales += 1;
        detalleErrores.push(`Venta ${v.id.slice(0, 6)}: ${v.ultimo_error}`);
      } else {
        pendientesNormales += 1;
      }
    }

    for (const q of cxcCola) {
      if (q.status === 'error' || q.last_error) {
        erroresReales += 1;
        detalleErrores.push(`CxC (${q.op_type}): ${q.last_error ?? 'Error'}`);
      } else {
        pendientesNormales += 1;
      }
    }

    for (const q of cxpCola) {
      if (q.status === 'error' || q.last_error) {
        erroresReales += 1;
        detalleErrores.push(`CxP (${q.op_type}): ${q.last_error ?? 'Error'}`);
      } else {
        pendientesNormales += 1;
      }
    }

    for (const q of posCola) {
      if (q.status === 'error' || q.last_error) {
        erroresReales += 1;
        detalleErrores.push(`POS (${q.op_type}): ${q.last_error ?? 'Error'}`);
      } else {
        pendientesNormales += 1;
      }
    }

    return {
      pendientesNormales,
      erroresReales,
      detalleErrores,
    };
  }

  public async abrirSesionCaja(input: AbrirCajaInput): Promise<CashSession> {
    const existente = await this.obtenerSesionAbierta();
    if (existente) {
      return existente;
    }

    const ahora = new Date().toISOString();
    const id = crypto.randomUUID();
    const clientOpId = crypto.randomUUID();

    const session: CashSession = {
      id,
      client_op_id: clientOpId,
      cashier_email: input.cashier_email,
      status: 'open',
      opening_usd: redondear(Math.max(0, input.opening_usd), 2),
      opening_ves: redondear(Math.max(0, input.opening_ves), 2),
      expected_usd: redondear(Math.max(0, input.opening_usd), 2),
      expected_ves: redondear(Math.max(0, input.opening_ves), 2),
      rounding_adjustment_total_usd: 0,
      sales_count: 0,
      had_pending_queue_on_close: false,
      notes: input.notes?.trim() || null,
      opened_at: ahora,
      closed_at: null,
      created_at: ahora,
    };

    const queueItem: PosSyncQueueItem = {
      id: crypto.randomUUID(),
      client_op_id: clientOpId,
      op_type: 'sync_cash_session',
      entity_id: id,
      payload: { ...session },
      created_at: ahora,
      status: 'pending',
      attempts: 0,
    };

    await db.transaction('rw', [db.cash_sessions, db.pos_sync_queue], async () => {
      await db.cash_sessions.put(session);
      await db.pos_sync_queue.put(queueItem);
    });

    if (navigator.onLine && isSupabaseConfigured) {
      await this.procesarColaPos();
    } else {
      this.notificarCambioCola();
    }

    return session;
  }

  /**
   * Calcula en tiempo real el Corte X (arqueo parcial sin cerrar turno) o base para Corte Z,
   * incluyendo explícitamente la suma de ajustes de redondeo (±$0.01 USD) y estado de colas.
   */
  public async calcularCorteCaja(sessionId: string): Promise<CorteCajaResumen> {
    const session = await db.cash_sessions.get(sessionId);
    if (!session) {
      throw new Error('Sesión de caja no encontrada.');
    }

    const saludCola = await this.evaluarSaludColasOffline();
    const ledgerVentas = this.leerLedgerLocalVentas().filter(
      (v) => v.cash_session_id === sessionId
    );

    const ingresosPorMoneda = { USD: 0, VES: 0 };
    const efectivoVentasPorMoneda = { USD: 0, VES: 0 };
    const ingresosPorMetodo: Record<string, { moneda: MonedaOperacion; monto: number }> = {};

    let roundingAdjustmentTotalUsd = 0;
    let roundingSalesCount = 0;

    for (const venta of ledgerVentas) {
      if (Math.abs(venta.rounding_adjustment_usd) > 0) {
        roundingAdjustmentTotalUsd = redondear(
          roundingAdjustmentTotalUsd + venta.rounding_adjustment_usd,
          4
        );
        roundingSalesCount += 1;
      }

      for (const pago of venta.pagos) {
        ingresosPorMoneda[pago.currency_code] = redondear(
          ingresosPorMoneda[pago.currency_code] + pago.amount_original,
          2
        );

        const actualMetodo = ingresosPorMetodo[pago.payment_method] ?? {
          moneda: pago.currency_code,
          monto: 0,
        };
        actualMetodo.monto = redondear(
          actualMetodo.monto + pago.amount_original,
          2
        );
        ingresosPorMetodo[pago.payment_method] = actualMetodo;

        if (
          pago.payment_method === 'cash_usd' ||
          pago.payment_method === 'efectivo_bs'
        ) {
          efectivoVentasPorMoneda[pago.currency_code] = redondear(
            efectivoVentasPorMoneda[pago.currency_code] + pago.amount_original,
            2
          );
        }
      }
    }

    // Gastos en efectivo pagados durante la ventana del turno
    const todosGastos = await db.expenses.toArray();
    const gastosEfectivoPorMoneda = { USD: 0, VES: 0 };

    for (const g of todosGastos) {
      if (g.status === 'reversed') continue;
      if (g.created_at < session.opened_at) continue;
      if (session.closed_at && g.created_at > session.closed_at) continue;

      if (g.payment_method === 'cash_usd') {
        gastosEfectivoPorMoneda.USD = redondear(
          gastosEfectivoPorMoneda.USD + g.amount_original,
          2
        );
      } else if (g.payment_method === 'efectivo_bs') {
        gastosEfectivoPorMoneda.VES = redondear(
          gastosEfectivoPorMoneda.VES + g.amount_original,
          2
        );
      }
    }

    const esperadoEnCaja = {
      USD: redondear(
        session.opening_usd + efectivoVentasPorMoneda.USD - gastosEfectivoPorMoneda.USD,
        2
      ),
      VES: redondear(
        session.opening_ves + efectivoVentasPorMoneda.VES - gastosEfectivoPorMoneda.VES,
        2
      ),
    };

    return {
      session,
      salesCount: ledgerVentas.length,
      ingresosPorMoneda,
      ingresosPorMetodo,
      gastosEfectivoPorMoneda,
      esperadoEnCaja,
      roundingAdjustmentTotalUsd,
      roundingSalesCount,
      saludCola,
    };
  }

  /**
   * Ejecuta Corte Z definitivo:
   * - BLOQUEA el cierre si existen operaciones con error real en cualquier cola offline.
   * - Exige `confirmarConPendientesOffline = true` si hay operaciones pendientes normales sin conexión.
   */
  public async cerrarCorteZ(input: CerrarCorteZInput): Promise<CashSession> {
    const resumen = await this.calcularCorteCaja(input.session_id);

    if (resumen.saludCola.erroresReales > 0) {
      throw new Error(
        `CORTE_Z_BLOQUEADO: Existen ${resumen.saludCola.erroresReales} operación(es) en cola con error de sincronización (${resumen.saludCola.detalleErrores[0]}). Corrige o sincroniza antes de cerrar turno.`
      );
    }

    if (
      resumen.saludCola.pendientesNormales > 0 &&
      !input.confirmarConPendientesOffline
    ) {
      throw new Error(
        `ADVERTENCIA_COLA_PENDIENTE: Hay ${resumen.saludCola.pendientesNormales} operación(es) offline pendientes por sincronizar. Confirma explícitamente para cerrar el Corte Z en modo offline.`
      );
    }

    const ahora = new Date().toISOString();
    const declUsd = redondear(Math.max(0, input.declared_usd), 2);
    const declVes = redondear(Math.max(0, input.declared_ves), 2);

    const cerrada: CashSession = {
      ...resumen.session,
      status: 'closed',
      expected_usd: resumen.esperadoEnCaja.USD,
      expected_ves: resumen.esperadoEnCaja.VES,
      declared_usd: declUsd,
      declared_ves: declVes,
      diff_usd: redondear(declUsd - resumen.esperadoEnCaja.USD, 2),
      diff_ves: redondear(declVes - resumen.esperadoEnCaja.VES, 2),
      rounding_adjustment_total_usd: resumen.roundingAdjustmentTotalUsd,
      sales_count: resumen.salesCount,
      had_pending_queue_on_close: resumen.saludCola.pendientesNormales > 0,
      notes: input.notes?.trim() || resumen.session.notes || null,
      closed_at: ahora,
    };

    await db.transaction('rw', [db.cash_sessions, db.pos_sync_queue], async () => {
      await db.cash_sessions.put(cerrada);
      // Encolar actualización idempotente usando el mismo client_op_id de la sesión
      const existenteCola = await db.pos_sync_queue
        .where('client_op_id')
        .equals(cerrada.client_op_id)
        .first();

      if (existenteCola) {
        await db.pos_sync_queue.update(existenteCola.id, {
          payload: { ...cerrada },
          status: 'pending',
        });
      } else {
        await db.pos_sync_queue.put({
          id: crypto.randomUUID(),
          client_op_id: cerrada.client_op_id,
          op_type: 'sync_cash_session',
          entity_id: cerrada.id,
          payload: { ...cerrada },
          created_at: ahora,
          status: 'pending',
          attempts: 0,
        });
      }
    });

    if (navigator.onLine && isSupabaseConfigured) {
      await this.procesarColaPos();
    } else {
      this.notificarCambioCola();
    }

    return cerrada;
  }

  // ==========================================================================
  // COTIZACIONES (Sin descuento de stock hasta convertir a venta/factura)
  // ==========================================================================
  public async obtenerCotizacionesLocal(): Promise<Quote[]> {
    return db.quotes.orderBy('created_at').reverse().toArray();
  }

  public async obtenerItemsCotizacionLocal(quoteId: string): Promise<QuoteItem[]> {
    return db.quote_items.where('quote_id').equals(quoteId).toArray();
  }

  public async crearCotizacion(input: CrearCotizacionInput): Promise<Quote> {
    if (input.items.length === 0) {
      throw new Error('La cotización requiere al menos un artículo.');
    }

    const ahora = new Date().toISOString();
    const id = crypto.randomUUID();
    const clientOpId = crypto.randomUUID();
    const quoteNumber = `COT-${ahora.slice(2, 10).replace(/-/g, '')}-${id
      .slice(0, 4)
      .toUpperCase()}`;

    const items: QuoteItem[] = input.items.map((it) => ({
      id: crypto.randomUUID(),
      quote_id: id,
      product_id: it.product_id,
      qty: it.qty,
      unit_price_usd: redondear(it.unit_price_usd, 2),
      line_total_usd: redondear(it.qty * it.unit_price_usd, 2),
    }));

    const subtotal = redondear(
      items.reduce((acc, i) => acc + i.line_total_usd, 0),
      2
    );

    const quote: Quote = {
      id,
      client_op_id: clientOpId,
      quote_number: quoteNumber,
      customer_id: input.customer_id ?? null,
      customer_name: input.customer_name.trim() || 'Consumidor Final',
      customer_document: input.customer_document.trim(),
      status: 'open',
      fx_bcv_snapshot: input.fx_bcv_snapshot,
      subtotal_usd: subtotal,
      total_usd: subtotal,
      valid_until:
        input.valid_until ||
        new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10),
      notes: input.notes?.trim() || null,
      created_at: ahora,
    };

    await db.transaction(
      'rw',
      [db.quotes, db.quote_items, db.pos_sync_queue],
      async () => {
        await db.quotes.put(quote);
        await db.quote_items.bulkPut(items);
        await db.pos_sync_queue.put({
          id: crypto.randomUUID(),
          client_op_id: clientOpId,
          op_type: 'sync_quote',
          entity_id: id,
          payload: {
            ...quote,
            items,
          },
          created_at: ahora,
          status: 'pending',
          attempts: 0,
        });
      }
    );

    if (navigator.onLine && isSupabaseConfigured) {
      await this.procesarColaPos();
    } else {
      this.notificarCambioCola();
    }

    return quote;
  }

  public async marcarCotizacionConvertida(
    quoteId: string,
    ref: { saleId?: string; invoiceId?: string }
  ): Promise<void> {
    const quote = await db.quotes.get(quoteId);
    if (!quote) return;

    const actualizada: Quote = {
      ...quote,
      status: 'converted',
      converted_sale_id: ref.saleId ?? quote.converted_sale_id ?? null,
      converted_invoice_id: ref.invoiceId ?? quote.converted_invoice_id ?? null,
    };

    await db.transaction('rw', [db.quotes, db.pos_sync_queue], async () => {
      await db.quotes.put(actualizada);
      const enCola = await db.pos_sync_queue
        .where('client_op_id')
        .equals(quote.client_op_id)
        .first();

      const items = await db.quote_items.where('quote_id').equals(quoteId).toArray();

      if (enCola) {
        await db.pos_sync_queue.update(enCola.id, {
          payload: { ...actualizada, items },
          status: 'pending',
        });
      } else {
        await db.pos_sync_queue.put({
          id: crypto.randomUUID(),
          client_op_id: quote.client_op_id,
          op_type: 'sync_quote',
          entity_id: quote.id,
          payload: { ...actualizada, items },
          created_at: new Date().toISOString(),
          status: 'pending',
          attempts: 0,
        });
      }
    });

    if (navigator.onLine && isSupabaseConfigured) {
      await this.procesarColaPos();
    } else {
      this.notificarCambioCola();
    }
  }

  public async procesarColaPos(): Promise<{
    procesadas: number;
    fallidas: number;
    errores: string[];
  }> {
    if (this.syncEnCurso) return this.syncEnCurso;
    this.syncEnCurso = this.ejecutarColaPos().finally(() => {
      this.syncEnCurso = null;
    });
    return this.syncEnCurso;
  }

  private async ejecutarColaPos(): Promise<{
    procesadas: number;
    fallidas: number;
    errores: string[];
  }> {
    const cola = await db.pos_sync_queue.orderBy('created_at').toArray();
    if (cola.length === 0 || !navigator.onLine || !isSupabaseConfigured) {
      return { procesadas: 0, fallidas: 0, errores: [] };
    }

    let procesadas = 0;
    let fallidas = 0;
    const errores: string[] = [];

    for (const item of cola) {
      await db.pos_sync_queue.update(item.id, { status: 'syncing' });
      try {
        const rpcName =
          item.op_type === 'sync_quote'
            ? 'rpc_guardar_cotizacion'
            : 'rpc_sincronizar_sesion_caja';

        const { error } = await supabase.rpc(rpcName, {
          p_payload: item.payload,
        });

        if (error) throw new Error(error.message);

        await db.pos_sync_queue.delete(item.id);
        procesadas += 1;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Error sincronizando POS';
        fallidas += 1;
        errores.push(msg);
        await db.pos_sync_queue.update(item.id, {
          status: 'error',
          attempts: item.attempts + 1,
          last_error: msg,
        });
      }
    }

    this.notificarCambioCola();
    return { procesadas, fallidas, errores };
  }

  public async refrescarCotizacionesYSesionesRemotas(): Promise<void> {
    if (!navigator.onLine || !isSupabaseConfigured) return;

    const cola = await db.pos_sync_queue.toArray();
    const pendientesIds = new Set(cola.map((c) => c.entity_id));

    const [quotesRes, quoteItemsRes, sessionsRes] = await Promise.all([
      supabase.from('quotes').select('*').order('created_at', { ascending: false }).limit(100),
      supabase.from('quote_items').select('*').limit(500),
      supabase.from('cash_sessions').select('*').order('opened_at', { ascending: false }).limit(30),
    ]);

    await db.transaction(
      'rw',
      [db.quotes, db.quote_items, db.cash_sessions],
      async () => {
        if (!quotesRes.error && quotesRes.data) {
          const seguras = (quotesRes.data as Quote[]).filter(
            (q) => !pendientesIds.has(q.id)
          );
          if (seguras.length > 0) await db.quotes.bulkPut(seguras);
        }
        if (!quoteItemsRes.error && quoteItemsRes.data) {
          const seguros = (quoteItemsRes.data as QuoteItem[]).filter(
            (qi) => !pendientesIds.has(qi.quote_id)
          );
          if (seguros.length > 0) await db.quote_items.bulkPut(seguros);
        }
        if (!sessionsRes.error && sessionsRes.data) {
          const seguras = (sessionsRes.data as CashSession[]).filter(
            (s) => !pendientesIds.has(s.id)
          );
          if (seguras.length > 0) await db.cash_sessions.bulkPut(seguras);
        }
      }
    );
  }
}

export const cashSessionService = new CashSessionService();
