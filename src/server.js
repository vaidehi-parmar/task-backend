const http = require("node:http");
const app = require("./app");
const { connectDB } = require("./config/db");



const PORT = Number(process.env.PORT) || 5000;

async function startServer() {
  await connectDB();
  const server = http.createServer(app);

  server.listen(PORT, () => {
    console.log(`API running on http://localhost:${PORT}`);
  });
}

startServer().catch((error) => {
  console.error(error);
  process.exit(1);
});
