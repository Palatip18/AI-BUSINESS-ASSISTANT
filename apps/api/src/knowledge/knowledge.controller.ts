import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { ApiTags } from "@nestjs/swagger";
import { z } from "zod";
import { CurrentActor, type StoreActor, StoreRoles } from "../auth/actor.js";
import { ZodBody } from "../common/zod-body.js";
import { Track } from "../metrics/track.js";
import { MAX_KNOWLEDGE_BYTES } from "./extract.js";
import { KINDS, KnowledgeService, MAX_TOP_K } from "./knowledge.service.js";

const itemBody = z
  .object({
    kind: z.enum(KINDS),
    title: z.string().trim().min(1).max(200),
    body: z.string().trim().min(1).max(200_000),
    effectiveFrom: z.iso.datetime().nullable().default(null),
    effectiveTo: z.iso.datetime().nullable().default(null),
  })
  .strict()
  .transform((b) => ({
    ...b,
    effectiveFrom: b.effectiveFrom ? new Date(b.effectiveFrom) : null,
    effectiveTo: b.effectiveTo ? new Date(b.effectiveTo) : null,
  }));
type ItemBody = z.infer<typeof itemBody>;
const searchBody = z
  .object({
    query: z.string().trim().min(1).max(2000),
    topK: z.number().int().min(1).max(MAX_TOP_K).default(5),
  })
  .strict();

/** Knowledge base: Owner manages; Staff may read, inspect index status and test search (FR-04.11). */
@ApiTags("knowledge")
@Controller("store/knowledge")
export class KnowledgeController {
  constructor(private readonly knowledge: KnowledgeService) {}

  @StoreRoles("OWNER", "STAFF")
  @Get()
  list(@CurrentActor() actor: StoreActor) {
    return this.knowledge.list(actor);
  }

  @StoreRoles("OWNER", "STAFF")
  @Get(":id")
  get(@CurrentActor() actor: StoreActor, @Param("id", ParseUUIDPipe) id: string) {
    return this.knowledge.get(actor, id);
  }

  @StoreRoles("OWNER")
  @Track("KNOWLEDGE_CREATE", "RAG")
  @Post()
  create(@CurrentActor() actor: StoreActor, @Body(new ZodBody(itemBody)) body: ItemBody) {
    return this.knowledge.create(actor, body);
  }

  @StoreRoles("OWNER")
  @Track("KNOWLEDGE_EDIT", "RAG")
  @Post(":id/edit")
  @HttpCode(200)
  edit(
    @CurrentActor() actor: StoreActor,
    @Param("id", ParseUUIDPipe) id: string,
    @Body(new ZodBody(itemBody)) body: ItemBody,
  ) {
    return this.knowledge.edit(actor, id, body);
  }

  @StoreRoles("OWNER")
  @Track("KNOWLEDGE_APPROVE", "RAG")
  @Post(":id/approve")
  @HttpCode(200)
  approve(@CurrentActor() actor: StoreActor, @Param("id", ParseUUIDPipe) id: string) {
    return this.knowledge.approve(actor, id);
  }

  @StoreRoles("OWNER")
  @Post(":id/reindex")
  @HttpCode(200)
  reindex(@CurrentActor() actor: StoreActor, @Param("id", ParseUUIDPipe) id: string) {
    return this.knowledge.index(actor, id);
  }

  @StoreRoles("OWNER")
  @Track("KNOWLEDGE_ARCHIVE", "RAG")
  @Post(":id/archive")
  @HttpCode(200)
  archive(@CurrentActor() actor: StoreActor, @Param("id", ParseUUIDPipe) id: string) {
    return this.knowledge.archive(actor, id);
  }

  @StoreRoles("OWNER")
  @Track("KNOWLEDGE_UPLOAD", "RAG")
  @Post("documents")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: MAX_KNOWLEDGE_BYTES, files: 1 } }))
  upload(
    @CurrentActor() actor: StoreActor,
    @UploadedFile() file: { buffer: Buffer; originalname?: string } | undefined,
  ) {
    return this.knowledge.upload(
      actor,
      // multipart filenames arrive as latin1-decoded UTF-8 bytes
      file?.originalname ? Buffer.from(file.originalname, "latin1").toString("utf8") : "document",
      file?.buffer ?? Buffer.alloc(0),
    );
  }

  /** Staff test search over their own store's retrievable knowledge (billed like any query embedding). */
  @StoreRoles("OWNER", "STAFF")
  @Post("search")
  @HttpCode(200)
  search(
    @CurrentActor() actor: StoreActor,
    @Body(new ZodBody(searchBody)) body: z.infer<typeof searchBody>,
  ) {
    return this.knowledge.retrieve(actor.merchantId, body.query, { topK: body.topK, actor });
  }
}
