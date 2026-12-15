import { scrypt, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt) as (p: string, s: Buffer, n: number) => Promise<Buffer>;

/** PIN'i tuzlu scrypt ile özetler: "tuz:özet" (hex) */
export async function pinOzetle(pin: string): Promise<string> {
  const tuz = randomBytes(16);
  const ozet = await scryptAsync(pin, tuz, 32);
  return `${tuz.toString('hex')}:${ozet.toString('hex')}`;
}

export async function pinDogrula(pin: string, kayitli: string): Promise<boolean> {
  const [tuzHex, ozetHex] = kayitli.split(':');
  if (!tuzHex || !ozetHex) return false;
  const ozet = await scryptAsync(pin, Buffer.from(tuzHex, 'hex'), 32);
  return timingSafeEqual(ozet, Buffer.from(ozetHex, 'hex'));
}

export function pinGecerliMi(pin: unknown): pin is string {
  return typeof pin === 'string' && /^\d{4,6}$/.test(pin);
}

export const yeniToken = () => randomBytes(32).toString('base64url');
export const tokenOzeti = (t: string) => createHash('sha256').update(t).digest('hex');
