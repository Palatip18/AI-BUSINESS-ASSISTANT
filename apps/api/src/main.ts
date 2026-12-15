import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { ConfigService } from "@nestjs/config";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import { AppModule } from "./app.module.js";
import type { Env } from "./config/env.js";

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
    rawBody: true,
  });
  const config = app.get(ConfigService<Env, true>);

  // Behind HTTPS reverse proxies, trust exactly the configured number of hops for client IP / protocol.
  app.set("trust proxy", config.get("TRUST_PROXY_HOPS", { infer: true }));
  app.use(helmet());
  app.use(cookieParser());
  // Bounded JSON bodies; the raw bytes are kept (rawBody) for webhook signature verification.
  app.useBodyParser("json", { limit: "100kb" });
  app.enableShutdownHooks();
  // No CORS: browsers reach the API only through the web app's same-origin /api rewrite (BFF).

  // API docs only in local development; never exposed by a misconfigured staging/production deployment.
  if (config.get("NODE_ENV", { infer: true }) === "development") {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle("AI Business Assistant API").setVersion("0.1.0").build(),
    );
    SwaggerModule.setup("docs", app, document);
  }

  await app.listen(config.get("API_PORT", { infer: true }));
}

void bootstrap();
