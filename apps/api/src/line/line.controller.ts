import { Body, Controller, Get, HttpCode, Param, Post, Req, Res, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { SkipThrottle, ThrottlerGuard } from "@nestjs/throttler";
import type { Request, Response } from "express";
import { z } from "zod";
import {
  CurrentActor,
  Public,
  SkipOriginCheck,
  type StoreActor,
  StoreRoles,
} from "../auth/actor.js";
import { ZodBody } from "../common/zod-body.js";
import { Track } from "../metrics/track.js";
import { LineService } from "./line.service.js";

const connectBody = z
  .object({
    channelSecret: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9]{16,64}$/, "invalid channel secret format"),
    channelAccessToken: z.string().trim().min(20).max(512),
    currentPassword: z.string().min(1).max(128),
  })
  .strict();
const disconnectBody = z.object({ currentPassword: z.string().min(1).max(128) }).strict();

@ApiTags("line")
@Controller()
export class LineController {
  constructor(private readonly line: LineService) {}

  /** Connection status for the store dashboard (both roles); never returns credentials. */
  @StoreRoles("OWNER", "STAFF")
  @Get("store/line")
  status(@CurrentActor() actor: StoreActor) {
    return this.line.status(actor);
  }

  /** Owner enters/replaces credentials (write-only; re-authentication required). */
  @StoreRoles("OWNER")
  @UseGuards(ThrottlerGuard) // password re-authentication is rate limited like sign-in
  @Track("LINE_CONNECT", "LINE")
  @Post("store/line/credentials")
  connect(
    @CurrentActor() actor: StoreActor,
    @Body(new ZodBody(connectBody)) body: z.infer<typeof connectBody>,
  ) {
    return this.line.connect(actor, body);
  }

  @StoreRoles("OWNER")
  @UseGuards(ThrottlerGuard)
  @Track("LINE_DISCONNECT", "LINE")
  @Post("store/line/disconnect")
  @HttpCode(204)
  async disconnect(
    @CurrentActor() actor: StoreActor,
    @Body(new ZodBody(disconnectBody)) body: { currentPassword: string },
  ) {
    await this.line.disconnect(actor, body.currentPassword);
  }

  /** LINE webhook (public, server-to-server). Authenticated by the raw-body signature only. */
  @Public()
  @SkipOriginCheck()
  @SkipThrottle({ auth: true })
  @Post("webhooks/line/:binding")
  async webhook(
    @Param("binding") binding: string,
    @Req() req: Request & { rawBody?: Buffer },
    @Res() res: Response,
  ) {
    const signature = req.headers["x-line-signature"];
    const result = await this.line.handleWebhook(
      binding,
      req.rawBody ?? Buffer.alloc(0),
      typeof signature === "string" ? signature : undefined,
    );
    res.status(result.status).end();
  }
}
