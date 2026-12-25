import express from "express";
import requireAuth from "../middleware/requireAuth.js";
import {
  saveGraph,
  loadGraph,
  shareGraph,
  streamGraphEvents,
} from "../controllers/graphController.js";
import { findCommunities } from "../controllers/communityController.js";
import { askAgent } from "../controllers/agentController.js";

const router = express.Router();

router.post("/api/agent", requireAuth, askAgent);
router.post("/api/graphs/communities", requireAuth, findCommunities);
router.post("/api/graphs", requireAuth, saveGraph);
router.get("/api/graphs/:id/events", requireAuth, streamGraphEvents);
router.get("/api/graphs/:id", requireAuth, loadGraph);
router.put("/api/graphs/:id", requireAuth, saveGraph);
router.post("/api/graphs/:id/owners", requireAuth, shareGraph);

export default router;
