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

export function verifyTotp(secret: string, code: string, label = 'admin'): boolean {
  if (!/^\d{6}$/.test(code.trim())) return false;
  try {
    return totpFor(secret, label).validate({ token: code.trim(), window: WINDOW }) !== null;
  } catch {
    return false;
  }
}

/** Current code for a secret. Test helper — the server never generates codes in anger. */
export const currentTotpCode = (secret: string): string => totpFor(secret, 'x').generate();
