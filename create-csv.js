const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

function generateCSV() {
  const filePath = path.join(__dirname, "orders.csv");
  console.log("Generating 10,000 mock order records...");

  // Write headers
  const csvRows = ["order_id,customer_id,order_date,order_amount,status"];

  // Generate 10,000 valid orders
  const customerIds = Array.from({ length: 100 }, (_, i) => `cust-${i}`);
  const statuses = ["pending", "completed", "cancelled", "shipped"];

  for (let i = 0; i < 10000; i++) {
    const orderId = crypto.randomUUID();
    const customerId = customerIds[Math.floor(Math.random() * customerIds.length)];
    // Random date within the last 30 days
    const date = new Date(Date.now() - Math.floor(Math.random() * 30 * 24 * 60 * 60 * 1000)).toISOString();
    const amount = (Math.random() * 1000 + 1).toFixed(2);
    const status = statuses[Math.floor(Math.random() * statuses.length)];

    csvRows.push(`${orderId},${customerId},${date},${amount},${status}`);
  }

  fs.writeFileSync(filePath, csvRows.join("\n"));
  console.log(`\nSuccess! Generated 10,000 records and saved to:\n${filePath}`);
}

generateCSV();
