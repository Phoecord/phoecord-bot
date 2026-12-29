// The catalog of community plugins. "Add a plugin" in #plugins takes a link to GitHub, reads the source behind it and
// opens a pull request that copies it into plugins/<id>/ of the public repository config.catalog.repo. A person of the
// team reads the code and says yes or no. GitHub Actions builds it there and writes the new list on the branch `list`, which
// comes into main as a pull request with a green check ([takeList]). Then the plugin gets a post in the forum.
// New versions are looked for in the authors' own repositories and come as pull requests too.
//
// No code gets in without a person: the bot merges a plugin only for somebody of the team who pressed "Yes" on its card in
// #plugin-reviews, and only what the card was about. GitHub's rules on main hold for it as well.
import {
    ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, LabelBuilder, ModalBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle,
    escapeMarkdown, type ButtonInteraction, type Client, type Interaction, type ModalSubmitInteraction, type StringSelectMenuInteraction,
} from "discord.js";
import { COLOR, COLOR_BAD, COLOR_OK, COLOR_WARN, config } from "./config.js";
import {
    addBuiltinRequest, addReview, addSubmission, closeBuiltinRequest, closeSubmissions, getBan, getBuiltinRequest,
    getOpenBuiltinRequests, getOpenSubmissions, getPluginPosts, getReviews, getSender, removePluginPost, removeReview,
    setPluginPost, type PluginPost, type Review,
} from "./db.js";
import { clean, inspect, isNewer, newer, Problem, RISKY, type Entry, type Found, type Listed, type Origin } from "./package.js";
import { card, clip, container, isStaff, linkButton, reasonForm, row, separator, text, v2 } from "./util.js";

const enum Id {
    Add = "catalog:add",
    Form = "catalog:form",
    Send = "catalog:send",
    Cancel = "catalog:cancel",
    Builtin = "catalog:builtin",
    Pick = "catalog:pick",
    /** With the plugin's id after it. */
    Ask = "catalog:ask:",
    /** The team's answer, with the pull request's number after it. */
    Yes = "catalog:yes:",
    No = "catalog:no:",
    Reason = "catalog:reason:",
}

/** The button that marks the panel's message ([panels.ts]). */
export const CATALOG_BUTTON: string = Id.Add;

const REPO_URL = `https://github.com/${config.catalog.repo}`;
const GUIDE = `${config.site}/guides/share-a-plugin`;

/** What each right means to a person. */
const MEANING: Record<string, string> = {
    kv: "keeps data of its own",
    notify: "shows notifications",
    guilds: "reads which servers and emoji you have",
    emit_dispatch: "shows things in your Discord only",
    data: "writes a file of its own",
    plugins: "switches other plugins on and off",
    fetch: "goes to other websites",
    rest: "reads and acts on Discord as you",
    emit_send: "sends to Discord as you",
};

// ---------------------------------------------------------------------------------------------------------------------
// The panel

export function catalogPanel() {
    const c = container(COLOR).addTextDisplayComponents(
        text("# Plugins from everyone"),
        text("PhoeCord has one catalog for plugins made by its users. Add yours here, and everybody can install it from the PhoeCord window and gets its new versions with one click."),
        text("-# Общий каталог плагинов, которые делают пользователи. Добавь свой, и его сможет поставить любой прямо из окна PhoeCord."),
    );
    separator(c, true);
    c.addTextDisplayComponents(
        text("## How to add a plugin"),
        text([
            "1. Put the plugin's code on GitHub, with a `README.md` and a `LICENSE`.",
            "2. Press **Add a plugin** and paste the link to the repository.",
            "3. I read it and show you what I found. Press **Send it** if it is right.",
            "4. Your plugin gets a post in <#" + config.channels.pluginSubmissions + ">. Somebody of the team reads the code, and the answer comes there.",
        ].join("\n")),
        text("-# Выложи код плагина на GitHub, нажми **Add a plugin** и вставь ссылку. Собирать файл не нужно. Мы прочитаем код, ответ придёт в пост плагина на форуме."),
    );
    separator(c);
    c.addTextDisplayComponents(
        text("## Good to know"),
        text([
            "- **Your code is copied** into the catalog, and GitHub builds from it what people install. So they get exactly what we have read.",
            "- **New versions:** raise the `version` on GitHub, and make a release if you use them. I find it within a few hours.",
            "- **Rights:** ask only for those your plugin needs. The more it can do, the longer we read.",
            "- **Themes** are not part of the catalog yet: make a post in <#" + config.channels.pluginSubmissions + ">.",
        ].join("\n")),
        text("-# Новую версию бот найдёт сам, нажимать ничего не нужно."),
    );
    separator(c);
    c.addTextDisplayComponents(
        text("## From the catalog into PhoeCord"),
        text("A good plugin can become part of PhoeCord itself, with your name on it. After a week in the catalog press **Make it built-in**, and the team decides."),
        text("-# Через неделю в каталоге можно попросить сделать плагин встроенным: кнопка **Make it built-in**. Решает команда, имя автора остаётся."),
    );
    c.addActionRowComponents(row(
        new ButtonBuilder().setCustomId(Id.Add).setStyle(ButtonStyle.Primary).setLabel("Add a plugin").setEmoji("🧩"),
        new ButtonBuilder().setCustomId(Id.Builtin).setStyle(ButtonStyle.Secondary).setLabel("Make it built-in"),
        linkButton("How to share a plugin", GUIDE),
        linkButton("The catalog", REPO_URL),
    ));
    return v2(c);
}

// ---------------------------------------------------------------------------------------------------------------------
// The form and the answer

/** Text of a stranger's package, safe inside a message: no markdown, no links, no mentions. */
const safe = (s: string) => escapeMarkdown(s, { maskedLink: true, heading: true, bulletedList: true, numberedList: true })
    .replace(/[<>@#[\]]/g, "\\$&").replace(/:\/\//g, ":\u200b//");

const rightsOf = (e: Entry) => (e.rights.length
    ? e.rights.map(r => `- \`${r}\`: ${MEANING[r] ?? "unknown"}`).join("\n")
    : "- none");

function describe(f: Pick<Found, "entry" | "fetch">): string {
    const e = f.entry;
    return [
        `### ${safe(e.name)} ${e.version}`,
        safe(e.description),
        `-# by ${safe(e.author)} · id \`${e.id}\` · <${e.repo}>`,
        `**Asks for**\n${rightsOf(e)}`,
        ...(f.fetch.length ? [`**Websites**: ${f.fetch.slice(0, 10).map(h => `\`${h.replace(/`/g, "")}\``).join(", ")}`] : []),
    ].join("\n");
}

const form = () => new ModalBuilder().setCustomId(Id.Form).setTitle("Add a plugin").addLabelComponents(
    new LabelBuilder()
        .setLabel("Link on GitHub")
        .setDescription("The repository, or one folder in it.")
        .setTextInputComponent(new TextInputBuilder().setCustomId("link").setStyle(TextInputStyle.Short)
            .setPlaceholder("https://github.com/you/your-plugin").setMinLength(10).setMaxLength(300).setRequired(true)),
);

/** What a person was shown and has not sent yet; gone after a while. */
const drafts = new Map<string, { found: Found[]; at: number }>();
const DRAFT_MS = 15 * 60 * 1000;
const COOLDOWN_MS = 20 * 1000;
const OPEN_MOST = 5;
const lastTry = new Map<string, number>();
const sending = new Set<string>();

async function read(i: ModalSubmitInteraction) {
    const wait = (lastTry.get(i.user.id) ?? 0) + COOLDOWN_MS - Date.now();
    if (wait > 0) return void await i.reply(card("One moment", `Try again in ${Math.ceil(wait / 1000)} seconds.`, COLOR_WARN, [], true));
    lastTry.set(i.user.id, Date.now());
    await i.deferReply({ flags: 64 });
    try {
        const found = await inspect(i.fields.getTextInputValue("link"), api());
        const plugins = await list();
        const waiting = getOpenSubmissions();
        for (const { entry } of found) {
            if (waiting.some(s => s.plugin_id === entry.id && s.user_id !== i.user.id)) throw new Problem(`Somebody else has sent in \`${entry.id}\`, and it waits for its review.`);
            const there = plugins.find(p => p.id === entry.id);
            if (!there) continue;
            if ((await originOf(entry.id))?.repo.toLowerCase() !== entry.repo.toLowerCase()) throw new Problem(`The id \`${entry.id}\` belongs to another plugin of the catalog. Give yours a different one.`);
            if (!isNewer(entry.version, there.version)) throw new Problem(`\`${entry.id}\` is in the catalog already, with version ${there.version}. Raise the version for an update.`);
        }
        drafts.set(i.user.id, { found, at: Date.now() });
        const c = container(COLOR).addTextDisplayComponents(
            text(found.length > 1 ? `## ${found.length} plugins` : "## Is this right?"),
            text(clip(found.map(describe).join("\n"), 3400)),
        );
        separator(c);
        c.addTextDisplayComponents(text("-# A copy of the source goes into the public catalog on GitHub, under its own licence. Your Discord name does not, but the plugin's post in our forum mentions you."));
        c.addActionRowComponents(row(
            new ButtonBuilder().setCustomId(Id.Send).setStyle(ButtonStyle.Success).setLabel("Send it"),
            new ButtonBuilder().setCustomId(Id.Cancel).setStyle(ButtonStyle.Secondary).setLabel("Not yet"),
        ));
        await i.editReply({ components: [c], flags: 32768 });
    } catch (err) {
        if (!(err instanceof Problem)) console.error("catalog: a link was not read:", err);
        const why = err instanceof Problem ? err.message : "GitHub did not answer as it should. Try again in a few minutes.";
        await i.editReply({ components: card("Not yet", `${why}\n\nHow it should look: ${GUIDE}`, COLOR_WARN).components, flags: 32768 });
    }
}

async function send(i: ButtonInteraction) {
    const draft = drafts.get(i.user.id);
    if (!draft || Date.now() - draft.at > DRAFT_MS) {
        return void await i.update({ components: card("That took too long", "Press **Add a plugin** once more.", COLOR_WARN).components });
    }
    if (new Set(getOpenSubmissions().filter(s => s.user_id === i.user.id).map(s => s.pull)).size >= OPEN_MOST) {
        return void await i.update({ components: card("Let us read first", `${OPEN_MOST} of yours are waiting already.`, COLOR_WARN).components });
    }
    if (sending.has(i.user.id)) return void await i.deferUpdate();
    sending.add(i.user.id);
    drafts.delete(i.user.id);
    await i.deferUpdate();
    try {
        const pull = await openPull(draft.found);
        if (!pull) return void await i.editReply({ components: card("It is waiting already", "This version was sent in before. Somebody will read it.", COLOR_WARN).components });
        for (const { entry } of draft.found) addSubmission({ plugin_id: entry.id, version: entry.version, user_id: i.user.id, pull: pull.number });
        await i.editReply({ components: card("Thank you", `It waits for its review: ${pull.html_url}\nThe answer comes to its post in <#${config.channels.pluginSubmissions}>, with a mention.`, COLOR_OK).components });
        await callReviewers(i.client, draft.found, pull, `<@${i.user.id}>`);
        for (const { entry } of draft.found) {
            await openPost(i.client, entry, i.user.id).catch(err => console.error(`catalog: no post for ${entry.id}:`, err));
        }
    } catch (err) {
        console.error("catalog: not sent:", err);
        await i.editReply({ components: card("That did not work", "The plugin was not sent. Try again later; if it stays like this, tell us in <#" + config.channels.support + ">.", COLOR_BAD).components });
    } finally {
        sending.delete(i.user.id);
    }
}

export async function handleCatalog(i: Interaction): Promise<boolean> {
    if (i.isModalSubmit() && i.customId === Id.Form) {
        await read(i);
        return true;
    }
    if (i.isStringSelectMenu() && i.customId === Id.Pick) {
        await pick(i);
        return true;
    }
    if (i.isModalSubmit() && i.customId.startsWith(Id.Reason)) {
        await refuse(i, Number(i.customId.slice(Id.Reason.length)));
        return true;
    }
    if (!i.isButton()) return false;
    if (i.customId.startsWith(Id.Yes)) {
        await accept(i, Number(i.customId.slice(Id.Yes.length)));
        return true;
    }
    if (i.customId.startsWith(Id.No)) {
        const pull = Number(i.customId.slice(Id.No.length));
        if (await answerable(i, pull)) await i.showModal(reasonForm(Id.Reason + pull, "Say no to this plugin"));
        return true;
    }
    if (i.customId === Id.Builtin) {
        await i.reply(builtinCard(i.user.id));
        return true;
    }
    if (i.customId.startsWith(Id.Ask)) {
        await ask(i, i.customId.slice(Id.Ask.length));
        return true;
    }
    if (i.customId === Id.Add) {
        if (getBan(i.user.id)) await i.reply(card("You can't send plugins", "A moderator has blocked you from writing to the team.", COLOR_BAD, [], true));
        else await i.showModal(form());
        return true;
    }
    if (i.customId === Id.Send) {
        await send(i);
        return true;
    }
    if (i.customId === Id.Cancel) {
        drafts.delete(i.user.id);
        await i.update({ components: card("Not sent", "Come back when it is ready.", COLOR).components });
        return true;
    }
    return false;
}

/** The message in #plugin-reviews: a plugin waits for somebody to read it. */
async function callReviewers(client: Client, found: Found[], pull: Pull, from: string) {
    const risky = [...new Set(found.flatMap(f => f.entry.rights))].filter(r => RISKY.includes(r));
    const c = container(risky.length ? COLOR_WARN : COLOR).addTextDisplayComponents(
        text(found.length > 1 ? `## ${found.length} plugins wait for their answer` : "## A plugin waits for its answer"),
        text(`From ${from}`),
        text(clip(found.map(describe).join("\n"), 3000)),
    );
    if (risky.length) c.addTextDisplayComponents(text(`**Read this one closely:** ${risky.map(r => `it ${MEANING[r]}`).join(", ")}.`));
    c.addTextDisplayComponents(text(config.catalog.reviewers.map(r => `<@${r}>`).join(" ")));
    c.addActionRowComponents(row(
        new ButtonBuilder().setCustomId(Id.Yes + pull.number).setStyle(ButtonStyle.Success).setLabel("Yes"),
        new ButtonBuilder().setCustomId(Id.No + pull.number).setStyle(ButtonStyle.Danger).setLabel("No"),
        linkButton("Read the code", `${pull.html_url}/files`),
        linkButton("Source", found[0]!.entry.repo),
    ));
    const thread = await tellTeam(client, `Review: ${found.map(f => `${f.entry.id} ${f.entry.version}`).join(", ")}`, c);
    addReview({ pull: pull.number, plugins: found.map(f => ({ id: f.entry.id, version: f.entry.version })), team_thread: thread });
}

/** A card in #plugin-reviews, with a thread under it to talk about this one plugin; the thread's id. */
async function tellTeam(client: Client, title: string, c: ReturnType<typeof container>): Promise<string | null> {
    const ch = await client.channels.fetch(config.channels.reviews).catch(() => null);
    if (!ch?.isSendable()) {
        console.error("catalog: I can't write in the reviews channel");
        return null;
    }
    return await ch.send({ ...v2(c), allowedMentions: { parse: [], users: [...config.catalog.reviewers] } })
        .then(m => m.startThread({ name: clean(title, 100), autoArchiveDuration: 10080 }))
        .then(t => t.id)
        .catch(err => {
            console.error("catalog: the team not told:", err);
            return null;
        });
}

// ---------------------------------------------------------------------------------------------------------------------
// "Make it built-in"

/** The person's plugins in the catalog, and why one can't be asked for yet. */
function ownPlugins(userId: string) {
    return getPluginPosts().filter(p => p.listed_at && getSender(p.plugin_id) === userId).map(p => {
        const from = p.listed_at + config.catalog.builtinAfterMs;
        const issue = getBuiltinRequest(p.plugin_id);
        const wait = issue ? `asked already: ${issue}`
            : Date.now() < from ? `from <t:${Math.ceil(from / 1000)}:D>, after a week in the catalog`
                : !p.checked ? "after the team has checked its current version" : undefined;
        return { id: p.plugin_id, wait };
    });
}

function builtinCard(userId: string) {
    const own = ownPlugins(userId);
    if (!own.length) return card("Nothing in the catalog yet", "Add your plugin first. After a week in the catalog you can ask to have it built into PhoeCord.", COLOR_WARN, [], true);
    const ready = own.filter(p => !p.wait).slice(0, 25);
    const waiting = own.filter(p => p.wait).slice(0, 20).map(p => `- \`${p.id}\`: ${p.wait}`);
    const c = container(ready.length ? COLOR : COLOR_WARN).addTextDisplayComponents(text(ready.length ? "## Which plugin?" : "## Not yet"));
    if (waiting.length) c.addTextDisplayComponents(text(waiting.join("\n")));
    if (ready.length) {
        c.addActionRowComponents(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
            new StringSelectMenuBuilder().setCustomId(Id.Pick).setPlaceholder("Pick one").addOptions(ready.map(p => ({ value: p.id, label: p.id }))),
        ));
    }
    return v2(c, true);
}

async function pick(i: StringSelectMenuInteraction) {
    const id = i.values[0]!;
    await i.update({
        components: card(`Build \`${id}\` into PhoeCord?`, [
            "The team decides. If the answer is yes:",
            "- your code becomes part of PhoeCord, under PhoeCord's licence (GPL-3.0-or-later), and we may change it",
            "- you are named as its author",
            "- it leaves the catalog, and everybody gets it with PhoeCord",
            "",
            "I open a public issue on GitHub. Write there from the account that owns the repository that you agree.",
        ].join("\n"), COLOR, [
            new ButtonBuilder().setCustomId(`${Id.Ask}${id}`).setStyle(ButtonStyle.Success).setLabel("Ask the team"),
            new ButtonBuilder().setCustomId(Id.Cancel).setStyle(ButtonStyle.Secondary).setLabel("Not now"),
        ]).components,
    });
}

async function ask(i: ButtonInteraction, id: string) {
    if (sending.has(i.user.id)) return void await i.deferUpdate();
    if (!ownPlugins(i.user.id).some(p => p.id === id && !p.wait)) {
        return void await i.update({ components: builtinCard(i.user.id).components });
    }
    sending.add(i.user.id);
    await i.deferUpdate();
    try {
        const e = (await list()).find(p => p.id === id);
        if (!e) return void await i.editReply({ components: card("Not in the catalog", "This plugin is not in the catalog any more.", COLOR_WARN).components });
        const from = (await originOf(id))?.repo;
        const owner = from?.split("/")[3];
        const issue = await github<Pull>("POST", "issues", {
            title: `Build ${e.id} into PhoeCord`,
            labels: [config.catalog.builtinLabel],
            assignees: config.catalog.assignees,
            body: `The author asks to have this plugin built into PhoeCord.

- Source: ${e.repo}${from ? `, from ${from}` : ""}
- Version: ${e.version}
- Rights: ${e.rights.map(r => `\`${r}\``).join(", ") || "none"}

${owner ? `@${owner}: this` : "This"} was asked through PhoeCord's Discord, which does not prove who owns the repository. Please write here that you agree: the code becomes part of PhoeCord under GPL-3.0-or-later and may be changed, you are named as the author, and the plugin leaves the catalog.

- [ ] The owner of the repository agreed in this issue.
- [ ] People use it, and it fits PhoeCord.
- [ ] Nothing built in does the same.
`,
        });
        await i.editReply({ components: card("The team knows", `Now say on GitHub that you agree: ${issue.html_url}`, COLOR_OK).components });
        const c = container(COLOR).addTextDisplayComponents(
            text("## An author wants a plugin built in"),
            text(`From <@${i.user.id}>`),
            text(describe({ entry: e, fetch: [] })),
            text(config.catalog.reviewers.map(r => `<@${r}>`).join(" ")),
        );
        c.addActionRowComponents(row(linkButton("Issue", issue.html_url), linkButton("Source", e.repo)));
        addBuiltinRequest(id, i.user.id, issue.html_url, await tellTeam(i.client, `Built-in: ${e.id}`, c));
    } catch (err) {
        console.error("catalog: built-in not asked:", err);
        await i.editReply({ components: card("That did not work", "Nothing was sent. Try again later.", COLOR_BAD).components });
    } finally {
        sending.delete(i.user.id);
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// GitHub

interface Pull { number: number; html_url: string }
interface List { plugins: Listed[] }

const api = (): Record<string, string> => ({
    Accept: "application/vnd.github+json",
    ...(config.catalog.githubToken ? { Authorization: `Bearer ${config.catalog.githubToken}` } : {}),
});

class GitHubError extends Error {
    constructor(readonly status: number, path: string) { super(`GitHub answered ${status} to ${path}`); }
}

async function github<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`https://api.github.com/repos/${config.catalog.repo}/${path}`, {
        method,
        headers: { ...api(), "User-Agent": "phoecord-bot" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new GitHubError(res.status, `${method} ${path}`);
    return (res.status === 204 ? undefined : await res.json()) as T;
}

/** A file on main, nothing when it is not there. */
async function file<T>(path: string): Promise<T | undefined> {
    try {
        const { content } = await github<{ content: string }>("GET", `contents/${path}?ref=main`);
        return JSON.parse(Buffer.from(content, "base64").toString("utf8")) as T;
    } catch (err) {
        if (err instanceof GitHubError && err.status === 404) return undefined;
        throw err;
    }
}

const list = async (): Promise<Listed[]> => (await file<List>("plugins.json"))?.plugins ?? [];
const originOf = (id: string) => file<Origin>(`plugins/${id}/source.json`);

interface Leaf { path: string; mode: string; type: string; sha: string }

/** What a commit has to change: the plugin's files, and those of its last version that are gone. */
export function leaves(old: Pick<Leaf, "path" | "type">[], found: Found[]) {
    return found.flatMap(({ entry, files }) => {
        const top = `plugins/${entry.id}/`;
        return [
            ...[...files].map(([n, content]) => ({ path: top + n, mode: "100644", type: "blob", content })),
            ...old.filter(o => o.type === "blob" && o.path.startsWith(top) && !files.has(o.path.slice(top.length)))
                .map(o => ({ path: o.path, mode: "100644", type: "blob", sha: null })),
        ];
    });
}

/** A pull request with the source; nothing when these versions have one already, open or refused. */
async function openPull(found: Found[]): Promise<Pull | undefined> {
    const entries = found.map(f => f.entry);
    const now = await list();
    const what = entries.map(e => `${e.id} ${e.version}`).join(", ");
    const branch = `plugin/${entries.map(e => `${e.id}-${e.version}`).join("_").slice(0, 120)}`;
    const title = clip(`${entries.some(e => now.some(p => p.id === e.id)) ? "Update" : "Add"} ${what}`, 200);
    const main = (await github<{ object: { sha: string } }>("GET", "git/ref/heads/main")).object.sha;
    const { tree: base } = await github<{ tree: { sha: string } }>("GET", `git/commits/${main}`);
    const { tree: old } = await github<{ tree: Leaf[] }>("GET", `git/trees/${base.sha}?recursive=1`);
    const tree = await github<{ sha: string }>("POST", "git/trees", { base_tree: base.sha, tree: leaves(old, found) });
    const commit = await github<{ sha: string }>("POST", "git/commits", { message: title, tree: tree.sha, parents: [main] });
    try {
        await github("POST", "git/refs", { ref: `refs/heads/${branch}`, sha: commit.sha });
    } catch (err) {
        if (err instanceof GitHubError && err.status === 422) return undefined;
        throw err;
    }
    try {
        const pull = await github<Pull>("POST", "pulls", { title, head: branch, base: "main", body: pullBody(now, found) });
        await github("POST", `issues/${pull.number}/labels`, { labels: [config.catalog.label] }).catch(err => console.error("catalog: no label:", err));
        await github("POST", `issues/${pull.number}/assignees`, { assignees: config.catalog.assignees }).catch(err => console.error("catalog: nobody assigned:", err));
        return pull;
    } catch (err) {
        // The branch would make the next try look like one that was sent before.
        await github("DELETE", `git/refs/heads/${branch}`).catch(() => null);
        throw err;
    }
}

/**
 * The list after a merge: the catalog's `publish` workflow leaves it on the branch `list`. It comes into main like
 * everything else, by a pull request with a green check. Only a change of plugins.json alone is taken.
 */
export async function takeList() {
    const [owner] = config.catalog.repo.split("/");
    let [pull] = await github<Pull[]>("GET", `pulls?state=open&base=main&head=${owner}:${LIST}`);
    if (!pull) {
        const ahead = await github<{ ahead_by: number }>("GET", `compare/main...${LIST}`).catch(err => {
            if (err instanceof GitHubError && err.status === 404) return { ahead_by: 0 };
            throw err;
        });
        if (!ahead.ahead_by) return;
        pull = await github<Pull>("POST", "pulls", {
            title: "The list after the last merge", head: LIST, base: "main",
            body: "Written by the `publish` workflow from the plugins that were merged. The bot merges it when the check is green.",
        });
        console.log(`catalog: a new list, ${pull.html_url}`);
        return;
    }
    const now = await github<{ head: { sha: string }; mergeable_state: string }>("GET", `pulls/${pull.number}`);
    const files = await github<{ filename: string }[]>("GET", `pulls/${pull.number}/files`);
    if (files.length !== 1 || files[0]!.filename !== "plugins.json") throw new Error(`${pull.html_url} changes more than the list`);
    if (now.mergeable_state === "clean") {
        await github("PUT", `pulls/${pull.number}/merge`, { sha: now.head.sha, merge_method: "squash" });
        await github("DELETE", `git/refs/heads/${LIST}`);
        console.log("catalog: the new list is in");
        return;
    }
    // A push of the workflow into an open pull request starts no check; opening it again does.
    const runs = await github<{ total_count: number }>("GET", `actions/runs?event=pull_request&head_sha=${now.head.sha}`);
    if (runs.total_count === 0) {
        await github("PATCH", `pulls/${pull.number}`, { state: "closed" });
        await github("PATCH", `pulls/${pull.number}`, { state: "open" });
    }
}

const LIST = "list";

function pullBody(old: Listed[], found: Found[]): string {
    const code = (s: string) => `\`${s.replace(/`/g, "'")}\``;
    return found.map(({ entry: e, origin }) => {
        const before = old.find(p => p.id === e.id);
        const more = before ? e.rights.filter(r => !before.rights.includes(r)) : [];
        return [
            `### ${code(e.name)} ${e.version}`,
            `- From: ${origin.repo}/tree/${origin.commit}`,
            `- Rights: ${e.rights.map(code).join(", ") || "none"}${more.length ? ` (**new: ${more.map(code).join(", ")}**)` : ""}`,
            ...(before ? [`- Before: ${before.version}`] : []),
        ].join("\n");
    }).join("\n\n") + `

Sent in through PhoeCord's Discord. Before the merge:

- [ ] The code was read, and it does what the description says and nothing else.
- [ ] Every right is needed. Nothing is sent anywhere the description does not name.
- [ ] The licence lets us share it.

After the merge GitHub builds the plugin and puts it into the list.
`;
}

// ---------------------------------------------------------------------------------------------------------------------
// The posts in the forum

type State = "waiting" | "listed" | "refused";

export function post(e: Entry & Partial<Listed>, sender: string | null, state: Exclude<State, "refused">) {
    const what = state === "waiting" ? "sent in for review" : e.checked ? "checked by PhoeCord" : "not checked by PhoeCord";
    const c = container(state === "listed" ? COLOR_OK : COLOR_WARN).addTextDisplayComponents(
        text(`# ${safe(e.name)}`),
        text(safe(e.description)),
        text(`-# Version ${e.version} · by ${safe(e.author)} · ${what}`),
    );
    separator(c);
    c.addTextDisplayComponents(text(`**What it asks for**\n${rightsOf(e)}`));
    separator(c);
    const people = [...new Set([...(sender ? [sender] : []), ...config.catalog.reviewers])];
    c.addTextDisplayComponents(
        text(state === "listed"
            ? `**Install:** the **Catalog** page of PhoeCord, or \`phoecord install ${e.id}\`.\nQuestions and bugs of this plugin go right here.`
            : "It gets into the catalog after somebody of the team has read its code. The answer comes here."),
        text(`-# ${people.map(u => `<@${u}>`).join(" ")}`),
    );
    c.addActionRowComponents(row(
        linkButton("Source", e.repo),
        ...(state === "listed" && e.download ? [linkButton("Download", e.download)] : []),
        linkButton("The catalog", REPO_URL),
    ));
    return { ...v2(c), allowedMentions: { parse: [] as never[], users: people } };
}

const tagsOf = (state: State) => [config.catalog.tags.plugin, config.catalog.tags[state]];

const threadOf = async (client: Client, id: string | null) => {
    const ch = id ? await client.channels.fetch(id).catch(() => null) : null;
    return ch?.isThread() ? ch : undefined;
};

async function createPost(client: Client, e: Entry, sender: string | null, state: Exclude<State, "refused">): Promise<string> {
    const forum = await client.channels.fetch(config.channels.pluginSubmissions);
    if (forum?.type !== ChannelType.GuildForum) throw new Error("the forum is not there");
    const thread = await forum.threads.create({ name: clean(e.name, 100), message: post(e, sender, state), appliedTags: tagsOf(state) });
    console.log(`catalog: a post for ${e.id}`);
    return thread.id;
}

/** The first message and the tags of a post, as the plugin is now. */
async function changePost(client: Client, threadId: string, e: Entry, sender: string | null, state: Exclude<State, "refused">) {
    const thread = await threadOf(client, threadId);
    if (!thread) return;
    try {
        if (thread.archived) await thread.setArchived(false);
        await (await thread.fetchStarterMessage())?.edit({ components: post(e, sender, state).components });
        await thread.setAppliedTags(tagsOf(state));
    } catch (err) {
        console.error(`catalog: the post of ${e.id} not changed:`, err);
    }
}

/** A plugin was sent in: its post, unless it is an update of one in the catalog, which has a post. */
async function openPost(client: Client, e: Entry, sender: string) {
    const had = getPluginPosts().find(p => p.plugin_id === e.id);
    if (had?.listed_at) return;
    let threadId = had?.sender === sender && await threadOf(client, had.thread_id) ? had.thread_id : undefined;
    if (threadId) {
        await changePost(client, threadId, e, sender, "waiting");
        await say(client, threadId, card(`Version ${e.version} waits for its review`, "The answer comes here."));
    } else {
        threadId = await createPost(client, e, sender, "waiting");
    }
    setPluginPost({ plugin_id: e.id, thread_id: threadId, version: e.version, checked: 0, listed_at: 0, sender });
}

/** A card in a thread, which may call `people`; the thread is closed after it with `close`. */
async function say(client: Client, threadId: string | null, body: ReturnType<typeof card>, people: string[] = [], close = false) {
    try {
        const thread = await threadOf(client, threadId);
        if (!thread) return;
        await thread.send({ ...body, allowedMentions: { parse: [], users: people } });
        if (close) await thread.setArchived(true);
    } catch (err) {
        console.error("catalog: nothing written in a thread:", err);
    }
}

export async function updatePosts(client: Client) {
    // The public address: this works without a token too.
    const res = await fetch(`https://raw.githubusercontent.com/${config.catalog.repo}/main/plugins.json`, {
        headers: { "User-Agent": "phoecord-bot" }, signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`GitHub answered ${res.status} to the list`);
    const { plugins } = await res.json() as List;
    if (!Array.isArray(plugins)) throw new Error("the list has no plugins field");
    const posts = new Map(getPluginPosts().map(p => [p.plugin_id, p]));

    for (const e of plugins) {
        const had = posts.get(e.id);
        const sender = getSender(e.id) ?? null;
        const now = { plugin_id: e.id, version: e.version, checked: e.checked ? 1 : 0, sender };
        if (!had) {
            setPluginPost({ ...now, thread_id: await createPost(client, e, sender, "listed"), listed_at: Date.now() });
        } else if (!had.listed_at || had.version !== e.version || had.checked !== now.checked) {
            await changePost(client, had.thread_id, e, sender, "listed");
            setPluginPost({ ...had, ...now, listed_at: had.listed_at || Date.now() });
        }
    }
    for (const p of posts.values()) {
        if (!p.listed_at || plugins.some(e => e.id === p.plugin_id)) continue;
        await say(client, p.thread_id, card("Not in the catalog any more", "This plugin can't be installed from the catalog now. Copies people have stay as they are.", COLOR_WARN), [], true);
        removePluginPost(p.plugin_id);
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// Decisions: a pull request or an issue was closed. The answer and its reason go to the team's thread and to the post.

interface Issue { state: string; state_reason: string | null; closed_by: { login: string } | null; html_url: string; pull_request?: { merged_at: string | null } }

/** The last thing the team wrote there: the reason. */
async function reasonOf(number: number, closer: string | undefined): Promise<string | undefined> {
    const comments = await github<{ body: string; author_association: string; user: { login: string } | null }[]>("GET", `issues/${number}/comments?per_page=100`);
    const last = comments.filter(c => c.user && (c.user.login === closer || ["OWNER", "MEMBER", "COLLABORATOR"].includes(c.author_association))).at(-1);
    return last && clip(last.body.trim(), 1500);
}

/** What to say about a closed one, nothing while it is open. */
async function decisionOn(number: number) {
    const issue = await github<Issue>("GET", `issues/${number}`);
    if (issue.state === "open") return undefined;
    const yes = issue.pull_request ? !!issue.pull_request.merged_at : issue.state_reason === "completed";
    const reason = await reasonOf(number, issue.closed_by?.login);
    return { yes, url: issue.html_url, closer: issue.closed_by?.login, why: reason ? `**Reason:** ${reason}` : yes ? "" : "No reason was written on GitHub. Ask here." };
}

/** Who pressed what, for the card: on GitHub it was the bot. */
const answers = new Map<number, string>();
const answering = new Set<number>();

/** Whether this person may answer now; if not, they are told why. */
async function answerable(i: ButtonInteraction | ModalSubmitInteraction, pull: number): Promise<boolean> {
    const no = !isStaff(i.member) ? card("For the team", "Only the team can do this.", COLOR_BAD, [], true)
        : !getReviews().some(r => r.pull === pull) || answering.has(pull) ? card("Too late", "This one has its answer already.", COLOR_WARN, [], true) : undefined;
    if (no) await i.reply(no);
    return !no;
}

/** Does `what` on GitHub for the person who pressed, then writes the answer everywhere. */
async function answer(i: ButtonInteraction | ModalSubmitInteraction, pull: number, what: () => Promise<unknown>) {
    if (!await answerable(i, pull)) return;
    answering.add(pull);
    try {
        await i.deferReply({ flags: 64 });
        answers.set(pull, i.user.id);
        await what();
        const r = getReviews().find(x => x.pull === pull);
        if (r) await decidePull(i.client, r);
        await i.editReply({ components: card("Done", "The answer is in the plugin's post too.", COLOR_OK).components, flags: 32768 });
    } catch (err) {
        answers.delete(pull);
        if (!(err instanceof Problem)) console.error(`catalog: no answer to ${pull}:`, err);
        await i.editReply({ components: card("That did not work", err instanceof Problem ? err.message : "GitHub did not answer as it should. Try again in a few minutes.", COLOR_WARN).components, flags: 32768 });
    } finally {
        answering.delete(pull);
    }
}

const accept = (i: ButtonInteraction, pull: number) => answer(i, pull, async () => {
    const now = await github<{ state: string; merged: boolean; head: { sha: string; ref: string }; mergeable_state: string }>("GET", `pulls/${pull}`);
    if (now.state !== "open") return;
    if (now.mergeable_state !== "clean") {
        throw new Problem(now.mergeable_state === "dirty" ? "It does not fit onto the catalog any more. Look at the pull request."
            : "Its check on GitHub is still running, or it is red. Look at the pull request, or press again in a minute.");
    }
    const commits = await github<unknown[]>("GET", `pulls/${pull}/commits`);
    if (commits.length !== 1) throw new Problem("Somebody changed the pull request after it was sent in. Merge it on GitHub.");
    await github("PUT", `pulls/${pull}/merge`, { sha: now.head.sha, merge_method: "squash" });
    await github("DELETE", `git/refs/heads/${now.head.ref}`).catch(err => console.error("catalog: the branch stayed:", err));
});

const refuse = (i: ModalSubmitInteraction, pull: number) => answer(i, pull, async () => {
    // The reason is read from there again ([reasonOf]). It calls nobody and links nothing.
    await github("POST", `issues/${pull}/comments`, { body: i.fields.getTextInputValue("why").replace(/\s+/g, " ").replace(/[@#]/g, "$&\u200b") });
    await github("PATCH", `issues/${pull}`, { state: "closed" });
});

/** The card after its answer: without the buttons. The thread under a message has the message's id. */
async function closeCard(client: Client, r: Review, title: string, body: string, color: number, url: string) {
    if (!r.team_thread) return;
    try {
        const ch = await client.channels.fetch(config.channels.reviews);
        if (!ch?.isTextBased()) return;
        await (await ch.messages.fetch(r.team_thread)).edit({ components: card(title, body, color, [linkButton("On GitHub", url)]).components });
    } catch (err) {
        console.error("catalog: the team's card not changed:", err);
    }
}

async function decidePull(client: Client, r: Review) {
    const d = await decisionOn(r.pull);
    // Of a button and the timer together one writes the answer.
    if (!d || !getReviews().some(x => x.pull === r.pull)) return;
    const senders = new Map(getOpenSubmissions().filter(s => s.pull === r.pull).map(s => [s.plugin_id, s.user_id]));
    closeSubmissions(r.pull, d.yes ? "merged" : "refused");
    removeReview(r.pull);
    const what = r.plugins.map(p => `${p.id} ${p.version}`).join(", ");
    const button = [linkButton("On GitHub", d.url)];
    const by = answers.has(r.pull) ? `<@${answers.get(r.pull)}>` : d.closer ? safe(d.closer) : "";
    answers.delete(r.pull);
    const from = [...new Set(senders.values())].map(s => `<@${s}>`).join(", ");
    await closeCard(client, r, d.yes ? "Plugin accepted" : "Plugin refused", [
        `${what}${from ? `, from ${from}` : ""}${by ? `, ${d.yes ? "yes" : "no"} by ${by}` : ""}`, d.why,
    ].filter(Boolean).join("\n"), d.yes ? COLOR_OK : COLOR_BAD, d.url);
    await say(client, r.team_thread, card(d.yes ? "✅ Accepted" : "🚫 Not accepted", [what, by ? `-# by ${by}` : "", d.why].filter(Boolean).join("\n"), d.yes ? COLOR_OK : COLOR_BAD, button), [], true);
    for (const { id, version } of r.plugins) {
        const had = getPluginPosts().find(p => p.plugin_id === id);
        if (!had) continue;
        const sender = senders.get(id) ?? had.sender;
        const hello = sender ? `<@${sender}>` : "";
        const lines = d.yes
            ? [hello, had.listed_at ? "Within half an hour **Update all** installs it." : "GitHub builds it now. Within half an hour everybody can install it from the catalog.", d.why]
            : [hello, d.why, "Solve it, raise the version and send it in again."];
        if (!d.yes && !had.listed_at) await refusePost(client, had);
        await say(client, had.thread_id, card(`Version ${version} is ${d.yes ? "accepted" : "not accepted"}`, lines.filter(Boolean).join("\n"), d.yes ? COLOR_OK : COLOR_BAD, button),
            sender ? [sender] : [], !d.yes && !had.listed_at);
    }
}

/** The tag alone: the card's facts are those of the version that was sent in. */
async function refusePost(client: Client, p: PluginPost) {
    const thread = await threadOf(client, p.thread_id);
    await thread?.setAppliedTags(tagsOf("refused")).catch(err => console.error("catalog: tag not changed:", err));
}

async function decideBuiltin(client: Client) {
    for (const r of getOpenBuiltinRequests()) {
        const d = await decisionOn(Number(r.issue_url.split("/").at(-1)));
        if (!d) continue;
        closeBuiltinRequest(r.plugin_id);
        const body = (lines: string[]) => card(d.yes ? "✅ It becomes part of PhoeCord" : "🚫 It stays in the catalog", lines.filter(Boolean).join("\n"), d.yes ? COLOR_OK : COLOR_WARN, [linkButton("On GitHub", d.url)]);
        await say(client, r.team_thread, body([`\`${r.plugin_id}\``, d.why]), [], true);
        const had = getPluginPosts().find(p => p.plugin_id === r.plugin_id);
        await say(client, had?.thread_id ?? null, body([`<@${r.user_id}>`, d.why]), [r.user_id]);
    }
}

export async function decide(client: Client) {
    if (!config.catalog.githubToken) return;
    for (const r of getReviews()) await decidePull(client, r);
    await decideBuiltin(client);
}

/** New versions of the plugins that are in the list, in the repositories their copies are from. */
async function findUpdates(client: Client) {
    if (!config.catalog.githubToken) return;
    for (const e of await list()) {
        try {
            const from = await originOf(e.id);
            const found = from && await newer(e.id, from, api());
            if (!found || !isNewer(found.entry.version, e.version)) continue;
            const pull = await openPull([found]);
            if (pull) await callReviewers(client, [found], pull, "its repository, where a new version came out");
        } catch (err) {
            console.error(`catalog: no update read for ${e.id}:`, err instanceof Problem ? err.message : err);
        }
    }
}

export function startCatalog(client: Client) {
    if (!config.catalog.githubToken) console.error("catalog: no GitHub token, plugins can't be sent in");
    let busy = false;
    const poll = async () => {
        if (busy) return;
        busy = true;
        // First who sent what: the posts name them.
        const known = await decide(client).then(() => true, err => console.error("catalog: decisions:", err));
        if (config.catalog.githubToken) await takeList().catch(err => console.error("catalog: the list:", err));
        if (known) await updatePosts(client).catch(err => console.error("catalog: posts:", err));
        busy = false;
    };
    const updates = () => void findUpdates(client).catch(err => console.error("catalog: updates:", err));
    void poll();
    updates();
    setInterval(() => void poll(), config.catalog.pollMs).unref();
    setInterval(updates, config.catalog.updatesMs).unref();
}
