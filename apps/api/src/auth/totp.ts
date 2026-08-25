import { randomBytes } from 'node:crypto';
import { Secret, TOTP } from 'otpauth';

const ISSUER = 'Visnyk';
const DIGITS = 6;
const PERIOD = 30;

/** One step either side, to tolerate clock drift without widening the window further. */
const WINDOW = 1;

export interface TotpEnrolment {
  secret: string;
  /** Feed straight into a QR code; contains the secret, so never log it. */
  otpauthUrl: string;
}

const totpFor = (secret: string, label: string): TOTP =>
  new TOTP({
    issuer: ISSUER,
    label,
    algorithm: 'SHA1',
    digits: DIGITS,
    period: PERIOD,
    secret: Secret.fromBase32(secret),
  });

export function createTotpEnrolment(label: string): TotpEnrolment {
  const secret = Secret.fromHex(randomBytes(20).toString('hex')).base32;
  return { secret, otpauthUrl: totpFor(secret, label).toString() };
}

/**
 * The step the code belongs to, or null. A step rather than a yes: a code stays
 * arithmetically valid for up to ninety seconds, so whoever calls this has to remember
 * the last step it accepted and refuse anything at or below it. Otherwise a code
 * somebody watched over a shoulder is a second password for a minute and a half.
 */
export function verifyTotp(secret: string, code: string, label = 'admin'): number | null {
  if (!/^\d{6}$/.test(code.trim())) return null;
  try {
    const delta = totpFor(secret, label).validate({ token: code.trim(), window: WINDOW });
    if (delta === null) return null;
    return Math.floor(Date.now() / 1000 / PERIOD) + delta;
  } catch {
    return null;
  }
}

/** True when this code has already been spent, whatever the arithmetic says. */
export const isReplay = (step: number, lastAccepted: number | null): boolean =>
  lastAccepted !== null && step <= lastAccepted;

/** Current code for a secret. Test helper — the server never generates codes in anger. */
export const currentTotpCode = (secret: string): string => totpFor(secret, 'x').generate();

/**
 * The code for the step after this one. Test helper. Computed from the step boundary, not
 * from "now plus thirty-one seconds": late in a step that lands two steps ahead, which is
 * outside the window and fails for the wrong reason.
 */
export const nextStepCode = (secret: string): string => {
  const step = Math.floor(Date.now() / 1000 / PERIOD) + 1;
  return totpFor(secret, 'x').generate({ timestamp: step * PERIOD * 1000 });
};
