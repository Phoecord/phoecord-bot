// npm test: the reader of plugin packages (src/package.ts) and the list's edit, without Discord and GitHub.
import assert from "node:assert/strict";
import { test } from "node:test";
import { strToU8, zipSync } from "fflate";
import { clean, inspect, isNewer, Problem, readHeader, readLink, readManifest } from "../dist/package.js";

const GOOD = { id: "hello", name: "Hello", version: "1.0.0", description: "Says hello.", authors: ["you"], rights: ["kv"] };
const RELEASE = "https://github.com/you/hello/releases/download/v1.0.0/hello.zip";

test("links: only files on GitHub that do not change", () => {
    assert.deepEqual(readLink(" <https://github.com/you/hello> "), { kind: "repo", repo: "https://github.com/you/hello" });
    assert.equal(readLink("https://github.com/you/hello.git").repo, "https://github.com/you/hello");
    assert.equal(readLink("https://github.com/you/hello/releases/latest").kind, "repo");
    assert.equal(readLink(RELEASE).kind, "file");
    assert.equal(readLink(`https://raw.githubusercontent.com/you/hello/${"a".repeat(40)}/dist/x.js`).kind, "file");
    assert.equal(readLink("https://raw.githubusercontent.com/you/hello/main/plugins.json").kind, "list");
    for (const bad of [
        "http://github.com/you/hello", "https://github.com.evil.com/you/hello", "https://evil.com/x.zip", "https://github.com/you",
        "https://raw.githubusercontent.com/you/hello/main/x.js", "https://github.com/you/hello/blob/main/x.js", "https://github.com@evil.com/a/b", "",
    ]) assert.throws(() => readLink(bad), Problem, bad);
});

test("a .js header reads as PhoeCord reads it", () => {
    const m = readManifest(readHeader("\uFEFF// @ts-check\n/**\n * @name My Plugin\n * @version 1.2.0\n * @description Says hello,\n *   twice (mail me@example.com)\n * @author A B, C\n * @rights kv, fetch\n * @fetch api.example.com\n */\nexport default {}"));
    assert.deepEqual(m, { id: "my_plugin", name: "My Plugin", version: "1.2.0", description: "Says hello, twice (mail me@example.com)", authors: ["A B", "C"], rights: ["kv", "fetch"], fetch: ["api.example.com"] });
    assert.throws(() => readHeader("/** @name A\n * @right kv */"), /does not know/);
    assert.throws(() => readHeader("export default {}"), Problem);
});

test("a manifest with something wrong is refused", () => {
    assert.equal(readManifest(GOOD).id, "hello");
    for (const wrong of [{ id: "../x" }, { id: 5 }, { version: "1.0" }, { name: "" }, { description: undefined }, { rights: ["root"] }]) {
        assert.throws(() => readManifest({ ...GOOD, ...wrong }), Problem, JSON.stringify(wrong));
    }
    assert.equal(clean("a\nb\u202Ec", 10), "a b c");
    assert.equal(clean("x".repeat(20), 10).length, 10);
});

test("versions", () => {
    assert.ok(isNewer("1.10.0", "1.9.9") && isNewer("1.0.0", "1.0.0-beta") && isNewer("2.0.0-rc.1", "1.9.0"));
    assert.ok(!isNewer("1.0.0", "1.0.0") && !isNewer("1.0.0-beta", "1.0.0") && !isNewer("x", "1.0.0"));
});

/** `inspect` with GitHub played by `answers`: address to body, or to a redirect. */
async function play(answers, link) {
    const real = globalThis.fetch;
    globalThis.fetch = async url => {
        const a = answers[String(url)];
        if (a === undefined) return new Response("", { status: 404 });
        return a.to ? new Response(null, { status: 302, headers: { location: a.to } }) : new Response(a);
    };
    try { return await inspect(link, {}); } finally { globalThis.fetch = real; }
}
const TOML = `id = "hello"\nname = "Hello"\nversion = "1.0.0"\napi = 1\ndescription = "Says hello."\nrights = ["kv"]\n`;
const zip = files => Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)]))));

test("a repository's release becomes an entry", async () => {
    const answers = {
        "https://api.github.com/repos/you/hello/releases/latest": JSON.stringify({ assets: [{ name: "hello.zip", browser_download_url: RELEASE }, { name: "notes.txt", browser_download_url: "x" }] }),
        [RELEASE]: { to: "https://release-assets.githubusercontent.com/f" },
        "https://release-assets.githubusercontent.com/f": zip({ "hello/plugin.toml": TOML, "hello/plugin.wasm": "x" }),
    };
    const [{ entry }] = await play(answers, "https://github.com/you/hello");
    assert.equal(entry.id, "hello");
    assert.equal(entry.author, "you");
    assert.equal(entry.download, RELEASE);
    assert.match(entry.sha256, /^[0-9a-f]{64}$/);
    assert.ok(!("checked" in entry));
});

test("what can't be a plugin says why", async () => {
    await assert.rejects(play({}, "https://github.com/you/hello"), /can't find a release/);
    await assert.rejects(play({ [RELEASE]: { to: "https://evil.com/x" } }, RELEASE), /away from GitHub/);
    await assert.rejects(play({ [RELEASE]: "no zip" }, RELEASE), /not a zip/);
    await assert.rejects(play({ [RELEASE]: zip({ "plugin.toml": TOML }) }, RELEASE), /no `plugin.wasm`/);
    await assert.rejects(play({ [RELEASE]: zip({ "readme.md": "x" }) }, RELEASE), /no `plugin.toml`/);
});

test("a list: every plugin is read anew", async () => {
    const link = "https://raw.githubusercontent.com/you/hello/main/plugins.json";
    const listed = { id: "liar", sha256: "0".repeat(64), checked: true, download: RELEASE };
    const files = { [RELEASE]: zip({ "plugin.toml": TOML, "plugin.wasm": "x" }) };
    const [{ entry }] = await play({ ...files, [link]: JSON.stringify({ schema: 1, plugins: [listed] }) }, link);
    assert.equal(entry.id, "hello");
    assert.ok(!("checked" in entry));
    await assert.rejects(play({ ...files, [link]: JSON.stringify({ plugins: [listed, listed] }) }, link), /twice/);
    await assert.rejects(play({ [link]: "[" }, link), /not valid JSON/);
    await assert.rejects(play({ [link]: "null" }, link), /no plugins/);
});

test("a release with several plugins brings all of them", async () => {
    const at = n => `https://github.com/you/hello/releases/download/v1/${n}.zip`;
    const named = id => zip({ "plugin.toml": TOML.replace('"hello"', `"${id}"`), "plugin.wasm": "x" });
    const answers = {
        "https://api.github.com/repos/you/hello/releases/latest": JSON.stringify({ assets: ["one", "two"].map(n => ({ name: `${n}.zip`, browser_download_url: at(n) })) }),
        [at("one")]: named("one"), [at("two")]: named("two"),
    };
    assert.deepEqual((await play(answers, "https://github.com/you/hello")).map(f => f.entry.id), ["one", "two"]);
    await assert.rejects(play({ ...answers, [at("two")]: "broken" }, "https://github.com/you/hello"), /`two\.zip`: .*not a zip/);
    await assert.rejects(play({ ...answers, [at("two")]: named("one") }, "https://github.com/you/hello"), /twice/);
});
