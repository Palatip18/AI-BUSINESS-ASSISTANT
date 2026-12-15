/**
 * One-time, operator-run provisioning of the initial Platform Owner (FR-01.07).
 *   PLATFORM_OWNER_EMAIL=owner@example.com pnpm --filter api platform:bootstrap
 * The password is read from the terminal without echo (or from stdin when piped) and is never logged.
 * Refuses when an active Platform Owner exists or the email already has an account.
 */
import { config } from "dotenv";
import { createInterface } from "node:readline";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client.js";
import { hashPassword } from "../src/auth/password.js";

config({ path: "../../.env", quiet: true });

function readPassword(prompt: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: process.stdin.isTTY,
    });
    if (process.stdin.isTTY) {
      process.stdout.write(prompt);
      // Mute echo: overwrite readline's output writer while typing.
      (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = () => undefined;
    }
    rl.question(process.stdin.isTTY ? "" : prompt, (answer) => {
      rl.close();
      if (process.stdin.isTTY) process.stdout.write("\n");
      resolve(answer);
    });
  });
}

async function main(): Promise<void> {
  const email = process.env.PLATFORM_OWNER_EMAIL?.trim().toLowerCase();
  const databaseUrl = process.env.DATABASE_URL;
  if (!email || !/^[^@\s]+@[^@\s]+$/.test(email))
    throw new Error("Set PLATFORM_OWNER_EMAIL to the owner's email.");
  if (!databaseUrl) throw new Error("DATABASE_URL is not set.");

  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: databaseUrl, options: "-c TimeZone=UTC" }),
  });
  try {
    const existingOwner = await prisma.platformRole.findFirst({
      where: { role: "PLATFORM_OWNER", revokedAt: null },
    });
    if (existingOwner) throw new Error("An active Platform Owner already exists; nothing changed.");

    // Never adopt an existing account: someone else may have registered this email (no email verification).
    const account = await prisma.userAccount.findUnique({ where: { email }, select: { id: true } });
    if (account)
      throw new Error(
        "An account with this email already exists; use a new email. Nothing changed.",
      );
    const password = await readPassword("New password (12-128 characters, not shown): ");
    if (password.length < 12 || password.length > 128) {
      throw new Error("Password must be 12-128 characters.");
    }
    const passwordHash = await hashPassword(password);

    await prisma.$transaction(async (tx) => {
      const user = await tx.userAccount.create({
        data: { email, passwordHash },
        select: { id: true },
      });
      // The database rejects this if the account has a store membership (disjoint role scopes).
      await tx.platformRole.create({ data: { userId: user.id, role: "PLATFORM_OWNER" } });
      await tx.auditLog.createMany({
        data: {
          actorScope: "SYSTEM",
          action: "platform.bootstrap_owner",
          resourceType: "user_account",
          resourceId: user.id,
          outcome: "SUCCESS",
        },
      });
    });
    console.log("Platform Owner provisioned.");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Bootstrap failed.");
  process.exitCode = 1;
});
