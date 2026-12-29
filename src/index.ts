import { ActivityType, Client, GatewayIntentBits, MessageFlags } from "discord.js";
import { handleBadges, startBadges } from "./badges.js";
import { handleBanners, startBanners } from "./banners.js";
import { handleCatalog, startCatalog } from "./catalog.js";
import { handleCommand, registerCommands } from "./commands.js";
import { config } from "./config.js";
import { handleModmail } from "./modmail.js";
import { updatePanels } from "./panels.js";
import { startReleaseWatcher } from "./releases.js";

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.once("clientReady", async c => {
    console.log(`logged in as ${c.user.tag}`);
    c.user.setPresence({ status: "idle", activities: [{ name: "modmail", type: ActivityType.Watching }] });
    await registerCommands(c).then(() => console.log("commands registered"), err => console.error("command registration failed:", err));
    await updatePanels(c);
    startReleaseWatcher(c);
    startBadges(c);
    startBanners(c);
    startCatalog(c);
});

client.on("interactionCreate", async i => {
    try {
        if (await handleModmail(i)) return;
        if (await handleBadges(i)) return;
        if (await handleBanners(i)) return;
        if (await handleCatalog(i)) return;
        await handleCommand(i);
    } catch (err) {
        console.error("interaction failed:", err);
        if (i.isRepliable()) {
            const msg = { content: "Something went wrong. Please try again.", flags: MessageFlags.Ephemeral } as const;
            if (i.replied || i.deferred) await i.followUp(msg).catch(() => null);
            else await i.reply(msg).catch(() => null);
        }
    }
});

process.on("unhandledRejection", err => console.error("unhandled rejection:", err));

if (!config.token) throw new Error("DISCORD_TOKEN is not set: copy .env.example to .env and put the token there");
await client.login(config.token);
