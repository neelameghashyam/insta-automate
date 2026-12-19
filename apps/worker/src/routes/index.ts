import { Hono } from "hono";
import type { AppEnv } from "../http";
import { instagramRoutes } from "./instagram";
import { postRoutes } from "./posts";
import { scheduleRoutes } from "./schedule";
import { uploadRoutes } from "./uploads";
import { videoRoutes } from "./videos";

/** Authenticated API routes (mounted under /api). */
export const apiRoutes = new Hono<AppEnv>()
  .route("/uploads", uploadRoutes)
  .route("/videos", videoRoutes)
  .route("/schedule", scheduleRoutes)
  .route("/posts", postRoutes)
  .route("/instagram", instagramRoutes);
