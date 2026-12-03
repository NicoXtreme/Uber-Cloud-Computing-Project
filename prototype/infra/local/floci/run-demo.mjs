import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, URLSearchParams } from 'node:url';

if (globalThis.demo) {
  await run();
} else {
  const launcher = fileURLToPath(new URL('./open-demo-shell.ps1', import.meta.url));
  const script = fileURLToPath(import.meta.url);
  const options = process.argv.slice(2);
  if (options.length > 0 && (options.length !== 2 || options[0] !== '--api-id' || !/^[a-zA-Z0-9]+$/.test(options[1]))) {
    console.error('Usage: node prototype/infra/local/floci/run-demo.mjs [--api-id ID]');
    process.exitCode = 1;
  } else {
    const args = ['-NoProfile', '-File', launcher, '-ScriptFile', script];
    if (options.length) args.push('-ApiId', options[1]);
    const child = spawnSync('powershell.exe', args, { stdio: 'inherit' });
    if (child.error) console.error(child.error.message);
    process.exitCode = child.status ?? 1;
  }
}

async function run() {
  const { call, seedDriver, trace, until } = globalThis.demo;
  const stamp = Date.now();
  const password = 'local-demo-pass-1234';
  const pickup = { latitude: 4.6097, longitude: -74.0817 };
  const destination = { latitude: 4.65, longitude: -74.08 };
  let stage;
  let activeDriverId;

  function show(title) {
    stage = title;
    console.log(`\n${title.replace(' · ', ' - ')}`);
  }

  try {
    show('1/8 · Readiness and gateway authorization');
    console.log('Correlation ID:', trace);
    for (const service of ['01', '02', '03', '04', '05', '06', '07', '08']) {
      await call(service, 'GET', '/health/ready', { expected: [200] });
    }
    await call('gateway', 'POST', '/v1/ride-requests', { expected: [401] });

    show('2/8 · Rider registration and login');
    const riderEmail = `rider-${stamp}@demo.local`;
    const rider = (await call('01', 'POST', '/v1/auth/register', {
      expected: [201], body: { email: riderEmail, password, displayName: 'Live Demo Rider', role: 'rider' },
    })).body;
    const riderToken = await signIn(call, riderEmail, password);
    console.log('Rider ID:', rider.id);

    show('3/8 · Notification preferences and approved driver fixture');
    const channels = { email: true, sms: false, push: false };
    const notificationPath = `/v1/users/${rider.id}`;
    const preferencesPath = `${notificationPath}/notification-preferences`;
    await call('08', 'PUT', preferencesPath, { token: riderToken, body: channels });
    const preferences = (await call('08', 'GET', preferencesPath, { token: riderToken })).body;
    assert.deepEqual(preferences, channels);
    console.log(preferences);
    const driverEmail = `driver-${stamp}@demo.local`;
    const { driverId } = await seedDriver({
      email: driverEmail, displayName: 'Live Demo Driver', password,
      plate: `D-${String(stamp).slice(-8)}`, make: 'Toyota', model: 'Corolla', year: 2023,
    });
    const driverToken = await signIn(call, driverEmail, password);
    console.log('Approved driver ID:', driverId);

    show('4/8 · Pricing estimate and ride creation through API Gateway');
    const query = new URLSearchParams({
      pickupLat: pickup.latitude, pickupLng: pickup.longitude,
      destinationLat: destination.latitude, destinationLng: destination.longitude, serviceType: 'standard',
    });
    const { body: estimate } = await call('05', 'GET', `/v1/estimates?${query}`);
    console.log(estimate);
    const { body: ride, correlationId } = await call('gateway', 'POST', '/v1/ride-requests', {
      token: riderToken, expected: [201], body: { pickup, destination, serviceType: 'standard' },
    });
    assert.equal(correlationId, trace);
    console.log({ requestId: ride.id, quoteId: ride.quote.id, status: ride.status });

    show('5/8 · Ride confirmation and matching');
    await call('03', 'PUT', `/v1/drivers/${driverId}/availability`, { body: { available: true, location: pickup } });
    activeDriverId = driverId;
    await call('02', 'POST', `/v1/ride-requests/${ride.id}/confirm`, {
      token: riderToken, idempotencyKey: trace, body: { quoteId: ride.quote.id },
    });
    const offer = await until(async () => {
      const { body } = await call('03', 'GET', `/v1/drivers/${driverId}/offers/current`, { expected: [200, 404] });
      return body?.rideRequestId === ride.id ? body : null;
    }, 'matching offer');
    console.log({ offerId: offer.id, driverId: offer.driverId });

    show('6/8 · Offer acceptance and trip completion');
    await call('03', 'POST', `/v1/offers/${offer.id}/accept`, { body: { driverId } });
    const tripId = `trip_${ride.id}`;
    await until(async () => {
      const { status, body } = await call('04', 'GET', `/v1/trips/${tripId}`, { token: driverToken, expected: [200, 404] });
      return status === 200 ? body : null;
    }, 'trip creation');
    await call('04', 'POST', `/v1/trips/${tripId}/pickup-confirmation`, { token: driverToken });
    const completed = (await call('04', 'POST', `/v1/trips/${tripId}/complete`, { token: driverToken })).body;
    assert.equal(completed.status, 'completed');
    console.log({ tripId, status: completed.status });

    show('7/8 · Payment and simulated delivery');
    const requiredEvents = ['RideMatched', 'TripCompleted', 'PaymentCaptured'];
    const journal = await until(async () => {
      const { body } = await call('08', 'GET', `/v1/internal/events?correlationId=${trace}`);
      return requiredEvents.every((type) => body.events.some((event) => event.type === type)) ? body.events : null;
    }, 'payment event');
    console.table(journal.map(({ type, source, eventId, correlationId: eventTrace }) => ({ type, source, eventId, correlationId: eventTrace })));
    const history = (await call('08', 'GET', `${notificationPath}/notifications`, { token: riderToken })).body;
    assert.ok(history.items.some(({ status }) => status === 'delivered'));
    console.table(history.items.map(({ channel, status, createdAt }) => ({ channel, status, createdAt })));

    show('8/8 · Rating and safety incident');
    const { body: rating } = await call('07', 'POST', `/v1/trips/${tripId}/ratings`, {
      token: riderToken, expected: [201], body: { score: 5 },
    });
    assert.equal(rating.score, 5);
    const { body: incident } = await call('07', 'POST', '/v1/incidents', {
      token: riderToken, expected: [201], body: { tripId, category: 'safety', description: 'Live demonstration incident' },
    });
    const { body: saved } = await call('07', 'GET', `/v1/incidents/${incident.id}`, { token: riderToken });
    assert.equal(saved.id, incident.id);
    console.log({ tripId, score: rating.score, incidentId: incident.id, correlationId: trace });
  } catch (error) {
    console.error(`\nDEMO FAILED during ${stage}: ${error.message}`);
    process.exitCode = 1;
  } finally {
    if (activeDriverId) {
      try {
        await call('03', 'PUT', `/v1/drivers/${activeDriverId}/availability`, { body: { available: false } });
      } catch (error) {
        console.error(`Could not clear driver availability: ${error.message}`);
        process.exitCode = 1;
      }
    }
  }
  if (!process.exitCode) console.log('\nDEMO PASSED');
}

async function signIn(call, email, password) {
  const { body } = await call('01', 'POST', '/v1/auth/login', {
    expected: [200], body: { email, password, otp: '000000' },
  });
  assert.ok(body.accessToken, 'Login did not return an access token.');
  return body.accessToken;
}
