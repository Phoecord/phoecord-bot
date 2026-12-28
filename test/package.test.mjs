// npm test: the reader of plugins' source (src/package.ts), with GitHub played.
import assert from "node:assert/strict";
import { test } from "node:test";
import { strToU8, zipSync } from "fflate";
import { clean, inspect, isNewer, newer, Problem, readHeader, readLink, readManifest } from "../dist/package.js";

const GOOD = { id: "hello", name: "Hello", version: "1.0.0", description: "Says hello.", authors: ["you"], rights: ["kv"] };
const REPO = "https://github.com/you/hello";
const API = "https://api.github.com/repos/you/hello";
const SHA = "a".repeat(40);

test("links: a repository on GitHub, or a place in one", () => {
    for (const same of [REPO, ` <${REPO}> `, `${REPO}.git`, `${REPO}/`, `${REPO}/releases/latest`]) {
        assert.deepEqual(readLink(same), { repo: REPO, path: "" }, same);
    }
    assert.deepEqual(readLink(`${REPO}/releases/download/v1.0.0/hello.zip`), { repo: REPO, ref: "v1.0.0", path: "" });
    assert.deepEqual(readLink(`${REPO}/releases/tag/v1.0.0`), { repo: REPO, ref: "v1.0.0", path: "" });
    assert.deepEqual(readLink(`${REPO}/tree/main/plugins/one`), { repo: REPO, ref: "main", path: "plugins/one" });
    assert.deepEqual(readLink(`${REPO}/blob/main/x.js`), { repo: REPO, ref: "main", path: "x.js" });
    for (const bad of [
        "http://github.com/you/hello", "https://github.com.evil.com/you/hello", "https://evil.com/x.zip", "https://github.com/you",
        "https://raw.githubusercontent.com/you/hello/main/x.js", "https://github.com@evil.com/a/b", `${REPO}/tree/%E0%A4%A`, "",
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

const zip = files => Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [`you-hello-aaaaaaa/${k}`, typeof v === "string" ? strToU8(v) : v]))));

/** `what()` with GitHub played: a repository with `files`, and answers of its own. */
async function play(files, what, more = {}) {
    const answers = {
        [API]: JSON.stringify({ html_url: REPO, full_name: "you/hello", default_branch: "main" }),
        [`${API}/commits/main`]: JSON.stringify({ sha: SHA }),
        [`${API}/zipball/${SHA}`]: { to: "https://codeload.github.com/f" },
        "https://codeload.github.com/f": zip(files),
        ...more,
    };
    const real = globalThis.fetch;
    globalThis.fetch = async url => {
        const a = answers[String(url)];
        if (a === undefined) return new Response("", { status: 404 });
        return a.to ? new Response(null, { status: 302, headers: { location: a.to } }) : new Response(a);
    };
    try { return await what(); } finally { globalThis.fetch = real; }
}
const look = (files, link = REPO, more) => play(files, () => inspect(link, {}), more);

const TOML = `id = "hello"\nname = "Hello"\nversion = "1.0.0"\napi = 1\ndescription = "Says hello."\nrights = ["kv"]\n`;
const RUST = { "plugin.toml": TOML, "Cargo.toml": "[package]", "Cargo.lock": "lock", "src/lib.rs": "code", "README.md": "Hello", LICENSE: "MIT" };
const JS = "/**\n * @name One\n * @version 1.0.0\n * @description Does one thing.\n * @events MESSAGE_CREATE\n */\nexport default {}\n";

test("a repository's source becomes the plugin's folder, without builds and pictures", async () => {
    const [f] = await look({
        ...RUST, "plugin.wasm": new Uint8Array([0, 97, 115, 109]), "logo.png": new Uint8Array([137, 80, 0]),
        "target/x.d": "build", ".github/workflows/build.yml": "on: push", "i18n/en.ftl": "a = b",
    });
    assert.deepEqual(f.entry, { id: "hello", name: "Hello", author: "you", description: "Says hello.", version: "1.0.0", rights: ["kv"], repo: REPO });
    assert.deepEqual([...f.files.keys()].sort(), ["Cargo.lock", "Cargo.toml", "LICENSE", "README.md", "i18n/en.ftl", "plugin.toml", "source.json", "src/lib.rs"]);
    assert.deepEqual(JSON.parse(f.files.get("source.json")), { repo: REPO, commit: SHA });
});

test("the latest release goes before the newest commit", async () => {
    const old = "b".repeat(40);
    const [f] = await look(RUST, REPO, {
        [`${API}/releases/latest`]: JSON.stringify({ tag_name: "v1" }), [`${API}/commits/v1`]: JSON.stringify({ sha: old }),
        [`${API}/zipball/${old}`]: zip({ ...RUST, "plugin.toml": TOML.replace("1.0.0", "0.9.0") }),
    });
    assert.equal(f.entry.version, "0.9.0");
    assert.equal(f.origin.commit, old);
});

test("several plugins in one repository, with its licence for all", async () => {
    const files = { "README.md": "All", "LICENSE.md": "MIT", "one.js": JS, "tools/build.js": "/* no plugin */", ...Object.fromEntries(Object.entries(RUST).filter(([k]) => k !== "LICENSE").map(([k, v]) => [`rs/${k}`, v])) };
    const found = await look(files);
    assert.deepEqual(found.map(f => f.entry.id).sort(), ["hello", "one"]);
    const js = found.find(f => f.entry.id === "one");
    assert.deepEqual([...js.files.keys()].sort(), ["LICENSE", "README.md", "plugin.js", "source.json"]);
    const rust = found.find(f => f.entry.id === "hello");
    assert.equal(rust.files.get("LICENSE"), "MIT");
    assert.equal(rust.files.get("README.md"), "Hello");
    assert.equal(JSON.parse(rust.files.get("source.json")).path, "rs");
    assert.deepEqual((await look(files, `${REPO}/tree/main/rs`)).map(f => f.entry.id), ["hello"]);
    await assert.rejects(look({ ...files, "two.js": JS }), /twice/);
    await assert.rejects(look({ ...files, "one.js": JS.replace("1.0.0", "1") }), /`one\.js`: .*version/);
});

test("what can't be a plugin says why", async () => {
    const without = name => Object.fromEntries(Object.entries(RUST).filter(([k]) => k !== name));
    await assert.rejects(look({ "x.txt": "x" }), /no plugin there/);
    await assert.rejects(look(without("LICENSE")), /no licence/);
    await assert.rejects(look(without("README.md")), /no `README\.md`/);
    await assert.rejects(look(without("Cargo.lock")), /`Cargo\.lock` is missing/);
    await assert.rejects(look(without("Cargo.toml")), /Beside `plugin\.toml`/);
    await assert.rejects(look({ ...RUST, "plugin.toml": "id =" }), /can't be read/);
    await assert.rejects(look({ ...RUST, "big.txt": "x".repeat(1_500_000), "big2.txt": "x".repeat(1_500_000) }), /more than/);
    await assert.rejects(look(RUST, REPO, { [API]: undefined }), /nothing under that link/);
    await assert.rejects(look(RUST, REPO, { [`${API}/zipball/${SHA}`]: { to: "https://evil.com/x" } }), /away from GitHub/);
});

test("a new version is read only when something changed", async () => {
    assert.equal(await play(RUST, () => newer("hello", { repo: REPO, commit: SHA }, {})), undefined);
    const f = await play({ "bad/plugin.toml": "id =", ...Object.fromEntries(Object.entries(RUST).map(([k, v]) => [`rs/${k}`, v])) },
        () => newer("hello", { repo: REPO, commit: "b".repeat(40), path: "rs" }, {}));
    assert.equal(f.entry.id, "hello");
});
