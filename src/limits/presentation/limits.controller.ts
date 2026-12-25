import { Controller } from '@nestjs/common';
import { GrpcMethod, Payload } from '@nestjs/microservices';
import { RequireScope } from '../../common/api-key.guard';
import { CurrentClient } from '../../common/current-client';
import { CheckService } from '../application/check.service';
import { CheckDto } from './limit.dto';

const DEFAULT_COST = 1;

interface CheckMessage {
  readonly allowed: boolean;
  readonly retryAfterMs: number;
  readonly degraded: boolean;
  readonly results: readonly {
    readonly policy: string;
    readonly withinLimit: boolean;
    readonly remaining: number;
    readonly observeOnly: boolean;
  }[];
}

/** Translates between gRPC and the use case. No rules live here. */
@Controller()
export class LimitsController {
  constructor(private readonly limits: CheckService) {}

  @GrpcMethod('RateLimitService')
  @RequireScope('limit:check')
  async check(@Payload() request: CheckDto, @CurrentClient() clientId: string): Promise<CheckMessage> {
    const asks = request.limits.map(({ policy, subject, cost }) => ({ policy, subject, cost: cost || DEFAULT_COST }));
    const { allowed, retryAfterMs, degraded, results } = await this.limits.check(clientId, asks);
    return {
      allowed,
      retryAfterMs,
      degraded,
      results: results.map(({ policy, withinLimit, remaining, observeOnly }) => ({ policy, withinLimit, remaining, observeOnly })),
    };
  }
}
