import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
  SetMetadata,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { from, lastValueFrom, type Observable } from "rxjs";
import type { AuthedRequest } from "../auth/actor.js";
import { MetricsService, type Outcome, type Service } from "./metrics.service.js";

const TRACK_KEY = "aba:track";

interface TrackMeta {
  type: string;
  service: Service;
  /** Body field holding the client idempotency key (retries become attempts of one logical operation). */
  idempotencyField?: string;
  /** Derives a non-default outcome from the response (e.g. a recorded rejection that is still a success). */
  outcomeOf?: (body: unknown) => Outcome;
}

/** Marks a route as an operation recorded in the shared dashboard metrics (FR-08.12, NFR-06). */
export const Track = (
  type: string,
  service: Service = "BACKEND",
  opts: Omit<TrackMeta, "type" | "service"> = {},
) => SetMetadata(TRACK_KEY, { type, service, ...opts } satisfies TrackMeta);

/**
 * Records one attempt per tracked request after the handler finishes. The tenant scope is taken only from the
 * verified actor (never from the request). No body, query or response content is stored.
 */
@Injectable()
export class MetricsInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly metrics: MetricsService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const meta = this.reflector.get<TrackMeta | undefined>(TRACK_KEY, context.getHandler());
    if (!meta) return next.handle();
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const body = req.body as Record<string, unknown> | undefined;
    const key = meta.idempotencyField ? body?.[meta.idempotencyField] : undefined;
    const actor = req.actor;
    const merchantId = actor?.kind === "store" ? actor.merchantId : null;
    return from(
      this.metrics.track(
        {
          merchantId,
          service: meta.service,
          type: meta.type,
          // Only a well-formed client key is used, and only to derive a UUID: no client text is stored.
          ...(typeof key === "string" && /^[A-Za-z0-9_-]{8,80}$/.test(key)
            ? { logicalKey: key }
            : {}),
        },
        () => lastValueFrom(next.handle(), { defaultValue: undefined }),
        meta.outcomeOf,
      ),
    );
  }
}
