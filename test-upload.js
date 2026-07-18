const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

async function main() {
  const filePath = path.join(__dirname, "temp-orders.csv");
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

  // Add 6 malformed/invalid records for testing error handling
  csvRows.push(",cust-10,2026-07-17T12:00:00Z,99.99,pending"); // Missing order_id
  csvRows.push("uuid-invalid-1,,2026-07-17T12:00:00Z,50.00,pending"); // Missing customer_id
  csvRows.push("uuid-invalid-2,cust-12,not-a-date,150.00,pending"); // Invalid date
  csvRows.push("uuid-invalid-3,cust-13,2026-07-17T12:00:00Z,-20.00,pending"); // Negative amount
  csvRows.push("uuid-invalid-4,cust-14,2026-07-17T12:00:00Z,abc,pending"); // Non-numeric amount
  csvRows.push("uuid-invalid-5,cust-15,2026-07-17T12:00:00Z,100.00,"); // Missing status

  fs.writeFileSync(filePath, csvRows.join("\n"));
  console.log(`Generated ${csvRows.length - 1} records and saved to ${filePath}`);

  console.log("Sending POST request to http://localhost:5000/api/upload-orders...");

  try {
    const fileBuffer = fs.readFileSync(filePath);
    const fileBlob = new Blob([fileBuffer], { type: "text/csv" });

    const form = new FormData();
    form.append("file", fileBlob, "temp-orders.csv");

    const startTime = Date.now();
    const response = await fetch("http://localhost:5000/api/upload-orders", {
      method: "POST",
      body: form
    });

    const endTime = Date.now();
    const duration = ((endTime - startTime) / 1000).toFixed(2);

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Server responded with ${response.status}: ${errorText}`);
    }

    const result = await response.json();
    console.log(`\nResponse received in ${duration} seconds:`);
    console.log(JSON.stringify(result, null, 2));

    // Cleanup local test file
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      console.log(`\nTemporary local file deleted: ${filePath}`);
    }

  } catch (error) {
    console.error("Test upload failed:", error.message);
  }
}

main();
