require("dotenv").config();

const { createApp } = require("./src/app");

const required = ["SUPABASE_URL", "SUPABASE_ANON_KEY"];
const missing = required.filter((name) => !process.env[name]);
if (missing.length) {
  console.error(`Missing required environment variables: ${missing.join(", ")}`);
  process.exit(1);
}

const port = Number(process.env.PORT || 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error("PORT must be a valid TCP port.");
  process.exit(1);
}

const app = createApp();
app.listen(port, "0.0.0.0", () => {
  console.log(`Upright Smart Solution listening on port ${port}.`);
});
