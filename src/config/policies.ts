import { readFileSync } from 'node:fs';
import { plainToInstance } from 'class-transformer';
import { IsIn, IsInt, Matches, Max, Min, validateSync } from 'class-validator';
import type { Fallback, Mode, Policy } from '../limits/domain/policy';

const A_DAY = 86_400;

class PolicyFileEntry implements Policy {
  @Matches(/^[a-z][a-z0-9_]{0,49}$/)
  readonly name!: string;

  @IsInt() @Min(1) @Max(1_000_000)
  readonly limit!: number;

  @IsInt() @Min(1) @Max(A_DAY)
  readonly perSeconds!: number;

  @IsInt() @Min(1) @Max(1_000_000)
  readonly burst!: number;

  @IsIn(['enforce', 'observe'])
  readonly mode!: Mode;

  /** No default on purpose. Whoever writes a policy has to decide this one. */
  @IsIn(['allow', 'deny', 'local'])
  readonly whenRedisIsDown!: Fallback;
}

/** The service refuses to start on a bad policy file, rather than running without a limit. */
export function parsePolicies(text: string): ReadonlyMap<string, Policy> {
  const entries = JSON.parse(text) as unknown;
  if (!Array.isArray(entries) || entries.length === 0) throw new Error('The policy file must hold a list of policies');

  const policies = plainToInstance(PolicyFileEntry, entries as unknown[]);
  policies.forEach((policy, i) => {
    const wrong = validateSync(policy, { whitelist: true, forbidNonWhitelisted: true }).map(({ property }) => property);
    if (wrong.length > 0) throw new Error(`Policy ${i + 1} is not valid: check ${wrong.join(', ')}`);
  });
  const byName = new Map(policies.map((policy) => [policy.name, policy]));
  if (byName.size !== policies.length) throw new Error('Two policies have the same name');
  return byName;
}

export function loadPolicies(path: string): ReadonlyMap<string, Policy> {
  return parsePolicies(readFileSync(path, 'utf8'));
}
