import { createHmac } from 'node:crypto';

const windowMs = 5 * 60 * 1000;
const maxAddresses = 4096;

export class AttemptLimit {
  private attempts = new Map<string, { count: number; expires: number }>();
  private cleanupAt = 0;

  take(address: string, limit: number, time = Date.now()): boolean {
    if (time >= this.cleanupAt) {
      for (const [key, attempt] of this.attempts) {
        if (attempt.expires <= time) this.attempts.delete(key);
      }
      this.cleanupAt = time + windowMs;
    }
    let attempt = this.attempts.get(address);
    if (!attempt || attempt.expires <= time) {
      if (!attempt && this.attempts.size >= maxAddresses) return false;
      attempt = { count: 0, expires: time + windowMs };
      this.attempts.set(address, attempt);
    }
    if (attempt.count >= limit) return false;
    attempt.count++;
    return true;
  }

  clear(address: string): void {
    this.attempts.delete(address);
  }
}

export function sessionHash(token: string, password: string): string {
  return createHmac('sha256', password).update('workspace-session:').update(token).digest('hex');
}
