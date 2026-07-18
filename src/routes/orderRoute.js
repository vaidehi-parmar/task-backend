const { Router } = require("express");
const { upload } = require("../middleware/uploadMiddleware");
const {
  uploadOrders,
  getOrderById,
  getOrdersByCustomer
} = require("../controllers/orderController");

const router = Router();

// Handle file upload
// The field name for the upload is expected to be 'file' or 'orders'
router.post("/upload-orders", upload.single("file"), uploadOrders);
router.post("/", upload.single("file"), uploadOrders);

// Query orders
router.get("/:orderId", getOrderById);
router.get("/", getOrdersByCustomer);

module.exports = router;
