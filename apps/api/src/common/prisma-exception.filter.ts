import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  Logger,
} from "@nestjs/common";
import { BaseExceptionFilter } from "@nestjs/core";
import type { Response } from "express";
import { Prisma } from "../generated/prisma/client.js";
import { isRetryableConflict } from "../database/prisma.service.js";

/**
 * Maps database outcomes that are normal under concurrency to safe HTTP answers without internal details:
 * unique violation → 409, deadlock/serialization after retries → 503. Everything else falls through to Nest.
 */
@Catch()
export class DatabaseExceptionFilter extends BaseExceptionFilter implements ExceptionFilter {
  private readonly log = new Logger("Database");

  override catch(exception: unknown, host: ArgumentsHost): void {
    if (exception instanceof HttpException) return super.catch(exception, host);
    const res = host.switchToHttp().getResponse<Response>();
    if (exception instanceof Prisma.PrismaClientKnownRequestError && exception.code === "P2002") {
      // Constraint/column names only (never values) to make conflicts diagnosable.
      this.log.warn(`unique violation: ${JSON.stringify(exception.meta ?? {}).slice(0, 300)}`);
      res
        .status(409)
        .json({ statusCode: 409, message: "conflicting request; reload and try again" });
      return;
    }
    if (isRetryableConflict(exception)) {
      this.log.warn("transaction conflict after retries");
      res.status(503).json({ statusCode: 503, message: "busy; please retry" });
      return;
    }
    super.catch(exception, host);
  }
}
