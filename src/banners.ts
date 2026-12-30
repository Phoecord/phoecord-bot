// Banners of PhoeCord users. "Set my banner" in #banners takes a picture, "Take it from USRBG" the one a person already
// has there (Vencord's banner plugin). Somebody of the team says yes or no in #banner-reviews. A banner with a yes gets a
// post in the forum #banner-gallery with a number, by which anybody can put it on their profile. A person has any number of
// banners there up to MOST and one of them, or somebody else's, on the profile. The ones on profiles go into the public
// repository config.banners.repo, which PhoeCord reads:
//   banners.json       {"version": 1, "users": {"<key>": "<8 hex digits>.gif"}}
//   <key>-<8 hex digits>.gif
// The key is a hash of the user id, made the same way in PhoeCord (crates/phoecord-plugins/src/usrbg.rs).
// As with the badges, every update replaces the branch's only commit: a banner taken off does not stay in the history.
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import {
    AttachmentBuilder, ButtonBuilder, ButtonStyle, ChannelType, DiscordAPIError, FileUploadBuilder, LabelBuilder,
    MediaGalleryBuilder, ModalBuilder, StringSelectMenuBuilder, RESTJSONErrorCodes, TextInputBuilder, TextInputStyle, UserSelectMenuBuilder,
    escapeMarkdown, type ButtonInteraction, type Client, type Interaction, type Message, type ModalSubmitInteraction,
} from "discord.js";
import { COLOR, COLOR_BAD, COLOR_OK, COLOR_WARN, config, guildUrl } from "./config.js";
import {
    addToGallery, bannerNumber, forgetAllBlobs, getAllWorn, getBan, getBanner, getBannerRequest, getBannerRequests, getGallery, getGalleryBanner,
    getGalleryByNumber, getGalleryOf, getState, getWorn, getWornOf, removeBannerRequest, removeFromGallery, removeWorn, setBannerRequest,
    setGalleryBlob, setGalleryThread, setState, setWorn, setWornBlob, type BannerRequest, type GalleryBanner, type Kind, type Picture,
} from "./db.js";
import { Problem } from "./package.js";
import { MAX_BYTES, readPicture, type Ext } from "./picture.js";
import { card, clip, container, isStaff, linkButton, reasonForm, row, separator, text, v2 } from "./util.js";

const enum Id {
    Set = "banners:set",
    Usrbg = "banners:usrbg",
    Remove = "banners:remove",
    RemoveForm = "banners:removeform",
    Report = "banners:report",
    Form = "banners:form",
    /** The same for the background of the whole profile card. */
    SetProfile = "banners:setprofile",
    FormProfile = "banners:formprofile",
    ReportForm = "banners:reportform",
    /** With the request's user and picture after it. */
    Yes = "banners:yes:",
    No = "banners:no:",
    Reason = "banners:reason:",
    /** With the user and the picture after it. */
    Down = "banners:down:",
    /** With the banner's number after it. */
    Use = "banners:use:",
    DownReason = "banners:downreason:",
}

/** The button that marks the panel's message ([panels.ts]). */
export const BANNERS_BUTTON: string = Id.Set;

const DIR = "data/banners";
mkdirSync(DIR, { recursive: true });
type File = Pick<Picture, "user_id" | "hash" | "ext">;
/** One file for a person's picture, on the profile and in the gallery alike. */
const fileOf = (b: File, waiting = false) => `${DIR}/${waiting ? "new-" : ""}${b.user_id}-${b.hash}.${b.ext}`;

/** Deletes the picture once it is neither on the person's profile nor theirs in the gallery. */
function cleanFile(b: File) {
    const worn = (["banner", "profile"] as const).some(kind => getWorn(kind, b.user_id)?.hash === b.hash);
    if (!worn && getGalleryBanner(b.hash)?.user_id !== b.user_id) rmSync(fileOf(b), { force: true });
}

/** How a picture of `kind` is named to people. */
const called = (kind: Kind = "banner") => (kind === "profile" ? "profile background" : "banner");
const Called = (kind: Kind = "banner") => (kind === "profile" ? "Profile background" : "Banner");

/** The most banners one person has in the gallery, the ones that wait included, and the most sent in at once. */
const MOST = 20, AT_ONCE = 5;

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
            `1. Press **Set my banner** and pick PNG, JPG or GIF files, up to ${AT_ONCE} at once: ${MAX_BYTES / 1_000_000} MB each, best 680 x 240.`,
            "2. Somebody of the team looks at it. The bot writes you the answer.",
            `3. After a yes it gets a post in <#${config.channels.bannerGallery}>, and PhoeCord shows it within a few minutes.`,
            `4. You can have up to ${MOST} in the gallery. The newest one is on your profile, and **Use this banner** under another one switches. **Remove** takes them off.`,
        ].join("\n")),
        text("## A background for the whole profile"),
        text(`**Set my profile background** takes a picture for behind your whole profile card, not only the banner. Tall pictures look best, about 600 x 1000. The rest works the same way.`),
        text("-# Фон на весь профиль, а не только баннер: кнопка **Set my profile background**."),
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
        new ButtonBuilder().setCustomId(Id.SetProfile).setStyle(ButtonStyle.Primary).setLabel("Set my profile background"),
        new ButtonBuilder().setCustomId(Id.Usrbg).setStyle(ButtonStyle.Secondary).setLabel("Take it from USRBG"),
        new ButtonBuilder().setCustomId(Id.Remove).setStyle(ButtonStyle.Secondary).setLabel("Remove"),
        new ButtonBuilder().setCustomId(Id.Report).setStyle(ButtonStyle.Secondary).setLabel("Report a banner"),
    ));
    return v2(c);
}

const pictureForm = (kind: Kind = "banner") => new ModalBuilder().setCustomId(kind === "profile" ? Id.FormProfile : Id.Form).setTitle(`Set my ${called(kind)}`).addLabelComponents(
    new LabelBuilder().setLabel(`Your ${called(kind)}`).setDescription(`PNG, JPG or GIF, up to ${MAX_BYTES / 1_000_000} MB and ${AT_ONCE} at once. Best ${kind === "profile" ? "600 x 1000" : "680 x 240"}.`)
        .setFileUploadComponent(new FileUploadBuilder().setCustomId("file").setMinValues(0).setMaxValues(AT_ONCE).setRequired(false)),
    new LabelBuilder().setLabel("Or a number from the gallery").setDescription("Every banner in #banner-gallery has one.")
        .setTextInputComponent(new TextInputBuilder().setCustomId("number").setStyle(TextInputStyle.Short).setPlaceholder("#12").setMaxLength(10).setRequired(false)),
);

const reportForm = () => new ModalBuilder().setCustomId(Id.ReportForm).setTitle("Report a banner").addLabelComponents(
    new LabelBuilder().setLabel("The one on somebody's profile").setUserSelectMenuComponent(new UserSelectMenuBuilder().setCustomId("user").setMinValues(0).setMaxValues(1).setRequired(false)),
    new LabelBuilder().setLabel("Or its number in the gallery")
        .setTextInputComponent(new TextInputBuilder().setCustomId("number").setStyle(TextInputStyle.Short).setPlaceholder("#12").setMaxLength(10).setRequired(false)),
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

/** One picture on its way to the team; what is wrong with it is a [Problem]. */
async function ask(client: Client, user: Who, picture: () => Promise<Buffer>, from: string, kind: Kind) {
    const p = readPicture(await picture());
    const r: BannerRequest = { user_id: user.id, name: user.username, hash: createHash("sha256").update(p.data).digest("hex").slice(0, 8), ext: p.ext, message_id: "", kind };
    if (getGalleryBanner(r.hash)) throw new Problem(`This one is in the gallery already: write its number, #${bannerNumber(r.hash)}, in **Set my banner**.`);
    const waiting = getBannerRequests(r.user_id);
    if (waiting.some(w => w.hash === r.hash)) throw new Problem("This one is waiting for its answer already.");
    if (waiting.length + getGalleryOf(r.user_id).length >= MOST) throw new Problem(`You have ${MOST} banners, and that is the most. Press **Remove** to make room.`);
    writeFileSync(fileOf(r, true), p.data);
    r.message_id = await askTeam(client, r, `${p.width} x ${p.height}, ${(p.data.length / 1_000_000).toFixed(2)} MB, ${from}`);
    setBannerRequest(r);
}

type Who = { id: string; username: string };

/** The seconds a person has to wait before the next pictures, or 0 and the wait starts now. */
function cooldown(userId: string): number {
    const wait = (lastTry.get(userId) ?? 0) + COOLDOWN_MS - Date.now();
    if (wait > 0) return Math.ceil(wait / 1000);
    lastTry.set(userId, Date.now());
    return 0;
}

/** Puts the pictures in front of the team, one by one; the card that says what became of them. */
async function submit(client: Client, user: Who, pictures: (() => Promise<Buffer>)[], from: string, kind: Kind) {
    const wrong: string[] = [];
    let onlyWrongFiles = true;
    for (const [at, picture] of pictures.entries()) {
        try {
            await ask(client, user, picture, from, kind);
        } catch (err) {
            if (!(err instanceof Problem)) {
                onlyWrongFiles = false;
                console.error("banners: a request failed:", err);
            }
            const why = err instanceof Problem ? err.message : "Something did not answer as it should. Try again in a few minutes.";
            wrong.push(pictures.length > 1 ? `File ${at + 1}: ${why}` : why);
        }
    }
    const sent = pictures.length - wrong.length;
    // A wrong file is no reason to wait.
    if (!sent && onlyWrongFiles) lastTry.delete(user.id);
    const thanks = `Somebody of the team will look at ${sent > 1 ? `your ${sent} pictures` : "it"}. The bot writes you the answer, if your direct messages are open.`;
    return sent ? card("Thank you", [thanks, ...wrong].join("\n"), wrong.length ? COLOR_WARN : COLOR_OK) : card("Not yet", wrong.join("\n"), COLOR_WARN);
}

/** The panel's way in: the interaction is answered here. */
async function request(i: ButtonInteraction | ModalSubmitInteraction, pictures: (() => Promise<Buffer>)[], from: string, kind: Kind = "banner") {
    const wait = cooldown(i.user.id);
    if (wait) return void await i.reply(card("One moment", `Try again in ${wait} seconds.`, COLOR_WARN, [], true));
    await i.deferReply({ flags: 64 });
    const answer = await submit(i.client, i.user, pictures, from, kind);
    await i.editReply({ components: answer.components, flags: 32768 });
}

// ---------------------------------------------------------------------------------------------------------------------
// Sent from inside PhoeCord: a direct message from the person's own account. Discord names its author, so no user id a
// client says is trusted. The text is made by crates/phoecord-plugins/src/usrbg_send.rs.

const FROM_CLIENT = /^\[PhoeCord\] (set|remove) (banner|background)$/;

export function readClientMarker(content: string): { verb: "set" | "remove"; kind: Kind } | undefined {
    const m = FROM_CLIENT.exec(content);
    return m ? { verb: m[1] as "set" | "remove", kind: m[2] === "background" ? "profile" : "banner" } : undefined;
}

/** A direct message to the bot. Anything but PhoeCord's marker is left alone. */
export async function handleBannerDm(m: Message): Promise<boolean> {
    if (m.channel.type !== ChannelType.DM || m.author.bot) return false;
    const said = readClientMarker(m.content);
    if (!said) return false;
    const answer = async (body: ReturnType<typeof card>) => {
        await m.reply(body).catch(err => console.error("banners: the direct message not answered:", err));
    };
    if (said.verb === "remove") {
        const had = getWorn(said.kind, m.author.id);
        if (had) takeOff(had, said.kind);
        const waiting = getBannerRequests(m.author.id).filter(r => (r.kind ?? "banner") === said.kind);
        for (const r of waiting) {
            removeBannerRequest(r.user_id, r.hash);
            await drop(m.client, r, "Taken back");
        }
        await answer(had || waiting.length
            ? card("Removed", `Your ${called(said.kind)} is off${waiting.length ? ", and the one that waited is taken back" : ""}. The change is seen within a few minutes. The gallery stays as it is: take it out with **Remove** in <#${config.channels.banners}>.`, COLOR_OK)
            : card("Nothing to remove", `You have no PhoeCord ${called(said.kind)}.`, COLOR_WARN));
        return true;
    }
    if (getBan(m.author.id)) {
        await answer(card("You can't do this", "A moderator has blocked you from writing to the team.", COLOR_BAD));
        return true;
    }
    const file = m.attachments.first();
    if (!file || m.attachments.size > 1) {
        await answer(card("One picture", "Send one picture at a time.", COLOR_WARN));
        return true;
    }
    const wait = cooldown(m.author.id);
    if (wait) {
        await answer(card("One moment", `Try again in ${wait} seconds.`, COLOR_WARN));
        return true;
    }
    await answer(await submit(m.client, m.author, [() => {
        if (file.size > MAX_BYTES) throw new Problem(`The file is ${(file.size / 1_000_000).toFixed(1)} MB, and ${MAX_BYTES / 1_000_000} MB is the most.`);
        return download(file.url, MAX_BYTES);
    }], "sent from PhoeCord", said.kind));
    return true;
}

/** Puts a picture of the gallery on a person's profile. The one that was there stays in the gallery, if it is there. */
function wear(who: { id: string; username: string }, from: Picture) {
    const kind = from.kind ?? "banner";
    const old = getWorn(kind, who.id);
    const mine = { user_id: who.id, name: who.username, hash: from.hash, ext: from.ext };
    if (fileOf(from) !== fileOf(mine)) copyFileSync(fileOf(from), fileOf(mine));
    setWorn(kind, { ...mine, blob: getWornOf(kind, from.hash).find(b => b.blob)?.blob ?? null });
    if (old) cleanFile(old);
    publishSoon();
}

/** Gives a banner of the gallery to the person who asks. The team has said yes to the picture already. */
async function use(i: ButtonInteraction | ModalSubmitInteraction, number: number) {
    const from = getGalleryByNumber(number);
    if (!from) return void await i.reply(card("No such banner", `There is no banner #${number} in <#${config.channels.bannerGallery}> now.`, COLOR_WARN, [], true));
    if (getWorn(from.kind, i.user.id)?.hash === from.hash) return void await i.reply(card("You have it already", `${Called(from.kind)} #${number} is on your profile.`, COLOR_WARN, [], true));
    wear(i.user, from);
    await i.reply(card(`${Called(from.kind)} #${number} is yours`, "PhoeCord users see it on your profile within a few minutes.", COLOR_OK, [], true));
}

const nameOf = (b: { hash: string; ext: string }) => `banner-${b.hash}.${b.ext}`;
const gallery = (b: { hash: string; ext: string }) => new MediaGalleryBuilder().addItems(m => m.setURL(`attachment://${nameOf(b)}`));
const attach = (b: File, waiting = false) => new AttachmentBuilder(readFileSync(fileOf(b, waiting)), { name: nameOf(b) });
const tag = (b: { user_id: string; hash: string }) => `${b.user_id}:${b.hash}`;

async function reviews(client: Client) {
    const ch = await client.channels.fetch(config.channels.bannerReviews);
    if (!ch?.isSendable()) throw new Error("I can't write in the reviews channel");
    return ch;
}

async function askTeam(client: Client, r: BannerRequest, about: string): Promise<string> {
    const c = container(COLOR).addTextDisplayComponents(text(`## A ${called(r.kind)} waits for its answer`), text(`From <@${r.user_id}> (${escapeMarkdown(r.name)})\n-# ${about}`));
    c.addMediaGalleryComponents(gallery(r));
    c.addActionRowComponents(row(
        new ButtonBuilder().setCustomId(Id.Yes + tag(r)).setStyle(ButtonStyle.Success).setLabel("Yes"),
        new ButtonBuilder().setCustomId(Id.No + tag(r)).setStyle(ButtonStyle.Danger).setLabel("No"),
    ));
    return (await (await reviews(client)).send({ ...v2(c), files: [attach(r, true)] })).id;
}

/** The team's card after its answer: without the picture unless it is up now. */
async function closeCard(client: Client, messageId: string, title: string, body: string, color: number, down?: Picture) {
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
    return getBannerRequest(user_id, hash);
}

const gone = () => card("Too late", "This one has its answer already, or was taken back.", COLOR_WARN, [], true);

async function accept(i: ButtonInteraction) {
    const r = requestOf(i.customId, Id.Yes);
    if (!r) return void await i.reply(gone());
    // Taken out at once: of two people who press together one gives the answer.
    removeBannerRequest(r.user_id, r.hash);
    await i.deferUpdate();
    await putUp(i.client, r, i.user.id);
}

/** Puts a waiting picture up: in the gallery, on its sender's profile, with the card closed and the sender told. */
async function putUp(client: Client, r: BannerRequest, by: string) {
    renameSync(fileOf(r, true), fileOf(r));
    // Nothing is added when two people sent in the same picture and the other one is there.
    addToGallery(r);
    const shown = getGalleryBanner(r.hash)!;
    wear({ id: r.user_id, username: r.name }, r);
    const thread = shown.thread_id ?? await showInGallery(client, shown).catch(err => void console.error("banners: no post in the gallery:", err));
    await closeCard(client, r.message_id, `${Called(r.kind)} is up`, `From <@${r.user_id}>, yes by <@${by}>${thread ? `\n#${bannerNumber(r.hash)}, ${guildUrl(thread)}` : ""}`, COLOR_OK, r);
    await tell(client, r.user_id, card(`Your ${called(r.kind)} #${bannerNumber(r.hash)} is up`, "PhoeCord users see it on your profile within a few minutes. Your other ones stay in the gallery: **Use this** under one puts it back.", COLOR_OK, thread ? [linkButton("Your post", guildUrl(thread))] : []));
}

async function refuse(i: ModalSubmitInteraction) {
    const r = requestOf(i.customId, Id.Reason);
    if (!r) return void await i.reply(gone());
    removeBannerRequest(r.user_id, r.hash);
    await i.deferUpdate();
    rmSync(fileOf(r, true), { force: true });
    const why = i.fields.getTextInputValue("why");
    await closeCard(i.client, r.message_id, `${Called(r.kind)} refused`, `From <@${r.user_id}>, no by <@${i.user.id}>\n> ${clip(why.replace(/\s+/g, " "), 500)}`, COLOR_BAD);
    await tell(i.client, r.user_id, card(`Your ${called(r.kind)} was not taken`, `The team said no:\n> ${why.replace(/\s+/g, " ")}\n\nYou can send another one in <#${config.channels.banners}>.`, COLOR_WARN));
}

/** Takes a picture off the gallery, with its post. Who has it on the profile keeps it. */
async function leaveGallery(client: Client, b: GalleryBanner) {
    removeFromGallery(b.hash);
    cleanFile(b);
    publishSoon();
    if (b.thread_id) await client.channels.fetch(b.thread_id).then(async t => void await t?.delete()).catch(err => {
        if (!(err instanceof DiscordAPIError && err.code === RESTJSONErrorCodes.UnknownChannel)) console.error("banners: the post not deleted:", err);
    });
}

/** Takes the picture of `kind` off a person's profile. */
function takeOff(b: Picture, kind: Kind = "banner") {
    removeWorn(kind, b.user_id);
    cleanFile(b);
    publishSoon();
}

async function removeByTeam(i: ModalSubmitInteraction) {
    const { user_id, hash } = parts(i.customId, Id.DownReason);
    // The picture goes from everybody who took it from the gallery too, even when its owner has another one by now.
    const worn = [...getWornOf("banner", hash).map(b => [b, "banner"] as const), ...getWornOf("profile", hash).map(b => [b, "profile"] as const)];
    const shown = getGalleryBanner(hash);
    if (!worn.length && !shown) return void await i.reply(gone());
    await i.deferUpdate();
    for (const [one, kind] of worn) takeOff(one, kind);
    if (shown) await leaveGallery(i.client, shown);
    const why = i.fields.getTextInputValue("why").replace(/\s+/g, " ");
    const all = new Set([...worn.map(([one]) => one.user_id), ...(shown ? [shown.user_id] : [])]);
    const more = [...all].filter(id => id !== user_id).length;
    const others = more ? `, and of ${more} more who had it` : "";
    if (i.message) await closeCard(i.client, i.message.id, "Banner taken down", `Of <@${user_id}>${others}, by <@${i.user.id}>\n> ${why}`, COLOR_BAD);
    for (const id of all) await tell(i.client, id, card(`Banner #${bannerNumber(hash)} was taken down`, `The team's reason:\n> ${why}`, COLOR_WARN));
}

/** The number a person wrote, `12` or `#12`. */
const numberIn = (said: string) => /^#?\s*(\d{1,9})$/.exec(said.trim())?.[1];

async function report(i: ModalSubmitInteraction) {
    const number = numberIn(i.fields.getTextInputValue("number"));
    const who = i.fields.getSelectedUsers("user")?.first();
    if (!number && !who) return void await i.reply(card("Which one?", "Pick the person, or write the banner's number from the gallery.", COLOR_WARN, [], true));
    const b = number ? getGalleryByNumber(Number(number)) : getBanner(who!.id);
    if (!b) return void await i.reply(number
        ? card("No such banner", `There is no banner #${number} in <#${config.channels.bannerGallery}> now.`, COLOR_WARN, [], true)
        : card("No banner of ours", "This person has no PhoeCord banner. One from Nitro or USRBG is not ours to take down.", COLOR_WARN, [], true));
    await i.deferReply({ flags: 64 });
    const c = container(COLOR_WARN).addTextDisplayComponents(
        text("## A banner was reported"),
        text(`#${bannerNumber(b.hash)} of <@${b.user_id}>, by <@${i.user.id}>\n> ${i.fields.getTextInputValue("why").replace(/\s+/g, " ")}`),
    );
    c.addMediaGalleryComponents(gallery(b));
    c.addActionRowComponents(row(new ButtonBuilder().setCustomId(Id.Down + tag(b)).setStyle(ButtonStyle.Danger).setLabel("Take it down")));
    await (await reviews(i.client)).send({ ...v2(c), files: [attach(b)] });
    await i.editReply({ components: card("Thank you", "The team will look at it.", COLOR_OK).components, flags: 32768 });
}

/** What a person can take off: the one on the profile, the ones that wait, the ones in the gallery. */
function removable(userId: string): { label: string; value: string }[] {
    const worn = (["banner", "profile"] as const).flatMap(kind => {
        const on = getWorn(kind, userId);
        return on ? [{ label: `Take ${called(kind)} #${bannerNumber(on.hash)} off my profile`, value: `worn:${kind}` }] : [];
    });
    return [
        ...worn,
        ...getBannerRequests(userId).map((r, at) => ({ label: `Take back the one that waits${at ? ` (${at + 1})` : ""}`, value: `wait:${r.hash}` })),
        ...getGalleryOf(userId).map(b => ({ label: `Delete #${bannerNumber(b.hash)} from the gallery`, value: `gallery:${b.hash}` })),
    ];
}

const removeForm = (options: { label: string; value: string }[]) => new ModalBuilder().setCustomId(Id.RemoveForm).setTitle("Remove").addLabelComponents(
    new LabelBuilder().setLabel("What goes").setDescription("Who took yours from the gallery keeps it on the profile.")
        .setStringSelectMenuComponent(new StringSelectMenuBuilder().setCustomId("what").setMinValues(1).setMaxValues(options.length).setRequired(true).addOptions(options)),
);

async function remove(i: ModalSubmitInteraction) {
    const chosen = i.fields.getStringSelectValues("what");
    await i.deferReply({ flags: 64 });
    for (const one of chosen) {
        const [kind, hash = ""] = one.split(":");
        const wornKind: Kind = hash === "profile" ? "profile" : "banner";
        const worn = getWorn(wornKind, i.user.id), waiting = getBannerRequest(i.user.id, hash), shown = getGalleryBanner(hash);
        if (kind === "worn" && worn) takeOff(worn, wornKind);
        else if (kind === "wait" && waiting) {
            removeBannerRequest(waiting.user_id, hash);
            await drop(i.client, waiting, "Taken back");
        } else if (kind === "gallery" && shown?.user_id === i.user.id) await leaveGallery(i.client, shown);
    }
    const worn = getBanner(i.user.id);
    const now = worn ? `Banner #${bannerNumber(worn.hash)} is still on your profile.` : "Your profile has no PhoeCord banner now. The change is seen within a few minutes.";
    await i.editReply({ components: card("Removed", now, COLOR_OK).components, flags: 32768 });
}

export async function handleBanners(i: Interaction): Promise<boolean> {
    if (!(i.isButton() || i.isModalSubmit()) || !i.customId.startsWith("banners:")) return false;
    const id = i.customId;
    if (i.isModalSubmit()) {
        if (id === Id.Form || id === Id.FormProfile) {
            const kind: Kind = id === Id.FormProfile ? "profile" : "banner";
            const files = [...(i.fields.getUploadedFiles("file")?.values() ?? [])];
            const number = i.fields.getTextInputValue("number").trim();
            if (!files.length === !number) {
                await i.reply(card("One of the two", "Pick a picture, or write the number of a banner from the gallery.", COLOR_WARN, [], true));
                return true;
            }
            if (!files.length) {
                const digits = numberIn(number);
                if (digits) await use(i, Number(digits));
                else await i.reply(card("Not a number", "It looks like #12 and stands in the banner's post.", COLOR_WARN, [], true));
                return true;
            }
            await request(i, files.map(file => () => {
                if (file.size > MAX_BYTES) throw new Problem(`The file is ${(file.size / 1_000_000).toFixed(1)} MB, and ${MAX_BYTES / 1_000_000} MB is the most.`);
                return download(file.url, MAX_BYTES);
            }), "sent in by hand", kind);
        } else if (id === Id.ReportForm) await report(i);
        else if (id === Id.RemoveForm) await remove(i);
        else if (!isTeam(i)) await i.reply(card("For the team", "Only the team can do this.", COLOR_BAD, [], true));
        else if (id.startsWith(Id.Reason)) await refuse(i);
        else if (id.startsWith(Id.DownReason)) await removeByTeam(i);
        return true;
    }
    const taken = /^banners:use:(\d{1,9})$/.exec(id);
    if (taken || id === Id.Set || id === Id.SetProfile || id === Id.Usrbg || id === Id.Report) {
        if (getBan(i.user.id)) await i.reply(card("You can't do this", "A moderator has blocked you from writing to the team.", COLOR_BAD, [], true));
        else if (taken) await use(i, Number(taken[1]));
        else if (id === Id.Set) await i.showModal(pictureForm());
        else if (id === Id.SetProfile) await i.showModal(pictureForm("profile"));
        else if (id === Id.Report) await i.showModal(reportForm());
        else await request(i, [() => fromUsrbg(i.user.id)], "taken from USRBG");
        return true;
    }
    if (id === Id.Remove) {
        const options = removable(i.user.id);
        if (options.length) await i.showModal(removeForm(options));
        else await i.reply(card("Nothing to remove", "You don't have a PhoeCord banner.", COLOR_WARN, [], true));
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
        text("Every banner has its own post here: whose it is and how it looks. One person can have many, and one of them is on the profile, where people with PhoeCord see it."),
        text("-# У каждого баннера тут свой пост: чей он и как выглядит. Залить можно много, в профиле стоит один."),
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

/** Makes the banner's post in the forum; the thread's id. */
async function showInGallery(client: Client, b: GalleryBanner): Promise<string> {
    const forum = await client.channels.fetch(config.channels.bannerGallery);
    if (forum?.type !== ChannelType.GuildForum) throw new Error("the gallery is not a forum");
    const made = await forum.threads.create({ name: titleOf(b), message: postOf(b), appliedTags: [tagOf(b)] });
    setGalleryThread(b.hash, made.id);
    return made.id;
}

const titleOf = (b: GalleryBanner) => clip(`#${bannerNumber(b.hash)} ${b.name}${b.kind === "profile" ? " (profile)" : ""}`, 90);

function postOf(b: GalleryBanner) {
    const number = bannerNumber(b.hash);
    const c = container(COLOR).addMediaGalleryComponents(gallery(b));
    c.addTextDisplayComponents(text(`**#${number}**, ${called(b.kind)} by <@${b.user_id}>`), text(`-# Press the button, and people with PhoeCord see it on your profile. Your own: <#${config.channels.banners}>`));
    c.addActionRowComponents(row(new ButtonBuilder().setCustomId(Id.Use + number).setStyle(ButtonStyle.Primary).setLabel(b.kind === "profile" ? "Use this background" : "Use this banner")));
    return { ...v2(c), files: [attach(b)] };
}

/** Edits the banner's post to how posts look now. */
async function editPost(client: Client, b: GalleryBanner) {
    const thread = b.thread_id ? await client.channels.fetch(b.thread_id).catch(() => null) : null;
    const first = thread?.isThread() ? await thread.fetchStarterMessage().catch(() => null) : null;
    if (!thread?.isThread() || !first) return;
    const { components, files } = postOf(b);
    if (thread.archived) await thread.setArchived(false);
    await first.edit({ components, files, attachments: [] });
    if (thread.name !== titleOf(b)) await thread.setName(titleOf(b));
    await thread.setAppliedTags([tagOf(b)]);
}

const POSTS = "banners_posts";
/** Goes up when the posts look different: the ones there are edited once at the next start. */
const POSTS_VERSION = "4";

async function refreshPosts(client: Client) {
    if (getState(POSTS) === POSTS_VERSION) return;
    for (const b of getGallery()) {
        if (!existsSync(fileOf(b))) continue;
        if (b.thread_id) await editPost(client, b);
        else await showInGallery(client, b);
    }
    setState(POSTS, POSTS_VERSION);
}

// ---------------------------------------------------------------------------------------------------------------------
// The list

export const bannerKey = (userId: string) => createHash("sha256").update(`phoecord-banner:${userId}`).digest("hex").slice(0, 32);

/** What phoecord.dev/banners shows: each picture of the gallery with its number and post, no author. */
export function galleryList(pictures: { hash: string; ext: Ext; kind?: Kind; thread_id: string | null }[]): string {
    const items = pictures
        .map(b => ({
            number: bannerNumber(b.hash),
            kind: b.kind ?? "banner",
            file: `gallery/${b.hash}.${b.ext}`,
            ...(b.thread_id ? { post: guildUrl(b.thread_id) } : {}),
        }))
        .sort((a, b) => b.number - a.number);
    return JSON.stringify({ version: 1, items });
}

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
        const banners = getAllWorn("banner").filter(b => existsSync(fileOf(b)));
        const profiles = getAllWorn("profile").filter(b => existsSync(fileOf(b)));
        const shown = getGallery().filter(b => existsSync(fileOf(b)));
        const list = bannerList(banners), profileList = bannerList(profiles), galleryJson = galleryList(shown);
        const hash = createHash("sha256").update(list).update(profileList).update(galleryJson).digest("hex");
        if (getState(PUBLISHED) === hash) return;
        const pictures = [];
        for (const [kind, worn, infix] of [["banner", banners, ""], ["profile", profiles, "p-"]] as const) {
            for (const b of worn) {
                let sha = b.blob;
                if (!sha) {
                    sha = (await github<{ sha: string }>("POST", "blobs", { content: readFileSync(fileOf(b)).toString("base64"), encoding: "base64" })).sha;
                    setWornBlob(kind, b.user_id, b.hash, sha);
                }
                pictures.push({ path: `${bannerKey(b.user_id)}-${infix}${b.hash}.${b.ext}`, mode: "100644", type: "blob", sha });
            }
        }
        for (const b of shown) {
            let sha = b.blob ?? getWornOf(b.kind ?? "banner", b.hash).find(w => w.blob)?.blob ?? null;
            if (!sha) sha = (await github<{ sha: string }>("POST", "blobs", { content: readFileSync(fileOf(b)).toString("base64"), encoding: "base64" })).sha;
            if (sha !== b.blob) setGalleryBlob(b.hash, sha);
            pictures.push({ path: `gallery/${b.hash}.${b.ext}`, mode: "100644", type: "blob", sha });
        }
        const tree = await github<{ sha: string }>("POST", "trees", {
            tree: [
                { path: "banners.json", mode: "100644", type: "blob", content: list },
                { path: "profiles.json", mode: "100644", type: "blob", content: profileList },
                { path: "gallery.json", mode: "100644", type: "blob", content: galleryJson },
                { path: "README.md", mode: "100644", type: "blob", content: README },
                ...pictures,
            ],
        }).catch(err => {
            // GitHub has thrown away a picture that no commit held: all are sent again next time.
            forgetAllBlobs();
            throw err;
        });
        const commit = await github<{ sha: string }>("POST", "commits", { message: "The banners of PhoeCord users", tree: tree.sha, parents: [] });
        await github("PATCH", "refs/heads/main", { sha: commit.sha, force: true });
        setState(PUBLISHED, hash);
        console.log(`banners: ${banners.length} banners, ${profiles.length} profile backgrounds and ${shown.length} gallery pictures published`);
    } finally {
        running = false;
    }
}

let soon: NodeJS.Timeout | undefined;

/** Publishes in 10 seconds: answers close together make one update. */
function publishSoon() {
    soon ??= setTimeout(() => {
        soon = undefined;
        publish().catch(err => {
            console.error("banners: not published:", err);
            setTimeout(publishSoon, 5 * 60 * 1000).unref();
        });
    }, 10 * 1000).unref();
}

/**
 * Yes from the team without a button: each line `user_id:hash` put in `data/approve.queue` on the server
 * is accepted as if the bot itself pressed **Yes**. There is no way to say no from here.
 */
const QUEUE = "data/approve.queue";
async function approveQueued(client: Client) {
    if (!existsSync(QUEUE)) return;
    const lines = readFileSync(QUEUE, "utf8").split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    rmSync(QUEUE, { force: true });
    for (const line of lines) {
        const [user_id = "", hash = ""] = line.split(":");
        const r = getBannerRequest(user_id, hash);
        if (!r) { console.log(`banners: queued yes for ${line}: nothing waits`); continue; }
        removeBannerRequest(r.user_id, r.hash);
        await putUp(client, r, client.user!.id).then(() => console.log(`banners: queued yes for ${line}: up`), err => console.error(`banners: queued yes for ${line} failed:`, err));
    }
}

export function startBanners(client: Client) {
    setInterval(() => void approveQueued(client).catch(err => console.error("banners: the queue not read:", err)), 10_000);
    guide(client).catch(err => console.error("banners: no first post in the gallery:", err));
    refreshPosts(client).catch(err => console.error("banners: the posts not changed:", err));
    publishSoon();
}
