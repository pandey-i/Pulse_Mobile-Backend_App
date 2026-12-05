import { createApp } from "./app";

const PORT = Number(process.env.PORT ?? 3000);
const app = createApp();

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Pulse backend listening on http://localhost:${PORT}`);
  console.log(`Seeded caller: +910000000001 (balance: ₹0) | Listener: Asha`);
});
