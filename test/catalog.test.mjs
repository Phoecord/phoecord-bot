// npm test: "Make it built-in" and the posts' texts, with Discord and GitHub played and a database of its own.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

process.chdir(mkdtempSync(join(tmpdir(), "phoecord-bot-")));
const db = await import("../dist/db.js");
const { catalogPanel, handleCatalog, post, withEntries } = await import("../dist/catalog.js");

const DAY = 24 * 60 * 60 * 1000;
const entry = {
    id: "hello", name: "Hello", author: "you", description: "Says [hello](https://evil.com) to @everyone.", version: "1.0.0",
    download: "https://github.com/you/hello/releases/download/v1.0.0/hello.zip", sha256: "0".repeat(64), rights: ["rest"], repo: "https://github.com/you/hello",
};

/** Presses a button or picks from a menu as `user`; what the bot answered and sent, as text. */
async function press(user, customId, values) {
    const said = [];
    const say = async b => { said.push(JSON.stringify(b)); };
    const channel = { isSendable: () => true, send: async b => { await say(b); return { startThread: say }; } };
    await handleCatalog({
        user: { id: user }, customId, values, client: { channels: { fetch: async () => channel } },
        isModalSubmit: () => false, isButton: () => !values, isStringSelectMenu: () => !!values,
        reply: say, update: say, editReply: say, deferUpdate: async () => {},
    });
    return said.join("\n");
}

test("built-in: only the sender's own plugin, checked, after a week, once", async () => {
    assert.match(await press("1", "catalog:builtin"), /Nothing in the catalog yet/);

    db.addSubmission({ plugin_id: "hello", version: "1.0.0", user_id: "9", pull: 1 });
    db.closeSubmissions(1, "refused");
    db.addSubmission({ plugin_id: "hello", version: "1.0.0", user_id: "1", pull: 2 });
    db.closeSubmissions(2, "merged");
    const listed = { plugin_id: "hello", thread_id: "5", version: "1.0.0", checked: 1 };
    db.setPluginPost({ ...listed, listed_at: Date.now() - 6 * DAY });
    assert.match(await press("1", "catalog:builtin"), /Not yet.*after a week/s);
    assert.match(await press("9", "catalog:builtin"), /Nothing in the catalog yet/, "a refused submission makes nobody the author");

    db.setPluginPost({ ...listed, checked: 0, listed_at: Date.now() - 8 * DAY });
    assert.match(await press("1", "catalog:builtin"), /has checked/);
    db.setPluginPost({ ...listed, listed_at: Date.now() - 8 * DAY });
    assert.match(await press("1", "catalog:builtin"), /Which plugin/);
    assert.match(await press("1", "catalog:pick", ["hello"]), /GPL-3\.0-or-later/);

    const real = globalThis.fetch;
    const asked = [];
    globalThis.fetch = async (url, init) => {
        if (init.method === "POST") asked.push([String(url), JSON.parse(init.body)]);
        return Response.json(init.method === "POST"
            ? { number: 3, html_url: "https://github.com/x/issues/3" }
            : { sha: "s", content: Buffer.from(JSON.stringify({ schema: 1, plugins: [entry] })).toString("base64") });
    };
    try {
        assert.doesNotMatch(await press("9", "catalog:ask:hello"), /team knows/);
        assert.equal(asked.length, 0, "a forged button of somebody else asks nothing");
        const said = await press("1", "catalog:ask:hello");
        assert.match(said, /team knows/);
        assert.match(said, /Built-in: hello/);
        assert.match(asked[0][0], /\/issues$/);
        assert.match(asked[0][1].body, /@you:/);
        assert.match(await press("1", "catalog:ask:hello"), /asked already/);
        assert.equal(asked.length, 1);
    } finally {
        globalThis.fetch = real;
    }
});

test("a stranger's text makes no link and calls nobody", () => {
    const body = post(entry, "1");
    const words = JSON.stringify(body.components[0].toJSON());
    assert.ok(!words.includes("](https://evil.com)"), words);
    assert.deepEqual(body.allowedMentions.parse, []);
    assert.match(words, /not checked by PhoeCord/);
});

test("the list stays sorted, a new version loses its mark", () => {
    const now = withEntries([{ ...entry, checked: true }, { ...entry, id: "world" }], [{ ...entry, version: "1.0.1" }, { ...entry, id: "a" }]);
    assert.deepEqual(now.map(e => e.id), ["a", "hello", "world"]);
    assert.equal(now[1].checked, undefined);
    assert.equal(now[1].version, "1.0.1");
});

test("the panel fits into a message", () => {
    let n = 0;
    const walk = c => { n += c.content?.length ?? 0; (c.components ?? []).forEach(walk); };
    walk(catalogPanel().components[0].toJSON());
    assert.ok(n < 4000, String(n));
});
