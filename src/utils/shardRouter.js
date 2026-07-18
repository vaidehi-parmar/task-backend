const { getPgPool, getShardPools, getShardCount } = require("../config/db");

/**
 * Computes a stable hash of a string using the djb2 algorithm.
 * @param {string} str The string to hash.
 * @returns {number} Unsigned 32-bit integer.
 */
function hashString(str) {
  let hash = 5381;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) + hash) + str.charCodeAt(i); // hash * 33 + c
  }
  return hash >>> 0;
}

/**
 * Routes a customer to a specific database pool and table name.
 * @param {string} customerId The customer ID to route.
 * @returns {{ pool: import('pg').Pool, tableName: string, shardIndex: number }}
 */
function routeShard(customerId) {
  if (!customerId || typeof customerId !== "string") {
    throw new Error("Invalid customer ID for shard routing");
  }

  const shardCount = getShardCount();
  const hash = hashString(customerId);
  const shardIndex = hash % shardCount;

  const shardPools = getShardPools();
  const hasMultipleDBs = shardPools.length > 0;

  const pool = hasMultipleDBs ? shardPools[shardIndex] : getPgPool();
  const tableName = hasMultipleDBs ? "orders" : `orders_shard_${shardIndex}`;

  return {
    pool,
    tableName,
    shardIndex
  };
}

module.exports = {
  routeShard,
  hashString
};
