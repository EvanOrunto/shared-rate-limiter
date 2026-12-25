import { plainToInstance, Transform, Type } from 'class-transformer';
import { ArrayNotEmpty, IsArray, IsIn, IsInt, IsNotEmpty, IsString, Matches, Min, ValidateNested, validateSync } from 'class-validator';

export const SCOPES = ['limit:check'] as const;
export type Scope = (typeof SCOPES)[number];

export class ApiClient {
  @IsString() @IsNotEmpty()
  readonly id!: string;

  /** SHA-256 of the key. The key itself never reaches the configuration. */
  @Matches(/^[0-9a-f]{64}$/)
  readonly keySha256!: string;

  @IsArray() @ArrayNotEmpty() @IsIn(SCOPES, { each: true })
  readonly scopes!: readonly Scope[];
}

export class Environment {
  @IsString() @IsNotEmpty()
  readonly REDIS_URL!: string;

  @IsString() @IsNotEmpty()
  readonly GRPC_URL: string = '0.0.0.0:50054';

  @IsString() @IsNotEmpty()
  readonly POLICY_FILE: string = 'policies.json';

  /** How many copies of this service run. Used only while Redis is down, to split each limit between them. */
  @Type(() => Number) @IsInt() @Min(1)
  readonly INSTANCES: number = 1;

  @Transform(({ value }) => plainToInstance(ApiClient, JSON.parse(String(value)) as unknown[]))
  @IsArray() @ArrayNotEmpty() @ValidateNested({ each: true })
  readonly API_CLIENTS!: readonly ApiClient[];
}

/** The service refuses to start on a bad configuration, rather than failing on the first request. */
export function validateEnvironment(raw: Record<string, unknown>): Environment {
  const environment = plainToInstance(Environment, raw, { exposeDefaultValues: true });
  const problems = validateSync(environment, { forbidUnknownValues: true });
  if (problems.length > 0) {
    // Names only: the values include credentials.
    throw new Error(`Invalid configuration: ${problems.map((problem) => problem.property).join(', ')}`);
  }
  return environment;
}
