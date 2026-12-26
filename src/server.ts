import app from "./app.js";
import { connectDB } from "./config/db.js";
import env from "./config/env.js";

async function bootstrap() {
  try {
    await connectDB();

    app.listen(env.PORT, () => {
      console.log(`🚀 Bechedaw server running on http://localhost:${env.PORT}`);
      console.log(`   Health check: http://localhost:${env.PORT}/api/health`);
      console.log(`   Environment: ${env.NODE_ENV}`);
    });
  } catch (error) {
    console.error("❌ Failed to start server:", error);
    process.exit(1);
  }
}

void bootstrap();
