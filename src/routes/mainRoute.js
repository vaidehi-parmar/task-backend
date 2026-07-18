const { Router } = require("express");
const orderRoutes = require("./orderRoute");

const router = Router();

router.use("/orders", orderRoutes);
router.use("/upload-orders", orderRoutes);

module.exports = router;
