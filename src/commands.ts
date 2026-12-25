import {
    ApplicationCommandType, ChannelType, ContextMenuCommandBuilder, InteractionContextType, MessageFlags,
    SlashCommandBuilder, type AutocompleteInteraction, type ChatInputCommandInteraction, type Client,
    type ContextMenuCommandInteraction, type Interaction, type User,
} from "discord.js";
import { COLOR, COLOR_BAD, COLOR_OK, COLOR_WARN, config, guildUrl } from "./config.js";
import { addBan, getBan, removeBan } from "./db.js";
import faqData from "./data/faq.json" with { type: "json" };
import {
    card, clip, container, isStaff, linkButton, parseDuration, sendLog, separator, text,
} from "./util.js";

const GUILD_ONLY = [InteractionContextType.Guild];
const supportUrl = guildUrl(config.channels.support);

// ---------------------------------------------------------------------------------------------------------------------
// Definitions

const definitions = [
    new SlashCommandBuilder().setName("modmail").setDescription("Modmail tools").setContexts(GUILD_ONLY)
        .addSubcommand(s => s.setName("ban").setDescription("Block someone from opening tickets")
            .addUserOption(o => o.setName("user").setDescription("Who to block").setRequired(true))
            .addStringOption(o => o.setName("reason").setDescription("Why").setMaxLength(300)))
        .addSubcommand(s => s.setName("unban").setDescription("Let someone open tickets again")
            .addUserOption(o => o.setName("user").setDescription("Who to unblock").setRequired(true))),

    new SlashCommandBuilder().setName("faq").setDescription("Answer a frequently asked question about PhoeCord").setContexts(GUILD_ONLY)
        .addStringOption(o => o.setName("question").setDescription("Start typing to search").setRequired(true).setAutocomplete(true)),

    new SlashCommandBuilder().setName("support").setDescription("Point someone to the support channel").setContexts(GUILD_ONLY)
        .addUserOption(o => o.setName("user").setDescription("Who to point there")),

    new ContextMenuCommandBuilder().setName("Send to support").setType(ApplicationCommandType.Message).setContexts(GUILD_ONLY),

    new SlashCommandBuilder().setName("ban").setDescription("Ban a user").setContexts(GUILD_ONLY)
        .addUserOption(o => o.setName("user").setDescription("Who to ban").setRequired(true))
        .addStringOption(o => o.setName("reason").setDescription("Why").setMaxLength(300))
        .addIntegerOption(o => o.setName("delete_days").setDescription("Delete their messages from the last N days").setMinValue(0).setMaxValue(7)),

    new SlashCommandBuilder().setName("unban").setDescription("Unban a user").setContexts(GUILD_ONLY)
        .addUserOption(o => o.setName("user").setDescription("Who to unban").setRequired(true))
        .addStringOption(o => o.setName("reason").setDescription("Why").setMaxLength(300)),

    new SlashCommandBuilder().setName("mute").setDescription("Time out a member").setContexts(GUILD_ONLY)
        .addUserOption(o => o.setName("user").setDescription("Who to mute").setRequired(true))
        .addStringOption(o => o.setName("duration").setDescription("10m, 2h, 1d, 1w, or off to remove the timeout").setRequired(true))
        .addStringOption(o => o.setName("reason").setDescription("Why").setMaxLength(300)),

    new SlashCommandBuilder().setName("prune").setDescription("Delete recent messages in this channel").setContexts(GUILD_ONLY)
        .addIntegerOption(o => o.setName("amount").setDescription("How many (1-100)").setMinValue(1).setMaxValue(100).setRequired(true))
        .addUserOption(o => o.setName("user").setDescription("Only this user's messages")),

    new SlashCommandBuilder().setName("slowmode").setDescription("Set the slowmode of a channel").setContexts(GUILD_ONLY)
        .addIntegerOption(o => o.setName("seconds").setDescription("0 turns it off, max 21600").setMinValue(0).setMaxValue(21600).setRequired(true))
        .addChannelOption(o => o.setName("channel").setDescription("Defaults to this channel")
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.PublicThread, ChannelType.PrivateThread)),
];

export async function registerCommands(client: Client) {
    await client.application!.commands.set(definitions.map(d => d.toJSON()), config.guildId);
}

// ---------------------------------------------------------------------------------------------------------------------
// Helpers

const ephemeral = (content: string) => ({ content, flags: MessageFlags.Ephemeral } as const);

async function modLog(client: Client, action: string, target: User, moderator: User, color: number, extra?: string) {
    const c = container(color)
        .addTextDisplayComponents(text(`## ${action}`), text(`**${target.tag}**\n-# <@${target.id}> - ${target.id}`));
    separator(c);
    c.addTextDisplayComponents(text(`-# By ${moderator.tag}${extra ? ` · ${clip(extra, 300)}` : ""}`));
    await sendLog(client, c);
}

// ---------------------------------------------------------------------------------------------------------------------
// FAQ

interface FaqEntry { id: string; q: string; a: string; category: string }
const faq: FaqEntry[] = faqData.flatMap(cat => cat.items.map((it, n) => ({
    id: `${cat.id}/${n}`, q: it.q, a: it.a, category: cat.title,
})));

/** The site writes relative links like (/download); in Discord they need the full address. */
const fixLinks = (md: string) => md.replace(/\]\(\//g, `](${config.site}/`);

function handleFaqAutocomplete(i: AutocompleteInteraction) {
    const q = i.options.getFocused().toLowerCase();
    const hits = (q ? faq.filter(f => f.q.toLowerCase().includes(q) || f.a.toLowerCase().includes(q)) : faq).slice(0, 25);
    return i.respond(hits.map(f => ({ name: clip(`${f.category}: ${f.q}`, 100), value: f.id })));
}

async function handleFaq(i: ChatInputCommandInteraction) {
    const value = i.options.getString("question", true);
    const lower = value.toLowerCase();
    const entry = faq.find(f => f.id === value) ?? faq.find(f => f.q.toLowerCase().includes(lower));
    if (!entry) return i.reply(ephemeral("I couldn't find that question. Start typing and pick one from the list."));
    const c = container(COLOR).addTextDisplayComponents(
        text(`## ${entry.q}`),
        text(clip(fixLinks(entry.a), 3500)),
        text(`-# FAQ · ${entry.category}`),
    );
    return i.reply({ components: [c], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
}

// ---------------------------------------------------------------------------------------------------------------------
// Support

const supportCard = (mention?: string) => card(
    "Please ask in the support channel",
    `${mention ? `${mention} ` : ""}This is a PhoeCord support question, and <#${config.channels.support}> is the best place for it. Describe what you did and what you see, and include your PhoeCord version if you can.`,
    COLOR, [linkButton("Go to support", supportUrl, "🛟")],
);

async function handleSupport(i: ChatInputCommandInteraction) {
    if (!isStaff(i.member)) return i.reply(ephemeral("Only moderators can use this."));
    const user = i.options.getUser("user");
    return i.reply({ ...supportCard(user ? `<@${user.id}>` : undefined), allowedMentions: { users: user ? [user.id] : [] } });
}

async function handleSupportContext(i: ContextMenuCommandInteraction) {
    if (!isStaff(i.member)) return i.reply(ephemeral("Only moderators can use this."));
    if (!i.isMessageContextMenuCommand()) return;
    const msg = i.targetMessage;
    await msg.reply({ ...supportCard(`<@${msg.author.id}>`), allowedMentions: { users: [msg.author.id], repliedUser: false } });
    return i.reply(ephemeral("Sent."));
}

// ---------------------------------------------------------------------------------------------------------------------
// Modmail tools

async function handleModmailCommand(i: ChatInputCommandInteraction) {
    const sub = i.options.getSubcommand();
    if (!isStaff(i.member)) return i.reply(ephemeral("Only moderators can use this."));
    const user = i.options.getUser("user", true);

    if (sub === "ban") {
        const member = await i.guild!.members.fetch(user.id).catch(() => null);
        if (isStaff(member)) return i.reply(ephemeral("You can't ban a moderator from modmail."));
        const reason = i.options.getString("reason");
        addBan(user.id, reason, i.user.id);
        await modLog(i.client, "Modmail ban", user, i.user, COLOR_BAD, reason ?? undefined);
        return i.reply({ ...card("Modmail ban", `<@${user.id}> can no longer open tickets.`, COLOR_BAD), flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
    }
    // unban
    if (!getBan(user.id)) return i.reply(ephemeral("That user is not banned from modmail."));
    removeBan(user.id);
    await modLog(i.client, "Modmail unban", user, i.user, COLOR_OK);
    return i.reply({ ...card("Modmail unban", `<@${user.id}> can open tickets again.`, COLOR_OK), flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
}

// ---------------------------------------------------------------------------------------------------------------------
// Moderation

async function handleBan(i: ChatInputCommandInteraction) {
    if (!isStaff(i.member)) return i.reply(ephemeral("Only moderators can use this."));
    const user = i.options.getUser("user", true);
    const reason = i.options.getString("reason") ?? undefined;
    const days = i.options.getInteger("delete_days") ?? 0;
    const member = await i.guild!.members.fetch(user.id).catch(() => null);
    if (member && (isStaff(member) || !member.bannable)) return i.reply(ephemeral("I can't ban that member."));
    await i.guild!.members.ban(user, { reason: `${i.user.tag}: ${reason ?? "no reason"}`, deleteMessageSeconds: days * 86400 });
    await modLog(i.client, "Banned", user, i.user, COLOR_BAD, reason);
    return i.reply(card("Banned", `**${user.tag}** was banned.${reason ? `\nReason: ${reason}` : ""}`, COLOR_BAD));
}

async function handleUnban(i: ChatInputCommandInteraction) {
    if (!isStaff(i.member)) return i.reply(ephemeral("Only moderators can use this."));
    const user = i.options.getUser("user", true);
    const reason = i.options.getString("reason") ?? undefined;
    const ok = await i.guild!.members.unban(user, `${i.user.tag}: ${reason ?? "no reason"}`).then(() => true, () => false);
    if (!ok) return i.reply(ephemeral("That user is not banned."));
    await modLog(i.client, "Unbanned", user, i.user, COLOR_OK, reason);
    return i.reply(card("Unbanned", `**${user.tag}** was unbanned.`, COLOR_OK));
}

async function handleMute(i: ChatInputCommandInteraction) {
    if (!isStaff(i.member)) return i.reply(ephemeral("Only moderators can use this."));
    const user = i.options.getUser("user", true);
    const reason = i.options.getString("reason") ?? undefined;
    const member = await i.guild!.members.fetch(user.id).catch(() => null);
    if (!member) return i.reply(ephemeral("That user is not in the server."));
    if (isStaff(member) || !member.moderatable) return i.reply(ephemeral("I can't mute that member."));

    const input = i.options.getString("duration", true);
    if (input.toLowerCase() === "off") {
        await member.timeout(null, `${i.user.tag}: unmute`);
        await modLog(i.client, "Unmuted", user, i.user, COLOR_OK);
        return i.reply(card("Unmuted", `**${user.tag}** can talk again.`, COLOR_OK));
    }
    const ms = parseDuration(input);
    if (!ms || ms > 28 * 864e5) return i.reply(ephemeral("Use a duration like 10m, 2h, 1d or 1w (28 days at most), or `off`."));
    await member.timeout(ms, `${i.user.tag}: ${reason ?? "no reason"}`);
    const until = Math.floor((Date.now() + ms) / 1000);
    await modLog(i.client, "Muted", user, i.user, COLOR_WARN, `${input}${reason ? ` · ${reason}` : ""}`);
    return i.reply(card("Muted", `**${user.tag}** is muted until <t:${until}:f> (<t:${until}:R>).${reason ? `\nReason: ${reason}` : ""}`, COLOR_WARN));
}

async function handlePrune(i: ChatInputCommandInteraction) {
    if (!isStaff(i.member)) return i.reply(ephemeral("Only moderators can use this."));
    const ch = i.channel;
    if (!ch || !("bulkDelete" in ch)) return i.reply(ephemeral("I can't delete messages here."));
    const amount = i.options.getInteger("amount", true);
    const user = i.options.getUser("user");
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    let toDelete;
    if (user) {
        const recent = await ch.messages.fetch({ limit: 100 });
        toDelete = [...recent.filter(m => m.author.id === user.id).values()].slice(0, amount);
    } else {
        toDelete = amount;
    }
    const deleted = await ch.bulkDelete(toDelete, true);
    await sendLog(i.client, container(COLOR_WARN).addTextDisplayComponents(
        text("## Pruned messages"),
        text(`${deleted.size} in <#${ch.id}>${user ? ` from <@${user.id}>` : ""}\n-# By ${i.user.tag}`),
    ));
    return i.editReply({ content: `Deleted ${deleted.size} message${deleted.size === 1 ? "" : "s"}. Messages older than 14 days can't be bulk deleted.` });
}

async function handleSlowmode(i: ChatInputCommandInteraction) {
    if (!isStaff(i.member)) return i.reply(ephemeral("Only moderators can use this."));
    const seconds = i.options.getInteger("seconds", true);
    const ch = i.options.getChannel("channel") ?? i.channel;
    if (!ch || !("setRateLimitPerUser" in ch)) return i.reply(ephemeral("That channel has no slowmode."));
    await ch.setRateLimitPerUser(seconds, `${i.user.tag}`);
    await sendLog(i.client, container(COLOR_WARN).addTextDisplayComponents(
        text("## Slowmode"),
        text(`<#${ch.id}>: ${seconds ? `${seconds}s` : "off"}\n-# By ${i.user.tag}`),
    ));
    return i.reply(card("Slowmode", seconds ? `<#${ch.id}> is now ${seconds}s.` : `Slowmode is off in <#${ch.id}>.`, COLOR));
}

// ---------------------------------------------------------------------------------------------------------------------
// Router

export async function handleCommand(i: Interaction): Promise<boolean> {
    if (i.isAutocomplete() && i.commandName === "faq") { await handleFaqAutocomplete(i); return true; }
    if (i.isMessageContextMenuCommand() && i.commandName === "Send to support") { await handleSupportContext(i); return true; }
    if (!i.isChatInputCommand()) return false;

    const handlers: Record<string, (i: ChatInputCommandInteraction) => Promise<unknown>> = {
        modmail: handleModmailCommand, faq: handleFaq, support: handleSupport, ban: handleBan, unban: handleUnban,
        mute: handleMute, prune: handlePrune, slowmode: handleSlowmode,
    };
    const h = handlers[i.commandName];
    if (!h) return false;
    await h(i);
    return true;
}
