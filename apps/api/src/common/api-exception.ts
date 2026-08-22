import {
  Catch,
  HttpException,
  HttpStatus,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ErrorCode } from '@visnyk/schemas';

/** The API answers with codes, never prose — clients localise their own messages. */
export class ApiException extends HttpException {
  constructor(
    readonly code: ErrorCode,
    status: HttpStatus,
    readonly details?: Record<string, unknown>,
  ) {
    super(code, status);
  }

  static unauthorized(code: ErrorCode, details?: Record<string, unknown>): ApiException {
    return new ApiException(code, HttpStatus.UNAUTHORIZED, details);
  }

  static forbidden(code: ErrorCode = 'access.forbidden', details?: Record<string, unknown>): ApiException {
    return new ApiException(code, HttpStatus.FORBIDDEN, details);
  }

  static notFound(code: ErrorCode, details?: Record<string, unknown>): ApiException {
    return new ApiException(code, HttpStatus.NOT_FOUND, details);
  }

  static conflict(code: ErrorCode, details?: Record<string, unknown>): ApiException {
    return new ApiException(code, HttpStatus.CONFLICT, details);
  }

  static badRequest(code: ErrorCode, details?: Record<string, unknown>): ApiException {
    return new ApiException(code, HttpStatus.BAD_REQUEST, details);
  }
}

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('Api');

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const reply = http.getResponse<FastifyReply>();
    const requestId = http.getRequest<FastifyRequest>().id;

    if (exception instanceof ApiException) {
      void reply.status(exception.getStatus()).send({
        code: exception.code,
        ...(exception.details ? { details: exception.details } : {}),
        requestId,
      });
      return;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      // A missing route is not a missing Product — clients branch on the difference.
      const code: ErrorCode =
        status === HttpStatus.NOT_FOUND
          ? 'route.not_found'
          : status === HttpStatus.TOO_MANY_REQUESTS
            ? 'auth.rate_limited'
            : status < 500
              ? 'validation.failed'
              : 'internal.error';
      void reply.status(status).send({ code, requestId });
      return;
    }

    // Nothing about an unexpected failure reaches the client beyond a request id.
    this.logger.error(`[${requestId}] ${String(exception)}`, (exception as Error)?.stack);
    void reply.status(HttpStatus.INTERNAL_SERVER_ERROR).send({ code: 'internal.error', requestId });
  }
}
