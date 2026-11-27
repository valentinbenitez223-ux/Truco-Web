# Guía de Despliegue Estático HTTPS — Truco Argentino PWA

Esta aplicación es 100% estática y funciona completamente offline tras la primera carga. No requiere backend ni variables de entorno.

## 1. Verificación Previa al Despliegue

```bash
npm run typecheck
npm run check:purity
npm test
npm run test:coverage
npm run build
npm run verify:pwa-build
```

El directorio de salida listo para publicar es `dist/`.

## 2. Opciones de Hosting Gratuito con HTTPS

### Opción A: Cloudflare Pages (Recomendado)
1. Conectá el repositorio en **Cloudflare Dashboard → Workers & Pages → Create → Pages**.
2. Configurá:
   - **Build command:** `npm run build`
   - **Build output directory:** `dist`
3. Cloudflare Pages aplica automáticamente `public/_headers` (`Cache-Control: no-cache, no-store, must-revalidate` en `/sw.js` e `/index.html`, y caché inmutable de 1 año en `/assets/*`).

### Opción B: Netlify
1. Conectá el repositorio en **Netlify → Add new site → Import an existing project** (o arrastrá la carpeta `dist/` para despliegue manual).
2. Configurá:
   - **Build command:** `npm run build`
   - **Publish directory:** `dist`
3. Netlify lee automáticamente `public/_headers` copiado en `dist/_headers`.

### Opción C: GitHub Pages
- **Dominio propio o raíz (`https://<usuario>.github.io/`):** publicá directamente el contenido de `dist/`.
- **Subruta (`https://<usuario>.github.io/<repo>/`):** antes de compilar, agregá `base: '/<repo>/'` en `vite.config.ts` y actualizá `id`, `start_url`, `scope` e íconos del `manifest` para que apunten a `/<repo>/`.

> **Importante:** los Service Workers requieren contexto seguro (**HTTPS**). En desarrollo local funciona en `http://localhost` o `http://127.0.0.1`.

## 3. Checklist Manual en Dispositivos Físicos

### Safari en iOS / iPadOS
- [ ] Abrir la URL HTTPS en **Safari** (no en navegador embebido de mensajería).
- [ ] Verificar la guía de instalación («Instalar en iPhone / iPad»): **Compartir → Agregar a pantalla de inicio**.
- [ ] Abrir la app desde el ícono de la pantalla de inicio y confirmar modo `standalone` sin barra de Safari, respetando `env(safe-area-inset-top/bottom)` en el notch/Dynamic Island.
- [ ] Tocar una carta o botón y confirmar desbloqueo de **Web Audio API** (sonidos suaves sin distorsión).
- [ ] Activar **Modo Avión**, cerrar completamente la app y volver a abrirla: confirmar carga offline inmediata, partidas contra IA Difícil (Web Worker) y conservación de estadísticas en IndexedDB.

### Chrome en Android
- [ ] Abrir la URL HTTPS en Chrome y tocar **Instalar app** (WebAPK).
- [ ] Confirmar ícono adaptativo (`maskable`) sin recortes en el cajón de aplicaciones.
- [ ] Activar **Modo Avión** y verificar badge discreto `Sin conexión` y partida completa contra IA.
- [ ] Al desplegar una nueva versión con una mano abierta, confirmar aparición del banner *«Nueva versión lista»* sin recarga automática destructiva; pulsar **Actualizar ahora** y validar reanudación de la mano desde IndexedDB.
