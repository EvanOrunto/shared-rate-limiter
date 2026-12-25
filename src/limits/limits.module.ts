import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Environment } from '../config/environment';
import { loadPolicies } from '../config/policies';
import { CheckService } from './application/check.service';
import { DecisionCounter } from './application/decision-counter';
import { LocalLimiter } from './application/local-limiter';
import { SharedLimiter } from './application/ports';
import { RedisLimiter } from './infrastructure/redis.limiter';
import { LimitsController } from './presentation/limits.controller';

@Module({
  controllers: [LimitsController],
  providers: [
    DecisionCounter,
    {
      provide: SharedLimiter,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Environment, true>) => new RedisLimiter(config.get('REDIS_URL', { infer: true })),
    },
    {
      provide: CheckService,
      inject: [ConfigService, SharedLimiter, DecisionCounter],
      useFactory: (config: ConfigService<Environment, true>, shared: SharedLimiter, counter: DecisionCounter) =>
        new CheckService(
          loadPolicies(config.get('POLICY_FILE', { infer: true })),
          shared,
          new LocalLimiter(config.get('INSTANCES', { infer: true })),
          counter,
        ),
    },
  ],
})
export class LimitsModule {}
