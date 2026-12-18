import { Telegraf } from "telegraf";
import telegramConfig from "../credentials/telegram.json";

const isDev = process.env.DEV_MODE === "true";

const BOT_TOKEN = isDev
  ? telegramConfig.DEV_BOT_TOKEN
  : telegramConfig.BOT_TOKEN;

console.log("isDev:", isDev);
console.log("isEmulator:", process.env.FUNCTIONS_EMULATOR === "true");

if (!BOT_TOKEN) {
  console.error("BOT_TOKEN não definido.");
  process.exit(1);
}

export const bot = new Telegraf(BOT_TOKEN);
