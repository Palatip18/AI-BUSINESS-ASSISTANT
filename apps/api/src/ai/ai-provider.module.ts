import { Global, Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Env } from "../config/env.js";
import { LLM_PROVIDER, MockLlmProvider, OpenAiLlmProvider } from "./llm.js";
import { EMBEDDING_PROVIDER, MockEmbeddingProvider, OpenAiEmbeddingProvider } from "./embedding.js";

/** AI provider adapters: MOCK outside production, LIVE (OpenAI) only when configured with a backend key. */
@Global()
@Module({
  providers: [
    {
      provide: EMBEDDING_PROVIDER,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        config.get("AI_PROVIDER", { infer: true }) === "live"
          ? new OpenAiEmbeddingProvider(config.get("OPENAI_API_KEY", { infer: true }) ?? "")
          : new MockEmbeddingProvider(),
    },
    {
      provide: LLM_PROVIDER,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        config.get("AI_PROVIDER", { infer: true }) === "live"
          ? new OpenAiLlmProvider(
              config.get("OPENAI_API_KEY", { infer: true }) ?? "",
              config.get("OPENAI_CHAT_MODEL", { infer: true }) ?? "",
            )
          : new MockLlmProvider(),
    },
  ],
  exports: [EMBEDDING_PROVIDER, LLM_PROVIDER],
})
export class AiProviderModule {}
