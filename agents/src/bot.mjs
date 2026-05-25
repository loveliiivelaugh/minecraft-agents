import mineflayer from "mineflayer";

const host = process.env.MC_HOST ?? "127.0.0.1";
const port = Number(process.env.MC_PORT ?? "25565");
const username = process.env.MC_USERNAME ?? "codex-bot";
const version = process.env.MC_VERSION;
const startupMessage = process.env.MC_STARTUP_MESSAGE ?? "codex-bot online";

const bot = mineflayer.createBot({
  host,
  port,
  username,
  version
});

bot.once("spawn", () => {
  console.log(`Connected to ${host}:${port} as ${username}`);
  bot.chat(startupMessage);
});

bot.on("chat", (player, message) => {
  if (player === bot.username) {
    return;
  }

  if (message === "follow me") {
    bot.chat("I heard you. Pathfinding is not installed yet.");
  }

  if (message === "status") {
    bot.chat(`online at ${host}:${port}`);
  }
});

bot.on("kicked", (reason) => {
  console.error("Kicked:", reason);
});

bot.on("error", (error) => {
  console.error("Bot error:", error.message);
});

bot.on("end", () => {
  console.log("Disconnected");
});
