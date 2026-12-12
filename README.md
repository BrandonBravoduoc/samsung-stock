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
| Publicación | Vercel (se publica solo en cada push); GitHub Actions corre las pruebas |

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
├── db/schema.sql         ← tablas y funciones de la base (se ejecuta en Neon)
├── db/seed-falabella.sql ← 52 modelos Samsung de Falabella con precios y enlaces
├── scripts/dev-server.ts ← servidor local para desarrollo
└── tests/                ← pruebas
```

Las reglas importantes siguen viviendo en la base (`db/schema.sql`): el stock se calcula como suma de movimientos, las ventas simultáneas sobre el mismo producto se ordenan con bloqueo de fila y un doble toque en “Confirmar” no duplica la venta.

---

## Puesta en marcha

### 1 · Crear la base en Neon
1. Entra a <https://neon.tech>, crea una cuenta y un proyecto (`samsung-stock`). Región sugerida: **AWS São Paulo (sa-east-1)**.
2. Abre **SQL Editor**, pega **todo** el contenido de `db/schema.sql` y presiona **Run**.
3. Ve a **Connect** (o *Connection Details*) y copia la **connection string**. Se ve así:
   `postgresql://usuario:clave@ep-xxxx-pooler.sa-east-1.aws.neon.tech/neondb?sslmode=require`

> `schema.sql` se puede ejecutar de nuevo sin perder datos (usa `if not exists`).

### 2 · Publicar en Vercel (se despliega solo en cada push)
1. Sube el proyecto a GitHub (`git add .`, `git commit -m "..."`, `git push`).
2. En <https://vercel.com> → **Add New… → Project** → importa el repositorio `samsung-stock`.
   - *Framework Preset:* **Other**. *Root Directory:* la raíz del repo.
   - El build (`npm run build`) y la carpeta de salida (`public`) ya están en `vercel.json`.
3. Antes de presionar **Deploy**, abre **Environment Variables** y agrega:

| Variable | Valor |
|---|---|
| `DATABASE_URL` | la connection string de Neon |
| `APP_PIN` | tu PIN, de 4 a 12 dígitos (recomendado: 6 o más) |
| `SESSION_SECRET` | *(opcional)* un texto largo al azar para firmar la sesión |

4. **Deploy**. Desde ahora Vercel publica solo:
   - push a `main` → **producción** (`https://tu-proyecto.vercel.app`)
   - push a otra rama o pull request → **previsualización** con su propio enlace

### 3 · Pruebas automáticas con GitHub Actions
`.github/workflows/pipeline.yml` corre en cada push y pull request, sin configurar nada ni agregar secretos:
TypeScript, pruebas unitarias, build, pruebas de base de datos contra un PostgreSQL 16 temporal y la prueba en navegador. El resultado aparece en la pestaña **Actions** y como ✓ o ✗ junto a cada commit.

> Ojo: Vercel publica aunque una prueba falle. Antes de hacer push a `main`, revisa que el último commit tenga ✓ (o trabaja en otra rama y une a `main` cuando esté en verde).

**Cambios en la base:** si modificas `db/schema.sql`, ejecútalo de nuevo en Neon (**SQL Editor → pegar → Run**) **antes** de hacer push a `main`. Es seguro repetirlo: no borra tablas ni datos. Haz siempre cambios que agreguen, no que borren, para que la versión anterior de la app siga funcionando.

**Volver atrás:** Vercel → *Deployments* → elige la versión anterior → **Instant Rollback**.

### 4 · Cargar el catálogo Samsung de Falabella
`db/seed-falabella.sql` trae **52 modelos Samsung** (42 televisores y 10 de audio) tomados de falabella.com el 12/12/2026. Solo incluye productos vendidos por **Falabella** o por la **tienda oficial Samsung** en Falabella; quedaron fuera los revendedores externos y los accesorios.

Cada modelo trae: código Falabella (código corto), nombre, modelo, pulgadas, tecnología, **precio CMR** (si tiene), **precio internet**, **precio normal** (el tachado), fecha hasta la que rige la oferta, quién lo vende y el **enlace directo** a su página en Falabella.

Para cargarlo: Neon → **SQL Editor** → pega todo `db/seed-falabella.sql` → **Run** (después de `schema.sql`).
- Se puede ejecutar de nuevo para actualizar precios: no toca el stock ni el UPC.
- El stock parte en 0: cárgalo en **Inventario → Mover stock → Stock inicial**.
- Falabella no publica el UPC, así que los modelos vienen sin código de barras; agrégalo en **Editar** si lo necesitas para escanear.
- Las ofertas cambian seguido. Cuando la fecha de una oferta pasa, la app lo avisa al vender; corrige el precio en **Editar**.

### 5 · Primer uso
1. Abre el enlace e ingresa el PIN.
2. En **Configuración**, escribe tu nombre de vendedor (opcional; se guarda solo en ese dispositivo y aparece en tus ventas).
3. En **Metas**, define la meta diaria y mensual.
4. Para agregar más productos: **Catálogo → + Nuevo producto**, o **Configuración → Importar catálogo desde CSV**. Columnas: `codigo_corto; nombre; modelo; upc; pulgadas; tecnologia; precio; stock_inicial` y, opcionales, `categoria` (tv/audio), `precio_cmr`, `precio_normal`, `oferta_hasta`, `url_falabella`, `vendedor`. `precio` es el precio internet.

### Cambiar el PIN
Cambia `APP_PIN` en Vercel y vuelve a publicar (**Deployments → ⋯ → Redeploy**). Todas las sesiones abiertas se cierran y hay que entrar con el PIN nuevo.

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
npm test                    # lógica + PIN/sesión + API (sin base de datos): 23 pruebas

# Con una base de pruebas (PostgreSQL local o una rama de Neon, conexión SIN "-pooler"):
TEST_DATABASE_URL=postgresql://... npm run test:db        # API + reglas SQL: 10 grupos
TEST_DATABASE_URL=postgresql://... npm run test:browser   # Chromium real: 45 verificaciones
```

Las pruebas de base crean un esquema temporal y lo borran al final; no tocan tus datos.

**Qué se probó:** PIN correcto e incorrecto, bloqueo tras 5 intentos, cookie firmada y vencida, validación de datos, stock (inicial, entradas, salidas), venta con precio libre sin alterar el catálogo, venta duplicada (mismo token), 12 ventas simultáneas sobre 3 unidades (se aprueban exactamente 3), venta sin stock con confirmación, anulación con devolución de stock, metas, historial, reportes CSV y todas las pantallas en el navegador.
**Probado contra PostgreSQL 16 local, todavía no contra tu proyecto real de Neon.** Después de publicar, haz una venta de prueba y anúlala.
