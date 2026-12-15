import { Global, Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Env } from "../config/env.js";
import { LocalObjectStorage, OBJECT_STORAGE } from "./object-storage.js";

@Global()
@Module({
  providers: [
    {
      provide: OBJECT_STORAGE,
      inject: [ConfigService],
      // R2 is used when its credentials are configured (not available in this environment yet).
      useFactory: (config: ConfigService<Env, true>) =>
        new LocalObjectStorage(config.get("STORAGE_DIR", { infer: true })),
    },
  ],
  exports: [OBJECT_STORAGE],
})
export class StorageModule {}
