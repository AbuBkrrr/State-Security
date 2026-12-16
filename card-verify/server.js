const path = require("path");
const { createApp } = require("./lib/app");

const PORT = Number(process.env.PORT) || 3100;
const app = createApp({
  dataDir: process.env.DATA_DIR || path.join(__dirname, "data"),
  baseUrl: process.env.BASE_URL || "https://tinubuagainmovement.com.ng",
});
app.listen(PORT, () => console.log("Card verification running on http://localhost:" + PORT));
