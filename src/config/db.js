const { Pool } = require("pg");

let pgPool;
const shardPools = []; // Array of Pool instances if multi-DB sharding is configured

async function connectDB() {
  // 2. Connect PostgreSQL (Main / Default)
  try {
    const dbConfig = {
      user: process.env.DB_USER || "postgres",
      password:
        process.env.DB_PASSWORD !== undefined ? process.env.DB_PASSWORD : "",
      host: process.env.DB_HOST || "localhost",
      port: Number(process.env.DB_PORT) || 5432,
      database: process.env.DB_NAME || "orders_db",
    };

    pgPool = new Pool(dbConfig);
    const client = await pgPool.connect();
    console.log("PostgreSQL main connection pool established");
    client.release();
  } catch (error) {
    console.error("PostgreSQL connection error: " + error.message);
    throw error;
  }

  // 3. Connect PostgreSQL Shard DBs (Optional Multi-DB setup)
  const dbShardsEnv = process.env.DB_SHARDS; // e.g. "postgres://user:pass@host:port/db1,postgres://user:pass@host:port/db2"
  if (dbShardsEnv) {
    console.log("Multi-DB sharding environment detected.");
    const connectionStrings = dbShardsEnv.split(",").map((s) => s.trim());
    for (let i = 0; i < connectionStrings.length; i++) {
      try {
        const shardPool = new Pool({ connectionString: connectionStrings[i] });
        const client = await shardPool.connect();
        console.log(`Connected to PostgreSQL Shard DB ${i}`);
        client.release();
        shardPools.push(shardPool);
      } catch (error) {
        console.error(
          `Failed to connect to PostgreSQL Shard DB ${i}: ${error.message}`,
        );
        throw error;
      }
    }
  }

  // 4. Initialize Tables and Indexes
  await initShardTables();
}

async function initShardTables() {
  const shardCount = getShardCount();
  console.log(`Initializing tables for ${shardCount} shards...`);

  for (let i = 0; i < shardCount; i++) {
    // If multi-DB sharding, each DB gets a single table "orders"
    // If multi-table sharding, the single DB gets "orders_shard_0", "orders_shard_1", etc.
    const hasMultipleDBs = shardPools.length > 0;
    const pool = hasMultipleDBs ? shardPools[i] : pgPool;
    const tableName = hasMultipleDBs ? "orders" : `orders_shard_${i}`;

    const createTableQuery = `
      CREATE TABLE IF NOT EXISTS ${tableName} (
        order_id VARCHAR(255) PRIMARY KEY,
        customer_id VARCHAR(255) NOT NULL,
        order_date TIMESTAMP WITH TIME ZONE NOT NULL,
        order_amount DECIMAL(12, 2) NOT NULL,
        status VARCHAR(50) NOT NULL,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_${tableName}_customer_id ON ${tableName} (customer_id);
      CREATE INDEX IF NOT EXISTS idx_${tableName}_order_date ON ${tableName} (order_date);
    `;

    try {
      await pool.query(createTableQuery);
      console.log(`Shard ${i} table '${tableName}' initialized successfully`);
    } catch (error) {
      console.error(
        `Failed to initialize shard ${i} table '${tableName}': ${error.message}`,
      );
      throw error;
    }
  }
}

function getShardCount() {
  if (shardPools.length > 0) {
    return shardPools.length;
  }
  return Number(process.env.DB_SHARD_COUNT) || 3;
}

function getPgPool() {
  if (!pgPool) {
    throw new Error("Database not connected. Call connectDB() first.");
  }
  return pgPool;
}

function getShardPools() {
  return shardPools;
}

module.exports = {
  connectDB,
  getPgPool,
  getShardPools,
  getShardCount,
};
