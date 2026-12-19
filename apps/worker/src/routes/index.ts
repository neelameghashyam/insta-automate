import { Hono } from "hono";
import type { AppEnv } from "../http";

/** Authenticated API routes (mounted under /api). Sub-routers are added step by step. */
export const apiRoutes = new Hono<AppEnv>();
