// PhoeCord badges. Whoever presses "Get my badge" in #badges is written into a list that PhoeCord
// downloads and shows on profiles; "Remove it" takes them out. Nobody is listed without pressing.
//
// The list is badges.json in the public repository config.badges.repo:
//   {"version": 1, "users": {"<key>": ["user", "developer"]}}
// The key is a hash of the user id, made the same way in PhoeCord (crates/phoecord-plugins/src/global_badges.rs).
// Every update replaces the branch's only commit, so a removed person does not stay in the history.
import { createHash } from "node:crypto";
import {
    ButtonBuilder, ButtonStyle, DiscordAPIError, GuildMember, RESTJSONErrorCodes, type ButtonInteraction, type Client,
    type Interaction,
} from "discord.js";
import { COLOR, COLOR_OK, COLOR_WARN, config } from "./config.js";
import { getBadges, getState, removeBadge, setBadge, setState } from "./db.js";
import { card, container, linkButton, row, separator, text, v2 } from "./util.js";

const enum Id {
    Get = "badges:get",
    Remove = "badges:remove",
}

/** The button that marks the panel's message ([panels.ts]). */
export const BADGES_BUTTON: string = Id.Get;

/** The special badges, by the server role that gives them. */
const SPECIAL = ["developer", "contributor", "bug_hunter"] as const;
const NAMES = { user: "PhoeCord User", developer: "PhoeCord Developer", contributor: "PhoeCord Contributor", bug_hunter: "PhoeCord Bug Hunter" };
type Kind = keyof typeof NAMES;

const roleOf = (kind: typeof SPECIAL[number]): string => config.badges.roles[kind];
const kindsOf = (roles: string[]): Kind[] => ["user", ...SPECIAL.filter(k => roleOf(k) && roles.includes(roleOf(k)))];

// ---------------------------------------------------------------------------------------------------------------------
// The panel

export function badgesPanel() {
    const c = container(COLOR).addTextDisplayComponents(
        text("# PhoeCord badges"),
        text("A small flame on your Discord profile that other PhoeCord users can see. People without PhoeCord don't see it, and your profile itself does not change."),
        text("-# Маленький огонёк в твоём профиле, который видят другие пользователи PhoeCord. Без PhoeCord его не видно, сам профиль не меняется."),
    );
    separator(c, true);
    c.addTextDisplayComponents(
        text("## How it works"),
        text([
            "1. Press **Get my badge**.",
            "2. Within an hour or two PhoeCord shows it to everybody, on your profile under *Badges*.",
            "3. Changed your mind? **Remove it** takes you off the list.",
        ].join("\n")),
        text("-# Нажми **Get my badge**, и через час-два значок появится в профиле. **Remove it** его убирает."),
    );
    separator(c);
    const special = SPECIAL.filter(k => roleOf(k)).map(k => `- **${NAMES[k]}**: for <@&${roleOf(k)}>`);
    c.addTextDisplayComponents(
        text("## Which badges there are"),
        text([`- **${NAMES.user}**: for everybody`, ...special].join("\n")),
        text("-# Got a new role? Your badge follows within a day, or press **Get my badge** again."),
    );
    separator(c);
    c.addTextDisplayComponents(
        text("## What becomes public"),
        text("The list is public, so that PhoeCord can read it. It holds a code made from your user ID and the names of your badges. Someone who already knows your ID can check whether you are on it."),
    );
    c.addActionRowComponents(row(
        new ButtonBuilder().setCustomId(Id.Get).setStyle(ButtonStyle.Primary).setLabel("Get my badge").setEmoji("🔥"),
        new ButtonBuilder().setCustomId(Id.Remove).setStyle(ButtonStyle.Secondary).setLabel("Remove it"),
        linkButton("Get PhoeCord", `${config.site}/download`),
    ));
    return v2(c);
}

// ---------------------------------------------------------------------------------------------------------------------
// The buttons

const rolesOf = (i: ButtonInteraction): string[] =>
    i.member instanceof GuildMember ? [...i.member.roles.cache.keys()] : i.member?.roles ?? [];

export async function handleBadges(i: Interaction): Promise<boolean> {
    if (!i.isButton()) return false;
    if (i.customId === Id.Get) {
        const kinds = kindsOf(rolesOf(i));
        setBadge(i.user.id, kinds);
        publishSoon();
        const names = kinds.map(k => `- **${NAMES[k]}**`).join("\n");
        await i.reply(card("Done", `Your badges:\n${names}\n\nPhoeCord users see them on your profile within an hour or two.`, COLOR_OK, [], true));
        return true;
    }
    if (i.customId === Id.Remove) {
        const had = removeBadge(i.user.id);
        if (had) publishSoon();
        await i.reply(had
            ? card("Removed", "You are off the list. The badge disappears from your profile within an hour or two.", COLOR_OK, [], true)
            : card("Nothing to remove", "You don't have a PhoeCord badge.", COLOR_WARN, [], true));
        return true;
    }
    return false;
}

// ---------------------------------------------------------------------------------------------------------------------
// The list

const keyOf = (userId: string) => createHash("sha256").update(`phoecord-badge:${userId}`).digest("hex").slice(0, 32);

export function badgeList(): string {
    const users = getBadges().map(b => [keyOf(b.user_id), b.kinds] as const).sort(([a], [b]) => (a < b ? -1 : 1));
    return JSON.stringify({ version: 1, users: Object.fromEntries(users) });
}

async function github<T>(method: string, path: string, body: unknown): Promise<T> {
    const res = await fetch(`https://api.github.com/repos/${config.badges.repo}/git/${path}`, {
        method,
        headers: {
            Accept: "application/vnd.github+json",
            Authorization: `Bearer ${config.badges.githubToken}`,
            "User-Agent": "phoecord-bot",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`GitHub answered ${res.status} to ${path}`);
    return await res.json() as T;
}

const PUBLISHED = "badges_published";
let running = false;

async function publish() {
    if (running) return publishSoon();
    if (!config.badges.githubToken) return console.error("badges: BADGES_GITHUB_TOKEN is not set, the list is not published");
    const list = badgeList();
    const hash = createHash("sha256").update(list).digest("hex");
    if (getState(PUBLISHED) === hash) return;
    running = true;
    try {
        const tree = await github<{ sha: string }>("POST", "trees", {
            tree: [
                { path: "badges.json", mode: "100644", type: "blob", content: list },
                { path: "README.md", mode: "100644", type: "blob", content: README },
            ],
        });
        const commit = await github<{ sha: string }>("POST", "commits", { message: "The people with a PhoeCord badge", tree: tree.sha, parents: [] });
        await github("PATCH", "refs/heads/main", { sha: commit.sha, force: true });
        setState(PUBLISHED, hash);
        console.log("badges: list published");
    } finally {
        running = false;
    }
}

const README = `# PhoeCord badges

Who has a [PhoeCord](${config.site}) badge. The people in the list asked for it themselves in #badges on PhoeCord's
Discord server, and the same place takes them off it. The server's bot writes \`badges.json\`; PhoeCord reads it.
`;

let soon: NodeJS.Timeout | undefined;

/** Publishes in a minute: many presses make one update. */
function publishSoon() {
    soon ??= setTimeout(() => {
        soon = undefined;
        publish().catch(err => {
            console.error("badges: not published:", err);
            setTimeout(publishSoon, 5 * 60 * 1000).unref();
        });
    }, 60 * 1000);
}

/** Roles given or taken since the button was pressed. Someone who left keeps the common badge. */
async function refreshRoles(client: Client) {
    const guild = await client.guilds.fetch(config.guildId);
    for (const { user_id, kinds } of getBadges()) {
        let roles: string[];
        try {
            roles = [...(await guild.members.fetch({ user: user_id, force: true })).roles.cache.keys()];
        } catch (err) {
            if (!(err instanceof DiscordAPIError) || err.code !== RESTJSONErrorCodes.UnknownMember) throw err;
            roles = [];
        }
        const now = kindsOf(roles);
        // Not for somebody who pressed "Remove it" meanwhile.
        if (now.join() !== kinds.join() && getBadges().some(b => b.user_id === user_id)) setBadge(user_id, now);
    }
}

export function startBadges(client: Client) {
    const run = () => refreshRoles(client)
        .catch(err => console.error("badges: roles not read:", err))
        .finally(publishSoon);
    void run();
    setInterval(run, 24 * 60 * 60 * 1000).unref();
}
