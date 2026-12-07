import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Express } from 'express';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createJunction } from '../src/domain/engine.js';
import { newCtrl } from '../src/controller/simulator.js';
import type * as Store from '../src/persistence/db.js';
import type * as Runtime from '../src/api/runtime.js';

let app: Express;
let server: Server;
let baseUrl: string;
let tempDir: string;
let store: typeof Store;
let runtime: typeof Runtime;

beforeAll(async () => {
  tempDir = mkdtempSync(path.join(tmpdir(), 'factory-interlock-api-'));
  process.env.DB_FILE = path.join(tempDir, 'test.sqlite');

  const [serverModule, runtimeModule, storeModule] = await Promise.all([
    import('../src/api/server.js'),
    import('../src/api/runtime.js'),
    import('../src/persistence/db.js'),
  ]);
  app = serverModule.app;
  runtime = runtimeModule;
  store = storeModule;
  runtime.registry.clear();
  runtime.register(createJunction('A', 'Junction A', Date.now()), newCtrl());

  server = app.listen(0);
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Test server did not bind to a TCP port');
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  store.db.close();
  rmSync(tempDir, { recursive: true, force: true });
});

const sendEvent = (body: Record<string, unknown>) => fetch(`${baseUrl}/api/telemetry/events`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

const validEvent = (overrides: Record<string, unknown> = {}) => ({
  event_id: `event-${Math.random()}`,
  junction_id: 'A',
  vehicle_id: 'vehicle-1',
  vehicle_type: 'TRUCK',
  event_type: 'VEHICLE_ARRIVED',
  direction: 'N',
  sequence_no: 1,
  timestamp: new Date().toISOString(),
  ...overrides,
});

describe('HTTP API', () => {
  it('rejects telemetry without a valid timestamp', async () => {
    const { timestamp: _timestamp, ...body } = validEvent();
    const response = await sendEvent(body);
    expect(response.status).toBe(400);
    expect((await response.json()).fields).toContain('timestamp');
  });

  it('accepts telemetry once and deduplicates repeated event IDs', async () => {
    const body = validEvent({ event_id: 'duplicate-event' });
    const first = await sendEvent(body);
    const second = await sendEvent(body);
    expect(first.status).toBe(202);
    expect(await first.json()).toEqual({ status: 'ACCEPTED' });
    expect(await second.json()).toEqual({ status: 'DUPLICATE' });
  });

  it('ignores a lower sequence number for the same vehicle', async () => {
    const first = await sendEvent(validEvent({ vehicle_id: 'sequenced-vehicle', sequence_no: 4 }));
    const stale = await sendEvent(validEvent({ event_id: 'stale-event', vehicle_id: 'sequenced-vehicle', sequence_no: 3 }));
    expect(first.status).toBe(202);
    expect(await stale.json()).toEqual({ status: 'STALE' });
  });

  it('rejects invalid junction timing configuration', async () => {
    const response = await fetch(`${baseUrl}/api/junctions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'B', timing: { yellowMs: -1 } }),
    });
    expect(response.status).toBe(400);
  });

  it('rolls back event records when an actor transaction fails', () => {
    expect(() => store.transaction(() => {
      store.markEvent('rolled-back-event', 'A');
      throw new Error('simulated transaction failure');
    })).toThrow('simulated transaction failure');
    expect(store.hasEvent('rolled-back-event')).toBe(false);
  });
});
