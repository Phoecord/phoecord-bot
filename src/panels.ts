// The panels: one message each, in a channel of its own. At every start the bot finds its message there and
// puts a new one in its place when the panel has changed or is gone, so there is no command for it. The message
// is never edited: Discord would mark it "(edited)".
import { createHash } from "node:crypto";
import { DiscordAPIError, RESTJSONErrorCodes, type Client, type Message } from "discord.js";
import { badgesPanel, BADGES_BUTTON } from "./badges.js";
import { BANNERS_BUTTON, bannersPanel } from "./banners.js";
import { CATALOG_BUTTON, catalogPanel } from "./catalog.js";
import { config } from "./config.js";
import { getState, setState } from "./db.js";
import { MODMAIL_BUTTON, panelMessage } from "./modmail.js";

interface Panel {
    name: string;
    channelId: string;
    /** The custom id of a button only this panel has: how its message is known. */
    button: string;
    body: () => ReturnType<typeof panelMessage>;
}

const PANELS: Panel[] = [
    { name: "modmail", channelId: config.channels.modmail, button: MODMAIL_BUTTON, body: panelMessage },
    { name: "badges", channelId: config.channels.badges, button: BADGES_BUTTON, body: badgesPanel },
    { name: "banners", channelId: config.channels.banners, button: BANNERS_BUTTON, body: bannersPanel },
    { name: "plugins", channelId: config.channels.plugins, button: CATALOG_BUTTON, body: catalogPanel },
];

async function update(client: Client, panel: Panel) {
    const channel = await client.channels.fetch(panel.channelId);
    if (!channel?.isSendable()) throw new Error("I can't write in the channel");

    const body = panel.body();
    const hash = createHash("sha256").update(JSON.stringify(body.components)).digest("hex");
    const key = `panel:${panel.name}`;
    const [savedId, savedHash] = (getState(key) ?? "").split(":");

    // Any failure but "it is not there" ends here: posting then would leave two panels.
    let message: Message | undefined;
    if (savedId) {
        message = await channel.messages.fetch(savedId).catch(err => {
            if (err instanceof DiscordAPIError && err.code === RESTJSONErrorCodes.UnknownMessage) return undefined;
            throw err;
        });
    }
    message ??= [...(await channel.messages.fetch({ limit: 100 })).values()].find(m =>
        m.author.id === client.user!.id && JSON.stringify(m.components).includes(`"${panel.button}"`));

    if (message && message.id === savedId && savedHash === hash) return;
    const posted = await channel.send(body);
    setState(key, `${posted.id}:${hash}`);
    await message?.delete();
    console.log(`${panel.name} panel: ${posted.url}`);
}

export async function updatePanels(client: Client) {
    for (const panel of PANELS) {
        await update(client, panel).catch(err => console.error(`${panel.name} panel not updated:`, err));
    }
}
