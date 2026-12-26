import * as XLSX from 'xlsx';
import { redondear } from '@/services/currencyService';

export interface ProductoImportadoFila {
  filaExcel: number;
  codigo: string;
  nombre: string;
  oem_code: string;
  brand: string;
  stock: number;
  costo_usd: number;
  precio_usd: number;
  margen_ganancia: number;
  almacen: string;
  descripcion: string;
}

export interface ErrorImportacionFila {
  filaExcel: number;
  codigo: string;
  motivo: string;
}

export interface ResultadoParseoExcel {
  hojaUsada: string;
  validos: ProductoImportadoFila[];
  errores: ErrorImportacionFila[];
}

function normalizarHeader(valor: unknown): string {
  return String(valor ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function parsearNumero(valor: unknown): number {
  if (typeof valor === 'number') return Number.isFinite(valor) ? valor : NaN;
  const limpio = String(valor ?? '')
    .replace(/[$\s]/g, '')
    .replace(/,/g, '.');
  if (!limpio) return 0;
  const num = Number(limpio);
  return Number.isFinite(num) ? num : NaN;
}

/**
 * Parsea la plantilla `Plantilla_Inventario_POS_Repuestos-v2.xlsx` (hoja `Inventario_Repuestos`)
 * o cualquier Excel/CSV con encabezados equivalentes (SKU, Descripción, Número de parte, Marca,
 * Cantidad, Costo, Precio de venta, Almacén).
 */
export async function parsearPlantillaInventarioExcel(
  file: File
): Promise<ResultadoParseoExcel> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });

  const hojaPreferida =
    workbook.SheetNames.find(
      (n) => normalizarHeader(n) === 'inventario_repuestos'
    ) ?? workbook.SheetNames[0];

  if (!hojaPreferida) {
    throw new Error('El archivo Excel no contiene hojas válidas.');
  }

  const sheet = workbook.Sheets[hojaPreferida];
  const matriz = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: '',
  });

  // Ubicar dinámicamente la fila de encabezados (fila 4 en la plantilla v2)
  let headerRowIdx = -1;
  let colMap = {
    sku: 0,
    nombre: 1,
    oem: 2,
    marca: 3,
    cantidad: 4,
    costo: 5,
    precio: 6,
    almacen: 7,
  };

  for (let i = 0; i < Math.min(matriz.length, 15); i++) {
    const fila = matriz[i] ?? [];
    const norm = fila.map(normalizarHeader);
    const idxSku = norm.findIndex((h) => h === 'sku' || h === 'codigo');
    const idxNombre = norm.findIndex(
      (h) => h === 'descripcion' || h === 'nombre' || h === 'repuesto'
    );
    if (idxSku !== -1 && idxNombre !== -1) {
      headerRowIdx = i;
      colMap = {
        sku: idxSku,
        nombre: idxNombre,
        oem: norm.findIndex((h) => h.includes('parte') || h === 'oem'),
        marca: norm.findIndex((h) => h === 'marca' || h === 'brand'),
        cantidad: norm.findIndex((h) => h === 'cantidad' || h === 'stock'),
        costo: norm.findIndex((h) => h === 'costo' || h === 'costo usd'),
        precio: norm.findIndex(
          (h) => h.includes('precio') || h === 'precio de venta'
        ),
        almacen: norm.findIndex((h) => h === 'almacen' || h === 'ubicacion'),
      };
      break;
    }
  }

  if (headerRowIdx === -1) {
    throw new Error(
      'No se encontraron los encabezados esperados (SKU y Descripción) en el archivo.'
    );
  }

  const validos: ProductoImportadoFila[] = [];
  const errores: ErrorImportacionFila[] = [];
  const skusVistos = new Set<string>();

  for (let r = headerRowIdx + 1; r < matriz.length; r++) {
    const fila = matriz[r] ?? [];
    const filaExcel = r + 1;

    const skuRaw = String(fila[colMap.sku] ?? '').trim();
    const nombreRaw = String(fila[colMap.nombre] ?? '').trim();

    // Ignorar fila vacía
    if (!skuRaw && !nombreRaw) {
      continue;
    }

    // Ignorar fila 5 de texto guía de la plantilla v2
    const skuNorm = normalizarHeader(skuRaw);
    if (
      skuNorm.startsWith('codigo unico interno') ||
      normalizarHeader(nombreRaw).startsWith('nombre y aplicacion')
    ) {
      continue;
    }

    if (!skuRaw) {
      errores.push({
        filaExcel,
        codigo: '(vacío)',
        motivo: 'Falta el código SKU.',
      });
      continue;
    }

    if (!nombreRaw) {
      errores.push({
        filaExcel,
        codigo: skuRaw,
        motivo: 'Falta la descripción/nombre del artículo.',
      });
      continue;
    }

    const skuKey = skuRaw.toUpperCase();
    if (skusVistos.has(skuKey)) {
      errores.push({
        filaExcel,
        codigo: skuRaw,
        motivo: 'SKU duplicado dentro del mismo archivo Excel.',
      });
      continue;
    }

    const stockNum =
      colMap.cantidad >= 0 ? parsearNumero(fila[colMap.cantidad]) : 0;
    const costoNum = colMap.costo >= 0 ? parsearNumero(fila[colMap.costo]) : 0;
    const precioNum =
      colMap.precio >= 0 ? parsearNumero(fila[colMap.precio]) : 0;

    if (!Number.isFinite(stockNum) || stockNum < 0) {
      errores.push({
        filaExcel,
        codigo: skuRaw,
        motivo: 'Cantidad/Stock inválido.',
      });
      continue;
    }

    if (!Number.isFinite(costoNum) || costoNum < 0) {
      errores.push({
        filaExcel,
        codigo: skuRaw,
        motivo: 'Costo en USD inválido.',
      });
      continue;
    }

    if (!Number.isFinite(precioNum) || precioNum <= 0) {
      errores.push({
        filaExcel,
        codigo: skuRaw,
        motivo: 'El Precio de venta en USD debe ser mayor a 0.',
      });
      continue;
    }

    const oem = colMap.oem >= 0 ? String(fila[colMap.oem] ?? '').trim() : '';
    const brand =
      colMap.marca >= 0 ? String(fila[colMap.marca] ?? '').trim() : '';
    const almacen =
      colMap.almacen >= 0 ? String(fila[colMap.almacen] ?? '').trim() : '';

    const margenPct =
      costoNum > 0
        ? redondear(((precioNum - costoNum) / costoNum) * 100, 2)
        : 0;

    skusVistos.add(skuKey);
    validos.push({
      filaExcel,
      codigo: skuRaw,
      nombre: nombreRaw,
      oem_code: oem,
      brand,
      stock: Math.trunc(stockNum),
      costo_usd: redondear(costoNum, 4),
      precio_usd: redondear(precioNum, 4),
      margen_ganancia: Math.max(0, margenPct),
      almacen,
      descripcion: almacen ? `Almacén: ${almacen}` : '',
    });
  }

  return {
    hojaUsada: hojaPreferida,
    validos,
    errores,
  };
}
