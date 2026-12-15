import { BadRequestException, type PipeTransform } from "@nestjs/common";
import type { ZodType } from "zod";

/** Validates and narrows a request body with a zod schema; unknown keys are rejected by strict schemas. */
export class ZodBody<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: ZodType<T>) {}

  transform(value: unknown): T {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      const first = result.error.issues[0];
      throw new BadRequestException(
        first ? `${first.path.join(".") || "body"}: ${first.message}` : "invalid body",
      );
    }
    return result.data;
  }
}
