import crypto from 'node:crypto';
import { promisify } from 'node:util';

export function hashPin(pin) {
  const sal = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(pin), sal, 32).toString('hex');
  return `${sal}:${hash}`;
}

const scrypt = promisify(crypto.scrypt);

// Assíncrono de propósito: o scryptSync parava a central inteira ~40 ms a cada login, e com
// 30 celulares entrando juntos no começo do bazar ninguém conseguia reservar por mais de 1 s.
export async function conferePin(pin, guardado) {
  const [sal, hash] = String(guardado).split(':');
  if (!sal || !hash) return false;
  const calculado = await scrypt(String(pin ?? ''), sal, 32);
  const esperado = Buffer.from(hash, 'hex');
  // timingSafeEqual lança erro se os tamanhos forem diferentes (PIN guardado danificado).
  return esperado.length === calculado.length && crypto.timingSafeEqual(calculado, esperado);
}

export const novoToken = () => crypto.randomBytes(24).toString('hex');
