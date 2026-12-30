// npm test: a banner's way from the picture to the list, with Discord and GitHub played and a database of its own.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { ChannelType } from "discord.js";
import { test } from "node:test";

process.env.BANNERS_GITHUB_TOKEN = "test";
process.chdir(mkdtempSync(join(tmpdir(), "phoecord-bot-")));
const db = await import("../dist/db.js");
const { config } = await import("../dist/config.js");
const { readPicture } = await import("../dist/picture.js");
const banners = await import("../dist/banners.js");
const { bannerKey, bannerList, bannersPanel, handleBanners, handleBannerDm, readClientMarker } = banners;

const chunk = (kind, data) => {
    const head = Buffer.concat([Buffer.from(kind, "latin1"), data]);
    const b = Buffer.alloc(8 + head.length);
    b.writeUInt32BE(data.length, 0);
    head.copy(b, 4);
    b.writeUInt32BE(crc32(head), 4 + head.length);
    return b;
};
function png(width, height, note = "") {
    const size = Buffer.alloc(13);
    size.writeUInt32BE(width, 0);
    size.writeUInt32BE(height, 4);
    size.set([8, 0, 0, 0, 0], 8);
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), chunk("IHDR", size),
        ...(note ? [chunk("tEXt", Buffer.from(note))] : []), chunk("IDAT", deflateSync(Buffer.alloc((width + 1) * height))), chunk("IEND", Buffer.alloc(0))]);
}
const segment = (kind, data) => {
    const b = Buffer.alloc(4 + data.length);
    b.set([0xff, kind]);
    b.writeUInt16BE(data.length + 2, 2);
    Buffer.from(data).copy(b, 4);
    return b;
};
const jpg = Buffer.concat([Buffer.from([0xff, 0xd8]), segment(0xe0, Buffer.from("JFIF\0")), segment(0xe1, Buffer.from("Exif\0\0 at 40.4 N")),
    segment(0xc0, Buffer.from([8, 0, 240, 2, 168, 1, 1, 0x11, 0])), segment(0xda, Buffer.from([1, 1, 0, 0, 63, 0])), Buffer.from([1, 2, 3, 0xff, 0xd9]), Buffer.from("trailing secret")]);

test("a picture is known by its bytes and loses what a camera wrote", () => {
    const p = readPicture(png(680, 240, "Location: home"));
    assert.deepEqual([p.ext, p.width, p.height], ["png", 680, 240]);
    assert.ok(!p.data.includes("home"));
    assert.deepEqual(p.data, png(680, 240));
    const j = readPicture(jpg);
    assert.deepEqual([j.ext, j.width, j.height], ["jpg", 680, 240]);
    assert.ok(j.data.includes("JFIF") && !j.data.includes("40.4") && !j.data.includes("secret"));
    const gif = Buffer.concat([Buffer.from("GIF89a"), Buffer.from([0xa8, 2, 240, 0, 0, 0, 0, 0x3b])]);
    assert.deepEqual([readPicture(gif).ext, readPicture(gif).width], ["gif", 680]);
    for (const [bad, why] of [[Buffer.from("<svg onload=1>"), /Only PNG/], [png(20, 20), /too small/], [png(680, 240).subarray(0, 60), /broken/],
        [jpg.subarray(0, 30), /broken/], [Buffer.alloc(10_400_000), /10\.4 MB/], [Buffer.alloc(0), /Only PNG/]]) assert.throws(() => readPicture(bad), why);
});

test("the list's keys never change", () => {
    // The same as in PhoeCord's test.
    assert.equal(bannerKey("5"), "6b23fe9b0ab99c5758e35ced488bfc25");
    assert.equal(bannerList([{ user_id: "5", hash: "0123abcd", ext: "gif" }]), `{"version":1,"users":{"${bannerKey("5")}":"0123abcd.gif"}}`);
});

test("the panel fits what Discord takes", () => {
    const body = JSON.parse(JSON.stringify(bannersPanel().components));
    const texts = body[0].components.filter(c => c.type === 10).map(c => c.content).join("");
    assert.ok(texts.length < 4000);
    assert.equal(body[0].components.at(-1).components.length, 5);
});

const sent = [], edits = [], told = [], threads = [], posts = [];
const message = { edit: async b => void edits.push(JSON.stringify(b)) };
const client = {
    users: { send: async (id, b) => void told.push([id, JSON.stringify(b)]) },
    channels: {
        fetch: async id => {
            if (id === config.channels.bannerReviews) return { isSendable: () => true, send: async b => { sent.push(JSON.stringify(b)); return { id: `m${sent.length}` }; }, messages: { fetch: async () => message } };
            if (id === config.channels.bannerGallery) return { type: ChannelType.GuildForum, threads: { create: async b => { assert.equal(b.appliedTags.length, 1); threads.push(b.name); posts.push(JSON.stringify(b.message)); return { id: `t${threads.length}` }; } } };
            return { isThread: () => true, archived: false, id, fetchStarterMessage: async () => message, setName: async n => void threads.push(`named ${n}`), setAppliedTags: async () => {}, delete: async () => void threads.push(`deleted ${id}`) };
        },
    },
};
/** Presses a button, or sends a form when `fields` are given; what the bot answered, as text. */
async function act(user, customId, { team = false, file, files = file && [file], why, whom, number, what } = {}) {
    const said = [];
    const say = async b => void said.push(JSON.stringify(b));
    const form = !!(files || why || what || number !== undefined);
    await handleBanners({
        user: { id: user, username: `user_${user}` }, customId, client, message: { id: "m1" },
        member: { roles: team ? [config.roles.moderator] : [], permissions: "0" },
        isButton: () => !form, isModalSubmit: () => form,
        fields: { getUploadedFiles: () => (files ? new Map(files.map((f, at) => [at, f])) : null), getStringSelectValues: () => what, getTextInputValue: name => (name === "why" ? why : number ?? ""), getSelectedUsers: () => (whom ? { first: () => ({ id: whom }) } : null) },
        reply: say, editReply: say, showModal: say, deferReply: async () => {}, deferUpdate: async () => {},
    });
    return said.join("\n");
}

test("from the picture to a yes, a new one, and off again", async t => {
    const real = globalThis.fetch;
    t.after(() => { globalThis.fetch = real; });
    let picture = png(680, 240);
    globalThis.fetch = async () => new Response(picture);
    const file = { url: "https://cdn.example/x.png", size: 100 };

    assert.match(await act("1", "banners:form", { file }), /Thank you/);
    const [first] = db.getBannerRequests("1");
    assert.match(sent[0], /waits for its answer.*attachment:\/\/banner-/s);
    assert.ok(existsSync(`data/banners/new-1-${first.hash}.png`));
    assert.match(await act("1", "banners:form", { file }), /One moment/, "not twice in a minute");

    const yes = `banners:yes:1:${first.hash}`;
    assert.match(await act("1", yes), /For the team/, "nobody says yes to their own");
    assert.equal(db.getBanner("1"), undefined);
    await act("2", yes, { team: true });
    assert.equal(db.getBanner("1").hash, first.hash);
    assert.equal(db.getGalleryBanner(first.hash).thread_id, "t1");
    assert.deepEqual(db.getBannerRequests("1"), []);
    assert.deepEqual(threads, ["#1 user_1"]);
    assert.match(posts[0], /\*\*#1\*\*.*banners:use:1"/s);
    assert.match(told[0][1], /Your banner #1 is up/);
    assert.match(await act("2", yes, { team: true }), /Too late/, "a second yes does nothing");

    // Reported by somebody, and a forged button of theirs does nothing.
    assert.match(await act("3", "banners:reportform", { why: "bad", whom: "1" }), /Thank you/);
    assert.match(sent.at(-1), /was reported/);
    assert.match(await act("3", `banners:downreason:1:${first.hash}`, { why: "x" }), /For the team/);
    assert.match(await act("3", "banners:reportform", { why: "bad", whom: "4" }), /No banner of ours/);
    assert.match(await act("3", "banners:reportform", { why: "bad" }), /Which one/);
    assert.match(await act("3", "banners:reportform", { why: "bad", number: "#1" }), /Thank you/);

    // A refused one says why and leaves nothing behind.
    picture = png(700, 240);
    await act("4", "banners:form", { file });
    const [second] = db.getBannerRequests("4");
    await act("2", `banners:reason:4:${second.hash}`, { team: true, why: "an advert" });
    assert.match(told.at(-1)[1], /an advert/);
    assert.equal(db.getBanner("4"), undefined);

    const form = await act("1", "banners:remove");
    assert.match(form, /Take banner #1 off my profile.*Delete #1 from the gallery/s);
    assert.match(await act("5", "banners:removeform", { what: [`gallery:${first.hash}`] }), /Removed/);
    assert.ok(db.getGalleryBanner(first.hash), "nobody deletes another person's");
    assert.match(await act("1", "banners:removeform", { what: ["worn:banner", `gallery:${first.hash}`] }), /has no PhoeCord banner now/);
    assert.equal(threads.at(-1), "deleted t1");
    assert.deepEqual(readdirSync("data/banners"), []);
    assert.match(await act("1", "banners:remove"), /Nothing to remove/);
});

test("a banner is taken from USRBG for the person who asks", async t => {
    const real = globalThis.fetch;
    t.after(() => { globalThis.fetch = real; });
    const asked = [];
    globalThis.fetch = async url => {
        asked.push(String(url));
        return String(url).endsWith("/users") ? Response.json({ endpoint: "https://u.example", bucket: "b", prefix: "v2/", users: { 7: "tag" } }) : new Response(png(680, 240));
    };
    assert.match(await act("8", "banners:usrbg"), /no banner in USRBG/);
    assert.match(await act("7", "banners:usrbg"), /Thank you/);
    assert.equal(asked.at(-1), "https://u.example/b/v2/7?tag");
    assert.match(sent.at(-1), /taken from USRBG/);
    // A name every object has is not a person on the list.
    assert.match(await act("constructor", "banners:usrbg"), /no banner in USRBG/);
});

test("one person has many banners, and one of them on the profile", async t => {
    const real = globalThis.fetch;
    t.after(() => { globalThis.fetch = real; });
    globalThis.fetch = async url => new Response(png(Number(new URL(url).searchParams.get("w")), 200));
    const file = w => ({ url: `https://cdn.example/x.png?w=${w}`, size: 100 });

    // Three at once: the small one is refused, the others wait together.
    assert.match(await act("30", "banners:form", { files: [file(620), file(20), file(630)] }), /your 2 pictures.*File 2: .*too small/s);
    const waiting = db.getBannerRequests("30");
    assert.equal(waiting.length, 2);
    const made = threads.length;
    for (const w of waiting) await act("2", `banners:yes:30:${w.hash}`, { team: true });
    const [a, b] = db.getGalleryOf("30");
    assert.deepEqual(threads.slice(made), [`#${db.bannerNumber(a.hash)} user_30`, `#${db.bannerNumber(b.hash)} user_30`]);
    assert.notEqual(a.thread_id, b.thread_id, "each has a post of its own");
    assert.equal(db.getBanner("30").hash, b.hash);

    // Back to the first one: nothing leaves the gallery, and no file is lost.
    assert.match(await act("30", `banners:use:${db.bannerNumber(a.hash)}`), /is yours/);
    assert.equal(db.getBanner("30").hash, a.hash);
    assert.equal(db.getGalleryOf("30").length, 2);
    for (const one of [a, b]) assert.ok(existsSync(`data/banners/30-${one.hash}.png`));

    // Off the gallery, still on the profile; then off the profile, and the file goes.
    assert.match(await act("30", "banners:removeform", { what: [`gallery:${a.hash}`] }), /is still on your profile/);
    assert.ok(existsSync(`data/banners/30-${a.hash}.png`));
    await act("30", "banners:removeform", { what: ["worn:banner"] });
    assert.ok(!existsSync(`data/banners/30-${a.hash}.png`));
    assert.ok(existsSync(`data/banners/30-${b.hash}.png`));

    // What is in the gallery is not sent in again, and nobody has more than twenty.
    assert.match(await act("31", "banners:form", { file: file(630) }), /in the gallery already/);
    for (let n = 0; n < 19; n++) db.addToGallery({ user_id: "32", name: "x", hash: `full${n}`, ext: "png" }), db.bannerNumber(`full${n}`);
    assert.match(await act("32", "banners:form", { files: [file(640), file(650)] }), /look at it.*File 2: You have 20 banners/s);
});

test("a banner of the gallery is taken by its number", async t => {
    const real = globalThis.fetch;
    t.after(() => { globalThis.fetch = real; });
    let picture = png(600, 200);
    globalThis.fetch = async () => new Response(picture);
    const file = { url: "https://cdn.example/x.png", size: 100 };
    const add = async user => {
        await act(user, "banners:form", { file });
        const { hash } = db.getBannerRequests(user)[0];
        await act("2", `banners:yes:${user}:${hash}`, { team: true });
        return { hash, number: db.bannerNumber(hash) };
    };
    const a = await add("20");
    picture = png(610, 200);
    const b = await add("21");
    assert.equal(b.number, a.number + 1);

    // By the button, by the number with and without its sign; the post stays the first person's.
    assert.match(await act("22", `banners:use:${a.number}`), /is yours/);
    assert.match(await act("23", "banners:form", { number: `#${a.number}` }), /is yours/);
    assert.match(await act("23", "banners:form", { number: `${a.number}` }), /have it already/);
    assert.equal(db.getGalleryBanner(a.hash).user_id, "20");
    assert.ok(existsSync(`data/banners/22-${a.hash}.png`));
    assert.match(await act("24", "banners:form", { number: "999" }), /No such banner/);
    assert.match(await act("24", "banners:form", { number: "one" }), /Not a number/);
    assert.match(await act("24", "banners:form", { number: "" }), /One of the two/);
    assert.match(await act("24", "banners:form", { number: "1", file }), /One of the two/);
    assert.equal(db.getBanner("24"), undefined);

    // Somebody with a banner of their own keeps it in the gallery.
    assert.match(await act("21", `banners:use:${a.number}`), /is yours/);
    assert.match(await act("24", `banners:use:${b.number}`), /is yours/);

    // The owner takes it off: the others keep it, nobody new gets it. The team takes it from all.
    await act("20", "banners:removeform", { what: ["worn:banner", `gallery:${a.hash}`] });
    assert.equal(db.getBannersOf(a.hash).length, 3);
    assert.match(await act("24", `banners:use:${a.number}`), /No such banner/);
    const before = told.length;
    await act("2", `banners:downreason:20:${a.hash}`, { team: true, why: "not theirs" });
    assert.deepEqual(db.getBannersOf(a.hash), []);
    assert.equal(told.length - before, 3);
    assert.equal(db.bannerNumber(a.hash), a.number, "the number is never given to another one");
});

test("the banners of before keep their posts", () => {
    // What the migration in db.ts does, on rows as they were.
    const at = mkdtempSync(join(tmpdir(), "phoecord-bot-"));
    const old = `
        const { DatabaseSync } = await import("node:sqlite");
        const { mkdirSync } = await import("node:fs");
        mkdirSync("data");
        const d = new DatabaseSync("data/bot.sqlite3");
        d.exec(\`CREATE TABLE banners (user_id TEXT PRIMARY KEY, name TEXT NOT NULL, hash TEXT NOT NULL, ext TEXT NOT NULL, blob TEXT, thread_id TEXT);
            CREATE TABLE banner_requests (user_id TEXT PRIMARY KEY, name TEXT NOT NULL, hash TEXT NOT NULL, ext TEXT NOT NULL, message_id TEXT NOT NULL);
            INSERT INTO banners VALUES ('1', 'a', 'h1', 'gif', 'sha', 'post'), ('2', 'b', 'h1', 'gif', 'sha', NULL);
            INSERT INTO banner_requests VALUES ('3', 'c', 'h3', 'png', 'm3');\`);
        d.close();
        const db = await import(${JSON.stringify(new URL("../dist/db.js", import.meta.url).href)});
        console.log(JSON.stringify([db.getGallery(), db.getBannersOf("h1").map(b => b.blob), db.getBannerRequests("3")]));`;
    const [gallery, blobs, waiting] = JSON.parse(execFileSync(process.execPath, ["--no-warnings", "--input-type=module", "-e", old], { cwd: at, encoding: "utf8" }));
    assert.deepEqual(gallery, [{ hash: "h1", user_id: "1", name: "a", ext: "gif", thread_id: "post", kind: "banner", blob: null }]);
    assert.deepEqual(blobs, ["sha", "sha"]);
    assert.deepEqual(waiting, [{ user_id: "3", name: "c", hash: "h3", ext: "png", message_id: "m3", kind: "banner" }]);
});

test("a background for the whole profile goes the same way into a list of its own", async t => {
    const real = globalThis.fetch;
    t.after(() => { globalThis.fetch = real; });
    globalThis.fetch = async () => new Response(png(600, 1000));
    const file = { url: "https://cdn.example/x.png", size: 100 };
    assert.match(await act("40", "banners:formprofile", { file }), /Thank you/);
    const [r] = db.getBannerRequests("40");
    assert.equal(r.kind, "profile");
    assert.match(sent.at(-1), /A profile background waits/);
    await act("2", `banners:yes:40:${r.hash}`, { team: true });
    assert.equal(db.getWorn("profile", "40").hash, r.hash);
    assert.equal(db.getWorn("banner", "40"), undefined, "the banner is left alone");
    assert.match(threads.at(-1), /user_40 \(profile\)/);
    assert.match(posts.at(-1), /profile background by.*Use this background/s);
    const number = db.bannerNumber(r.hash);
    // Somebody else takes it from the gallery: as their background, not their banner.
    assert.match(await act("41", `banners:use:${number}`), /Profile background #\d+ is yours/);
    assert.equal(db.getWorn("profile", "41").hash, r.hash);
    assert.match(await act("40", "banners:remove"), /Take profile background #\d+ off my profile/);
    await act("40", "banners:removeform", { what: ["worn:profile"] });
    assert.equal(db.getWorn("profile", "40"), undefined);
    assert.ok(db.getGalleryBanner(r.hash), "it stays in the gallery");
});

test("the gallery goes out for the site: number, kind, file and post, and no author", () => {
    const list = JSON.parse(banners.galleryList([
        { hash: "aaaa0001", ext: "png", kind: "banner", thread_id: "t1", user_id: "5", name: "someone" },
        { hash: "aaaa0002", ext: "gif", kind: "profile", thread_id: null, user_id: "6", name: "other" },
    ]));
    assert.equal(list.version, 1);
    assert.equal(list.items.length, 2);
    for (const item of list.items) {
        assert.deepEqual(Object.keys(item).filter(k => !["number", "kind", "file", "post"].includes(k)), []);
        assert.match(item.file, /^gallery\/aaaa000[12]\.(png|gif)$/);
    }
    assert.ok(!JSON.stringify(list).includes("someone") && !JSON.stringify(list).includes('"5"'));
    assert.ok(list.items[0].number > list.items[1].number, "newest first");
    assert.match(list.items.find(i => i.kind === "banner").post, /\/t1$/);
});

test("a picture sent from PhoeCord in a direct message is the same request, from the author Discord names", async t => {
    const real = globalThis.fetch;
    t.after(() => { globalThis.fetch = real; });
    globalThis.fetch = async () => new Response(png(660, 240));
    const said = [];
    const dm = (user, content, { files = [], type = ChannelType.DM, bot = false } = {}) => ({
        content, client, author: { id: user, username: `user_${user}`, bot }, channel: { type },
        attachments: { size: files.length, first: () => files[0] }, reply: async b => void said.push(JSON.stringify(b)),
    });
    const file = { url: "https://cdn.example/x.png", size: 100 };
    assert.deepEqual(readClientMarker("[PhoeCord] set background"), { verb: "set", kind: "profile" });
    for (const content of ["hello", "[PhoeCord] set banner 5", "x [PhoeCord] set banner"]) assert.equal(await handleBannerDm(dm("50", content, { files: [file] })), false);
    assert.equal(await handleBannerDm(dm("50", "[PhoeCord] set banner", { files: [file], type: ChannelType.GuildText })), false);
    assert.equal(await handleBannerDm(dm("50", "[PhoeCord] set banner", { files: [file], bot: true })), false);
    assert.deepEqual(db.getBannerRequests("50"), []);

    await handleBannerDm(dm("50", "[PhoeCord] set banner"));
    assert.match(said.at(-1), /One picture/);
    await handleBannerDm(dm("50", "[PhoeCord] set banner", { files: [file] }));
    assert.match(said.at(-1), /Thank you/);
    assert.match(sent.at(-1), /sent from PhoeCord/);
    const [r] = db.getBannerRequests("50");
    assert.equal(r.kind, "banner");
    assert.equal(db.getBanner("50"), undefined, "nothing goes up without a yes");
    await handleBannerDm(dm("50", "[PhoeCord] set banner", { files: [file] }));
    assert.match(said.at(-1), /One moment/);

    // Removing takes back the one that waits, of that kind alone, and then the one that is up.
    await handleBannerDm(dm("50", "[PhoeCord] remove background"));
    assert.match(said.at(-1), /Nothing to remove/);
    assert.equal(db.getBannerRequests("50").length, 1);
    await handleBannerDm(dm("50", "[PhoeCord] remove banner"));
    assert.match(said.at(-1), /taken back/);
    assert.deepEqual(db.getBannerRequests("50"), []);
    db.setWorn("banner", { user_id: "50", name: "x", hash: r.hash, ext: "png", blob: null });
    await handleBannerDm(dm("50", "[PhoeCord] remove banner"));
    assert.equal(db.getBanner("50"), undefined);
});
