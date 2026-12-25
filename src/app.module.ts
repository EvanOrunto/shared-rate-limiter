import { Module, ValidationError, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import { ApiKeyGuard } from './common/api-key.guard';
import { GrpcExceptionFilter } from './common/grpc-exception.filter';
import { validateEnvironment } from './config/environment';
import { LimitError } from './limits/domain/limit.errors';
import { LimitsModule } from './limits/limits.module';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, validate: validateEnvironment }), LimitsModule],
  providers: [
    { provide: APP_GUARD, useClass: ApiKeyGuard },
    { provide: APP_FILTER, useClass: GrpcExceptionFilter },
    {
      provide: APP_PIPE,
      useValue: new ValidationPipe({ transform: true, whitelist: true, exceptionFactory: toInvalidRequest }),
    },
  ],
})
export class AppModule {}

function toInvalidRequest(errors: ValidationError[]): LimitError {
  return new LimitError('INVALID_REQUEST', errors.flatMap(messagesOf).join('; '));
}

function messagesOf({ constraints = {}, children = [] }: ValidationError): string[] {
  return [...Object.values(constraints), ...children.flatMap(messagesOf)];
}
