# SAMSUNG STOCK

Inventario y ventas de televisores Samsung para una tienda. Funciona en el navegador del celular y del computador, con la base de datos en la nube (Neon) y acceso con un **PIN numérico**.

Es un proyecto personal: **no hay usuarios ni roles**. Quien sabe el PIN puede hacer todo: vender, mover stock, editar el catálogo, anular ventas y cambiar metas.

## Tecnologías

| Parte | Qué se usa |
|---|---|
| Lenguaje | **TypeScript** en todo el proyecto (navegador, servidor y pruebas) |
| Frontend | HTML + CSS + TypeScript sin framework, empaquetado con esbuild (`src/client/` → `public/app.js`) |
| API | Una función serverless de Vercel: `api/rpc.ts` (`POST /api/rpc`) |
| Base de datos | **Neon** (PostgreSQL serverless), con el driver `@neondatabase/serverless` |
| Validación | zod (el servidor revisa cada dato antes de tocar la base) |
| Publicación | Vercel, desplegado por GitHub Actions |

```
samsung-stock/
├── api/rpc.ts            ← función de Vercel (entrada de la API)
├── server/
│   ├── handler.ts        ← recibe { action, params }, revisa la sesión y responde
│   ├── actions.ts        ← cada acción (vender, anular, mover stock…) y su validación
│   ├── auth.ts           ← PIN y cookie de sesión firmada
│   └── db.ts             ← conexión a Neon
├── src/
│   ├── shared/types.ts   ← tipos compartidos y contrato de la API
│   ├── shared/lib.ts     ← lógica pura: CLP, fechas Chile, códigos de barras, CSV
│   └── client/           ← la app del navegador (main.ts, ui.ts, scanner.ts, api.ts)
├── public/               ← index.html, styles.css (app.js se genera al compilar)
├── db/schema.sql         ← tablas y funciones de la base (se ejecuta una vez en Neon)
├── scripts/dev-server.ts ← servidor local para desarrollo
└── tests/                ← pruebas
```

Las reglas importantes siguen viviendo en la base (`db/schema.sql`): el stock se calcula como suma de movimientos, las ventas simultáneas sobre el mismo producto se ordenan con bloqueo de fila y un doble toque en “Confirmar” no duplica la venta.

---

## Puesta en marcha

### 1 · Crear la base en Neon
1. Entra a <https://neon.tech>, crea una cuenta y un proyecto (`samsung-stock`). Región sugerida: **AWS São Paulo (sa-east-1)**.
2. Las tablas las crea el pipeline automáticamente en cada despliegue a producción. Si quieres crearlas a mano antes, abre **SQL Editor**, pega todo `db/schema.sql` y presiona **Run**.
3. Ve a **Connect** (o *Connection Details*) y copia la **connection string**. Se ve así:
   `postgresql://usuario:clave@ep-xxxx-pooler.sa-east-1.aws.neon.tech/neondb?sslmode=require`

> `schema.sql` se puede ejecutar de nuevo sin perder datos (usa `if not exists`).

### 2 · Crear el proyecto en Vercel
1. En <https://vercel.com> crea una cuenta. En tu computador, dentro de la carpeta del proyecto:
   ```bash
   npx vercel link
   ```
   Responde las preguntas (crear proyecto nuevo, *Framework:* **Other**). Se crea `.vercel/project.json` con `orgId` y `projectId` (esa carpeta no se sube a GitHub).
2. En Vercel → tu proyecto → **Settings → Environment Variables**, agrega para **Production** y **Preview**:

| Variable | Valor |
|---|---|
| `DATABASE_URL` | la connection string de Neon (la que dice `-pooler` sirve) |
| `APP_PIN` | tu PIN, de 4 a 12 dígitos (recomendado: 6 o más) |
| `SESSION_SECRET` | *(opcional)* un texto largo al azar para firmar la sesión |

> Sugerencia: en Neon crea una rama `preview` y usa su URL en las variables de **Preview**, así las pruebas de los pull requests no tocan tus ventas reales.

### 3 · Despliegue automático con GitHub Actions
El pipeline está en `.github/workflows/pipeline.yml`. Vercel ya **no** despliega por su cuenta (`"git": { "deploymentEnabled": false }` en `vercel.json`): todo pasa por el pipeline, así nada llega a producción sin pasar las pruebas.

| Evento | Qué hace |
|---|---|
| Push a cualquier rama | TypeScript + pruebas unitarias + build, y pruebas de base de datos y navegador contra un PostgreSQL 16 temporal |
| Pull request a `main` | Lo anterior + **despliegue de previsualización** con su propio enlace |
| Push a `main` | Lo anterior + **migración** de `db/schema.sql` en Neon + **despliegue a producción** + verificación de que la app responde |
| Manual (pestaña Actions → *Run workflow*) | Igual que el push de esa rama |

**Configurar una sola vez** en GitHub → tu repo → **Settings → Secrets and variables → Actions**:

| Tipo | Nombre | Valor |
|---|---|---|
| Secret | `VERCEL_TOKEN` | crea uno en <https://vercel.com/account/tokens> |
| Secret | `VERCEL_ORG_ID` | `orgId` de `.vercel/project.json` |
| Secret | `VERCEL_PROJECT_ID` | `projectId` de `.vercel/project.json` |
| Secret | `NEON_DATABASE_URL` | conexión **directa** de Neon (desactiva *Connection pooling* al copiarla; el host no debe decir `-pooler`) |
| Variable | `PRODUCTION_URL` | *(recomendado)* `https://tu-proyecto.vercel.app`, para la verificación final |

Opcional: en **Settings → Environments → production** puedes activar *Required reviewers* para aprobar cada paso a producción con un clic.

Luego basta con:
```bash
git add .
git commit -m "lo que cambiaste"
git push
```
y mirar el avance en la pestaña **Actions**. Si una prueba falla, no se despliega nada.

**La migración es segura de repetir:** `schema.sql` usa `if not exists` / `create or replace` y corre en una sola transacción (o se aplica completa o no se aplica). No borra tablas ni datos.

**Volver atrás:** Vercel → *Deployments* → elige la versión anterior → **Instant Rollback**. (La base no se revierte; los cambios de `schema.sql` deben ser siempre compatibles hacia atrás: agregar, no borrar.)

### 4 · Primer uso
1. Abre el enlace e ingresa el PIN.
2. En **Configuración**, escribe tu nombre de vendedor (opcional; se guarda solo en ese dispositivo y aparece en tus ventas).
3. En **Metas**, define la meta diaria y mensual.
4. Carga los televisores: **Catálogo → + Nuevo producto**, o **Configuración → Importar catálogo desde CSV** (columnas `codigo_corto; nombre; modelo; upc; pulgadas; tecnologia; precio; stock_inicial`).

### Cambiar el PIN
Cambia `APP_PIN` en Vercel y vuelve a desplegar (pestaña **Actions** → *Pipeline* → **Run workflow** en `main`). Todas las sesiones abiertas se cierran y hay que entrar con el PIN nuevo.

---

## Cómo funciona el acceso con PIN
- El PIN **no** está en el código del navegador: solo lo conoce el servidor (variable `APP_PIN`).
- Al acertar, el servidor entrega una cookie `HttpOnly` firmada que dura **30 días** en ese dispositivo. **Cerrar sesión** la borra.
- Tras 5 PIN incorrectos seguidos desde la misma conexión, el servidor bloquea los intentos por 10 minutos (es un freno básico, no una protección fuerte).
- No hay usuarios ni roles. Si compartes el PIN, esa persona puede hacer todo.

## Sincronización entre dispositivos
La app vuelve a consultar los datos cada **15 segundos** mientras la pestaña está abierta, y también al volver a ella. Si vendes en el celular, el computador lo ve en menos de 15 segundos. El indicador **Conectado** se pone rojo si se pierde la conexión.

---

## Desarrollo local

```bash
npm install
cp .env.example .env        # y completa DATABASE_URL y APP_PIN
npm run dev                 # http://localhost:3000 (recompila al guardar)
```

Si `DATABASE_URL` apunta a `localhost`, usa tu PostgreSQL local; si no, usa Neon.

## Pruebas

```bash
npm run typecheck           # TypeScript estricto, sin errores
npm test                    # lógica + PIN/sesión + API (sin base de datos): 19 pruebas

# Con una base de pruebas (PostgreSQL local o una rama de Neon, conexión SIN "-pooler"):
TEST_DATABASE_URL=postgresql://... npm run test:db        # API + reglas SQL: 8 grupos
TEST_DATABASE_URL=postgresql://... npm run test:browser   # Chromium real: 35 verificaciones
```

Las pruebas de base crean un esquema temporal y lo borran al final; no tocan tus datos.

**Qué se probó:** PIN correcto e incorrecto, bloqueo tras 5 intentos, cookie firmada y vencida, validación de datos, stock (inicial, entradas, salidas), venta con precio libre sin alterar el catálogo, venta duplicada (mismo token), 12 ventas simultáneas sobre 3 unidades (se aprueban exactamente 3), venta sin stock con confirmación, anulación con devolución de stock, metas, historial, reportes CSV y todas las pantallas en el navegador.
**Probado contra PostgreSQL 16 local, todavía no contra tu proyecto real de Neon.** Después de publicar, haz una venta de prueba y anúlala.
