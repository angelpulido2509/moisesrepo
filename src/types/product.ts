export interface Producto {
  id: string;
  codigo: string;
  oem_code?: string;
  alt_code?: string;
  brand?: string;
  nombre: string;
  descripcion: string;
  costo_usd?: number;
  precio_usd: number;
  margen_ganancia: number;
  stock: number;
  imagen_url?: string | null;
  updated_at: string;
}

export interface ItemCarrito {
  producto: Producto;
  cantidad: number;
  precio_unitario_usd: number;
  subtotal_usd: number;
}
