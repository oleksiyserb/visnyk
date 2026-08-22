import { Injectable, type PipeTransform } from '@nestjs/common';
import type { ZodType } from 'zod';
import { ApiException } from './api-exception.js';

/** Turns a Zod schema into a Nest pipe, reporting failures as machine-readable issues. */
@Injectable()
export class ZodPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: ZodType<T>) {}

  transform(value: unknown): T {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      throw ApiException.badRequest('validation.failed', {
        issues: result.error.issues.map((i) => ({ path: i.path.join('.'), code: i.code })),
      });
    }
    return result.data;
  }
}

export const zod = <T>(schema: ZodType<T>): ZodPipe<T> => new ZodPipe(schema);
