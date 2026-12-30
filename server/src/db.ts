import { PrismaNeon } from "@prisma/adapter-neon";
import { config } from "./config.js";
import { PrismaClient } from "./generated/prisma/client.js";

let prismaInstance: PrismaClient | null = null;

export class DatabaseNotConfiguredError extends Error {
  public readonly statusCode = 503;

  constructor(message = "DATABASE_URL is not configured on the server.") {
    super(message);
    this.name = "DatabaseNotConfiguredError";
  }
}

export function getPrisma(): PrismaClient {
  if (!config.databaseUrl) {
    throw new DatabaseNotConfiguredError();
  }
  if (!prismaInstance) {
    const adapter = new PrismaNeon({ connectionString: config.databaseUrl });
    prismaInstance = new PrismaClient({ adapter });
  }
  return prismaInstance;
}
