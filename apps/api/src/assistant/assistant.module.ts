import { Module } from "@nestjs/common";
import { KnowledgeModule } from "../knowledge/knowledge.module.js";
import { LineModule } from "../line/line.module.js";
import { AssistantController } from "./assistant.controller.js";
import { AssistantService } from "./assistant.service.js";
import { InboxService } from "./inbox.service.js";

@Module({
  imports: [LineModule, KnowledgeModule],
  controllers: [AssistantController],
  providers: [AssistantService, InboxService],
  exports: [AssistantService],
})
export class AssistantModule {}
