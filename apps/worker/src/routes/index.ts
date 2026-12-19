import { Hono } from "hono";
import type { AppEnv } from "../http";
import { uploadRoutes } from "./uploads";
import { videoRoutes } from "./videos";

/** Authenticated API routes (mounted under /api). */
export const apiRoutes = new Hono<AppEnv>().route("/uploads", uploadRoutes).route("/videos", videoRoutes);
