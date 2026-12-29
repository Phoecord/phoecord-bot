import {
    ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, GuildMember, LabelBuilder, MessageFlags, ModalBuilder,
    PermissionFlagsBits, SeparatorSpacingSize, TextDisplayBuilder, TextInputBuilder, TextInputStyle, type APIInteractionGuildMember, type Client,
} from "discord.js";
import { COLOR, config } from "./config.js";

export const text = (md: string) => new TextDisplayBuilder().setContent(md);
export const container = (color: number = COLOR) => new ContainerBuilder().setAccentColor(color);
export const separator = (c: ContainerBuilder, large = false) =>
    c.addSeparatorComponents(s => s.setDivider(true).setSpacing(large ? SeparatorSpacingSize.Large : SeparatorSpacingSize.Small));
export const linkButton = (label: string, url: string, emoji?: string) => {
    const b = new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(label).setURL(url);
    if (emoji) b.setEmoji(emoji);
    return b;
};
export const row = (...buttons: ButtonBuilder[]) => new ActionRowBuilder<ButtonBuilder>().addComponents(buttons);

/** A Components V2 message body. No pings unless a caller adds them. */
export function v2(c: ContainerBuilder, ephemeral = false) {
    return {
        components: [c],
        flags: ephemeral ? MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral : MessageFlags.IsComponentsV2,
        allowedMentions: { parse: [] as never[] },
    } as const;
}

/** Asks somebody of the team why: field `why`. */
export const reasonForm = (id: string, title: string) => new ModalBuilder().setCustomId(id).setTitle(title).addLabelComponents(
    new LabelBuilder().setLabel("Why").setDescription("The person reads this.")
        .setTextInputComponent(new TextInputBuilder().setCustomId("why").setStyle(TextInputStyle.Paragraph).setMinLength(3).setMaxLength(500).setRequired(true)),
);

/** A small one-card reply: title, body, optional buttons. */
export function card(title: string, body: string, color: number = COLOR, buttons: ButtonBuilder[] = [], ephemeral = false) {
    const c = container(color).addTextDisplayComponents(text(`## ${title}`), text(body));
    if (buttons.length) c.addActionRowComponents(row(...buttons));
    return v2(c, ephemeral);
}

type AnyMember = GuildMember | APIInteractionGuildMember | null;
const ADMIN = PermissionFlagsBits.Administrator;

export function isAdmin(member: AnyMember): boolean {
    if (!member) return false;
    return member instanceof GuildMember ? member.permissions.has(ADMIN) : (BigInt(member.permissions) & ADMIN) !== 0n;
}

/** Moderator role or Administrator permission. */
export function isStaff(member: AnyMember): boolean {
    if (!member) return false;
    if (isAdmin(member)) return true;
    return member instanceof GuildMember
        ? member.roles.cache.has(config.roles.moderator)
        : member.roles.includes(config.roles.moderator);
}

export async function sendLog(client: Client, c: ContainerBuilder) {
    const ch = await client.channels.fetch(config.channels.log).catch(() => null);
    if (ch?.isSendable()) await ch.send(v2(c)).catch(err => console.error("log failed:", err));
}

/** 10m, 2h, 1d, 1w -> milliseconds. */
export function parseDuration(input: string): number | null {
    const m = /^(\d+)\s*(s|m|h|d|w)$/i.exec(input.trim());
    if (!m) return null;
    const unit = ({ s: 1e3, m: 6e4, h: 36e5, d: 864e5, w: 6048e5 } as const)[m[2]!.toLowerCase() as "s"];
    return Number(m[1]) * unit;
}

export const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
