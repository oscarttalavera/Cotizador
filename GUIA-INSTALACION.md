# Cotizador 3D Tritic — Guía de instalación

El sistema tiene dos partes:

| Parte | Dónde vive | Qué hace |
| --- | --- | --- |
| Página del cotizador (`index.html` + lector STEP) | GitHub Pages, en un subdominio (p. ej. `cotizador.tritic.mx`) | Lee el modelo, lo orienta, calcula el precio y envía la solicitud |
| Servidor de solicitudes (`apps-script/Codigo.gs`) | Google Apps Script, en la cuenta de Google de Tritic | Asigna el folio `CTI-XXXX`, guarda los modelos en Drive, registra en una hoja y envía los correos |

Tiempo estimado: 30–40 minutos.

---

## 1. Servidor de solicitudes (Google Apps Script)

Usa la cuenta de Google desde la que quieres que salgan los correos y donde quieres guardar los modelos (de preferencia una cuenta de Google Workspace de Tritic).

1. Entra a <https://script.google.com> y crea un **Proyecto nuevo**. Nómbralo "Cotizador 3D Tritic".
2. Borra el contenido de `Código.gs` y pega todo el contenido de `apps-script/Codigo.gs`. Luego agrega un segundo archivo de secuencia de comandos (**+ → Secuencia de comandos**), nómbralo `Motor` y pega todo el contenido de `motor.js`.
3. En el bloque `CFG`, al inicio, cambia como mínimo:
   - `EMAIL_EQUIPO`: el correo donde deben llegar las solicitudes (puedes poner varios separados por coma).
   - `FOLIO_INICIAL`: el primer número que se asignará. Con `1`, el primer folio será `CTI-0001`.
   - `WHATSAPP_EQUIPO` (opcional): el número de WhatsApp de Tritic, con lada país y sin `+` (p. ej. `526141234567`). Aparece como enlace en el correo de confirmación al cliente.
4. Guarda (Ctrl + S). En la barra superior selecciona la función **`configurar`** y pulsa **Ejecutar**.
   - Google pedirá permisos para Drive, Hojas de cálculo y Gmail. Acepta. Si aparece "Google no verificó esta app", entra a *Configuración avanzada → Ir a Cotizador 3D Tritic*. Es normal: el script es tuyo.
   - En el registro de ejecución verás las ligas de la carpeta **"Cotizaciones CTI · Cotizador 3D"** y de la hoja **"Registro de cotizaciones CTI"**, ya creadas en tu Drive.
5. Publica el servidor: **Implementar → Nueva implementación**.
   - Tipo: **Aplicación web**.
   - Ejecutar como: **Yo**.
   - Quién tiene acceso: **Cualquier usuario**. Es necesario para que los clientes puedan enviar sin iniciar sesión; el servidor solo acepta las acciones del cotizador.
   - Pulsa **Implementar** y copia la **URL de la aplicación web** (termina en `/exec`).
6. Prueba: abre esa URL en el navegador. Debe mostrar `{"ok":true,"servicio":"Cotizador Tritic","version":3}`.

**Si más adelante cambias el código:** ve a *Implementar → Administrar implementaciones → editar (lápiz) → Versión: nueva versión*. Así la URL no cambia.

### Límites de la cuenta de Google

| Concepto | Gmail gratuito | Google Workspace |
| --- | --- | --- |
| Correos por día (cada solicitud envía 2) | 100 | 1 500 |
| Tamaño máximo por archivo de modelo | 30 MB (configurable hasta ~35 MB) | igual |
| Modelos adjuntos al correo del equipo | Si en total pesan menos de 20 MB; si no, solo va la liga a Drive | igual |

---

## 2. Página del cotizador (GitHub Pages)

1. Abre `index.html` con un editor de texto y busca el bloque `CONFIG`. Llena:
   - `backend.url`: la URL `/exec` del paso 1.5.
   - `contacto.whatsapp`: el WhatsApp de Tritic, con lada país y sin `+` (p. ej. `526141234567`). Activa el botón "Avisar por WhatsApp" después de enviar.
   - Las tarifas (`materiales`, `acabados`, `descuentosCantidad`, `cargoPreparacion`, `pedidoMinimo`) de respaldo. Los volúmenes de impresión, calidades y número de máquinas se editan en `TECNOLOGIAS`, en `Codigo.gs`.
2. Crea un repositorio nuevo (p. ej. `cotizador`) y sube estos archivos a la raíz:
   - `index.html`
   - `motor.js` (cálculo del precio; el mismo contenido va en el servidor)
   - `occt-import-js.js`
   - `occt-import-js.wasm`
   - `LICENSE-occt.txt` y `LICENSE-occt-import-js.txt` (licencias del lector STEP; deben acompañarlo)
   
   `apps-script/` y esta guía no se usan en GitHub Pages; se conservan como respaldo del código del servidor.
3. En el repositorio: **Settings → Pages → Source: Deploy from a branch → main / (root)**.
4. Subdominio: en **Custom domain** escribe `cotizador.tritic.mx` (o el que elijas) y activa **Enforce HTTPS**. En tu proveedor de DNS crea un registro `CNAME` de `cotizador` hacia `TU-USUARIO.github.io`, igual que en tus otros subdominios.
5. Abre `https://cotizador.tritic.mx`, sube un modelo y envía una solicitud de prueba. Verifica que:
   - Llega el correo al equipo, con los modelos.
   - Llega el acuse al correo del cliente.
   - Aparece la fila en la hoja y la carpeta `CTI-0001 · Nombre` en Drive.

---

## 3. Integración con el sitio de Wix

Recomendación: **enlace a la página completa** (opción A). Wix muestra los elementos incrustados dentro de un marco de tamaño fijo, lo que en celular corta el visor 3D y el panel de parámetros.

**Opción A — Botón o menú (recomendada)**
En el editor de Wix, agrega un botón "Cotizar en línea" o una entrada de menú con liga a `https://cotizador.tritic.mx`. Si quieres que se abra en la misma pestaña, elige *Abrir en: esta ventana*.

**Opción B — Incrustado en una página de Wix**
1. *Agregar → Insertar código → Insertar un sitio* (o "Embed a site").
2. URL: `https://cotizador.tritic.mx`.
3. Ajusta el marco al ancho completo y a unos 1 800 px de alto en escritorio. Revisa la vista móvil de Wix; si el marco queda corto, en móvil usa la opción A.

---

## 4. Cómo funciona el folio

- El folio `CTI-XXXX` es consecutivo y lo asigna el servidor, así que nunca se repite, aunque dos clientes coticen al mismo tiempo.
- Se asigna cuando el cliente **guarda la cotización en PDF** o **envía la solicitud**. Si solo mira precios, no se consume ningún folio.
- Si el cliente guarda el PDF y luego envía la misma cotización sin cambios, se conserva el mismo folio. Si cambia algo (material, cantidad, orientación…), la cotización nueva recibe otro folio.
- En la hoja, la columna **Estado** indica en qué quedó cada folio:
  - *PDF descargado*: el cliente guardó la cotización pero no la envió. Es un buen prospecto para dar seguimiento.
  - *Recibiendo archivos*: el envío se interrumpió.
  - *Nueva solicitud*: la solicitud llegó completa. Puedes cambiar este estado a mano ("En revisión", "Aprobada", "Entregada") para usar la hoja como tablero.
- Los folios `CT` manuales siguen siendo independientes; el prefijo `CTI` distingue las cotizaciones inmediatas.

---

## 5. WhatsApp

Tal como queda instalado:

- **Cliente → Tritic.** Al terminar el envío, el cliente ve el botón "Avisar por WhatsApp", que abre un chat con el número de Tritic y un mensaje prellenado con su nombre, folio y total. La conversación empieza desde el WhatsApp del cliente, así que ya tienes su número para dar seguimiento.
- **Correo de confirmación al cliente.** Incluye una liga para escribir a Tritic por WhatsApp citando el folio.

Aviso automático al WhatsApp del equipo por cada solicitud (opcional): WhatsApp solo lo permite mediante la **WhatsApp Cloud API de Meta**. El script ya trae la función lista (`CFG.WHATSAPP_API`), pero requiere:

1. Una cuenta de Meta Business verificada y un número dado de alta en WhatsApp Business Platform. Ese número no puede ser el mismo que usas en la app de WhatsApp Business.
2. Una **plantilla de mensaje aprobada** por Meta con tres variables: folio, cliente y total. Por ejemplo: *"Nueva solicitud {{1}} de {{2}} por {{3}}. Revisa tu correo."*
3. Un token de acceso permanente y el *Phone number ID*, que se capturan en `CFG.WHATSAPP_API`, con `activo: true`.

Meta cobra por conversación iniciada por la empresa (en México, unos centavos de dólar por mensaje de utilidad). Mientras no lo configures, el correo es el canal automático y el WhatsApp se inicia desde el cliente.

---

## 6. Orientación automática

- Al subir un modelo, el cotizador evalúa como apoyo sus caras planas más grandes y las seis direcciones principales.
- Para cada candidata estima soportes, altura y tiempo, y elige la orientación más económica que además tenga buena superficie de apoyo sobre la cama.
- El cliente ve el motivo (por ejemplo, *"Apoyada sobre una cara plana de 2 400 mm². No necesita soportes. 49 % más económica que como viene en el archivo."*).
- El cliente puede elegir la cara base haciendo clic sobre la pieza, o volver a la orientación del archivo.
- La orientación elegida llega en el correo y en la hoja (*sugerida*, *elegida por el cliente* o *la del archivo*), para que el equipo sepa si el cliente la cambió.
- Para piezas que trabajan a esfuerzo, el formulario invita al cliente a indicarlo en las notas: la orientación por resistencia no siempre coincide con la más económica.

---

## 7. Tarifas editables (materiales, colores, precios)

Materiales, colores, acabados, descuentos, entregas, IVA, cargo de preparación y pedido mínimo se editan en una hoja de Google, sin tocar el código. Los volúmenes de impresión, calidades y número de máquinas (`tecnologias`) se editan en el bloque `TECNOLOGIAS` de `Codigo.gs`; la página los recibe del servidor. Los de `index.html` son solo respaldo.

### Activación (una sola vez)

1. Pega el `Codigo.gs` actualizado en el proyecto de Apps Script y guarda.
2. Ejecuta la función **`configurarTarifas`** y acepta los permisos que pida. Crea la hoja **"Tarifas Cotizador Tritic"** en la carpeta de cotizaciones, la llena con los valores actuales y los publica. El enlace sale en el registro de ejecución.
3. **Implementar → Administrar implementaciones → editar (lápiz) → Versión: nueva versión.** La URL `/exec` no cambia.
4. Sube el `index.html` actualizado a GitHub. Verifica abriendo `URL/exec?accion=tarifas` (debe responder `"ok":true` con las tarifas).

### Uso diario

1. Abre la hoja de tarifas y edita lo que necesites. La pestaña **Ayuda** resume las reglas.
2. Menú **Cotizador → Publicar cambios**. Valida los datos, y si hay errores los lista y no publica nada. Si todo está bien, los clientes ven los cambios de inmediato.
3. **Validar sin publicar** revisa sin afectar a los clientes. **Ver versión publicada** muestra lo que está activo. La pestaña **Historial** registra quién publicó y cuándo.

Pestañas: `General`, `Materiales`, `Colores`, `Acabados`, `Descuentos`, `Entregas`. Para retirar un material, acabado o entrega sin borrarlo, desmarca **Activo**.

### Comportamiento y respaldo

- La página pide las tarifas al abrir (espera hasta 4 s). Si el servidor no responde, usa la última copia guardada en el navegador (máx. 7 días) y, si no hay, los valores del bloque `CONFIG` de `index.html`. El cotizador nunca queda inservible, pero esos valores pueden quedar desactualizados: mantén `CONFIG` razonablemente al día.
- Cada cotización registra la versión de tarifas con que se calculó (campo `tarifas` dentro de **Detalle** en el registro; `base` significa que se usaron los valores del `CONFIG`).
- Si agregas una tecnología nueva (además de `fdm` y `sla`), debe darse de alta en `TECNOLOGIAS` del script, en `CONFIG.tecnologias` de la página y en las fórmulas de `motor.js`.

---

## 8. Precio firme automático

Los pedidos rutinarios reciben un **precio firme**: el cliente lo acepta al enviar y nadie tiene que confirmarlo. Los demás siguen como **precio estimado**, con los motivos a la vista del cliente y del equipo.

### Cuándo es firme

Deben cumplirse las cuatro condiciones; el servidor decide, no la página:

1. El servidor recalcula el total y coincide con el que vio el cliente.
2. El pedido está dentro de los límites de la pestaña **Precio firme**.
3. El cliente aceptó el precio y no marcó requisitos especiales (tolerancias, cargas, etc.).
4. Llegaron todos los archivos, y los STL miden lo que se cotizó. Los STEP no se pueden medir en el servidor: el correo pide comparar el peso al laminar.

El precio firme no incluye la fecha: el plazo corre a partir de la confirmación del pedido.

### Activación (una sola vez, en este orden)

1. En Apps Script, reemplaza `Codigo.gs` y crea el archivo `Motor` con el contenido de `motor.js`. Antes, anota los cambios que hayas hecho en `CFG` para conservarlos.
2. Ejecuta **`configurarPrecioFirme`**. Agrega la pestaña a la hoja de tarifas, pero todavía no publica nada.
3. **Implementar → Administrar implementaciones → editar → Nueva versión.**
4. Sube `index.html` y `motor.js` a GitHub. Hasta aquí todo se comporta igual que antes.
5. Compara 10 a 20 pedidos ya producidos: horas y gramos reales contra los del cotizador. Si el cotizador se queda corto, ajusta tarifas o límites.
6. Revisa la pestaña **Precio firme** y usa **Cotizador → Publicar cambios**. En ese momento empieza a operar.

### Límites iniciales

Son un punto de partida conservador, no están calculados con tus costos. Ajústalos.

| Parámetro | Inicial | Qué protege |
| --- | --- | --- |
| Total máximo con IVA | $5,000 | Cuánto puedes perder en un pedido mal estimado |
| Horas de una impresión / del pedido | 24 / 80 | Fallas largas y saturación de máquinas |
| Piezas del pedido | 50 | Descuentos altos sobre un error que se repite |
| Soportes | 35 % del peso | Trabajo manual que la tarifa no cobra aparte |
| Espesor promedio (filamento / resina) | 1.2 / 0.8 mm | Piezas frágiles |
| Altura respecto a la base | 8 veces | Piezas que se caen al imprimir |
| Materiales siempre en revisión | PA-CF | Material caro y difícil |
| Acabados siempre en revisión | Los dos lijados | Mano de obra variable |

Además, siempre van a revisión los modelos que no son sólidos cerrados, los que no caben y los que tienen medidas sospechosas.

Para apagarlo, escribe **No** en *Activo* y publica. Los precios firmes ya emitidos se deben respetar.

### Seguimiento del margen

El registro agrega estas columnas: **Precio**, **Motivos de revisión**, **Horas est.**, **Gramos est.**, **Horas reales** y **Gramos reales**. Las dos últimas las llena el equipo al terminar cada pedido.

- Si lo real supera a lo estimado de forma constante, sube la tarifa por hora o el desperdicio.
- Si un motivo de revisión aparece mucho y casi nunca cambia el precio, afloja ese límite.

### Cambios de tarifas

Un precio visto en una página abierta se respeta 24 horas después de publicar tarifas nuevas. En un PDF con precio firme se respeta hasta su vigencia si el cliente envía desde la misma página. Si regresa otro día con el PDF, el cotizador le dará el precio nuevo: busca su folio en el registro y respeta el anterior.

### Al modificar el cálculo

`motor.js` y el archivo `Motor` de Apps Script deben ser idénticos. Si difieren en el precio, los pedidos pasan a revisión con el motivo "No pudimos validar el precio". Al cambiar `motor.js`, sube también el número en `motor.js?v=1` dentro de `index.html`, para que los navegadores no usen la copia anterior.

Pruebas (requieren Node.js): `node --test pruebas/precio-firme.test.js`
