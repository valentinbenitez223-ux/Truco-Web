# Guía de Despliegue — Truco Argentino PWA

El frontend es una PWA estática 100% funcional offline tras la primera carga (partidas locales contra IA, torneo/liga local y anotador funcionan sin backend ni variables de entorno). Adicionalmente, el modo multijugador online, el chat/voz WebRTC y los torneos/ligas online se conectan de forma opcional a un backend en **Supabase** (Postgres RLS + Realtime + Deno Edge Functions).

## 1. Verificación Previa al Despliegue

Si editaste reglas o IA en `src/engine/`, `src/ai/` o protocolos en `src/transport/`, sincronizá primero el puente hacia Deno:

```bash
npm run sync:supabase-engine
npm run check:supabase-engine
```

Luego ejecutá la batería completa de validación y build:

```bash
npm run typecheck
npm run check:purity
npm test
npm run test:coverage
npm run build
npm run verify:pwa-build
```

El directorio de salida listo para publicar es `dist/`.

## 2. Variables de Entorno del Cliente (Opcionales para Modo Online)

Copiá `.env.example` a `.env.local` (o definí las variables en tu proveedor de hosting antes de correr `npm run build`). Si se omiten, la app funciona en modo 100% offline.

- `VITE_SUPABASE_URL`: URL pública del proyecto Supabase (`https://<PROJECT_REF>.supabase.co`).
- `VITE_SUPABASE_ANON_KEY`: clave pública (`anon` / publishable) del proyecto Supabase.
- `VITE_ICE_SERVERS_JSON`: *(opcional)* arreglo JSON de servidores `RTCIceServer` (`[{"urls":"stun:..."},{"urls":"turn:...","username":"...","credential":"..."}]`) para la señalización de voz WebRTC. Si no se define o es inválido, se usan los servidores STUN públicos configurados por defecto en el cliente.

## 3. Backend Supabase (Opcional para Multijugador, Bots, Comms y Competencias Online)

El detalle completo de esquema, RLS y cron se encuentra en [supabase/README.md](../supabase/README.md). Resumen de pasos:

1. **Sincronizar y verificar el puente Motor / IA / Edge Functions:**
   ```bash
   npm run sync:supabase-engine
   npm run check:supabase-engine
   npm run check:edge-functions
   ```
2. **Aplicar las migraciones incrementales (`0001` a `0005`):**
   ```bash
   supabase link --project-ref <TU_PROJECT_REF>
   supabase db push
   ```
3. **Configurar CORS en Edge Functions (`ALLOWED_ORIGINS`):**
   ```bash
   supabase secrets set ALLOWED_ORIGINS="https://tu-dominio.pages.dev,http://localhost:5173"
   ```
   > **Recordatorio Capacitor (Android / iOS):** si empaquetás la app con **Capacitor**, incluí obligatoriamente `https://localhost` (Android) y `capacitor://localhost` (iOS) dentro de `ALLOWED_ORIGINS`, por ejemplo:
   > `supabase secrets set ALLOWED_ORIGINS="https://tu-dominio.pages.dev,https://localhost,capacitor://localhost"`
4. **Desplegar las 7 Edge Functions:**
   ```bash
   supabase functions deploy room-create
   supabase functions deploy room-join
   supabase functions deploy room-action
   supabase functions deploy room-signal
   supabase functions deploy room-leave
   supabase functions deploy room-bots
   supabase functions deploy competition-api
   ```

## 4. Opciones de Hosting Gratuito con HTTPS

### Opción A: Cloudflare Pages (Recomendado)
1. Conectá el repositorio en **Cloudflare Dashboard → Workers & Pages → Create → Pages**.
2. Configurá:
   - **Build command:** `npm run build`
   - **Build output directory:** `dist`
3. Configurá en **Settings → Environment variables** las variables `VITE_*` si habilitás modo online.
4. Cloudflare Pages aplica automáticamente `public/_headers` (`Cache-Control: no-cache, no-store, must-revalidate` en `/sw.js` e `/index.html`, y caché inmutable de 1 año en `/assets/*`).

### Opción B: Netlify
1. Conectá el repositorio en **Netlify → Add new site → Import an existing project** (o arrastrá la carpeta `dist/` para despliegue manual).
2. Configurá:
   - **Build command:** `npm run build`
   - **Publish directory:** `dist`
3. Definí `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` y opcionalmente `VITE_ICE_SERVERS_JSON` en **Environment variables** si habilitás modo online.
4. Netlify lee automáticamente `public/_headers` copiado en `dist/_headers`.

### Opción C: GitHub Pages
- **Dominio propio o raíz (`https://<usuario>.github.io/`):** publicá directamente el contenido de `dist/`.
- **Subruta (`https://<usuario>.github.io/<repo>/`):** antes de compilar, agregá `base: '/<repo>/'` en `vite.config.ts` y actualizá `id`, `start_url`, `scope` e íconos del `manifest` para que apunten a `/<repo>/`.

> **Importante:** los Service Workers requieren contexto seguro (**HTTPS**). En desarrollo local funciona en `http://localhost` o `http://127.0.0.1`.

## 5. Checklist Manual en Dispositivos Físicos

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
