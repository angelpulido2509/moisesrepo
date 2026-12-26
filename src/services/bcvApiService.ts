import { syncService } from './syncService';

export const BCV_API_URL = 'https://ve.dolarapi.com/v1/dolares/oficial';
export const BCV_POLL_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 horas
const LAST_CHECK_KEY = 'pos_bcv_api_last_check';

export interface BcvApiQuote {
  tasa: number;
  fechaActualizacion: string | null;
}

export interface BcvSyncResult {
  actualizada: boolean;
  omitida: boolean;
  tasa: number;
  fechaActualizacion: string | null;
}

export function obtenerUltimaConsultaBcvApi(): number | null {
  if (typeof window === 'undefined') return null;
  const raw = window.localStorage.getItem(LAST_CHECK_KEY);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function guardarUltimaConsultaBcvApi(ts: number): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(LAST_CHECK_KEY, String(ts));
}

export async function consultarTasaBcvOficial(): Promise<BcvApiQuote> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);

  try {
    const res = await fetch(BCV_API_URL, {
      method: 'GET',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`API BCV respondió ${res.status}`);
    }
    const data = (await res.json()) as {
      promedio?: number | string | null;
      fechaActualizacion?: string | null;
    };
    const promedio = Number(data?.promedio);
    if (!Number.isFinite(promedio) || promedio <= 0) {
      throw new Error('La API BCV no devolvió un promedio válido.');
    }
    return {
      tasa: Number(promedio.toFixed(4)),
      fechaActualizacion: data?.fechaActualizacion ?? null,
    };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Consulta la API oficial del BCV como máximo cada 6 horas (salvo `forzar = true`),
 * y actualiza Supabase + IndexedDB solo si el valor cambió.
 */
export async function sincronizarTasaBcvSiCorresponde(
  tasaActual: number,
  forzar = false
): Promise<BcvSyncResult> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      actualizada: false,
      omitida: true,
      tasa: tasaActual,
      fechaActualizacion: null,
    };
  }

  const ahora = Date.now();
  const ultima = obtenerUltimaConsultaBcvApi();
  if (!forzar && ultima && ahora - ultima < BCV_POLL_INTERVAL_MS) {
    return {
      actualizada: false,
      omitida: true,
      tasa: tasaActual,
      fechaActualizacion: null,
    };
  }

  const quote = await consultarTasaBcvOficial();
  guardarUltimaConsultaBcvApi(ahora);

  if (Math.abs(quote.tasa - tasaActual) > 0.0001) {
    const guardada = await syncService.actualizarTasaBcv(quote.tasa);
    return {
      actualizada: true,
      omitida: false,
      tasa: guardada.tasa_bcv,
      fechaActualizacion: quote.fechaActualizacion,
    };
  }

  return {
    actualizada: false,
    omitida: false,
    tasa: tasaActual,
    fechaActualizacion: quote.fechaActualizacion,
  };
}
