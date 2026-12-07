import express, { Request, Response } from 'express';
import cors from 'cors';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createJunction } from '../domain/engine.js';
import { DIRECTIONS, PRIORITY } from '../domain/types.js';
import { newCtrl } from '../controller/simulator.js';
import { history } from '../persistence/db.js';
import { registry, register, recoverAll } from './runtime.js';

const app = express();
app.use(cors()); app.use(express.json());
app.use(express.static(path.resolve(process.cwd(), 'public')));

const wrap = (fn: (q: Request, r: Response) => Promise<unknown> | unknown) => async (q: Request, r: Response) => {
  try { await fn(q, r); } catch (e: any) { console.error(e); r.status(500).json({ error: e.message }); }
};
const getRt = (id: string) => registry.get(id);
const isDir = (d: any) => DIRECTIONS.includes(d);

app.get('/api/junctions', (_q, r) => r.json([...registry.values()].map(x => ({ id: x.state.id, name: x.state.name, mode: x.state.mode }))));
app.get('/api/junctions/:id', (q, r) => { const rt = getRt(q.params.id); rt ? r.json(rt.view()) : r.status(404).json({ error: 'Junction not found' }); });

app.post('/api/junctions', wrap(async (q, r) => {
  const { id, name, timing } = q.body ?? {};
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,20}$/.test(id)) return r.status(400).json({ error: 'id must be 1-20 letters/digits' });
  if (registry.has(id)) return r.status(409).json({ error: 'Junction already exists' });

  if (timing !== undefined) {
    if (typeof timing !== 'object' || Array.isArray(timing)) return r.status(400).json({ error: 'timing must be an object' });
    const allowed = ['yellowMs', 'allRedMs', 'minGreenMs', 'manualTtlMs'] as const;
    for (const key of allowed) {
      if (timing[key] !== undefined && (!Number.isInteger(timing[key]) || timing[key] < 100)) {
        return r.status(400).json({ error: `${key} must be an integer of at least 100ms` });
      }
    }
  }

  const rt = register(createJunction(id, name || `Junction ${id}`, Date.now(), timing), newCtrl());
  await rt.run(() => rt.audit('JUNCTION_CREATED', null, name ?? id));
  r.status(201).json(rt.view());
}));

app.post('/api/telemetry/events', wrap(async (q, r) => {
  const b = q.body ?? {}, bad: string[] = [];
  if (typeof b.event_id !== 'string' || !b.event_id) bad.push('event_id');
  if (typeof b.vehicle_id !== 'string' || !b.vehicle_id) bad.push('vehicle_id');
  if (!(b.vehicle_type in PRIORITY)) bad.push('vehicle_type');
  if (!['VEHICLE_ARRIVED', 'VEHICLE_CLEARED'].includes(b.event_type)) bad.push('event_type');
  if (!Number.isInteger(b.sequence_no) || b.sequence_no < 0) bad.push('sequence_no');
  if (!isDir(b.direction)) bad.push('direction');
  if (typeof b.timestamp !== 'string' || !b.timestamp || Number.isNaN(Date.parse(b.timestamp))) bad.push('timestamp');
  if (bad.length) return r.status(400).json({ error: 'Malformed payload', fields: bad });
  const rt = getRt(b.junction_id ?? 'A');
  if (!rt) return r.status(404).json({ error: 'Junction not found' });
  const status = await rt.telemetry({ eventId: b.event_id, type: b.event_type, vehicleId: b.vehicle_id, vehicleType: b.vehicle_type, direction: b.direction, seq: b.sequence_no });
  r.status(202).json({ status });
}));

app.post('/api/junctions/:id/commands', wrap(async (q, r) => {
  const rt = getRt(q.params.id); if (!rt) return r.status(404).json({ error: 'Junction not found' });
  const { type, direction } = q.body ?? {};
  if (!['MANUAL_GREEN_REQUEST', 'RETURN_TO_AUTOMATIC'].includes(type)) return r.status(400).json({ error: 'Unknown command type' });
  if (type === 'MANUAL_GREEN_REQUEST' && !isDir(direction)) return r.status(400).json({ error: 'direction must be N/S/E/W' });
  const res = await rt.command(type, direction);
  res.ok ? r.json({ status: 'ACCEPTED' }) : r.status(409).json({ error: res.reason });
}));

app.post('/api/controller/ack', wrap(async (q, r) => {
  const { junction_id = 'A', result, delay_ms } = q.body ?? {};
  const rt = getRt(junction_id); if (!rt) return r.status(404).json({ error: 'Junction not found' });
  if (!['ACK', 'NACK', 'OFFLINE', 'DELAYED_ACK', 'ONLINE'].includes(result)) return r.status(400).json({ error: 'result must be ACK|NACK|OFFLINE|DELAYED_ACK|ONLINE' });
  await rt.ack(result, delay_ms); r.json({ status: 'OK' });
}));

app.get('/api/junctions/:id/history', (q, r) => {
  if (!getRt(q.params.id)) return r.status(404).json({ error: 'Junction not found' });
  r.json(history(q.params.id, { type: q.query.type as string, direction: q.query.direction as string, mode: q.query.mode as string, limit: Math.max(1, Math.min(Number(q.query.limit) || 100, 500)) }));
});

const port = Number(process.env.PORT ?? 3000);
export { app };

export function startServer() {
  recoverAll();
  if (!registry.size) register(createJunction('A', 'Junction A', Date.now()), newCtrl());
  app.listen(port, () => console.log(`Interlock running on http://localhost:${port}`));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) startServer();
