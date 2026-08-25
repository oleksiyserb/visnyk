import 'reflect-metadata';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { AppModule } from './app.module.js';
import { ApiExceptionFilter } from './common/api-exception.js';
import { loadConfig } from './config.js';

async function bootstrap(): Promise<void> {
  const config = loadConfig();

  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter({
      // Set by nginx; the audit log and the lockout counters both need the real client
      // address. A count of hops rather than `true`: `true` takes the leftmost entry of
      // X-Forwarded-For, which the client wrote. See VISNYK_TRUSTED_PROXIES.
      trustProxy: config.VISNYK_TRUSTED_PROXIES,
      bodyLimit: 1024 * 1024,
      genReqId: () => crypto.randomUUID(),
    }),
    { logger: config.isProduction ? ['log', 'warn', 'error'] : ['debug', 'log', 'warn', 'error'] },
  );

  app
    .getHttpAdapter()
    .getInstance()
    .addContentTypeParser('application/octet-stream', (_request, payload, done) =>
      done(null, payload),
    );

  await app.register(cookie);
  // This process serves JSON and file redirects, never a document that loads sub-resources.
  // A `default-src 'none'` policy costs nothing here and is the backstop if a response ever
  // reflects HTML: the admin SPA carries its own, richer policy from nginx. See ADR-0006.
  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        'default-src': ["'none'"],
        'frame-ancestors': ["'none'"],
        'base-uri': ["'none'"],
      },
    },
  });
  app.useGlobalFilters(new ApiExceptionFilter());
  app.enableShutdownHooks();

  await app.listen({ port: config.PORT, host: '0.0.0.0' });
  new Logger('Visnyk').log(`listening on :${config.PORT} (${config.NODE_ENV})`);
}

await bootstrap();
