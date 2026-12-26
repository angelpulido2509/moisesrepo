# Arquitectura y Especificaciones del Sistema POS (antigravity.md)

## 1. Visión General y Contexto
Desarrollo de un sistema de Punto de Venta (POS) e inventario con arquitectura híbrida (Progressive Web App / Aplicación Web empaquetada para escritorio). El sistema está diseñado bajo una estrategia *Offline-First* para garantizar la continuidad operativa en entornos con conectividad inestable, manteniendo una base de código única adaptable tanto para terminales de escritorio (cajeros) como para dispositivos móviles (administración).

## 2. Stack Tecnológico Sugerido
* **Frontend:** React (interfaz responsiva adaptable a escritorio y móvil).
* **Almacenamiento Local (Offline):** IndexedDB (para almacenamiento de catálogo, cola de transacciones pendientes y estado local).
* **Service Worker & Caché:** Workbox de Google (estrategia *Stale-While-Revalidate* para activos estáticos y gestión de *Background Sync* para la cola de transacciones).
* **Base de Datos en la Nube / Backend:** Supabase (PostgreSQL gratuito con sincronización en tiempo real y autenticación).
* **Empaquetado Escritorio:** Electron o Tauri (o instalación directa como PWA desde el navegador) para facilitar la instalación mediante un ejecutable simple en Windows/Linux.

## 3. Reglas de Negocio (Flujo de Caja y Monedas)
Para evitar inconsistencias contables y errores humanos en el registro de ventas, la moneda de la transacción se asigna **automáticamente** según el método de pago seleccionado por el cajero:

* **Transacciones en Bolívares (VES):**
  * Pago Móvil
  * Transferencia Bancaria
  * Punto de Venta (Débito/Crédito nacional)
  * Efectivo (Bolívares)
* **Transacciones en Divisas (USD):**
  * Zelle
  * Binance (USDT / Pay)
  * Efectivo (Cash USD)

*Nota:* El sistema no debe permitir seleccionar un método de pago en divisas y registrar el ingreso en bolívares (ni viceversa) dentro de la misma línea de pago. Si hay pagos mixtos, cada fracción se registra con su respectivo método y moneda asociada.

## 4. Requisitos No Funcionales y Arquitectura Offline
1. **Operación Offline (Prioridad Alta):**
   * La terminal de escritorio debe poder facturar, consultar precios y descontar inventario localmente sin conexión a internet.
   * Las ventas realizadas sin conexión se almacenan en una **cola de sincronización local** (`sync_queue`).
2. **Estrategia de Sincronización:**
   * **Sincronización Inmediata:** Al detectar el restablecimiento de la red (`window.addEventListener('online')`), el sistema debe disparar inmediatamente el envío de la cola de transacciones hacia Supabase.
   * **Refresco Periódico:** Mientras exista conexión, se ejecutará un ciclo de sincronización/refresco cada **5 minutos** para actualizar inventario, tasas de cambio y reportes sin saturar el ancho de banda.
3. **Roles y Acceso Multiplataforma:**
   * **Cajero (Escritorio):** Acceso enfocado en facturación rápida, apertura/cierre de caja y consulta básica de stock.
   * **Administrador (Móvil / Web):** Acceso completo desde navegador móvil (iOS/Android) con capacidad de instalación en pantalla de inicio (PWA). Permite monitorear ventas en tiempo real, gestionar inventario, ajustar precios/tasas y revisar reportes desde cualquier lugar con internet.

## 5. Instrucciones para el Agente de Desarrollo (Prompts / Directrices)
Cuando utilices este documento como contexto para un asistente de código, sigue este orden de ejecución:

1. **Fase 1 - Estructura Base y PWA:** Inicializar proyecto en React, configurar manifiesto PWA y registrar Service Worker con Workbox para soporte offline.
2. **Fase 2 - Esquema de Base de Datos:** Crear las tablas en Supabase (`productos`, `ventas`, `detalle_ventas`, `metodos_pago`, `usuarios`) y replicar la estructura en IndexedDB para el modo local.
3. **Fase 3 - Motor de Sincronización:** Implementar el servicio que intercepta las mutaciones (ventas/cambios de stock), las guarda en IndexedDB y las sincroniza con Supabase cada 5 minutos o al recuperar conexión.
4. **Fase 4 - Lógica de Facturación:** Construir el módulo de caja aplicando estrictamente el mapeo automático de `Método de Pago -> Moneda` (VES o USD).
5. **Fase 5 - Panel Administrativo Responsivo:** Desarrollar las vistas de gestión de inventario y métricas adaptadas a pantallas móviles para el rol de Administrador.