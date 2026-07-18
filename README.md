# Backend Engineering Assessment - Orders Ingestion & PostgreSQL Sharding

This is the backend implementation for the Backend Engineering Assessment. It is built with Node.js, Express, PostgreSQL (with application-level routing & sharding), and Google Cloud Storage (using Application Default Credentials).

## Table of Contents
1. [Setup and Run Instructions](#setup-and-run-instructions)
2. [Google Application Default Credentials (ADC) Configuration](#google-application-default-credentials-adc-configuration)
3. [Sharding Strategy & Routing Logic](#sharding-strategy--routing-logic)
4. [Design Decisions & Trade-offs](#design-decisions--trade-offs)
5. [Database Schema](#database-schema)
6. [API Endpoints Reference](#api-endpoints-reference)

---

## Setup and Run Instructions

### Prerequisites
- **Node.js** (v18.0.0 or higher recommended, tested on v22)
- **PostgreSQL** (v15 or higher, tested on v18)

### Configuration
1. Navigate to the `backend` folder:
   ```bash
   cd backend
   ```
2. Copy the environment template file:
   ```bash
   cp .env.example .env
   ```
3. Update `.env` with your PostgreSQL database credentials and Google Cloud Storage bucket name:
   ```env
   PORT=5000
   DB_USER=postgres
   DB_PASSWORD=YOUR_POSTGRES_PASSWORD
   DB_HOST=localhost
   DB_PORT=5432
   DB_NAME=postgres
   DB_SHARD_COUNT=3
   GCS_BUCKET_NAME=your-gcs-bucket-name
   ```

### Run Node App
1. Install dependencies:
   ```bash
   npm install
   ```
2. Start the development server:
   ```bash
   npm run dev
   ```
   *Note: On startup, the application connects to PostgreSQL and automatically initializes all database shard tables (`orders_shard_0`, `orders_shard_1`, `orders_shard_2`) and indexes if they do not exist.*

### Run Upload Tests
To generate 10,000 mock records and test the ingestion pipeline:
```bash
node test-upload.js
```
The test script generates 10,000 valid orders and 6 invalid orders, posts them to `/api/upload-orders`, logs the ingestion stats and performance, and automatically cleans up the generated file.

---

## Google Application Default Credentials (ADC) Configuration

The application authenticates with GCP using the official `@google-cloud/storage` SDK via Application Default Credentials (ADC), which avoids hardcoding any service account keys or secrets.

### How to configure ADC on your machine:
1. **Google Cloud SDK**: Install the Google Cloud SDK (`gcloud` CLI) if not already installed.
2. **Authorize local development**: Run the following command in your terminal:
   ```bash
   gcloud auth application-default login
   ```
   This opens a browser window where you can log into your Google Account. It saves a credential JSON file locally in your user profile folder. The Storage SDK automatically reads this file to authenticate requests.
3. **Alternative Service Account Configuration**: If running in an environment without the CLI (like CI/CD), define the path to your service account key file using the environment variable:
   ```env
   GOOGLE_APPLICATION_CREDENTIALS="path/to/your/service-account.json"
   ```

### Graceful Fallback
For environments where GCP is not yet configured or is unavailable, the GCS uploader is designed with a **fail-safe fallback**: it logs the error, switches the storage provider configuration to `local`, and continues parsing and inserting records. This ensures local evaluation succeeds even without GCP access.

---

## Sharding Strategy & Routing Logic

To support horizontal scalability, the database layer is sharded. This implementation supports **Application-Level Sharding** with a flexible configuration:

### Shard Key
- **`customer_id`** is used as the shard key. Using `customer_id` ensures that all orders for the same customer reside on the same shard database/table. This avoids distributed joins and makes customer query operations (e.g., `GET /orders?customerId=...`) extremely fast and highly localized to a single database/table.

### Routing Algorithm
1. The routing utility computes a stable hash of the `customer_id` using the **`djb2` hash algorithm** (a popular, lightweight, and uniform string hashing function).
2. The hash value is modulo-divided by the shard count:
   $$\text{Shard Index} = \text{djb2}(customer\_id) \pmod{\text{Shard Count}}$$
3. The resulting index is used to route queries:
   - **Multi-Table Sharding** (Default local fallback): If running on a single database, the route resolves to the corresponding table name: `orders_shard_{Shard Index}`.
   - **Multi-DB Sharding** (Production setup): If configured with multiple database URLs in `.env` (via `DB_SHARDS`), the route resolves the connection pool for that database index.

---

## Design Decisions & Trade-offs

### 1. Streaming File Processing
- **Decision**: Used native read streams coupled with a `for await...of` loop to pipe data through `csv-parser` instead of loading the entire file into memory.
- **Trade-off/Benefit**: This achieves $O(1)$ memory complexity regardless of the file size (e.g. scales effortlessly from 10,000 records to millions of records) and respects Node.js backpressure automatically.

### 2. Transactional Batch Inserts
- **Decision**: Implemented batch inserts (chunked in groups of 500 records) inside a single SQL query transaction per shard:
  `INSERT INTO orders_shard_X (order_id, customer_id, order_date, order_amount, status) VALUES ($1, $2...), ($6, $7...)`
- **Trade-off/Benefit**: Inserting 10,000 rows individually would take seconds or minutes due to network round-trips. Batching them in transactions reduces round-trips and databases lock overhead, completing 10,000 inserts in less than a second.

### 3. Idempotency & Conflict Handling
- **Decision**: Configured SQL queries with `ON CONFLICT (order_id) DO NOTHING`.
- **Trade-off/Benefit**: Handles duplicates safely in case of network retries or re-uploaded files without throwing errors or creating duplicate data, matching production-grade reliability requirements.

### 4. Cross-Shard Querying
- **Decision**: When fetching an order by `orderId` via `GET /api/orders/:orderId`, the database is queried across all shards in parallel using `Promise.all`.
- **Trade-off/Benefit**: Since the database is sharded by `customer_id`, finding a record by `order_id` requires scanning all tables. Querying them in parallel minimizes latency, though it increases connection count temporarily. In production, this can be optimized by storing an lookup index or querying a cache.

---

## Database Schema

Every shard table/database contains the following SQL schema:

```sql
CREATE TABLE IF NOT EXISTS orders_shard_X (
  order_id VARCHAR(255) PRIMARY KEY,
  customer_id VARCHAR(255) NOT NULL,
  order_date TIMESTAMP WITH TIME ZONE NOT NULL,
  order_amount DECIMAL(12, 2) NOT NULL,
  status VARCHAR(50) NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- Indexing for fast retrieval
CREATE INDEX IF NOT EXISTS idx_orders_shard_X_customer_id ON orders_shard_X (customer_id);
CREATE INDEX IF NOT EXISTS idx_orders_shard_X_order_date ON orders_shard_X (order_date);
```

---

## API Endpoints Reference

### 1. Ingest Orders
- **Endpoint**: `POST /api/upload-orders`
- **Content-Type**: `multipart/form-data`
- **Payload**:
  - `file`: CSV file containing orders.
- **Response**:
  ```json
  {
    "message": "Orders file uploaded and processed successfully",
    "fileUrl": "https://storage.googleapis.com/my-bucket/1784285496686-temp-orders.csv",
    "storageProvider": "gcs",
    "metrics": {
      "totalRecords": 10006,
      "successCount": 10000,
      "failedCount": 6
    },
    "failedRecordsSample": [ ... ]
  }
  ```

### 2. Query Customer Orders
- **Endpoint**: `GET /api/orders?customerId=cust-12`
- **Response**:
  ```json
  {
    "shardIndex": 0,
    "tableName": "orders_shard_0",
    "count": 92,
    "orders": [
      {
        "order_id": "86c064fe-b3c2-41c8-8604-906b82d11caa",
        "customer_id": "cust-12",
        "order_date": "2026-06-29T13:03:49.552Z",
        "order_amount": "459.60",
        "status": "completed",
        "created_at": "2026-07-17T10:51:37.227Z"
      },
      ...
    ]
  }
  ```

### 3. Query Order Details
- **Endpoint**: `GET /api/orders/:orderId`
- **Response**:
  ```json
  {
    "shard": 0,
    "order": {
      "order_id": "86c064fe-b3c2-41c8-8604-906b82d11caa",
      "customer_id": "cust-12",
      "order_date": "2026-06-29T13:03:49.552Z",
      "order_amount": "459.60",
      "status": "completed",
      "created_at": "2026-07-17T10:51:37.227Z"
    }
  }
  ```
