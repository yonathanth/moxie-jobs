import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import compression from "compression";
import helmet from "helmet";
import { Logger } from "nestjs-pino";
import { AppModule } from "./app.module";
import { ENV, type Env } from "./config/config.module";

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true, rawBody: true }); // rawBody: Chapa's webhook signature covers the exact bytes
  const env = app.get<Env>(ENV);

  app.useLogger(app.get(Logger));
  app.set("trust proxy", 1); // behind Caddy/Nginx on the VPS: real client IPs for rate limiting
  app.use(helmet());
  // JSON is gzipped here (nginx only compresses HTML by default): the taxonomy is 50 KB raw, ~6 KB gzipped.
  // The bot webhook is tiny and excluded by the threshold.
  app.use(compression({ threshold: 1024 }));
  app.enableCors({ origin: env.CORS_ORIGINS, credentials: false, maxAge: 600 });
  app.useBodyParser("json", { limit: "256kb" });
  // Admin → Settings → slide background photos (1080×1920 JPEG, resized in the browser): only this content type.
  app.useBodyParser("raw", { type: "image/jpeg", limit: "3mb" });
  app.enableShutdownHooks();

  await app.listen(env.PORT, "0.0.0.0");
  app.get(Logger).log(`API listening on :${env.PORT} (${env.NODE_ENV})`);
}

void bootstrap();
