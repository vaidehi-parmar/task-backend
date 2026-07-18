require("dotenv/config");
const express = require("express");
const cors = require("cors");

const rateLimit = require("express-rate-limit");




const { uploadsStatic } = require("./middleware/uploadMiddleware");
const apiRoutes = require("./routes/mainRoute");
const { errorHandler } = require("./middleware/errorMiddleware");
const { notFound } = require("./middleware/notFoundMiddleware");

const app = express();



app.use(cors({
  origin: process.env.CLIENT_URL || "http://localhost:5173",
  credentials: true
}));
app.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 300 }));

app.use("/uploads", uploadsStatic);
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true }));



app.use("/api", apiRoutes);
app.use(notFound);
app.use(errorHandler);

module.exports = app;
