import { Signals } from '../domain/types.js';
// Simulated PLC. It is passive: the runtime sends it `desired`, and it confirms (ACK) after `delayMs`
// unless the operator makes it NACK / go OFFLINE / reply late via POST /api/controller/ack.
export interface Ctrl {
  status: 'ONLINE' | 'OFFLINE';
  pending: { signals: Signals; sentAt: number } | null;
  delayMs: number;     // how long this controller takes to ACK
  lastSent: string;    // JSON of the last desired state we sent
}
export const AUTO_ACK_MS = 300;
export const ACK_TIMEOUT_MS = 5000;
export const newCtrl = (): Ctrl => ({ status: 'ONLINE', pending: null, delayMs: AUTO_ACK_MS, lastSent: '' });
