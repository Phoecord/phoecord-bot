import {
    ActionRowBuilder, ButtonBuilder, ButtonInteraction, ButtonStyle, ChannelType, FileUploadBuilder, LabelBuilder,
    MessageFlags, ModalBuilder, ModalSubmitInteraction, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle,
    ThreadAutoArchiveDuration, type Client, type Interaction, type User,
} from "discord.js";
import { COLOR, COLOR_BAD, COLOR_OK, COLOR_WARN, config, guildUrl } from "./config.js";
import {
    claimTicket, closeTicket, getBan, getOpenTicketsOf, getTicket, insertTicket, type Ticket,
} from "./db.js";
import { card, clip, container, isStaff, linkButton, row, sendLog, separator, text, v2 } from "./util.js";

const enum Id {
    Open = "modmail:open",
    Submit = "modmail:submit",
    Claim = "ticket:claim",
    Close = "ticket:close",
    CloseReason = "ticket:close_reason",
    CloseModal = "ticket:close_modal",
}

/** The button that marks the panel's message ([panels.ts]). */
export const MODMAIL_BUTTON: string = Id.Open;

const REASONS = {
    donor: { label: "I donated and want to redeem my rewards", emoji: "❤️" },
    help: { label: "I need help with PhoeCord", emoji: "🛟" },
    broken: { label: "My PhoeCord is broken!", emoji: "🛟" },
    mod: { label: "I need to talk to a moderator", emoji: "👥" },
    plugin: { label: "I want to submit my plugin", emoji: "🧩" },
} as const;
type ReasonKey = keyof typeof REASONS;

const supportUrl = guildUrl(config.channels.support);
const donorProfileUrl = `https://discord.com/users/${config.donorContactId}`;
const lastOpened = new Map<string, number>();

// ---------------------------------------------------------------------------------------------------------------------
// The panel posted in the modmail channel

export function panelMessage() {
    const c = container(COLOR)
        .addTextDisplayComponents(
            text("# Modmail"),
            text("Do you need to talk to a moderator? Get in touch by opening a ticket!"),
        );
    separator(c, true);
    c.addTextDisplayComponents(
        text("## Get Support"),
        text("Do you need help with PhoeCord or have a question about it? Ask in our support channel!"),
    );
    c.addActionRowComponents(row(linkButton("Get help with PhoeCord", supportUrl, "🛟")));
    separator(c, true);
    c.addTextDisplayComponents(
        text("## Open a Ticket"),
        text([
            `- To claim or manage Donor Perks, send a private message to <@${config.donorContactId}>.`,
            "- Only for matters that require a moderator. For PhoeCord support or general questions, see above.",
            "- We only moderate things that happen **in this server**. Don't report anything that happens in DMs or other servers/platforms.",
        ].join("\n")),
    );
    c.addActionRowComponents(row(
        new ButtonBuilder().setCustomId(Id.Open).setStyle(ButtonStyle.Primary).setLabel("Talk to a Mod").setEmoji("🗣️"),
        linkButton("Claim Donor Perks", donorProfileUrl, "❤️"),
    ));
    return v2(c);
}

// ---------------------------------------------------------------------------------------------------------------------
// The "Open a Ticket" form

function openModal() {
    const rules = [
        "Before submitting your ticket, please make sure it follows the rules:",
        "- Tickets are **only for issues regarding this server** that require moderator attention",
        `- Tickets are **not for PhoeCord support or questions**! Use <#${config.channels.support}>`,
        "- We only moderate things that happen in this server. **Don't report users for things that happened elsewhere**. This includes DMs! Block users to stop them from messaging you.",
        `- Plugin submissions go to <#${config.channels.pluginSubmissions}>.`,
    ].join("\n");

    const select = new StringSelectMenuBuilder()
        .setCustomId("reason")
        .setPlaceholder("Choose a Reason")
        .setRequired(true)
        .addOptions(Object.entries(REASONS).map(([value, r]) => ({ value, label: r.label, emoji: r.emoji })));

    return new ModalBuilder()
        .setCustomId(Id.Submit)
        .setTitle("Open a Ticket")
        .addTextDisplayComponents(t => t.setContent(rules))
        .addLabelComponents(
            new LabelBuilder().setLabel("Why are you opening this ticket?").setStringSelectMenuComponent(select),
            new LabelBuilder()
                .setLabel("Type your message")
                .setDescription("Include any relevant information.")
                .setTextInputComponent(new TextInputBuilder()
                    .setCustomId("message")
                    .setStyle(TextInputStyle.Paragraph)
                    .setPlaceholder("Write your message here...")
                    .setMinLength(20)
                    .setMaxLength(1000)
                    .setRequired(true)),
            new LabelBuilder()
                .setLabel("Add supporting media")
                .setDescription("Include any relevant attachments.")
                .setFileUploadComponent(new FileUploadBuilder().setCustomId("attachments").setMinValues(0).setMaxValues(10).setRequired(false)),
        );
}

const bannedReply = (reason: string | null) => card(
    "You are banned from using modmail",
    reason ? `Reason: ${reason}` : "A moderator has blocked you from opening tickets.",
    COLOR_BAD, [], true,
);

// ---------------------------------------------------------------------------------------------------------------------
// The ticket card inside the thread

interface CardState { closedBy?: string; closeReason?: string | null }
interface SavedFile { name: string; url: string }

function ticketCard(t: Ticket, user: User, state: CardState = {}) {
    const reason = REASONS[t.reason as ReasonKey]?.label ?? t.reason;
    const files = JSON.parse(t.attachments) as SavedFile[];
    const closed = !!state.closedBy;

    const c = container(closed ? COLOR_BAD : t.claimed_by ? COLOR_OK : COLOR);
    c.addSectionComponents(s => s
        .addTextDisplayComponents(text(`## Ticket: ${reason}`), text(`**${user.tag}**`), text(`-# <@${user.id}> - ${user.id}`))
        .setThumbnailAccessory(th => th.setURL(user.displayAvatarURL({ size: 128 }))));
    separator(c);
    c.addTextDisplayComponents(text(`### Message\n${t.message}`));
    if (files.length) {
        c.addTextDisplayComponents(text(`### Attachments\n${files.map(f => `- [${clip(f.name, 60)}](${f.url})`).join("\n")}`));
    }
    separator(c);

    if (closed) {
        c.addTextDisplayComponents(text(`-# Closed by <@${state.closedBy}>${state.closeReason ? `: ${clip(state.closeReason, 300)}` : ""}`));
    } else {
        c.addTextDisplayComponents(text(t.claimed_by ? `-# Claimed by <@${t.claimed_by}>` : "-# Not claimed yet"));
        c.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder().setCustomId(Id.Claim).setStyle(ButtonStyle.Success).setLabel("Claim").setEmoji("🙋").setDisabled(!!t.claimed_by),
            new ButtonBuilder().setCustomId(Id.Close).setStyle(ButtonStyle.Danger).setLabel("Close").setEmoji("🔒"),
            new ButtonBuilder().setCustomId(Id.CloseReason).setStyle(ButtonStyle.Secondary).setLabel("Close with reason"),
        ));
    }
    return {
        components: [c],
        flags: MessageFlags.IsComponentsV2,
        allowedMentions: { parse: [] as never[] },
    } as const;
}

async function log(client: Client, title: string, user: User, color: number, threadId: string, footer?: string) {
    const c = container(color);
    c.addSectionComponents(s => s
        .addTextDisplayComponents(text(`## ${title}`), text(`**${user.tag}**`), text(`-# <@${user.id}> - ${user.id}`))
        .setThumbnailAccessory(th => th.setURL(user.displayAvatarURL({ size: 128 }))));
    separator(c);
    if (footer) c.addTextDisplayComponents(text(`-# ${footer}`));
    c.addActionRowComponents(row(linkButton("View", guildUrl(threadId))));
    await sendLog(client, c);
}

// ---------------------------------------------------------------------------------------------------------------------
// Handlers

const threadName = (user: User) => `ticket-${user.username.toLowerCase().replace(/[^a-z0-9_.-]/g, "").slice(0, 50) || user.id}`;

async function handleSubmit(i: ModalSubmitInteraction) {
    const key = i.fields.getStringSelectValues("reason")[0] as ReasonKey | undefined;
    const message = i.fields.getTextInputValue("message").trim();
    if (!key || !(key in REASONS)) return void i.reply({ content: "Pick a reason first.", flags: MessageFlags.Ephemeral });

    // Reasons that never need a moderator: send the person where they will be helped fastest.
    if (key === "donor") {
        return void i.reply(card("Donor perks", `To claim or manage Donor Perks, send a private message to <@${config.donorContactId}>.`, COLOR, [
            linkButton("Open the profile", donorProfileUrl, "❤️"),
        ], true));
    }
    if (key === "help" || key === "broken") {
        return void i.reply(card("This is a support question", `Tickets are only for matters that need a moderator. Ask in <#${config.channels.support}> and the community will help you there.`, COLOR_WARN, [
            linkButton("Go to support", supportUrl, "🛟"),
        ], true));
    }
    if (key === "plugin") {
        return void i.reply(card("Submit your plugin", `Plugins are submitted in <#${config.channels.pluginSubmissions}>. Post your plugin there.`, COLOR, [
            linkButton("Go to plugin submissions", guildUrl(config.channels.pluginSubmissions), "🧩"),
        ], true));
    }

    // key === "mod": a real ticket.
    const ban = getBan(i.user.id);
    if (ban) return void i.reply(bannedReply(ban.reason));

    const wait = (lastOpened.get(i.user.id) ?? 0) + config.ticketCooldownMs - Date.now();
    if (wait > 0) {
        return void i.reply({ content: `Please wait ${Math.ceil(wait / 1000)}s before opening another ticket.`, flags: MessageFlags.Ephemeral });
    }

    await i.deferReply({ flags: MessageFlags.Ephemeral });

    for (const open of getOpenTicketsOf(i.user.id)) {
        const thread = await i.client.channels.fetch(open.thread_id).catch(() => null);
        if (thread?.isThread() && !thread.archived && !thread.locked) {
            return void i.editReply({ content: `You already have an open ticket: <#${open.thread_id}>` });
        }
        closeTicket(open.thread_id); // it was archived or deleted without the Close button
    }

    const parent = await i.client.channels.fetch(config.channels.modmail).catch(() => null);
    if (!parent || parent.type !== ChannelType.GuildText) {
        return void i.editReply({ content: "The modmail channel is not set up right. Please tell an administrator." });
    }

    const uploaded = i.fields.getUploadedFiles("attachments", false);
    const files: SavedFile[] = uploaded ? [...uploaded.values()].map(a => ({ name: a.name, url: a.url })) : [];

    const thread = await parent.threads.create({
        name: threadName(i.user),
        type: ChannelType.PrivateThread,
        invitable: false,
        autoArchiveDuration: ThreadAutoArchiveDuration.OneWeek,
        reason: `Modmail ticket from ${i.user.tag}`,
    });
    await thread.members.add(i.user.id);
    lastOpened.set(i.user.id, Date.now());

    insertTicket({ thread_id: thread.id, user_id: i.user.id, reason: key, message, attachments: JSON.stringify(files) });
    const ticket = getTicket(thread.id)!;

    await thread.send({
        content: `<@&${config.roles.moderator}> <@${i.user.id}>`,
        allowedMentions: { roles: [config.roles.moderator], users: [i.user.id] },
    });
    await thread.send(ticketCard(ticket, i.user));
    await log(i.client, "Ticket opened", i.user, COLOR, thread.id, REASONS[key].label);

    await i.editReply({ content: `Your ticket is open: <#${thread.id}>` });
}

async function handleClaim(i: ButtonInteraction) {
    const t = getTicket(i.channelId);
    if (!t) return;
    if (!isStaff(i.member)) return void i.reply({ content: "Only moderators can claim tickets.", flags: MessageFlags.Ephemeral });
    if (t.claimed_by) return void i.reply({ content: `Already claimed by <@${t.claimed_by}>.`, flags: MessageFlags.Ephemeral });

    claimTicket(t.thread_id, i.user.id);
    const user = await i.client.users.fetch(t.user_id);
    await i.update(ticketCard(getTicket(t.thread_id)!, user));
    await log(i.client, "Ticket claimed", user, COLOR_OK, t.thread_id, `Claimed by ${i.user.tag}`);
}

async function finishClose(i: ButtonInteraction | ModalSubmitInteraction, reason: string | null) {
    const t = getTicket(i.channelId!);
    if (!t || t.closed) return;
    if (!isStaff(i.member) && i.user.id !== t.user_id) {
        return void i.reply({ content: "Only moderators and the ticket author can close this ticket.", flags: MessageFlags.Ephemeral });
    }

    closeTicket(t.thread_id);
    const user = await i.client.users.fetch(t.user_id);
    const body = ticketCard(t, user, { closedBy: i.user.id, closeReason: reason });
    if (i.isMessageComponent() || (i.isModalSubmit() && i.isFromMessage())) await i.update(body);
    else await i.reply(body);

    await log(i.client, "Ticket closed", user, COLOR_BAD, t.thread_id, `Closed by ${i.user.tag}${reason ? `: ${clip(reason, 300)}` : ""}`);

    const thread = i.channel;
    if (thread?.isThread()) {
        await thread.setLocked(true, "Ticket closed").catch(() => null);
        await thread.setArchived(true, "Ticket closed").catch(() => null);
    }
}

export async function handleModmail(i: Interaction): Promise<boolean> {
    if (i.isButton()) {
        switch (i.customId) {
            case Id.Open: {
                const ban = getBan(i.user.id);
                if (ban) await i.reply(bannedReply(ban.reason));
                else await i.showModal(openModal());
                return true;
            }
            case Id.Claim: await handleClaim(i); return true;
            case Id.Close: await finishClose(i, null); return true;
            case Id.CloseReason: {
                await i.showModal(new ModalBuilder().setCustomId(Id.CloseModal).setTitle("Close ticket").addLabelComponents(
                    new LabelBuilder().setLabel("Reason").setTextInputComponent(new TextInputBuilder()
                        .setCustomId("reason").setStyle(TextInputStyle.Paragraph).setMaxLength(500).setRequired(true)),
                ));
                return true;
            }
        }
    }
    if (i.isModalSubmit()) {
        if (i.customId === Id.Submit) { await handleSubmit(i); return true; }
        if (i.customId === Id.CloseModal) { await finishClose(i, i.fields.getTextInputValue("reason").trim()); return true; }
    }
    return false;
}
