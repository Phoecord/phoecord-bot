// npm test: "Make it built-in" and the posts' texts, with Discord and GitHub played and a database of its own.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChannelType } from "discord.js";
import { test } from "node:test";

process.env.CATALOG_GITHUB_TOKEN = "test";
process.chdir(mkdtempSync(join(tmpdir(), "phoecord-bot-")));
const db = await import("../dist/db.js");
const { catalogPanel, decide, handleCatalog, leaves, post, takeList, updatePosts } = await import("../dist/catalog.js");

const DAY = 24 * 60 * 60 * 1000;
const entry = {
    id: "hello", name: "Hello", author: "you", description: "Says [hello](https://evil.com) to @everyone.", version: "1.0.0",
    download: "https://github.com/you/hello/releases/download/v1.0.0/hello.zip", sha256: "0".repeat(64), rights: ["rest"], repo: "https://github.com/you/hello",
};

/** Presses a button or picks from a menu as `user`; what the bot answered and sent, as text. */
async function press(user, customId, values) {
    const said = [];
    const say = async b => { said.push(JSON.stringify(b)); };
    const channel = { isSendable: () => true, send: async b => { await say(b); return { startThread: async t => { await say(t); return { id: "77" }; } }; } };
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
    const listed = { plugin_id: "hello", thread_id: "5", version: "1.0.0", checked: 1, sender: "1" };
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
            : { content: Buffer.from(JSON.stringify(String(url).includes("source.json") ? { repo: "https://github.com/you/hello", commit: "c" } : { schema: 1, plugins: [entry] })).toString("base64") });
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
    const body = post(entry, "1", "listed");
    const words = JSON.stringify(body.components[0].toJSON());
    assert.ok(!words.includes("](https://evil.com)"), words);
    assert.deepEqual(body.allowedMentions.parse, []);
    assert.match(words, /not checked by PhoeCord/);
});

test("a new version takes the files away that are gone, and touches no other plugin", () => {
    const old = ["plugins/hello/plugin.js", "plugins/hello/old.js", "plugins/hello_two/plugin.js", "README.md"].map(path => ({ path, type: "blob" }));
    const files = new Map([["plugin.js", "new"], ["LICENSE", "MIT"]]);
    assert.deepEqual(leaves([...old, { path: "plugins/hello/src", type: "tree" }], [{ entry, files }]).map(l => [l.path, l.content ?? l.sha]), [
        ["plugins/hello/plugin.js", "new"], ["plugins/hello/LICENSE", "MIT"], ["plugins/hello/old.js", null],
    ]);
});

test("the list comes in by a pull request with a green check, and only the list", async () => {
    const real = globalThis.fetch;
    let did = [];
    let state = {};
    globalThis.fetch = async (url, init) => {
        const path = String(url).split("/phoecord-plugins/")[1];
        if (init.method !== "GET") {
            did.push(`${init.method} ${path}${init.body ? ` ${JSON.parse(init.body).state ?? ""}` : ""}`.trim());
            return init.method === "DELETE" ? new Response(null, { status: 204 }) : Response.json({ number: 4, html_url: "x" });
        }
        const [, answer] = Object.entries({
            "pulls?": state.open ? [{ number: 4, html_url: "x" }] : [], "compare/": state.ahead === undefined ? undefined : { ahead_by: state.ahead },
            "pulls/4/files": (state.files ?? ["plugins.json"]).map(filename => ({ filename })),
            "pulls/4": { head: { sha: "s" }, mergeable_state: state.mergeable }, "actions/runs": { total_count: state.runs ?? 1 },
        }).find(([k]) => path.startsWith(k)) ?? [];
        return answer === undefined ? new Response("", { status: 404 }) : Response.json(answer);
    };
    const run = async s => { did = []; state = s; await takeList(); return did; };
    try {
        assert.deepEqual(await run({}), [], "no branch");
        assert.deepEqual(await run({ ahead: 0 }), []);
        assert.deepEqual(await run({ ahead: 1 }), ["POST pulls"]);
        assert.deepEqual(await run({ open: true, mergeable: "blocked" }), [], "the check runs or is red");
        assert.deepEqual(await run({ open: true, mergeable: "blocked", runs: 0 }), ["PATCH pulls/4 closed", "PATCH pulls/4 open"]);
        assert.deepEqual(await run({ open: true, mergeable: "clean" }), ["PUT pulls/4/merge", "DELETE git/refs/heads/list"]);
        await assert.rejects(run({ open: true, mergeable: "clean", files: ["plugins.json", "scripts/check.py"] }), /more than the list/);
        assert.deepEqual(did, []);
    } finally {
        globalThis.fetch = real;
    }
});

test("the panel fits into a message", () => {
    let n = 0;
    const walk = c => { n += c.content?.length ?? 0; (c.components ?? []).forEach(walk); };
    walk(catalogPanel().components[0].toJSON());
    assert.ok(n < 4000, String(n));
});

/** A Discord where channels and threads remember what was written. */
function discord() {
    const threads = new Map();
    const make = first => {
        const t = {
            id: String(threads.size + 100), archived: false, said: [], tags: first.appliedTags, first: JSON.stringify(first.message ?? {}),
            isThread: () => true, send: async b => { t.archived = false; t.said.push(b); },
            setArchived: async v => { t.archived = v; }, setAppliedTags: async v => { t.tags = v; },
            fetchStarterMessage: async () => ({ edit: async b => { t.first = JSON.stringify(b); } }),
        };
        threads.set(t.id, t);
        return t;
    };
    const forum = { type: ChannelType.GuildForum, isThread: () => false, threads: { create: async o => make(o) } };
    const team = { isThread: () => false, isSendable: () => true, send: async () => ({ startThread: async () => make({}) }) };
    return { threads, client: { channels: { fetch: async id => threads.get(id) ?? (id === "1575710233802571898" ? forum : team) } } };
}

test("a decision comes with its reason to the team's thread and to the plugin's post", async () => {
    const { threads, client } = discord();
    const { config } = await import("../dist/config.js");
    const e = { ...entry, id: "fresh", name: "Fresh" };
    const team = await (await client.channels.fetch("team")).send().then(m => m.startThread());
    const forum = await (await client.channels.fetch("1575710233802571898")).threads.create({ message: post(e, "5", "waiting"), appliedTags: [] });
    db.addSubmission({ plugin_id: "fresh", version: "1.0.0", user_id: "5", pull: 7 });
    db.addReview({ pull: 7, plugins: [{ id: "fresh", version: "1.0.0" }], team_thread: team.id });
    db.setPluginPost({ plugin_id: "fresh", thread_id: forum.id, version: "1.0.0", checked: 0, listed_at: 0, sender: "5" });

    const real = globalThis.fetch;
    let issue = { state: "open" };
    let plugins = [];
    globalThis.fetch = async url => Response.json(
        String(url).includes("raw.githubusercontent.com") ? { schema: 1, plugins }
            : String(url).includes("/comments") ? [
                { body: "It sends your token away.", author_association: "OWNER", user: { login: "boss" } },
                { body: "No, take it!", author_association: "NONE", user: { login: "stranger" } },
            ] : issue);
    const saidIn = t => JSON.stringify(t.said);
    try {
        await decide(client);
        assert.equal(team.said.length + forum.said.length, 0, "an open one has no decision");
        assert.match(await press("6", "catalog:builtin"), /Nothing in the catalog yet/);
        assert.match(await press("5", "catalog:builtin"), /Nothing in the catalog yet/, "waiting is not in the catalog");

        issue = { state: "closed", closed_by: { login: "boss" }, html_url: "https://github.com/x/pull/7", pull_request: { merged_at: null } };
        await decide(client);
        for (const t of [team, forum]) {
            assert.match(saidIn(t), /ot accepted/);
            assert.match(saidIn(t), /sends your token away/);
            assert.doesNotMatch(saidIn(t), /take it/);
            assert.ok(t.archived);
        }
        assert.match(saidIn(forum), /<@5>/);
        assert.deepEqual(forum.said[0].allowedMentions, { parse: [] }, "nobody is pinged in the forum");
        assert.deepEqual(forum.tags, [config.catalog.tags.plugin, config.catalog.tags.refused]);
        await decide(client);
        assert.equal(forum.said.length, 1, "said once");

        // The next version is accepted: the same post gets the answer, then the install line.
        db.addSubmission({ plugin_id: "fresh", version: "1.0.1", user_id: "5", pull: 8 });
        db.addReview({ pull: 8, plugins: [{ id: "fresh", version: "1.0.1" }], team_thread: team.id });
        issue = { ...issue, pull_request: { merged_at: "today" } };
        await decide(client);
        assert.match(saidIn(forum), /1\.0\.1 is accepted/);
        plugins = [{ ...e, version: "1.0.1", checked: true }];
        await updatePosts(client);
        assert.match(forum.first, /phoecord install fresh/);
        assert.match(forum.first, /checked by PhoeCord/);
        assert.deepEqual(forum.tags, [config.catalog.tags.plugin, config.catalog.tags.listed]);
        assert.equal(db.getPluginPosts().filter(p => p.plugin_id === "fresh").length, 1);
        assert.ok(!forum.archived);
    } finally {
        globalThis.fetch = real;
    }
});

test("yes and no on the card: only the team, only a green check, once", async () => {
    const { threads, client } = discord();
    const { config } = await import("../dist/config.js");
    const team = await (await client.channels.fetch("team")).send().then(m => m.startThread());
    const cards = [];
    const fetchChannel = client.channels.fetch;
    client.channels.fetch = async id => (id === config.channels.reviews
        ? { isTextBased: () => true, isSendable: () => true, messages: { fetch: async m => ({ edit: async b => void cards.push(m + JSON.stringify(b)) }) } } : fetchChannel(id));
    const review = pull => {
        db.addSubmission({ plugin_id: "pressed", version: "1.0.0", user_id: "5", pull });
        db.addReview({ pull, plugins: [{ id: "pressed", version: "1.0.0" }], team_thread: team.id });
    };
    const act = async (customId, { staff = true, why } = {}) => {
        const said = [];
        const say = async b => void said.push(JSON.stringify(b));
        await handleCatalog({
            user: { id: "8" }, member: { roles: staff ? [config.roles.moderator] : [], permissions: "0" }, customId, client,
            isModalSubmit: () => !!why, isButton: () => !why, isStringSelectMenu: () => false, fields: { getTextInputValue: () => why },
            reply: say, editReply: say, showModal: say, deferReply: async () => {},
        });
        return said.join("\n");
    };
    const real = globalThis.fetch;
    let did = [], pr = { state: "open", mergeable_state: "blocked", head: { sha: "s", ref: "plugin/pressed" } }, merged = false, comments = [];
    globalThis.fetch = async (url, init) => {
        const path = String(url).split("/phoecord-plugins/")[1];
        if (init.method !== "GET") {
            did.push(`${init.method} ${path}`);
            if (init.method === "PUT") { assert.equal(JSON.parse(init.body).sha, "s"); pr = { ...pr, state: "closed" }; merged = true; }
            if (init.method === "PATCH") pr = { ...pr, state: "closed" };
            if (init.method === "POST") comments.push({ body: JSON.parse(init.body).body, author_association: "NONE", user: { login: "bot" } });
            return init.method === "DELETE" ? new Response(null, { status: 204 }) : Response.json({});
        }
        if (path.endsWith("/commits")) return Response.json([{}]);
        if (path.includes("/comments")) return Response.json(comments);
        if (path.startsWith("pulls/")) return Response.json(pr);
        return Response.json({ state: pr.state, closed_by: { login: "bot" }, html_url: "https://github.com/x/pull/20", pull_request: { merged_at: merged ? "today" : null } });
    };
    try {
        review(20);
        assert.match(await act("catalog:yes:20", { staff: false }), /For the team/);
        assert.match(await act("catalog:reason:20", { staff: false, why: "bad" }), /For the team/);
        assert.match(await act("catalog:yes:20"), /still running/);
        assert.deepEqual(did, []);
        pr.mergeable_state = "clean";
        assert.match(await act("catalog:yes:20"), /Done/);
        assert.deepEqual(did, ["PUT pulls/20/merge", "DELETE git/refs/heads/plugin/pressed"]);
        assert.match(cards[0], new RegExp(`^${team.id}.*Plugin accepted.*from <@5>, yes by <@8>`));
        assert.match(await act("catalog:yes:20"), /Too late/);

        review(21);
        [did, pr, merged] = [[], { ...pr, state: "open" }, false];
        assert.match(await act("catalog:no:21"), /Say no to this plugin/);
        assert.match(await act("catalog:reason:21", { why: "it reads @everyone" }), /Done/);
        assert.deepEqual(did, ["POST issues/21/comments", "PATCH issues/21"]);
        assert.ok(!comments[0].body.includes("@everyone"));
        assert.match(cards[1], /Plugin refused.*no by <@8>.*it reads/);
        assert.equal(cards.length, 2);
        assert.equal(threads.size, 1);
    } finally {
        globalThis.fetch = real;
    }
});
