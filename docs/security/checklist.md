# Checklist de seguridad pre-demo e-commerce

12 dic 2026

> Copia textual del checklist del equipo. Lo único agregado es la numeración (`1.1`, `T.1`, `P.1`, …) para poder citar cada ítem desde los specs y las auditorías, y backticks alrededor de payloads y comandos para que el markdown no los interprete. El contenido de cada ítem no cambia.

## 1. Registro, login y logout

Cada prueba tiene un resultado esperado; si falla una, no se muestra la demo.

- [ ] **1.1** Enumeración: registrar un mail ya existente y uno nuevo. La respuesta (texto, código y tiempo) debe ser idéntica.
- [ ] **1.2** Contraseña débil/filtrada: registrar con `Password123` o `12345678`. Debe rechazarse (HIBP + largo mínimo 12).
- [ ] **1.3** Mass assignment: en el request de registro agregar `"role":"admin"`. El usuario creado debe ser customer.
- [ ] **1.4** Fuerza bruta: 20 logins fallidos seguidos con curl en bucle. Debe aparecer 429 o bloqueo temporal por cuenta e IP.
- [ ] **1.5** Cookie de sesión: revisar DevTools. Debe tener HttpOnly, Secure, SameSite y prefijo `__Host-`.
- [ ] **1.6** Fixation: copiar el ID de sesión antes de loguear. Después del login debe ser otro.
- [ ] **1.7** Logout real: loguear, copiar la cookie, hacer logout y reenviar la cookie vieja con curl. Debe devolver 401.
- [ ] **1.8** Logout por GET: abrir `/logout` desde otra pestaña o un `<img src>`. No debe cerrar la sesión (solo POST + CSRF).
- [ ] **1.9** Reset de contraseña: usar el link dos veces y esperar 20 min. Debe fallar en ambos casos. Al usarlo, las sesiones previas se invalidan.
- [ ] **1.10** Open redirect: probar `/login?next=https://evil.com`. Debe redirigir solo a rutas internas.
- [ ] **1.11** Hash: confirmar en la base que las contraseñas están con Argon2id (o bcrypt costo 12+), nunca en claro ni MD5/SHA.

## 2. Catálogo con búsqueda o filtro

- [ ] **2.1** SQL injection: buscar `'` , `' OR 1=1--` y `") OR ("1"="1`. Debe devolver 0 resultados o un error genérico, nunca un error SQL.
- [ ] **2.2** sqlmap: `sqlmap -u "https://tu-sitio/search?q=a" --batch --level=3`. Debe dar "no injectable".
- [ ] **2.3** XSS reflejado: buscar `<script>alert(1)</script>` y `"><img src=x onerror=alert(1)>`. Debe verse como texto, sin ejecutarse.
- [ ] **2.4** Orden y filtros: probar `?sort=price;DROP TABLE` y `?sort=cualquiercosa`. Debe ignorarse o dar 400 (allowlist).
- [ ] **2.5** Paginación: pedir `?limit=100000` y `?page=-1`. Debe aplicarse un tope (por ejemplo 50) o dar 400.
- [ ] **2.6** Campos internos: inspeccionar el JSON de `/api/products`. No deben aparecer costo, proveedor, stock interno ni productos no publicados.
- [ ] **2.7** Rate limit: 100 búsquedas en 10 segundos. Debe aparecer 429.

## 3. Detalle de producto

- [ ] **3.1** ID inválido: abrir `/products/abc`, `/products/-1` y `/products/1' OR 1=1`. Debe dar 404 o 400, sin stack trace.
- [ ] **3.2** Producto no publicado: poner un producto en borrador y abrirlo por su ID como cliente. Debe dar 404.
- [ ] **3.3** XSS almacenado en nombre o descripción: cargar `<img src=x onerror=alert(1)>` desde el admin y abrir la ficha pública. Debe verse como texto.
- [ ] **3.4** Imágenes: confirmar que vienen de tu dominio o CDN y que la URL no acepta rutas como `../../etc/passwd`.
- [ ] **3.5** Respuesta de la API: el JSON devuelve solo precio, stock público, imagen y descripción.

## 4. Carrito

- [ ] **4.1** Precio desde el cliente: interceptar con Burp o DevTools el request de agregar y mandar `"price":1` o `"total":1`. El servidor debe ignorarlo y recalcular.
- [ ] **4.2** Cantidades raras: probar qty en `0`, `-5`, `1.5`, `99999999999` y `"abc"`. Debe rechazarse con 400.
- [ ] **4.3** IDOR de carrito: con el usuario A, pedir `GET/PUT /cart/{id_del_carrito_de_B}`. Debe dar 404.
- [ ] **4.4** Stock: agregar más unidades que el stock disponible. Debe bloquear o ajustar.
- [ ] **4.5** Producto borrado o inactivo: dejarlo en el carrito, desactivarlo desde el admin y avanzar al checkout. Debe avisar y sacarlo.
- [ ] **4.6** Cambio de precio: modificar el precio del producto mientras está en el carrito. El checkout debe usar el precio vigente.
- [ ] **4.7** Dinero: confirmar que los montos son enteros en centavos (sin floats). Probar `0.1 + 0.2`.

## 5. Cupón de descuento

- [ ] **5.1** Válido e inválido: el válido aplica el descuento correcto en el total del servidor. Uno inexistente, vencido o agotado da el mismo mensaje genérico.
- [ ] **5.2** Doble uso: aplicar el mismo cupón dos veces con el mismo usuario. La segunda debe fallar (constraint único en base).
- [ ] **5.3** Race condition: lanzar 20 requests en paralelo con el mismo cupón de un solo uso (`xargs -P 20 curl ...` o Burp Turbo Intruder). Debe aplicarse una sola vez.
- [ ] **5.4** Apilado: aplicar dos cupones distintos en la misma orden. Debe permitir uno solo.
- [ ] **5.5** Valores extremos: cupón del 100% o más, o descuento mayor al total. El total nunca puede ser negativo.
- [ ] **5.6** Fuerza bruta: 50 códigos al azar en un minuto. Debe aparecer 429 o bloqueo.
- [ ] **5.7** Cupón fuera de alcance: uno limitado a otra categoría o con compra mínima no cumplida no debe aplicar.
- [ ] **5.8** Manipulación del monto: mandar `"discount": 50` en el request. El servidor debe ignorarlo.

## 6. Checkout con pago en sandbox

Es la función con más riesgo de perder puntos.

- [ ] **6.1** Redirect falso: abrir `/success?order=ID` sin pagar. La orden debe seguir en pending.
- [ ] **6.2** Webhook sin firma: `curl -X POST /webhooks/pagos -d '{"status":"paid","order_id":"ID"}'`. Debe dar 400 o 401 y la orden no cambia.
- [ ] **6.3** Firma inválida: mismo request con una firma HMAC incorrecta. Debe rechazarse.
- [ ] **6.4** Monto distinto: webhook válido pero con amount menor al total de la orden. No debe pasar a paid.
- [ ] **6.5** Replay: reenviar el mismo webhook válido dos veces. El stock se descuenta una sola vez y no hay doble acreditación.
- [ ] **6.6** Estado inválido: intentar pasar una orden cancelled a paid, o paid a pending. La máquina de estados debe bloquearlo.
- [ ] **6.7** Doble clic: pagar dos veces la misma orden. Una sola orden resultante (Idempotency-Key).
- [ ] **6.8** Race de stock: dos compras simultáneas del último producto. Solo una debe concretarse.
- [ ] **6.9** Tarjeta: verificar en DevTools (Network) que los datos de tarjeta viajan directo a la pasarela y nunca a tu backend.
- [ ] **6.10** Secretos: `git log -p | grep -i secret` y gitleaks. No debe haber claves de la pasarela en el repo.

## 7. Mis pedidos

- [ ] **7.1** IDOR básico: con el usuario A, pedir `GET /orders/{id_de_B}` (por ID y por UUID). Debe dar 404.
- [ ] **7.2** Listado: `GET /orders?user_id=B` con sesión de A. El parámetro se ignora y solo se ven los pedidos de A.
- [ ] **7.3** Sin sesión: `GET /orders` sin cookie. Debe dar 401.
- [ ] **7.4** Acciones sobre pedidos ajenos: intentar cancelar, reembolsar o editar un pedido de B. Debe dar 404.
- [ ] **7.5** Identificadores: confirmar que son UUID y no enteros secuenciales.
- [ ] **7.6** Errores: el 404 es igual exista o no el pedido (sin revelar existencia).
- [ ] **7.7** Automatizado: un test con dos usuarios que corre en cada deploy.

## 8. Perfil con dirección de envío

- [ ] **8.1** Mass assignment: en el PUT del perfil agregar `"role":"admin"`, `"email_verified":true` y `"id":"otro"`. Deben ignorarse.
- [ ] **8.2** IDOR: `PUT /users/{id_de_B}` con sesión de A. Debe dar 404 o 403.
- [ ] **8.3** XSS almacenado: guardar `<script>alert(1)</script>` como calle o nombre, y verlo en el pedido, el perfil y el panel admin. Debe verse como texto.
- [ ] **8.4** Validación: campos con 10.000 caracteres, emojis raros, null y arrays. Debe dar 400.
- [ ] **8.5** CSRF: hacer el cambio desde una página externa con un `<form>` auto-enviado. Debe fallar.
- [ ] **8.6** Snapshot: hacer un pedido, cambiar la dirección del perfil y revisar el pedido. Debe conservar la dirección original.
- [ ] **8.7** Reflejo en el pedido: una compra nueva toma la dirección actualizada (criterio de aceptación del mentor).

## 9. Reseñas de productos

Es el ítem más probable de recibir un hallazgo de XSS almacenado.

- [ ] **9.1** Payloads básicos: publicar `<script>alert(1)</script>`, `<img src=x onerror=alert(1)>`, `<svg onload=alert(1)>` y `javascript:alert(1)` como link. Todo debe verse como texto inerte.
- [ ] **9.2** Vista del admin: abrir esas reseñas desde el panel admin. Tampoco debe ejecutarse nada ahí.
- [ ] **9.3** CSP: en DevTools, confirmar que hay Content-Security-Policy sin `unsafe-inline`. Un payload que se escape no debe ejecutarse igual.
- [ ] **9.4** Sin sesión: `POST /reviews` sin cookie. Debe dar 401.
- [ ] **9.5** Suplantación: mandar `"author_id":"otro"` en el body. El servidor usa el usuario de la sesión.
- [ ] **9.6** Flood: 50 reseñas en un minuto. Debe aparecer 429 o CAPTCHA.
- [ ] **9.7** Límites: texto de 1 MB y texto vacío. Debe dar 400.
- [ ] **9.8** Una reseña por usuario y producto (si lo definís así), y CSRF bloqueado desde otro origen.

## 10. Panel de administración

- [ ] **10.1** Sin sesión: curl a `/admin` y a `/api/admin/*` sin cookie. Debe dar 401.
- [ ] **10.2** Cliente común: con la sesión de un cliente, probar cada endpoint admin (crear, editar, borrar producto, cambiar precio, listar todos los pedidos). Todos deben dar 403 o 404. Probar por URL directa, no solo por la UI.
- [ ] **10.3** Métodos: repetir con GET, POST, PUT, PATCH y DELETE. Ninguno debe saltarse el chequeo.
- [ ] **10.4** Escalada: desde el perfil, intentar `role=admin`. No debe cambiar nada.
- [ ] **10.5** Subida de archivos: subir `shell.php`, `a.jpg.php`, un SVG con `<script>`, un `.html` renombrado a `.png` y un archivo de 50 MB. Solo pasan imágenes reales dentro del tamaño permitido.
- [ ] **10.6** Path traversal: nombre de archivo `../../app/config`. Debe renombrarse con UUID.
- [ ] **10.7** Ejecución: abrir la URL de la imagen subida. Se sirve como imagen, nunca se ejecuta, y vive fuera del webroot o en un bucket.
- [ ] **10.8** CSRF: cambiar un precio desde un form en otro origen. Debe fallar.
- [ ] **10.9** Credenciales: probar admin/admin, admin/password y el usuario por defecto del framework. Deben fallar.
- [ ] **10.10** MFA y auditoría: el admin entra con segundo factor y los cambios de precio quedan en un log con usuario y fecha.
- [ ] **10.11** Borrado: borrar un producto con pedidos históricos no rompe "Mis pedidos" (soft delete).

## Transversal y escaneo previo a la demo

Estas pruebas cubren lo que un escáner automático detecta primero. Correrlas contra el sitio ya desplegado.

- [ ] **T.1** ZAP baseline: `docker run -t ghcr.io/zaproxy/zaproxy:stable zap-baseline.py -t https://tu-sitio`. Cero alertas medias o altas.
- [ ] **T.2** Nuclei: `nuclei -u https://tu-sitio -severity medium,high,critical`. Sin hallazgos.
- [ ] **T.3** Headers: revisar en securityheaders.com. Objetivo: A o A+ (CSP, HSTS, nosniff, Referrer-Policy, Permissions-Policy, frame-ancestors).
- [ ] **T.4** TLS: ssllabs.com con calificación A y redirección forzada de HTTP a HTTPS.
- [ ] **T.5** Archivos expuestos: probar `/.git/config`, `/.env`, `/backup.zip`, `/admin/`, `/swagger`, `/docs`, `/phpinfo.php`. Todos 404.
- [ ] **T.6** Errores: forzar un 500 (JSON roto, ID inválido). Mensaje genérico, sin stack trace, sin `DEBUG=True`.
- [ ] **T.7** Dependencias: `npm audit` o `pip-audit`, y `trivy fs .`. Sin CVEs altos ni críticos.
- [ ] **T.8** Secretos: `gitleaks detect`. Sin claves en el repo ni en el historial.
- [ ] **T.9** CORS: `curl -H "Origin: https://evil.com"`. No debe devolver `Access-Control-Allow-Origin: *` junto con credenciales.
- [ ] **T.10** Rate limit global activo y límite de tamaño de body.
- [ ] **T.11** Cookies: todas con Secure, HttpOnly y SameSite.
- [ ] **T.12** Extras: cada funcionalidad fuera de las 10 obligatorias es superficie nueva. Si no pasa todo lo anterior, sacarla antes de la demo.
- [ ] **T.13** Ensayo final: repasar las 10 funciones como lo haría el mentor, con un usuario nuevo y una cuenta admin, en el sitio desplegado.

## Lecciones de los papers aplicadas al checkout

Los tres papers (Wang 2011, Sun 2014, Pellegrino 2014) coinciden en la causa raíz: el comercio confía en valores que lleva el cliente y no los ata a la orden, al pagador, al monto ni a un solo uso.

### Invariante de pago: la orden pasa a paid solo si se cumplen las cuatro

- **I.1** El ítem es tuyo y la orden existe en tu base, con su total guardado.
- **I.2** La pasarela confirmó (con firma verificada) que el pago realmente se movió a tu cuenta.
- **I.3** El pago corresponde a esta orden y se usa una sola vez.
- **I.4** El monto y la moneda del pago son iguales a los guardados en la orden.

### Ataques documentados, su equivalente en tu app y cómo probarlo

| # | Ataque (paper) | Equivalente en tu app | Defensa | Prueba |
| --- | --- | --- | --- | --- |
| **P.1** | Monto manipulado (Wang) | Cliente paga menos y la orden queda paid | Comparar monto del webhook con el total guardado en la orden | Pagar menos en sandbox y reenviar el webhook |
| **P.2** | Moneda alterada (Sun: 11 de 22 módulos fallaron) | Mismo número en otra moneda | Verificar siempre currency, aunque aceptes una sola | Webhook con otra moneda |
| **P.3** | Pago a otro receptor (Wang, Sun, Pellegrino) | Evento de otra cuenta o comercio | Verificar cuenta destino y usar el secreto de webhook propio | Evento firmado con otra clave |
| **P.4** | Reuso de token u orden (Wang, Sun, Pellegrino) | Pagar una orden barata y usar ese pago en una cara | Guardar el payment_id de la pasarela en la orden al crearla, con constraint único | Mismo payment_id en dos órdenes |
| **P.5** | Replay de notificación (Wang) | Webhook válido repetido, o handler redirigido | Registrar event_id procesados. La URL del webhook se configura solo en el panel de la pasarela | Reenviar el mismo webhook 2 veces |
| **P.6** | Carrito modificado tras pagar (Wang) | Agregar ítems entre el pago y la confirmación | Congelar ítems y total al crear la orden. Al confirmar, leer la orden, nunca el carrito vivo | Pagar, agregar un producto en otra pestaña, confirmar |
| **P.7** | Saltear el pago (Pellegrino: waypoint detour) | Ir directo a `/confirm` o `/success` | Máquina de estados: solo el webhook lleva a paid | `GET /success` sin pagar |
| **P.8** | Volver atrás en un flujo multi-paso (Pellegrino) | Editar el carrito después de la pantalla de pago | Bloquear el carrito al iniciar el pago | Volver atrás y agregar un ítem |
| **P.9** | Estado de otra orden o cookie (Wang) | order_id tomado de la cookie en el callback | Identificar la orden por el ID que devuelve la pasarela, nunca por cookie | Cambiar la cookie order_id |
| **P.10** | Token firmado expuesto (Sun) | Firma o secreto en un campo oculto o en el JS | Secretos solo en el servidor, nada firmado visible para el cliente | Revisar HTML y JS del checkout |
| **P.11** | Certificado controlado por el atacante (Wang, SDK de Amazon) | Verificar firma con una URL o dato que viene en el request | Usar el SDK oficial con el secreto fijo en la configuración | Webhook con firma generada por vos |
| **P.12** | Operación repetible (Pellegrino: singleton) | Cupón o gift card usados dos veces | Constraint único en base y transacción | Aplicar el cupón 2 veces en paralelo |

### Reglas de diseño derivadas

- **R.1** Crear la orden antes de pagar, con ítems y total congelados en el servidor.
- **R.2** Tratar la URL de retorno y cualquier respuesta que pase por el navegador como no confiable: la pantalla de éxito solo consulta el estado real.
- **R.3** Un solo camino hacia paid (el webhook verificado), sin atajos para pruebas ni para admin.
- **R.4** Escribir las cuatro condiciones del invariante como tests automáticos que corran en cada deploy. Es la versión práctica de lo que los autores proponen con anotaciones de pre y postcondiciones.
- **R.5** Para el mapeo exacto con la pasarela elegida, ver los campos `client_reference_id` / `metadata` / `external_reference` según el proveedor.

### Fuentes

- How to Shop for Free Online (Wang et al., IEEE S&P 2011)
- Detecting Logic Vulnerabilities in E-Commerce Applications (Sun, Xu, Su, NDSS 2014)
- Toward Black-Box Detection of Logic Flaws in Web Applications (Pellegrino y Balzarotti, NDSS 2014)

Nota: el paper de Pellegrino no propone mitigaciones específicas; las defensas de esas filas son la consecuencia directa de sus causas raíz.
