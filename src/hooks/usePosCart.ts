import { useCallback, useMemo, useState } from 'react';
import { convertirUsdABs, redondear } from '@/services/currencyService';
import type { ItemCarrito, Producto } from '@/types';

export function usePosCart(tasaBcv: number) {
  const [items, setItems] = useState<ItemCarrito[]>([]);

  const agregarProducto = useCallback((producto: Producto, cantidad = 1) => {
    if (cantidad <= 0) return;
    setItems((prev) => {
      const existente = prev.find((i) => i.producto.id === producto.id);
      if (existente) {
        const nuevaCantidad = Math.min(producto.stock, existente.cantidad + cantidad);
        return prev.map((i) =>
          i.producto.id === producto.id
            ? {
                ...i,
                cantidad: nuevaCantidad,
                subtotal_usd: redondear(nuevaCantidad * i.precio_unitario_usd, 4),
              }
            : i
        );
      }

      const cantidadInicial = Math.min(producto.stock, cantidad);
      if (cantidadInicial <= 0) return prev;

      return [
        ...prev,
        {
          producto,
          cantidad: cantidadInicial,
          precio_unitario_usd: producto.precio_usd,
          subtotal_usd: redondear(cantidadInicial * producto.precio_usd, 4),
        },
      ];
    });
  }, []);

  const cargarDesdeLineas = useCallback(
    (
      lineas: Array<{
        producto: Producto;
        cantidad: number;
        precio_unitario_usd: number;
      }>
    ): { cargados: number; omitidosPorStock: string[] } => {
      const nuevos: ItemCarrito[] = [];
      const omitidosPorStock: string[] = [];

      for (const l of lineas) {
        const cant = Math.min(l.producto.stock, Math.max(0, Math.round(l.cantidad)));
        if (cant <= 0) {
          omitidosPorStock.push(l.producto.nombre);
          continue;
        }
        if (cant < l.cantidad) {
          omitidosPorStock.push(`${l.producto.nombre} (ajustado a stock ${cant})`);
        }
        nuevos.push({
          producto: l.producto,
          cantidad: cant,
          precio_unitario_usd: l.precio_unitario_usd,
          subtotal_usd: redondear(cant * l.precio_unitario_usd, 4),
        });
      }

      setItems(nuevos);
      return { cargados: nuevos.length, omitidosPorStock };
    },
    []
  );

  const actualizarCantidad = useCallback((productoId: string, cantidad: number) => {
    if (cantidad <= 0) {
      setItems((prev) => prev.filter((i) => i.producto.id !== productoId));
      return;
    }
    setItems((prev) =>
      prev.map((i) => {
        if (i.producto.id !== productoId) return i;
        const clamped = Math.min(i.producto.stock, cantidad);
        return {
          ...i,
          cantidad: clamped,
          subtotal_usd: redondear(clamped * i.precio_unitario_usd, 4),
        };
      })
    );
  }, []);

  const eliminarProducto = useCallback((productoId: string) => {
    setItems((prev) => prev.filter((i) => i.producto.id !== productoId));
  }, []);

  const vaciarCarrito = useCallback(() => {
    setItems([]);
  }, []);

  const totalUsd = useMemo(
    () => redondear(items.reduce((acc, item) => acc + item.subtotal_usd, 0), 2),
    [items]
  );

  const totalBs = useMemo(
    () => convertirUsdABs(totalUsd, tasaBcv),
    [totalUsd, tasaBcv]
  );

  return {
    items,
    totalUsd,
    totalBs,
    agregarProducto,
    cargarDesdeLineas,
    actualizarCantidad,
    eliminarProducto,
    vaciarCarrito,
  };
}
