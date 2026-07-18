const multer = require("multer");
const express = require("express");
const { diskStorage } = multer;

const storage = diskStorage({
  destination: "uploads/",
  filename: (_req, file, callback) => {
    callback(null, `${Date.now()}-${file.originalname}`);
  }
});

const upload = multer({ storage });

const uploadsStatic = express.static("uploads");

module.exports = { upload, uploadsStatic };
