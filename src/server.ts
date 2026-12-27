import { connectDB, disconnectDB } from "./config/db.js";
import env from "./config/env.js";
import { seedDatabase } from "./config/seed.js";

async function bootstrap() {
  try {
    // The BetterAuth instance needs an open connection, therefore the Express
    // app is imported lazily after the database is ready.
    await connectDB();

    // Idempotent startup seed: categories + README test accounts.
    await seedDatabase();

    const { default: app } = await import("./app.js");

    const server = app.listen(env.PORT, () => {
      console.log(`🚀 Bechedaw server running on http://localhost:${env.PORT}`);
      console.log(`   Health check: http://localhost:${env.PORT}/api/health`);
      console.log(`   Environment: ${env.NODE_ENV}`);
    });

    const shutdown = async (signal: string) => {
      console.log(`\n${signal} received, shutting down...`);
      server.close(async () => {
        await disconnectDB();
        process.exit(0);
      });
    };

    process.on("SIGINT", () => void shutdown("SIGINT"));
    process.on("SIGTERM", () => void shutdown("SIGTERM"));
  } catch (error) {
    console.error("❌ Failed to start server:", error);
    process.exit(1);
  }
}

void bootstrap();



