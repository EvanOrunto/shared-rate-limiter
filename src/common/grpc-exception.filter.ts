import { Metadata, status } from '@grpc/grpc-js';
import { Catch, ExceptionFilter, Logger } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { Observable, throwError } from 'rxjs';
import { LimitError, LimitErrorCode } from '../limits/domain/limit.errors';

interface GrpcFailure {
  readonly code: status;
  readonly message: string;
  readonly metadata?: Metadata;
}

const STATUS_BY_CODE: Readonly<Record<LimitErrorCode, status>> = {
  INVALID_REQUEST: status.INVALID_ARGUMENT,
  POLICY_NOT_FOUND: status.NOT_FOUND,
};

/** The one place where failures become gRPC statuses. Anything unexpected is logged here and hidden from the caller. */
@Catch()
export class GrpcExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GrpcExceptionFilter.name);

  catch(error: unknown): Observable<never> {
    const failure = this.translate(error);
    return throwError(() => failure);
  }

  private translate(error: unknown): GrpcFailure {
    if (error instanceof LimitError) {
      const metadata = new Metadata();
      metadata.set('error-code', error.code);
      return { code: STATUS_BY_CODE[error.code], message: error.message, metadata };
    }
    if (error instanceof RpcException) {
      return error.getError() as GrpcFailure;
    }
    this.logger.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
    return { code: status.INTERNAL, message: 'Something went wrong on our side' };
  }
}
