import { db } from './db';
import { isSupabaseConfigured, supabase } from './supabaseClient';
import {
  calcularComisionMercadoLibre,
  calcularComisionVendedor,
  calcularTotalesOperacion,
  obtenerComisionMlPct,
  obtenerComisionVendedorBasePct,
  redondear,
} from './currencyService';
import { cxcSyncService } from './cxcSyncService';
import { cxpSyncService } from './cxpSyncService';
import { cashSessionService } from './cashSessionService';
import { salesOrderService } from './salesOrderService';
import type {
  DetalleVenta,
  MetodoPagoSimple,
  NuevaVentaInput,
  Producto,
  ResultadoSincronizacion,
  SalePaymentLine,
  TasaCambio,
  Venta,
  VentaPendiente,
} from '@/types';

/** Intervalo de respaldo para sincronización periódica (5 minutos) */
export const INTERVALO_SINCRONIZACION_MS = 5 * 60 * 1000;

export interface EstadoMotorSync {
  sincronizando: boolean;
  pendientes: number;
  ultimaSincronizacion: string | null;
  ultimoError: string | null;
}

type SyncListener = (estado: EstadoMotorSync) => void;

class SyncService {
  private estado: EstadoMotorSync = {
    sincronizando: false,
    pendientes: 0,
    ultimaSincronizacion: null,
    ultimoError: null,
  };

  private listeners = new Set<SyncListener>();
  private syncEnCurso: Promise<ResultadoSincronizacion> | null = null;
  private intervaloId: ReturnType<typeof setInterval> | null = null;
  private onlineHandler: (() => void) | null = null;
  private cxcQueueHandler: (() => void) | null = null;
  private cxpQueueHandler: (() => void) | null = null;
  private posQueueHandler: (() => void) | null = null;
  private swMessageHandler: ((event: MessageEvent) => void) | null = null;
  private iniciado = false;

  public suscribir(listener: SyncListener): () => void {
    this.listeners.add(listener);
    listener({ ...this.estado });
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitirEstado(parcial?: Partial<EstadoMotorSync>): void {
    if (parcial) {
      this.estado = { ...this.estado, ...parcial };
    }
    const snapshot = { ...this.estado };
    this.listeners.forEach((listener) => listener(snapshot));
  }

  private async actualizarConteoPendientes(): Promise<number> {
    const [ventasPendientes, cxcPendientes, cxpPendientes, posPendientes] = await Promise.all([
      db.ventas_pendientes.count(),
      db.cxc_sync_queue.count(),
      db.cxp_sync_queue.count(),
      db.pos_sync_queue.count(),
    ]);
    const total = ventasPendientes + cxcPendientes + cxpPendientes + posPendientes;
    this.emitirEstado({ pendientes: total });
    return total;
  }

  /**
   * Inicia el motor offline-first:
   * - Listener `online` para disparo inmediato de cola al recuperar red.
   * - Intervalo de respaldo cada 5 minutos para sincronizar ventas y refrescar catálogo/tasa.
   * - Listener de mensajes desde el Service Worker (Workbox Background Sync).
   */
  public iniciarMotorSincronizacion(): () => void {
    if (this.iniciado) {
      return () => this.detenerMotorSincronizacion();
    }
    this.iniciado = true;

    void this.actualizarConteoPendientes();

    this.onlineHandler = () => {
      void this.sincronizarTodo();
    };
    window.addEventListener('online', this.onlineHandler);

    this.cxcQueueHandler = () => {
      void this.actualizarConteoPendientes();
    };
    window.addEventListener('pos:cxc-queue-changed', this.cxcQueueHandler);

    this.cxpQueueHandler = () => {
      void this.actualizarConteoPendientes();
    };
    window.addEventListener('pos:cxp-queue-changed', this.cxpQueueHandler);

    this.posQueueHandler = () => {
      void this.actualizarConteoPendientes();
    };
    window.addEventListener('pos:pos-queue-changed', this.posQueueHandler);

    this.intervaloId = setInterval(() => {
      if (navigator.onLine) {
        void this.sincronizarTodo();
      }
    }, INTERVALO_SINCRONIZACION_MS);

    if ('serviceWorker' in navigator) {
      this.swMessageHandler = (event: MessageEvent) => {
        if (event.data?.type === 'WORKBOX_BG_SYNC_COMPLETED') {
          void this.refrescarCatalogoYTasa();
        } else if (event.data?.type === 'WORKBOX_BG_SYNC_TRIGGER') {
          void this.sincronizarTodo();
        }
      };
      navigator.serviceWorker.addEventListener('message', this.swMessageHandler);
    }

    if (navigator.onLine) {
      void this.sincronizarTodo();
    }

    return () => this.detenerMotorSincronizacion();
  }

  public detenerMotorSincronizacion(): void {
    if (!this.iniciado) return;
    this.iniciado = false;

    if (this.onlineHandler) {
      window.removeEventListener('online', this.onlineHandler);
      this.onlineHandler = null;
    }

    if (this.cxcQueueHandler) {
      window.removeEventListener('pos:cxc-queue-changed', this.cxcQueueHandler);
      this.cxcQueueHandler = null;
    }

    if (this.cxpQueueHandler) {
      window.removeEventListener('pos:cxp-queue-changed', this.cxpQueueHandler);
      this.cxpQueueHandler = null;
    }

    if (this.posQueueHandler) {
      window.removeEventListener('pos:pos-queue-changed', this.posQueueHandler);
      this.posQueueHandler = null;
    }

    if (this.intervaloId !== null) {
      clearInterval(this.intervaloId);
      this.intervaloId = null;
    }

    if (this.swMessageHandler && 'serviceWorker' in navigator) {
      navigator.serviceWorker.removeEventListener('message', this.swMessageHandler);
      this.swMessageHandler = null;
    }
  }

  /**
   * Descarga catálogo completo y última tasa_cambio desde Supabase hacia IndexedDB.
   * Preserva el descuento optimista de ventas aún en cola local.
   */
  public async refrescarCatalogoYTasa(): Promise<void> {
    if (!navigator.onLine || !isSupabaseConfigured) {
      return;
    }

    const [productosRes, tasaRes] = await Promise.all([
      supabase.from('productos').select('*').order('nombre', { ascending: true }),
      supabase
        .from('tasa_cambio')
        .select('*')
        .order('fecha_actualizacion', { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

    if (productosRes.error) {
      throw new Error(`Error al actualizar catálogo: ${productosRes.error.message}`);
    }
    if (tasaRes.error) {
      throw new Error(`Error al actualizar tasa de cambio: ${tasaRes.error.message}`);
    }

    const productosRemotos = (productosRes.data ?? []) as Producto[];
    const tasaRemota = tasaRes.data as TasaCambio | null;

    await db.transaction(
      'rw',
      [db.productos, db.tasa_cambio, db.ventas_pendientes],
      async () => {
        const pendientes = await db.ventas_pendientes.toArray();
        const descuentoPendientePorProducto = new Map<string, number>();

        for (const venta of pendientes) {
          for (const item of venta.detalles) {
            const acumulado = descuentoPendientePorProducto.get(item.producto_id) ?? 0;
            descuentoPendientePorProducto.set(item.producto_id, acumulado + item.cantidad);
          }
        }

        const productosAjustados: Producto[] = productosRemotos.map((prod) => {
          const reservado = descuentoPendientePorProducto.get(prod.id) ?? 0;
          return {
            ...prod,
            stock: Math.max(0, prod.stock - reservado),
          };
        });

        await db.productos.clear();
        if (productosAjustados.length > 0) {
          await db.productos.bulkPut(productosAjustados);
        }

        if (tasaRemota) {
          await db.tasa_cambio.clear();
          await db.tasa_cambio.put(tasaRemota);
        }
      }
    );
  }

  public async obtenerCatalogoLocal(): Promise<Producto[]> {
    return db.productos.orderBy('nombre').toArray();
  }

  public async obtenerUltimaTasaLocal(): Promise<TasaCambio | undefined> {
    const tasas = await db.tasa_cambio.orderBy('fecha_actualizacion').reverse().limit(1).toArray();
    return tasas[0];
  }

  /**
   * Actualiza la tasa BCV en Supabase (solo admin) y sincroniza la copia local en IndexedDB.
   */
  public async actualizarTasaBcv(nuevaTasa: number): Promise<TasaCambio> {
    if (!navigator.onLine || !isSupabaseConfigured) {
      throw new Error('Se requiere conexión a internet para actualizar la tasa BCV oficial.');
    }
    if (nuevaTasa <= 0) {
      throw new Error('La tasa BCV debe ser mayor a 0.');
    }

    const { data, error } = await supabase
      .from('tasa_cambio')
      .insert({ tasa_bcv: redondear(nuevaTasa, 4) })
      .select()
      .single();

    if (error) {
      throw new Error(error.message);
    }

    const tasaGuardada = data as TasaCambio;
    await db.transaction('rw', db.tasa_cambio, async () => {
      await db.tasa_cambio.clear();
      await db.tasa_cambio.put(tasaGuardada);
    });

    return tasaGuardada;
  }

  /**
   * Crea o actualiza un producto en Supabase (solo admin) y actualiza IndexedDB.
   */
  public async guardarProducto(
    producto: Omit<Producto, 'id' | 'updated_at'> & { id?: string }
  ): Promise<Producto> {
    if (!navigator.onLine || !isSupabaseConfigured) {
      throw new Error('Se requiere conexión a internet para editar o crear productos.');
    }

    const payload = {
      ...(producto.id ? { id: producto.id } : {}),
      codigo: producto.codigo.trim(),
      oem_code: (producto.oem_code ?? '').trim(),
      alt_code: (producto.alt_code ?? '').trim(),
      brand: (producto.brand ?? '').trim(),
      nombre: producto.nombre.trim(),
      descripcion: producto.descripcion.trim(),
      precio_usd: redondear(producto.precio_usd, 4),
      margen_ganancia: redondear(producto.margen_ganancia, 2),
      stock: Math.max(0, Math.trunc(producto.stock)),
      imagen_url: producto.imagen_url ?? null,
    };

    const { data, error } = await supabase
      .from('productos')
      .upsert(payload, { onConflict: 'id' })
      .select()
      .single();

    if (error) {
      throw new Error(error.message);
    }

    const productoGuardado = data as Producto;
    await db.productos.put(productoGuardado);
    return productoGuardado;
  }

  /**
   * Comprime una imagen en el navegador (máx 480px) y la sube al bucket público `productos-imagenes`.
   */
  public async subirImagenProducto(file: File, codigoSku: string): Promise<string> {
    if (!navigator.onLine || !isSupabaseConfigured) {
      throw new Error('Se requiere conexión a internet para subir imágenes de productos.');
    }

    const blob = await new Promise<Blob>((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('No se pudo leer el archivo de imagen.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('El archivo no es una imagen válida.'));
        img.onload = () => {
          const maxDim = 480;
          const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(file);
            return;
          }
          ctx.drawImage(img, 0, 0, w, h);
          canvas.toBlob(
            (out) => resolve(out ?? file),
            'image/webp',
            0.82
          );
        };
        img.src = String(reader.result ?? '');
      };
      reader.readAsDataURL(file);
    });

    const skuLimpio = (codigoSku.trim() || 'articulo').replace(/[^a-zA-Z0-9_-]/g, '_');
    const path = `${skuLimpio}-${Date.now()}.webp`;

    const { error: uploadError } = await supabase.storage
      .from('productos-imagenes')
      .upload(path, blob, {
        contentType: 'image/webp',
        upsert: true,
      });

    if (uploadError) {
      throw new Error(`Error subiendo imagen: ${uploadError.message}`);
    }

    const { data } = supabase.storage
      .from('productos-imagenes')
      .getPublicUrl(path);

    return data.publicUrl;
  }

  /**
   * Importa o actualiza un lote de repuestos desde plantilla Excel por SKU (`codigo`).
   */
  public async importarProductosLote(
    items: Array<
      Omit<Producto, 'id' | 'updated_at'> & {
        costo_usd?: number;
      }
    >
  ): Promise<Producto[]> {
    if (!navigator.onLine || !isSupabaseConfigured) {
      throw new Error('Se requiere conexión a internet para importar artículos desde Excel.');
    }
    if (items.length === 0) return [];

    const payloads = items.map((p) => ({
      codigo: p.codigo.trim(),
      oem_code: (p.oem_code ?? '').trim(),
      alt_code: (p.alt_code ?? '').trim(),
      brand: (p.brand ?? '').trim(),
      nombre: p.nombre.trim(),
      descripcion: p.descripcion.trim(),
      costo_usd: redondear(p.costo_usd ?? 0, 4),
      precio_usd: redondear(p.precio_usd, 4),
      margen_ganancia: redondear(p.margen_ganancia, 2),
      stock: Math.max(0, Math.trunc(p.stock)),
    }));

    const { data, error } = await supabase
      .from('productos')
      .upsert(payloads, { onConflict: 'codigo' })
      .select();

    if (error) {
      throw new Error(error.message);
    }

    const guardados = (data ?? []) as Producto[];
    await db.productos.bulkPut(guardados);
    return guardados;
  }

  /**
   * Obtiene historial reciente de ventas combinando registros sincronizados en Supabase
   * y ventas pendientes locales en IndexedDB.
   */
  public async obtenerHistorialVentas(limite = 50): Promise<Venta[]> {
    const pendientes = await db.ventas_pendientes.orderBy('created_at').reverse().toArray();
    if (!navigator.onLine || !isSupabaseConfigured) {
      return pendientes;
    }

    const { data, error } = await supabase
      .from('ventas')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(limite);

    if (error) {
      return pendientes;
    }

    const remotas = (data ?? []) as Venta[];
    const idsPendientes = new Set(pendientes.map((p) => p.id));
    return [...pendientes, ...remotas.filter((r) => !idsPendientes.has(r.id))];
  }

  /**
   * Registra una venta aplicando el cálculo multimoneda:
   * - Offline (`!navigator.onLine`): guarda en `ventas_pendientes` y descuenta stock optimista.
   * - Online: envía inmediatamente a Supabase y recupera el correlativo `numero_nota`;
   *   si falla la red, hace fallback automático a cola offline.
   */
  public async registrarVenta(
    input: NuevaVentaInput
  ): Promise<Venta & { detalles: DetalleVenta[] }> {
    if (input.items.length === 0) {
      throw new Error('No se puede registrar una venta sin productos.');
    }

    const ventaId = crypto.randomUUID();
    const ahoraIso = new Date().toISOString();

    const detalles: DetalleVenta[] = input.items.map((item) => ({
      id: crypto.randomUUID(),
      venta_id: ventaId,
      producto_id: item.producto_id,
      cantidad: item.cantidad,
      precio_unitario_usd: redondear(item.precio_unitario_usd, 4),
      subtotal_usd: redondear(item.cantidad * item.precio_unitario_usd, 4),
    }));

    const subtotalUsd = redondear(
      detalles.reduce((acc, d) => acc + d.subtotal_usd, 0),
      2
    );

    const calculo = calcularTotalesOperacion({
      subtotalUsd,
      metodoPago: input.metodo_pago,
      tasaBcv: input.tasa_aplicada,
      margenVesPct: input.margen_ves_pct,
    });

    const roundingAdjustment = redondear(input.rounding_adjustment_usd ?? 0, 4);
    const canalVenta = input.canal_venta ?? 'tienda';
    const comisionMl = calcularComisionMercadoLibre(
      calculo.totalUsd,
      canalVenta,
      input.comision_ml_pct ?? obtenerComisionMlPct()
    );
    const pctVendedor =
      input.comision_vendedor_pct ??
      (input.vendedor_id
        ? (await salesOrderService.obtenerComisionVendedorPct(input.vendedor_id)) ||
          obtenerComisionVendedorBasePct()
        : 0);
    const comisionVendedor = calcularComisionVendedor(
      calculo.totalUsd,
      input.vendedor_id,
      pctVendedor
    );

    const pagosFinales: SalePaymentLine[] =
      input.pagos && input.pagos.length > 0
        ? input.pagos.map((p) => ({
            ...p,
            id: p.id || crypto.randomUUID(),
            venta_id: ventaId,
          }))
        : [
            {
              id: crypto.randomUUID(),
              venta_id: ventaId,
              payment_method: (input.metodo_pago === 'mixto'
                ? 'cash_usd'
                : input.metodo_pago) as MetodoPagoSimple,
              currency_code: calculo.monedaOperacion,
              amount_original: calculo.montoLiquidar,
              fx_rate_applied:
                calculo.monedaOperacion === 'VES' ? input.tasa_aplicada : 1,
              amount_usd_eq: calculo.totalUsd,
            },
          ];

    const ventaLocal: VentaPendiente = {
      id: ventaId,
      cliente_nombre: input.cliente_nombre.trim() || 'Consumidor Final',
      cliente_documento: input.cliente_documento.trim(),
      subtotal_usd: calculo.subtotalUsd,
      total_usd: calculo.totalUsd,
      total_bs: calculo.totalBs,
      tasa_aplicada: input.tasa_aplicada,
      metodo_pago: input.metodo_pago,
      moneda_operacion: calculo.monedaOperacion,
      cash_session_id: input.cash_session_id ?? null,
      rounding_adjustment_usd: roundingAdjustment,
      canal_venta: comisionMl.canal,
      comision_ml_pct: comisionMl.comisionMlPct,
      comision_ml_usd: comisionMl.comisionMlUsd,
      vendedor_id: input.vendedor_id ?? null,
      sales_order_id: input.sales_order_id ?? null,
      comision_vendedor_pct: comisionVendedor.comisionVendedorPct,
      comision_vendedor_usd: comisionVendedor.comisionVendedorUsd,
      pagos: pagosFinales,
      estado_sincronizacion: 'pendiente',
      created_at: ahoraIso,
      detalles,
      intentos_sync: 0,
    };

    if (ventaLocal.cash_session_id) {
      cashSessionService.registrarVentaEnLedgerTurnoLocal({
        venta_id: ventaId,
        cash_session_id: ventaLocal.cash_session_id,
        total_usd: ventaLocal.total_usd,
        rounding_adjustment_usd: roundingAdjustment,
        pagos: pagosFinales,
        created_at: ahoraIso,
      });
    }

    if (!navigator.onLine || !isSupabaseConfigured) {
      await this.guardarVentaOfflineYDescontarStock(ventaLocal);
      await this.solicitarBackgroundSyncWorkbox();
      return ventaLocal;
    }

    try {
      const { error } = await supabase.rpc('sincronizar_lote_ventas', {
        p_ventas: [this.serializarVentaParaRpc(ventaLocal)],
      });

      if (error) {
        throw error;
      }

      // Obtener el correlativo SERIAL asignado por PostgreSQL para la Nota de Entrega
      const { data: ventaRemota } = await supabase
        .from('ventas')
        .select('numero_nota')
        .eq('id', ventaId)
        .maybeSingle();

      await this.descontarStockLocalOptimista(detalles);
      void this.refrescarCatalogoYTasa().catch(() => undefined);

      return {
        ...ventaLocal,
        numero_nota: ventaRemota?.numero_nota as number | undefined,
        estado_sincronizacion: 'sincronizado',
      };
    } catch (err) {
      const mensaje = err instanceof Error ? err.message : 'Fallo de red durante el registro';
      await this.guardarVentaOfflineYDescontarStock({
        ...ventaLocal,
        ultimo_error: mensaje,
      });
      await this.solicitarBackgroundSyncWorkbox();
      return ventaLocal;
    }
  }

  private async guardarVentaOfflineYDescontarStock(venta: VentaPendiente): Promise<void> {
    await db.transaction('rw', db.ventas_pendientes, db.productos, async () => {
      await db.ventas_pendientes.put(venta);
      await this.aplicarDescuentoStockEnTransaccion(venta.detalles);
    });
    await this.actualizarConteoPendientes();
  }

  private async descontarStockLocalOptimista(detalles: DetalleVenta[]): Promise<void> {
    await db.transaction('rw', db.productos, async () => {
      await this.aplicarDescuentoStockEnTransaccion(detalles);
    });
  }

  private async aplicarDescuentoStockEnTransaccion(detalles: DetalleVenta[]): Promise<void> {
    for (const item of detalles) {
      const producto = await db.productos.get(item.producto_id);
      if (producto) {
        await db.productos.update(item.producto_id, {
          stock: Math.max(0, producto.stock - item.cantidad),
          updated_at: new Date().toISOString(),
        });
      }
    }
  }

  public async sincronizarVentasPendientes(): Promise<ResultadoSincronizacion> {
    if (this.syncEnCurso) {
      return this.syncEnCurso;
    }

    this.syncEnCurso = this.ejecutarSincronizacionLote().finally(() => {
      this.syncEnCurso = null;
    });

    return this.syncEnCurso;
  }

  public async sincronizarTodo(): Promise<ResultadoSincronizacion> {
    const resultado = await this.sincronizarVentasPendientes();
    if (navigator.onLine && isSupabaseConfigured) {
      try {
        const [resCxc, resCxp, resPos, resPedidos] = await Promise.all([
          cxcSyncService.procesarColaCxc(),
          cxpSyncService.procesarColaCxp(),
          cashSessionService.procesarColaPos(),
          salesOrderService.procesarColaPedidos(),
        ]);
        // Actualizar facturas issued -> overdue sin pisar partially_paid
        await supabase.rpc('rpc_actualizar_facturas_vencidas').then(() => undefined, () => undefined);
        await Promise.all([
          this.refrescarCatalogoYTasa(),
          cxcSyncService.refrescarCacheCxcDesdeSupabase(),
          cashSessionService.refrescarCotizacionesYSesionesRemotas(),
          salesOrderService.refrescarPedidosYVendedoresDesdeSupabase(),
        ]);
        const pendientesTotales = await this.actualizarConteoPendientes();
        const todosErrores = [
          ...resultado.errores,
          ...resCxc.errores,
          ...resCxp.errores,
          ...resPos.errores,
          ...resPedidos.errores,
        ];
        if (todosErrores.length > 0) {
          this.emitirEstado({ ultimoError: todosErrores[0] });
        } else {
          this.emitirEstado({
            ultimaSincronizacion: new Date().toISOString(),
            ultimoError: null,
          });
        }
        return {
          ...resultado,
          sincronizadas:
            resultado.sincronizadas +
            resCxc.procesadas +
            resCxp.procesadas +
            resPos.procesadas,
          fallidas:
            resultado.fallidas + resCxc.fallidas + resCxp.fallidas + resPos.fallidas,
          pendientesRestantes: pendientesTotales,
          errores: todosErrores,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Error refrescando catálogo y CxC';
        this.emitirEstado({ ultimoError: msg });
      }
    }
    return resultado;
  }

  private async ejecutarSincronizacionLote(): Promise<ResultadoSincronizacion> {
    const ahora = new Date().toISOString();
    const pendientes = await db.ventas_pendientes.orderBy('created_at').toArray();

    if (pendientes.length === 0) {
      const restantes = await this.actualizarConteoPendientes();
      this.emitirEstado({ pendientes: restantes, ultimoError: null });
      return {
        sincronizadas: 0,
        fallidas: 0,
        pendientesRestantes: restantes,
        errores: [],
        timestamp: ahora,
      };
    }

    if (!navigator.onLine || !isSupabaseConfigured) {
      return {
        sincronizadas: 0,
        fallidas: 0,
        pendientesRestantes: pendientes.length,
        errores: ['Sin conexión a internet o Supabase no configurado'],
        timestamp: ahora,
      };
    }

    this.emitirEstado({ sincronizando: true, ultimoError: null });

    try {
      const payloadLote = pendientes.map((v) => this.serializarVentaParaRpc(v));

      const { data, error } = await supabase.rpc('sincronizar_lote_ventas', {
        p_ventas: payloadLote,
      });

      if (error) {
        throw new Error(error.message);
      }

      const idsSincronizados: string[] = Array.isArray(data?.sincronizadas)
        ? (data.sincronizadas as string[])
        : pendientes.map((v) => v.id);

      await db.transaction('rw', db.ventas_pendientes, async () => {
        await db.ventas_pendientes.bulkDelete(idsSincronizados);
      });

      await this.refrescarCatalogoYTasa();

      const restantes = await this.actualizarConteoPendientes();
      this.emitirEstado({
        sincronizando: false,
        ultimaSincronizacion: ahora,
        ultimoError: null,
      });

      return {
        sincronizadas: idsSincronizados.length,
        fallidas: Math.max(0, pendientes.length - idsSincronizados.length),
        pendientesRestantes: restantes,
        errores: [],
        timestamp: ahora,
      };
    } catch (err) {
      const mensajeError = err instanceof Error ? err.message : 'Error desconocido en sincronización';

      await db.transaction('rw', db.ventas_pendientes, async () => {
        for (const venta of pendientes) {
          await db.ventas_pendientes.update(venta.id, {
            intentos_sync: (venta.intentos_sync ?? 0) + 1,
            ultimo_error: mensajeError,
          });
        }
      });

      const restantes = await this.actualizarConteoPendientes();
      this.emitirEstado({
        sincronizando: false,
        ultimoError: mensajeError,
      });

      return {
        sincronizadas: 0,
        fallidas: pendientes.length,
        pendientesRestantes: restantes,
        errores: [mensajeError],
        timestamp: ahora,
      };
    }
  }

  private serializarVentaParaRpc(venta: VentaPendiente) {
    return {
      id: venta.id,
      cliente_nombre: venta.cliente_nombre,
      cliente_documento: venta.cliente_documento,
      subtotal_usd: venta.subtotal_usd,
      total_usd: venta.total_usd,
      total_bs: venta.total_bs,
      tasa_aplicada: venta.tasa_aplicada,
      metodo_pago: venta.metodo_pago,
      moneda_operacion: venta.moneda_operacion,
      cash_session_id: venta.cash_session_id ?? '',
      rounding_adjustment_usd: venta.rounding_adjustment_usd ?? 0,
      canal_venta: venta.canal_venta ?? 'tienda',
      comision_ml_pct: venta.comision_ml_pct ?? 0,
      comision_ml_usd: venta.comision_ml_usd ?? 0,
      vendedor_id: venta.vendedor_id ?? '',
      sales_order_id: venta.sales_order_id ?? '',
      comision_vendedor_pct: venta.comision_vendedor_pct ?? 0,
      comision_vendedor_usd: venta.comision_vendedor_usd ?? 0,
      created_at: venta.created_at,
      detalles: venta.detalles.map((d) => ({
        id: d.id,
        producto_id: d.producto_id,
        cantidad: d.cantidad,
        precio_unitario_usd: d.precio_unitario_usd,
        subtotal_usd: d.subtotal_usd,
      })),
      pagos: (venta.pagos ?? []).map((p) => ({
        id: p.id,
        payment_method: p.payment_method,
        currency_code: p.currency_code,
        amount_original: p.amount_original,
        fx_rate_applied: p.fx_rate_applied,
        amount_usd_eq: p.amount_usd_eq,
        reference_code: p.reference_code ?? '',
      })),
    };
  }

  private async solicitarBackgroundSyncWorkbox(): Promise<void> {
    if (!('serviceWorker' in navigator)) return;
    try {
      const registration = await navigator.serviceWorker.ready;
      const regWithSync = registration as ServiceWorkerRegistration & {
        sync?: { register: (tag: string) => Promise<void> };
      };
      if (regWithSync.sync) {
        await regWithSync.sync.register('pos-ventas-sync');
      }
    } catch {
      // El respaldo por evento 'online' e intervalo de 5 minutos garantiza la sincronización
    }
  }
}

export const syncService = new SyncService();
