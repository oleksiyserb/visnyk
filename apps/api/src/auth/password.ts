import { hash, verify } from '@node-rs/argon2';

/**
 * Above the OWASP floor of 19 MiB / t=2, because admin logins are rare and the cost is
 * paid once per session, not per request.
 */
// Algorithm is left at the library default of argon2id; the test pins that assumption.
const PARAMS = {
  memoryCost: 65_536,
  timeCost: 3,
  parallelism: 1,
} as const;

export const MIN_PASSWORD_LENGTH = 12;

export const hashPassword = (password: string): Promise<string> => hash(password, PARAMS);

/** Never throws on a malformed stored hash — a corrupt row must read as "wrong password". */
export async function verifyPassword(storedHash: string, password: string): Promise<boolean> {
  try {
    return await verify(storedHash, password, PARAMS);
  } catch {
    return false;
  }
}
