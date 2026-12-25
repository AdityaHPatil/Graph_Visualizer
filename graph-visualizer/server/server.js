import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import authRouter from "../src/routes/authRoutes.js";
import cookieParser from "cookie-parser";
import graphRouter from "../src/routes/graphRoutes.js";

dotenv.config();

const app = express();

app.use(cookieParser());
app.use(express.json({ limit: "50mb" }));

const INSTANCE_ID = process.env.INSTANCE_ID || "local";
app.use((req, res, next) => {
  res.setHeader("X-Backend-Instance", INSTANCE_ID);
  next();
});

app.get("/health", (req, res) => {
  res.json({ status: "ok", instanceId: INSTANCE_ID });
});

app.use(cors({
  origin: ["http://localhost:5173", "http://localhost:5174"],
  credentials: true,
}));

app.use(authRouter);
app.use(graphRouter);

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});