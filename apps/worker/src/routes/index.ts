import { Hono } from "hono";
import type { AppEnv } from "../http";
import { dashboardRoutes } from "./dashboard";
import { instagramRoutes } from "./instagram";
import { notificationRoutes } from "./notifications";
import { postRoutes } from "./posts";
import { scheduleRoutes } from "./schedule";
import { settingsRoutes } from "./settings";
import { uploadRoutes } from "./uploads";
import { videoRoutes } from "./videos";

/** Authenticated API routes (mounted under /api). */
export const apiRoutes = new Hono<AppEnv>()
  .route("/dashboard", dashboardRoutes)
  .route("/uploads", uploadRoutes)
  .route("/videos", videoRoutes)
  .route("/schedule", scheduleRoutes)
  .route("/posts", postRoutes)
  .route("/instagram", instagramRoutes)
  .route("/settings", settingsRoutes)
  .route("/notifications", notificationRoutes);
