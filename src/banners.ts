// Banners of PhoeCord users. "Set my banner" in #banners takes a picture, "Take it from USRBG" the one a person already
// has there (Vencord's banner plugin). Somebody of the team says yes or no in #banner-reviews. A banner with a yes gets a
// post in the forum #banner-gallery with a number, by which others can take it for themselves, and goes into the public repository config.banners.repo, which PhoeCord reads:
//   banners.json       {"version": 1, "users": {"<key>": "<8 hex digits>.gif"}}
//   <key>-<8 hex digits>.gif
// The key is a hash of the user id, made the same way in PhoeCord (crates/phoecord-plugins/src/usrbg.rs).
// As with the badges, every update replaces the branch's only commit: a banner taken off does not stay in the history.
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import {
    AttachmentBuilder, ButtonBuilder, ButtonStyle, ChannelType, DiscordAPIError, FileUploadBuilder, LabelBuilder,
    MediaGalleryBuilder, ModalBuilder, RESTJSONErrorCodes, TextInputBuilder, TextInputStyle, UserSelectMenuBuilder,
    escapeMarkdown, type ButtonInteraction, type Client, type Interaction, type ModalSubmitInteraction,
} from "discord.js";
import { COLOR, COLOR_BAD, COLOR_OK, COLOR_WARN, config, guildUrl } from "./config.js";
import {
    bannerNumber, forgetBlobs, getBan, getBanner, getBannerByNumber, getBannerRequest, getBanners, getBannersOf, getState, removeBanner, removeBannerRequest, setBanner,
    setBannerBlob, setBannerRequest, setBannerThread, setState, type Banner, type BannerRequest,
} from "./db.js";
import { Problem } from "./package.js";
import { MAX_BYTES, readPicture, type Ext } from "./picture.js";
import { card, clip, container, isStaff, linkButton, reasonForm, row, separator, text, v2 } from "./util.js";

const enum Id {
    Set = "banners:set",
    Usrbg = "banners:usrbg",
    Remove = "banners:remove",
    Report = "banners:report",
    Form = "banners:form",
    ReportForm = "banners:reportform",
    /** With the request's user and picture after it. */
    Yes = "banners:yes:",
    No = "banners:no:",
    Reason = "banners:reason:",
    /** With the user and the picture after it. */
    Down = "banners:down:",
    /** With the banner's number after it. */
    Use = "banners:use:",
    /** The same, once the person knows that their own banner and its post go. */
    UseYes = "banners:useyes:",
    DownReason = "banners:downreason:",
}

/** The button that marks the panel's message ([panels.ts]). */
export const BANNERS_BUTTON: string = Id.Set;

const DIR = "data/banners";
mkdirSync(DIR, { recursive: true });
const fileOf = (b: { user_id: string; hash: string; ext: string }, waiting = false) => `${DIR}/${waiting ? "new-" : ""}${b.user_id}-${b.hash}.${b.ext}`;

// ---------------------------------------------------------------------------------------------------------------------
// The panel

export function bannersPanel() {
    const c = container(COLOR).addTextDisplayComponents(
        text("# Profile banners"),
        text("A banner on your Discord profile without Nitro. Everybody with PhoeCord 1.6.19 or newer sees it. People without PhoeCord don't, and your profile itself does not change."),
        text("-# Баннер в профиле без Nitro для всех, у кого PhoeCord. Нажми **Set my banner** и выбери картинку, бот напишет ответ."),
    );
    separator(c, true);
    c.addTextDisplayComponents(
        text("## How it works"),
        text([
            `1. Press **Set my banner** and pick a PNG, JPG or GIF: up to ${MAX_BYTES / 1_000_000} MB, best 680 x 240.`,
            "2. Somebody of the team looks at it. The bot writes you the answer.",
            `3. After a yes it gets a post in <#${config.channels.bannerGallery}>, and PhoeCord shows it within an hour or two.`,
            "4. A new one replaces the old one. **Remove it** takes it off.",
        ].join("\n")),
        text("## One from the gallery"),
        text([
            `Every banner in <#${config.channels.bannerGallery}> has a number. Press **Use this banner** under it, or **Set my banner** here and write the number. It needs no second look.`,
            "-# У каждого баннера в галерее есть номер. Нажми под ним **Use this banner** или впиши номер в **Set my banner**.",
        ].join("\n")),
    );
    separator(c);
    c.addTextDisplayComponents(
        text("## Coming from Vencord?"),
        text("If you have a banner in USRBG already, press **Take it from USRBG**: the bot fetches it for you."),
    );
    separator(c);
    c.addTextDisplayComponents(
        text("## What we say no to"),
        text(`Nudity and gore, hate, other people's private photos or data, and ads. Something like this in <#${config.channels.bannerGallery}>? Press **Report a banner**.`),
        text("## What becomes public"),
        text("The picture, with your name in the gallery. In PhoeCord's list it stands under a code made from your user ID."),
        text("Anybody can take a banner from the gallery for their own profile, and keeps it when you take yours off. Don't send one you want to have alone."),
    );
    c.addActionRowComponents(row(
        new ButtonBuilder().setCustomId(Id.Set).setStyle(ButtonStyle.Primary).setLabel("Set my banner").setEmoji("🖼️"),
        new ButtonBuilder().setCustomId(Id.Usrbg).setStyle(ButtonStyle.Secondary).setLabel("Take it from USRBG"),
        new ButtonBuilder().setCustomId(Id.Remove).setStyle(ButtonStyle.Secondary).setLabel("Remove it"),
        new ButtonBuilder().setCustomId(Id.Report).setStyle(ButtonStyle.Secondary).setLabel("Report a banner"),
    ));
    return v2(c);
}

const pictureForm = () => new ModalBuilder().setCustomId(Id.Form).setTitle("Set my banner").addLabelComponents(
    new LabelBuilder().setLabel("Your banner").setDescription(`PNG, JPG or GIF, up to ${MAX_BYTES / 1_000_000} MB. Best 680 x 240.`)
        .setFileUploadComponent(new FileUploadBuilder().setCustomId("file").setMinValues(0).setMaxValues(1).setRequired(false)),
    new LabelBuilder().setLabel("Or a number from the gallery").setDescription("Every banner in #banner-gallery has one.")
        .setTextInputComponent(new TextInputBuilder().setCustomId("number").setStyle(TextInputStyle.Short).setPlaceholder("#12").setMaxLength(10).setRequired(false)),
);

const reportForm = () => new ModalBuilder().setCustomId(Id.ReportForm).setTitle("Report a banner").addLabelComponents(
    new LabelBuilder().setLabel("Whose banner").setUserSelectMenuComponent(new UserSelectMenuBuilder().setCustomId("user").setMinValues(1).setMaxValues(1).setRequired(true)),
    new LabelBuilder().setLabel("What is wrong with it").setTextInputComponent(new TextInputBuilder().setCustomId("why").setStyle(TextInputStyle.Paragraph).setMinLength(3).setMaxLength(500).setRequired(true)),
);


// ---------------------------------------------------------------------------------------------------------------------
// Asking

const COOLDOWN_MS = 60 * 1000;
const lastTry = new Map<string, number>();

/** A download that ends at the largest banner, whatever the server says about its size. */
async function download(url: string, most: number): Promise<Buffer> {
    const res = await fetch(url, { headers: { "User-Agent": "phoecord-bot" }, signal: AbortSignal.timeout(60_000) });
    if (!res.ok || !res.body) throw new Error(`the answer was ${res.status}`);
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) {
        size += part.length;
        if (size > most) throw new Problem(`The file is bigger than ${MAX_BYTES / 1_000_000} MB, and that is the most.`);
        parts.push(part);
    }
    return Buffer.concat(parts);
}

interface Usrbg { endpoint: string; bucket: string; prefix?: string; users: Record<string, string> }
let usrbg: { at: number; list: Promise<Usrbg> } | undefined;

/** USRBG's list, asked for once an hour at most: it is over 6 MB. */
function usrbgList(): Promise<Usrbg> {
    if (!usrbg || Date.now() - usrbg.at > 60 * 60 * 1000) {
        const list = download("https://usrbg.is-hardly.online/users", 40 * 1024 * 1024).then(b => JSON.parse(b.toString("utf8")) as Usrbg);
        usrbg = { at: Date.now(), list };
        list.catch(() => { usrbg = undefined; });
    }
    return usrbg.list;
}

async function fromUsrbg(userId: string): Promise<Buffer> {
    const l = await usrbgList();
    const etag = Object.hasOwn(l.users, userId) ? l.users[userId] : undefined;
    if (!etag) throw new Problem("You have no banner in USRBG. Press **Set my banner** and pick a picture.");
    return await download(`${l.endpoint}/${l.bucket}/${l.prefix ?? ""}${userId}?${etag}`, MAX_BYTES);
}

/** Reads the picture and puts it in front of the team. The interaction is answered here. */
async function request(i: ButtonInteraction | ModalSubmitInteraction, picture: () => Promise<Buffer>, from: string) {
    const wait = (lastTry.get(i.user.id) ?? 0) + COOLDOWN_MS - Date.now();
    if (wait > 0) return void await i.reply(card("One moment", `Try again in ${Math.ceil(wait / 1000)} seconds.`, COLOR_WARN, [], true));
    lastTry.set(i.user.id, Date.now());
    await i.deferReply({ flags: 64 });
    try {
        const p = readPicture(await picture());
        const r: BannerRequest = { user_id: i.user.id, name: i.user.username, hash: createHash("sha256").update(p.data).digest("hex").slice(0, 8), ext: p.ext, message_id: "" };
        if (getBanner(r.user_id)?.hash === r.hash) throw new Problem("This is the banner you have already.");
        const old = getBannerRequest(r.user_id);
        if (old?.hash === r.hash) throw new Problem("This one is waiting for its answer already.");
        writeFileSync(fileOf(r, true), p.data);
        r.message_id = await askTeam(i.client, r, `${p.width} x ${p.height}, ${(p.data.length / 1_000_000).toFixed(2)} MB, ${from}`);
        setBannerRequest(r);
        if (old) await drop(i.client, old, "Replaced by a newer one");
        await i.editReply({ components: card("Thank you", "Somebody of the team will look at it. The bot writes you the answer, if your direct messages are open.", COLOR_OK).components, flags: 32768 });
    } catch (err) {
        // A wrong file is no reason to wait.
        if (err instanceof Problem) lastTry.delete(i.user.id);
        else console.error("banners: a request failed:", err);
        const why = err instanceof Problem ? err.message : "Something did not answer as it should. Try again in a few minutes.";
        await i.editReply({ components: card("Not yet", why, COLOR_WARN).components, flags: 32768 });
    }
}

/** Gives a banner of the gallery to the person who asks. The team has said yes to the picture already. */
async function use(i: ButtonInteraction | ModalSubmitInteraction, number: number, sure = false) {
    const from = getBannerByNumber(number);
    if (!from) return void await i.reply(card("No such banner", `There is no banner #${number} in <#${config.channels.bannerGallery}> now.`, COLOR_WARN, [], true));
    const old = getBanner(i.user.id);
    if (old?.hash === from.hash) return void await i.reply(card("You have it already", `Banner #${number} is on your profile.`, COLOR_WARN, [], true));
    if (old?.thread_id && !sure) {
        const yes = new ButtonBuilder().setCustomId(Id.UseYes + number).setStyle(ButtonStyle.Danger).setLabel("Replace mine");
        return void await i.reply(card("You have a banner of your own", `Banner #${number} takes its place, and the post of yours leaves the gallery.`, COLOR_WARN, [yes], true));
    }
    copyFileSync(fileOf(from), fileOf({ ...from, user_id: i.user.id }));
    setBanner({ user_id: i.user.id, name: i.user.username, hash: from.hash, ext: from.ext, blob: from.blob, thread_id: null });
    publishSoon();
    await i.reply(card(`Banner #${number} is yours`, "PhoeCord users see it on your profile within an hour or two.", COLOR_OK, [], true));
    if (!old) return;
    rmSync(fileOf(old), { force: true });
    await deletePost(i.client, old);
}

const nameOf = (b: { hash: string; ext: string }) => `banner-${b.hash}.${b.ext}`;
const gallery = (b: { hash: string; ext: string }) => new MediaGalleryBuilder().addItems(m => m.setURL(`attachment://${nameOf(b)}`));
const attach = (b: { user_id: string; hash: string; ext: string }, waiting = false) => new AttachmentBuilder(readFileSync(fileOf(b, waiting)), { name: nameOf(b) });
const tag = (b: { user_id: string; hash: string }) => `${b.user_id}:${b.hash}`;

async function reviews(client: Client) {
    const ch = await client.channels.fetch(config.channels.bannerReviews);
    if (!ch?.isSendable()) throw new Error("I can't write in the reviews channel");
    return ch;
}

async function askTeam(client: Client, r: BannerRequest, about: string): Promise<string> {
    const c = container(COLOR).addTextDisplayComponents(text("## A banner waits for its answer"), text(`From <@${r.user_id}> (${escapeMarkdown(r.name)})\n-# ${about}`));
    c.addMediaGalleryComponents(gallery(r));
    c.addActionRowComponents(row(
        new ButtonBuilder().setCustomId(Id.Yes + tag(r)).setStyle(ButtonStyle.Success).setLabel("Yes"),
        new ButtonBuilder().setCustomId(Id.No + tag(r)).setStyle(ButtonStyle.Danger).setLabel("No"),
    ));
    return (await (await reviews(client)).send({ ...v2(c), files: [attach(r, true)] })).id;
}

/** The team's card after its answer: without the picture unless it is up now. */
async function closeCard(client: Client, messageId: string, title: string, body: string, color: number, down?: Banner) {
    try {
        const m = await (await reviews(client)).messages.fetch(messageId);
        const c = container(color).addTextDisplayComponents(text(`## ${title}`), text(body));
        if (down) {
            c.addMediaGalleryComponents(gallery(down));
            c.addActionRowComponents(row(new ButtonBuilder().setCustomId(Id.Down + tag(down)).setStyle(ButtonStyle.Danger).setLabel("Take it down")));
        }
        await m.edit(down ? { components: [c] } : { components: [c], attachments: [], files: [] });
    } catch (err) {
        console.error("banners: the team's card not changed:", err);
    }
}

async function drop(client: Client, r: BannerRequest, why: string) {
    rmSync(fileOf(r, true), { force: true });
    if (r.message_id) await closeCard(client, r.message_id, why, `From <@${r.user_id}>`, COLOR_WARN);
}

/** To the person alone; those with closed messages see it on their profile. */
async function tell(client: Client, userId: string, body: ReturnType<typeof card>) {
    await client.users.send(userId, body).catch(err => {
        if (!(err instanceof DiscordAPIError)) console.error("banners: not told:", err);
    });
}

// ---------------------------------------------------------------------------------------------------------------------
// The answer

const isTeam = (i: ButtonInteraction | ModalSubmitInteraction) => isStaff(i.member);

const parts = (id: string, prefix: string) => {
    const [user_id = "", hash = ""] = id.slice(prefix.length).split(":");
    return { user_id, hash };
};

/** The request a button is about; a newer or an answered one is not it. */
function requestOf(id: string, prefix: string) {
    const { user_id, hash } = parts(id, prefix);
    const r = getBannerRequest(user_id);
    return r?.hash === hash ? r : undefined;
}

const gone = () => card("Too late", "This one has its answer already, or a newer one took its place.", COLOR_WARN, [], true);

async function accept(i: ButtonInteraction) {
    const r = requestOf(i.customId, Id.Yes);
    if (!r) return void await i.reply(gone());
    // Taken out at once: of two people who press together one gives the answer.
    removeBannerRequest(r.user_id);
    await i.deferUpdate();
    const old = getBanner(r.user_id);
    renameSync(fileOf(r, true), fileOf(r));
    setBanner({ user_id: r.user_id, name: r.name, hash: r.hash, ext: r.ext, blob: null, thread_id: old?.thread_id ?? null });
    // The same picture may have come from the gallery in the meantime.
    if (old && old.hash !== r.hash) rmSync(fileOf(old), { force: true });
    publishSoon();
    const banner = getBanner(r.user_id)!;
    const thread = await showInGallery(i.client, banner).catch(err => void console.error("banners: no post in the gallery:", err));
    await closeCard(i.client, r.message_id, "Banner is up", `From <@${r.user_id}>, yes by <@${i.user.id}>${thread ? `\n#${bannerNumber(r.hash)}, ${guildUrl(thread)}` : ""}`, COLOR_OK, banner);
    await tell(i.client, r.user_id, card("Your banner is up", "PhoeCord users see it on your profile within an hour or two.", COLOR_OK, thread ? [linkButton("Your post", guildUrl(thread))] : []));
}

async function refuse(i: ModalSubmitInteraction) {
    const r = requestOf(i.customId, Id.Reason);
    if (!r) return void await i.reply(gone());
    removeBannerRequest(r.user_id);
    await i.deferUpdate();
    rmSync(fileOf(r, true), { force: true });
    const why = i.fields.getTextInputValue("why");
    await closeCard(i.client, r.message_id, "Banner refused", `From <@${r.user_id}>, no by <@${i.user.id}>\n> ${clip(why.replace(/\s+/g, " "), 500)}`, COLOR_BAD);
    await tell(i.client, r.user_id, card("Your banner was not taken", `The team said no:\n> ${why.replace(/\s+/g, " ")}\n\nYou can send another one in <#${config.channels.banners}>.`, COLOR_WARN));
}

async function deletePost(client: Client, b: Banner) {
    if (b.thread_id) await client.channels.fetch(b.thread_id).then(async t => void await t?.delete()).catch(err => {
        if (!(err instanceof DiscordAPIError && err.code === RESTJSONErrorCodes.UnknownChannel)) console.error("banners: the post not deleted:", err);
    });
}

/** Takes a banner off the profile, the gallery and the list. */
async function takeDown(client: Client, b: Banner) {
    removeBanner(b.user_id);
    rmSync(fileOf(b), { force: true });
    publishSoon();
    await deletePost(client, b);
}

async function removeByTeam(i: ModalSubmitInteraction) {
    const { user_id, hash } = parts(i.customId, Id.DownReason);
    // The picture goes from everybody who took it from the gallery too, even when its owner has another one by now.
    const all = getBannersOf(hash);
    if (!all.length) return void await i.reply(gone());
    await i.deferUpdate();
    for (const one of all) await takeDown(i.client, one);
    const why = i.fields.getTextInputValue("why").replace(/\s+/g, " ");
    const more = all.filter(one => one.user_id !== user_id).length;
    const others = more ? `, and of ${more} more who took it` : "";
    if (i.message) await closeCard(i.client, i.message.id, "Banner taken down", `Of <@${user_id}>${others}, by <@${i.user.id}>\n> ${why}`, COLOR_BAD);
    for (const one of all) await tell(i.client, one.user_id, card("Your banner was taken down", `The team's reason:\n> ${why}`, COLOR_WARN));
}

async function report(i: ModalSubmitInteraction) {
    const who = i.fields.getSelectedUsers("user", true).first()!;
    const b = getBanner(who.id);
    if (!b) return void await i.reply(card("No banner of ours", "This person has no PhoeCord banner. One from Nitro or USRBG is not ours to take down.", COLOR_WARN, [], true));
    await i.deferReply({ flags: 64 });
    const c = container(COLOR_WARN).addTextDisplayComponents(
        text("## A banner was reported"),
        text(`Of <@${b.user_id}>, by <@${i.user.id}>\n> ${i.fields.getTextInputValue("why").replace(/\s+/g, " ")}`),
    );
    c.addMediaGalleryComponents(gallery(b));
    c.addActionRowComponents(row(new ButtonBuilder().setCustomId(Id.Down + tag(b)).setStyle(ButtonStyle.Danger).setLabel("Take it down")));
    await (await reviews(i.client)).send({ ...v2(c), files: [attach(b)] });
    await i.editReply({ components: card("Thank you", "The team will look at it.", COLOR_OK).components, flags: 32768 });
}

export async function handleBanners(i: Interaction): Promise<boolean> {
    if (!(i.isButton() || i.isModalSubmit()) || !i.customId.startsWith("banners:")) return false;
    const id = i.customId;
    if (i.isModalSubmit()) {
        if (id === Id.Form) {
            const file = i.fields.getUploadedFiles("file")?.first();
            const number = i.fields.getTextInputValue("number").trim();
            if (!file === !number) {
                await i.reply(card("One of the two", "Pick a picture, or write the number of a banner from the gallery.", COLOR_WARN, [], true));
                return true;
            }
            if (!file) {
                const digits = /^#?\s*(\d{1,9})$/.exec(number)?.[1];
                if (digits) await use(i, Number(digits));
                else await i.reply(card("Not a number", "It looks like #12 and stands in the banner's post.", COLOR_WARN, [], true));
                return true;
            }
            await request(i, () => {
                if (file.size > MAX_BYTES) throw new Problem(`The file is ${(file.size / 1_000_000).toFixed(1)} MB, and ${MAX_BYTES / 1_000_000} MB is the most.`);
                return download(file.url, MAX_BYTES);
            }, "sent in by hand");
        } else if (id === Id.ReportForm) await report(i);
        else if (!isTeam(i)) await i.reply(card("For the team", "Only the team can do this.", COLOR_BAD, [], true));
        else if (id.startsWith(Id.Reason)) await refuse(i);
        else if (id.startsWith(Id.DownReason)) await removeByTeam(i);
        return true;
    }
    const taken = /^banners:use(yes)?:(\d{1,9})$/.exec(id);
    if (taken || id === Id.Set || id === Id.Usrbg || id === Id.Report) {
        if (getBan(i.user.id)) await i.reply(card("You can't do this", "A moderator has blocked you from writing to the team.", COLOR_BAD, [], true));
        else if (taken) await use(i, Number(taken[2]), !!taken[1]);
        else if (id === Id.Set) await i.showModal(pictureForm());
        else if (id === Id.Report) await i.showModal(reportForm());
        else await request(i, () => fromUsrbg(i.user.id), "taken from USRBG");
        return true;
    }
    if (id === Id.Remove) {
        const b = getBanner(i.user.id), r = getBannerRequest(i.user.id);
        await i.deferReply({ flags: 64 });
        if (r) {
            removeBannerRequest(r.user_id);
            await drop(i.client, r, "Taken back");
        }
        if (b) await takeDown(i.client, b);
        const done = b ? "Your banner disappears from your profile within an hour or two." : r ? "Your request is taken back." : "";
        await i.editReply({ components: (done ? card("Removed", done, COLOR_OK) : card("Nothing to remove", "You don't have a PhoeCord banner.", COLOR_WARN)).components, flags: 32768 });
        return true;
    }
    if (!isTeam(i)) await i.reply(card("For the team", "Only the team can do this.", COLOR_BAD, [], true));
    else if (id.startsWith(Id.Yes)) await accept(i);
    else if (id.startsWith(Id.No)) {
        if (requestOf(id, Id.No)) await i.showModal(reasonForm(Id.Reason + id.slice(Id.No.length), "Say no to this banner"));
        else await i.reply(gone());
    } else if (id.startsWith(Id.Down)) await i.showModal(reasonForm(Id.DownReason + id.slice(Id.Down.length), "Take this banner down"));
    return true;
}

// ---------------------------------------------------------------------------------------------------------------------
// The gallery

const tagOf = (b: { ext: Ext }) => (b.ext === "gif" ? config.banners.tags.gif : config.banners.tags.picture);

const GUIDE = "banners_guide";

/** The pinned first post of the gallery: text alone, the buttons are in #banners. A changed one is posted anew ([panels.ts]). */
async function guide(client: Client) {
    const banners = `<#${config.channels.banners}>`;
    const c = container(COLOR).addTextDisplayComponents(
        text("# Banners by users"),
        text("Every banner has its own post here: whose it is and how it looks. People with PhoeCord see it on that person's profile."),
        text("-# У каждого баннера тут свой пост: чей он и как выглядит. С PhoeCord он виден в профиле."),
    );
    separator(c);
    c.addTextDisplayComponents(
        text(`## Your banner\nAdd it in ${banners}, the post here comes by itself. Do not make one by hand.`),
        text(`-# Добавляй баннер в ${banners}, пост тут появится сам.`),
    );
    separator(c);
    c.addTextDisplayComponents(
        text(`## Take one for yourself\nPress **Use this banner** under it, or write its number in ${banners}.`),
        text(`-# Нажми под баннером **Use this banner** или впиши его номер в ${banners}.`),
    );
    separator(c);
    c.addTextDisplayComponents(
        text(`## Before you comment\n- React to the ones you like, and be kind.\n- Something wrong with a banner? Report it in ${banners}.\n- Never give anybody your token.`),
        text(`-# Не груби. Если с баннером что-то не так, пожалуйся в ${banners}.`),
    );
    const body = v2(c);
    const hash = createHash("sha256").update(JSON.stringify(body.components)).digest("hex");
    const [oldId, oldHash] = (getState(GUIDE) ?? "").split(":");
    if (oldHash === hash) return;
    const forum = await client.channels.fetch(config.channels.bannerGallery);
    if (forum?.type !== ChannelType.GuildForum) throw new Error("the gallery is not a forum");
    // A forum holds one pinned post: the old one goes first.
    if (oldId) await client.channels.fetch(oldId).then(async t => void await t?.delete()).catch(err => {
        if (!(err instanceof DiscordAPIError && err.code === RESTJSONErrorCodes.UnknownChannel)) throw err;
    });
    const thread = await forum.threads.create({ name: "Read first: banners here", message: body });
    setState(GUIDE, `${thread.id}:${hash}`);
    await thread.pin();
    await thread.setLocked(true);
}

/** The banner's post in the forum: a new one, or the person's old one with the new picture; the thread's id. */
async function showInGallery(client: Client, b: Banner): Promise<string> {
    const thread = await editPost(client, b);
    if (thread) return thread;
    const forum = await client.channels.fetch(config.channels.bannerGallery);
    if (forum?.type !== ChannelType.GuildForum) throw new Error("the gallery is not a forum");
    const made = await forum.threads.create({ name: titleOf(b), message: postOf(b), appliedTags: [tagOf(b)] });
    setBannerThread(b.user_id, made.id);
    return made.id;
}

const titleOf = (b: Banner) => clip(`#${bannerNumber(b.hash)} ${b.name}`, 90);

function postOf(b: Banner) {
    const number = bannerNumber(b.hash);
    const c = container(COLOR).addMediaGalleryComponents(gallery(b));
    c.addTextDisplayComponents(text(`**#${number}**, banner of <@${b.user_id}>`), text(`-# Everybody with PhoeCord sees it on the profile. Yours: <#${config.channels.banners}>`));
    c.addActionRowComponents(row(new ButtonBuilder().setCustomId(Id.Use + number).setStyle(ButtonStyle.Primary).setLabel("Use this banner")));
    return { ...v2(c), files: [attach(b)] };
}

/** Puts the banner into the person's old post, if there is one; its thread's id. */
async function editPost(client: Client, b: Banner): Promise<string | undefined> {
    const thread = b.thread_id ? await client.channels.fetch(b.thread_id).catch(() => null) : null;
    const first = thread?.isThread() ? await thread.fetchStarterMessage().catch(() => null) : null;
    if (!thread?.isThread() || !first) return undefined;
    const { components, files } = postOf(b);
    if (thread.archived) await thread.setArchived(false);
    await first.edit({ components, files, attachments: [] });
    if (thread.name !== titleOf(b)) await thread.setName(titleOf(b));
    await thread.setAppliedTags([tagOf(b)]);
    return thread.id;
}

const POSTS = "banners_posts";
/** Goes up when the posts look different: the ones there are edited once at the next start. */
const POSTS_VERSION = "2";

async function refreshPosts(client: Client) {
    if (getState(POSTS) === POSTS_VERSION) return;
    for (const b of getBanners()) if (b.thread_id && existsSync(fileOf(b))) await editPost(client, b);
    setState(POSTS, POSTS_VERSION);
}

// ---------------------------------------------------------------------------------------------------------------------
// The list

export const bannerKey = (userId: string) => createHash("sha256").update(`phoecord-banner:${userId}`).digest("hex").slice(0, 32);

export function bannerList(banners: { user_id: string; hash: string; ext: Ext }[]): string {
    const users = banners.map(b => [bannerKey(b.user_id), `${b.hash}.${b.ext}`] as const).sort(([a], [b]) => (a < b ? -1 : 1));
    return JSON.stringify({ version: 1, users: Object.fromEntries(users) });
}

async function github<T>(method: string, path: string, body: unknown): Promise<T> {
    const res = await fetch(`https://api.github.com/repos/${config.banners.repo}/git/${path}`, {
        method,
        headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${config.banners.githubToken}`, "User-Agent": "phoecord-bot" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(90_000),
    });
    if (!res.ok) throw new Error(`GitHub answered ${res.status} to ${path}`);
    return await res.json() as T;
}

const README = `# Banners of PhoeCord users

Profile banners that people asked for in #banners on [PhoeCord](${config.site})'s Discord server. The team looks at each
one, and the same place takes it off again. The server's bot writes this repository; PhoeCord reads it.

The pictures belong to the people who sent them in, not to PhoeCord. Is one of them yours, or should it not be here?
Tell us on the server: https://discord.gg/dV3pVd2aDY
`;

const PUBLISHED = "banners_published";
let running = false;

async function publish() {
    if (running) return publishSoon();
    if (!config.banners.githubToken) return console.error("banners: no GitHub token, the list is not published");
    running = true;
    try {
        const banners = getBanners().filter(b => existsSync(fileOf(b)));
        const list = bannerList(banners);
        const hash = createHash("sha256").update(list).digest("hex");
        if (getState(PUBLISHED) === hash) return;
        const pictures = [];
        for (const b of banners) {
            let sha = b.blob;
            if (!sha) {
                sha = (await github<{ sha: string }>("POST", "blobs", { content: readFileSync(fileOf(b)).toString("base64"), encoding: "base64" })).sha;
                setBannerBlob(b.user_id, b.hash, sha);
            }
            pictures.push({ path: `${bannerKey(b.user_id)}-${b.hash}.${b.ext}`, mode: "100644", type: "blob", sha });
        }
        const tree = await github<{ sha: string }>("POST", "trees", {
            tree: [
                { path: "banners.json", mode: "100644", type: "blob", content: list },
                { path: "README.md", mode: "100644", type: "blob", content: README },
                ...pictures,
            ],
        }).catch(err => {
            // GitHub has thrown away a picture that no commit held: all are sent again next time.
            forgetBlobs();
            throw err;
        });
        const commit = await github<{ sha: string }>("POST", "commits", { message: "The banners of PhoeCord users", tree: tree.sha, parents: [] });
        await github("PATCH", "refs/heads/main", { sha: commit.sha, force: true });
        setState(PUBLISHED, hash);
        console.log(`banners: ${banners.length} published`);
    } finally {
        running = false;
    }
}

let soon: NodeJS.Timeout | undefined;

/** Publishes in a minute: many answers make one update. */
function publishSoon() {
    soon ??= setTimeout(() => {
        soon = undefined;
        publish().catch(err => {
            console.error("banners: not published:", err);
            setTimeout(publishSoon, 5 * 60 * 1000).unref();
        });
    }, 60 * 1000);
}

export function startBanners(client: Client) {
    guide(client).catch(err => console.error("banners: no first post in the gallery:", err));
    refreshPosts(client).catch(err => console.error("banners: the posts not changed:", err));
    publishSoon();
}
