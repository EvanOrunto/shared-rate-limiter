import { Ask, LimitResult } from '../domain/policy';

export abstract class SharedLimiter {
  /** Checks every limit in one step. Null when the shared store cannot be reached. */
  abstract check(clientId: string, asks: readonly Ask[]): Promise<readonly LimitResult[] | null>;
}
