const fs = require("fs");
const csv = require("csv-parser");
const { getPgPool, getShardPools, getShardCount } = require("../config/db");
const { routeShard } = require("../utils/shardRouter");
const { uploadToGCS } = require("../utils/gcsService");

// BATCH_SIZE for database batch insertions
const BATCH_SIZE = 500;

/**
 * Batch insert helper using a single query and transaction.
 * @param {import('pg').Pool} pool Connection pool.
 * @param {string} tableName Shard table name.
 * @param {Array<object>} records Records to insert.
 */
async function insertBatch(pool, tableName, records) {
  if (records.length === 0) return;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const values = [];
    const valuePlaceholders = [];
    let paramCounter = 1;

    for (const record of records) {
      valuePlaceholders.push(
        `($${paramCounter}, $${paramCounter + 1}, $${paramCounter + 2}, $${paramCounter + 3}, $${paramCounter + 4})`
      );
      values.push(
        record.order_id,
        record.customer_id,
        record.order_date,
        record.order_amount,
        record.status
      );
      paramCounter += 5;
    }

    const queryText = `
      INSERT INTO ${tableName} (order_id, customer_id, order_date, order_amount, status)
      VALUES ${valuePlaceholders.join(", ")}
      ON CONFLICT (order_id) DO NOTHING
    `;

    await client.query(queryText, values);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    console.error(`Batch insert failed for table ${tableName}:`, error.message);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * POST /api/orders/upload-orders
 * Accepts the orders file, uploads to GCS, processes, and stores in PostgreSQL shards.
 */
async function uploadOrders(req, res, next) {
  try {
    if (!req.file) {
      return res.status(400).json({ message: "No orders file uploaded" });
    }

    const localFilePath = req.file.path;
    const originalName = req.file.originalname;
    const destFileName = `${Date.now()}-${originalName}`;

    console.log(`[Upload] Processing started for file: ${originalName}`);

    // 1. Upload to GCS using ADC
    const gcsResult = await uploadToGCS(localFilePath, destFileName);

    // 2. Initialize metrics and shard buffers
    const shardCount = getShardCount();
    const shardBatches = {};
    for (let i = 0; i < shardCount; i++) {
      shardBatches[i] = [];
    }

    let totalCount = 0;
    let successCount = 0;
    let failedCount = 0;
    const failedRecords = [];

    // 3. Open file stream and parse with csv-parser
    // Utilizing `for await` to handle stream backpressure natively.
    const fileStream = fs.createReadStream(localFilePath);
    const parser = fileStream.pipe(csv());

    for await (const row of parser) {
      totalCount++;

      // Normalize headers (handling capitalization/typos/spaces)
      const order_id = (row.order_id || row.orderId || row["Order ID"] || "").trim();
      const customer_id = (row.customer_id || row.customerId || row["Customer ID"] || "").trim();
      const order_date_str = (row.order_date || row.orderDate || row["Order Date"] || "").trim();
      const order_amount_str = (
        row.order_amount ||
        row.order_amout ||
        row.order_amount_value ||
        row.orderAmount ||
        row["Order Amount"] ||
        ""
      ).trim();
      const status = (row.status || row.Status || "").trim();

      // Validation
      let isValid = true;
      const errors = [];

      if (!order_id) {
        isValid = false;
        errors.push("Missing order_id");
      }
      if (!customer_id) {
        isValid = false;
        errors.push("Missing customer_id");
      }

      const parsedDate = new Date(order_date_str);
      if (!order_date_str || isNaN(parsedDate.getTime())) {
        isValid = false;
        errors.push(`Invalid order_date: '${order_date_str}'`);
      }

      const parsedAmount = parseFloat(order_amount_str);
      if (!order_amount_str || isNaN(parsedAmount) || parsedAmount < 0) {
        isValid = false;
        errors.push(`Invalid order_amount: '${order_amount_str}'`);
      }

      if (!status) {
        isValid = false;
        errors.push("Missing status");
      }

      if (!isValid) {
        failedCount++;
        if (failedRecords.length < 50) {
          failedRecords.push({
            rowNumber: totalCount,
            data: row,
            errors
          });
        }
        continue;
      }

      // Route record to the correct shard
      const { pool, tableName, shardIndex } = routeShard(customer_id);

      shardBatches[shardIndex].push({
        order_id,
        customer_id,
        order_date: parsedDate,
        order_amount: parsedAmount,
        status
      });

      successCount++;

      // If batch size is reached for a shard, write it to database
      if (shardBatches[shardIndex].length >= BATCH_SIZE) {
        const batchToInsert = shardBatches[shardIndex];
        shardBatches[shardIndex] = [];
        await insertBatch(pool, tableName, batchToInsert);
      }
    }

    // Flush any remaining records in shard batches
    for (let i = 0; i < shardCount; i++) {
      if (shardBatches[i].length > 0) {
        const { pool, tableName } = routeShard(`dummy-customer-shard-${i}`); // just to resolve the correct pool/table for index i
        // Wait, routeShard resolves based on customerId hash. To resolve a specific shardIndex cleanly,
        // we can fetch the pool and tableName directly:
        const shardPools = getShardPools();
        const hasMultipleDBs = shardPools.length > 0;
        const poolToUse = hasMultipleDBs ? shardPools[i] : getPgPool();
        const tableToUse = hasMultipleDBs ? "orders" : `orders_shard_${i}`;

        await insertBatch(poolToUse, tableToUse, shardBatches[i]);
      }
    }

    console.log(
      `[Upload] Completed: Total=${totalCount}, Success=${successCount}, Failed=${failedCount}`
    );

    // Clean up local temp file
    try {
      fs.unlinkSync(localFilePath);
    } catch (err) {
      console.error("Failed to delete temp file:", err.message);
    }

    return res.status(200).json({
      message: "Orders file uploaded and processed successfully",
      fileUrl: gcsResult.url,
      storageProvider: gcsResult.provider,
      gcsUploadError: gcsResult.error || null,
      metrics: {
        totalRecords: totalCount,
        successCount,
        failedCount
      },
      failedRecordsSample: failedRecords
    });
  } catch (error) {
    // If error occurs, attempt to clean up uploaded file
    if (req.file && fs.existsSync(req.file.path)) {
      try {
        fs.unlinkSync(req.file.path);
      } catch (err) {
        // ignore
      }
    }
    console.error("[Upload] Error during processing:", error.message);
    next(error);
  }
}

/**
 * GET /api/orders/:orderId
 * Finds an order by its ID by searching across all shards in parallel.
 */
async function getOrderById(req, res, next) {
  try {
    const { orderId } = req.params;
    if (!orderId) {
      return res.status(400).json({ message: "Order ID is required" });
    }

    const shardCount = getShardCount();
    const shardPools = getShardPools();
    const hasMultipleDBs = shardPools.length > 0;

    const queries = [];
    for (let i = 0; i < shardCount; i++) {
      const pool = hasMultipleDBs ? shardPools[i] : getPgPool();
      const tableName = hasMultipleDBs ? "orders" : `orders_shard_${i}`;

      queries.push(
        pool
          .query(`SELECT * FROM ${tableName} WHERE order_id = $1`, [orderId])
          .then((result) => (result.rows.length > 0 ? { order: result.rows[0], shard: i } : null))
          .catch((err) => {
            console.error(`Error querying shard ${i}:`, err.message);
            return null;
          })
      );
    }

    const results = await Promise.all(queries);
    const found = results.find((r) => r !== null);

    if (!found) {
      return res.status(404).json({ message: "Order not found" });
    }

    return res.status(200).json(found);
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/orders
 * Returns all orders for a specific customer ID by routing directly to the correct shard.
 */
async function getOrdersByCustomer(req, res, next) {
  try {
    const { customerId } = req.query;
    if (!customerId) {
      return res.status(400).json({ message: "customerId query parameter is required" });
    }

    // Route directly to the single correct shard
    const { pool, tableName, shardIndex } = routeShard(customerId);

    console.log(`[Query] Routing customerId ${customerId} to Shard ${shardIndex} (${tableName})`);

    const result = await pool.query(
      `SELECT * FROM ${tableName} WHERE customer_id = $1 ORDER BY order_date DESC`,
      [customerId]
    );

    return res.status(200).json({
      shardIndex,
      tableName,
      count: result.rows.length,
      orders: result.rows
    });
  } catch (error) {
    next(error);
  }
}

module.exports = {
  uploadOrders,
  getOrderById,
  getOrdersByCustomer
};
