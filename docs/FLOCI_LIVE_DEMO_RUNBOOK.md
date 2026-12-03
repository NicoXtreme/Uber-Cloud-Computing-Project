# Delivery 4 — Guía para la demostración en vivo con Floci

## Ejecutar toda la demo con un comando

Desde **PowerShell**, en la raíz del repositorio, y con el despliegue Floci activo, ejecuta:

```powershell
node prototype/infra/local/floci/run-demo.mjs
```

El programa ejecuta las ocho etapas, imprime cada solicitud con su código HTTP y muestra las tablas de eventos y notificaciones. Si termina correctamente, verás `DEMO PASSED`. Si una etapa falla, verás `DEMO FAILED` y el nombre de la etapa. Si ya estás en `prototype/`, usa `node infra/local/floci/run-demo.mjs`. Si estás dentro del indicador `>` de Node.js de la guía anterior, escribe `.exit` primero para volver a PowerShell.

La sección siguiente permite ejecutar los mismos pasos uno por uno si quieres controlar manualmente el ritmo de la presentación.

## Recorrido manual

Esta guía reproduce el ciclo completo de un viaje en el despliegue ECS activo. Tú ejecutas cada solicitud en orden. La consola identifica las direcciones privadas de las tareas, mantiene un solo identificador de correlación y muestra el método HTTP, la ruta y el código de respuesta. Los tokens se guardan en variables de la sesión.

La [traza del ensayo](floci-evidence/manual-demo-rehearsal.txt) contiene la salida de estos mismos bloques de JavaScript ejecutados en orden contra el despliegue activo.

## 0. Prepara la demostración

1. En **Docker Desktop → Containers**, filtra por `floci-aws-d4-floci-ecs-ecs-`. Comprueba que haya un contenedor activo por cada sufijo, de `svc-01` a `svc-08`. Captura esa lista para la figura 2 del [informe](DELIVERY4_FLOCI_DEPLOYMENT_REPORT.md).
2. Detén las pruebas de carga que estén corriendo y usa el despliegue aislado de Floci. Si hay otros conductores disponibles, Matching puede ofrecerles el viaje. En esta demo crearás un pasajero y un conductor de prueba, y registrarás la disponibilidad del conductor por un tiempo limitado.
3. Abre **PowerShell** en la raíz del repositorio. Si ya ves el indicador `>` de Node.js porque abriste la consola de la demo, ve directamente al **paso 1**.

### Abrir la consola de la demo

```powershell
Set-Location prototype
./infra/local/floci/open-demo-shell.ps1
```

Si PowerShell ya está en `prototype/`, ejecuta solo la segunda línea. Cuando aparezca el indicador `>` de **Node.js**, ve al **paso 1** y ejecuta los bloques de JavaScript una línea a la vez. Deja esa sesión abierta durante la demo.

## 1. Comprueba los servicios y la autorización del gateway

```javascript
const { call, seedDriver, trace, until } = demo;
console.log('Correlation ID:', trace);
await Promise.all(['01','02','03','04','05','06','07','08'].map(id => call(id, 'GET', '/health/ready', { expected: [200] })));
await call('gateway', 'POST', '/v1/ride-requests', { expected: [401] });
```

Muestra las ocho respuestas `200` y el `401` del gateway. El `401` confirma que la ruta pública llega a SVC-02 y exige un token válido.

## 2. Registra al pasajero e inicia sesión

```javascript
const stamp = Date.now();
const password = 'local-demo-pass-1234';
const riderEmail = `rider-${stamp}@demo.local`;
const rider = (await call('01', 'POST', '/v1/auth/register', { expected: [201], body: { email: riderEmail, password, displayName: 'Live Demo Rider', role: 'rider' } })).body;
const riderToken = (await call('01', 'POST', '/v1/auth/login', { expected: [200], body: { email: riderEmail, password, otp: '000000' } })).body.accessToken;
console.log('Rider ID:', rider.id);
```

SVC-01 guarda la cuenta en RDS. Conserva el token en su variable. Evita imprimirlo o incluir credenciales en una captura. El valor de OTP del ejemplo corresponde al flujo local de demostración.

## 3. Habilita el correo y prepara al conductor de prueba

```javascript
const preferencePath = `/v1/users/${rider.id}/notification-preferences`;
await call('08', 'PUT', preferencePath, { token: riderToken, body: { email: true, sms: false, push: false } });
await call('08', 'GET', preferencePath, { token: riderToken });
const driverEmail = `driver-${stamp}@demo.local`;
const { driverId } = await seedDriver({ email: driverEmail, displayName: 'Live Demo Driver', password, plate: `D-${String(stamp).slice(-8)}`, make: 'Toyota', model: 'Corolla', year: 2023 });
const driverToken = (await call('01', 'POST', '/v1/auth/login', { body: { email: driverEmail, password, otp: '000000' } })).body.accessToken;
console.log('Approved demo driver:', driverId);
```

La preparación inserta un conductor aprobado y su vehículo en la base aislada de SVC-01, igual que en la prueba automatizada. El pasajero habilita el correo antes de iniciar el viaje para que SVC-08 pueda registrar los envíos simulados en DynamoDB.

## 4. Muestra la tarifa estimada y crea la solicitud por API Gateway

```javascript
const pickup = { latitude: 4.6097, longitude: -74.0817 };
const destination = { latitude: 4.65, longitude: -74.08 };
const query = new URLSearchParams({ pickupLat: pickup.latitude, pickupLng: pickup.longitude, destinationLat: destination.latitude, destinationLng: destination.longitude, serviceType: 'standard' });
const estimate = (await call('05', 'GET', `/v1/estimates?${query}`)).body;
console.log(estimate);
const creation = await call('gateway', 'POST', '/v1/ride-requests', { token: riderToken, expected: [201], body: { pickup, destination, serviceType: 'standard' } });
const ride = creation.body;
console.log({ requestId: ride.id, quoteId: ride.quote.id, status: ride.status, correlationId: creation.correlationId });
```

La consulta directa de tarifa muestra SVC-05 y PostGIS en funcionamiento. Al crear la solicitud, SVC-02 obtiene su propia cotización de SVC-05. Para confirmar, usa **`ride.quote.id`**, aunque difiera de la cotización anterior. Debes ver un `201` y el mismo identificador de correlación del paso 1.

## 5. Marca al conductor como disponible y confirma la solicitud

Ejecuta las cuatro líneas sin pausas largas. La disponibilidad y las ofertas caducan pronto en el prototipo.

```javascript
await call('03', 'PUT', `/v1/drivers/${driverId}/availability`, { body: { available: true, location: pickup } });
await call('02', 'POST', `/v1/ride-requests/${ride.id}/confirm`, { token: riderToken, idempotencyKey: trace, body: { quoteId: ride.quote.id } });
const offer = await until(async () => { const result = await call('03', 'GET', `/v1/drivers/${driverId}/offers/current`, { expected: [200, 404] }); return result.body?.rideRequestId === ride.id ? result.body : null; }, 'matching offer');
console.log({ offerId: offer.id, rideRequestId: offer.rideRequestId, driverId: offer.driverId });
```

Mientras esperas la oferta, puedes explicar cómo se comunican los servicios. SVC-02 guarda la transición de la solicitud y el evento pendiente en DynamoDB. Luego publica `RideRequested` en SQS. SVC-03 consume el evento y encuentra al conductor disponible en Redis.

## 6. Acepta la oferta y completa el viaje

Acepta la oferta apenas aparezca.

```javascript
await call('03', 'POST', `/v1/offers/${offer.id}/accept`, { body: { driverId } });
const tripId = `trip_${ride.id}`;
const trip = await until(async () => { const result = await call('04', 'GET', `/v1/trips/${tripId}`, { token: driverToken, expected: [200, 404] }); return result.status === 200 ? result.body : null; }, 'trip creation');
console.log({ tripId: trip.id, status: trip.status });
await call('04', 'POST', `/v1/trips/${tripId}/pickup-confirmation`, { token: driverToken });
const completedTrip = (await call('04', 'POST', `/v1/trips/${tripId}/complete`, { token: driverToken })).body;
console.log({ tripId: completedTrip.id, status: completedTrip.status });
```

Cuando aceptas la oferta, SVC-03 publica `RideMatched`. SVC-04 consume el evento y guarda el viaje en DynamoDB. Al finalizarlo, publica `TripCompleted`. El estado final en la consola debe ser `completed`.

## 7. Muestra el pago y la entrega simulada por correo

```javascript
const journal = await until(async () => { const { body } = await call('08', 'GET', `/v1/internal/events?correlationId=${trace}`); return ['RideMatched','TripCompleted','PaymentCaptured'].every(type => body.events.some(event => event.type === type)) ? body.events : null; }, 'payment event');
console.table(journal.map(({ type, source, eventId, correlationId }) => ({ type, source, eventId, correlationId })));
const notificationHistory = (await call('08', 'GET', `/v1/users/${rider.id}/notifications`, { token: riderToken })).body;
console.table(notificationHistory.items.map(({ channel, status, createdAt }) => ({ channel, status, createdAt })));
```

SVC-06 consume `TripCompleted`, procesa un pago simulado, guarda la orden en RDS y publica `PaymentCaptured`. SVC-08 consume los eventos y registra las entregas simuladas. Aquí puedes capturar la tabla con los tres eventos y su identificador de correlación compartido. El diario de eventos se consulta desde la red privada de la demo.

## 8. Califica el viaje y reporta un incidente

```javascript
const rating = (await call('07', 'POST', `/v1/trips/${tripId}/ratings`, { token: riderToken, expected: [201], body: { score: 5 } })).body;
console.log(rating);
const incident = (await call('07', 'POST', '/v1/incidents', { token: riderToken, expected: [201], body: { tripId, category: 'safety', description: 'Live demonstration incident' } })).body;
await call('07', 'GET', `/v1/incidents/${incident.id}`, { token: riderToken });
await call('03', 'PUT', `/v1/drivers/${driverId}/availability`, { body: { available: false } });
```

Debes ver una calificación de cinco estrellas, la creación de un incidente con su identificador y una consulta autenticada de ese mismo incidente. Desactiva la disponibilidad del conductor antes de terminar. Escribe `.exit` para cerrar la consola temporal. El despliegue y los registros en las bases de datos quedan disponibles.

## Si la demostración se detiene

| Síntoma | Qué revisar |
| --- | --- |
| La consola de la demo no abre | Comprueba que Docker Desktop esté usando contenedores Linux y que las ocho tareas ECS estén corriendo. |
| El gateway devuelve `404` o `502` | Comprueba el identificador de la API y la ruta en Floci. Si recreaste una tarea y cambió su dirección privada, actualiza la integración del gateway. |
| No aparece ninguna oferta | Comprueba que el conductor esté aprobado y que el registro de disponibilidad haya devuelto `200`. Revisa si hay otra demo activa. Si el viaje ya se ofreció a otro conductor, inicia una sesión nueva. |
| Caduca la oferta o la cotización | Crea una nueva solicitud o inicia otra sesión. Ejecuta los pasos de disponibilidad, confirmación y aceptación sin pausas largas. |
| Caduca un token | Inicia sesión de nuevo y usa el token nuevo en las solicitudes siguientes. Evita imprimirlo. |

### Consultar el ID de la API si recreaste Floci

Con el despliegue del ensayo puedes omitir esta sección. Si necesitas consultar el ID, vuelve a **PowerShell**. Si ves el indicador `>` de Node.js, escribe `.exit` y espera a que aparezca el indicador `PS ...>`. Ejecuta en PowerShell:

```powershell
$env:AWS_ACCESS_KEY_ID = 'LocalOnly'
$env:AWS_SECRET_ACCESS_KEY = 'LocalOnlySecret'
$env:AWS_SESSION_TOKEN = ''
aws --endpoint-url http://127.0.0.1:24566 --region us-east-1 apigatewayv2 get-apis --query 'Items[].{Id:ApiId,Name:Name}' --output table
```

Busca el ID de `delivery4-rides`. Desde `prototype/`, abre de nuevo la consola de la demo con el ID de la tabla:

```powershell
./infra/local/floci/open-demo-shell.ps1 -ApiId 'ID-QUE-APARECE-EN-LA-TABLA'
```

Cuando aparezca `>`, vuelve al **paso 1**.
