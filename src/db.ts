import { mkdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

mkdirSync("data", { recursive: true });
export const db = new DatabaseSync("data/bot.sqlite3");

db.exec(`
CREATE TABLE IF NOT EXISTS modmail_bans (
    user_id      TEXT PRIMARY KEY,
    reason       TEXT,
    moderator_id TEXT NOT NULL,
    created_at   INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS tickets (
    thread_id    TEXT PRIMARY KEY,
    user_id      TEXT NOT NULL,
    reason       TEXT NOT NULL,
    message      TEXT NOT NULL,
    attachments  TEXT NOT NULL DEFAULT '[]',
    claimed_by   TEXT,
    closed       INTEGER NOT NULL DEFAULT 0,
    created_at   INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS state (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS badges (
    user_id    TEXT PRIMARY KEY,
    kinds      TEXT NOT NULL,
    created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS submissions (
    plugin_id  TEXT NOT NULL,
    version    TEXT NOT NULL,
    user_id    TEXT NOT NULL,
    pull       INTEGER NOT NULL,
    state      TEXT NOT NULL DEFAULT 'open',
    created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS plugin_posts (
    plugin_id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL,
    version   TEXT NOT NULL,
    checked   INTEGER NOT NULL,
    listed_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS builtin_requests (
    plugin_id  TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL,
    issue_url  TEXT NOT NULL,
    created_at INTEGER NOT NULL
);
`);

export interface Ticket {
    thread_id: string;
    user_id: string;
    reason: string;
    message: string;
    attachments: string;
    claimed_by: string | null;
    closed: number;
    created_at: number;
}

export const getState = (key: string) =>
    (db.prepare("SELECT value FROM state WHERE key = ?").get(key) as { value: string } | undefined)?.value;
export const setState = (key: string, value: string) =>
    void db.prepare("INSERT INTO state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);

// Badges a person does not want to show. Kept apart from what they have, so a new one shows by itself.
if (!db.prepare("PRAGMA table_info(badges)").all().some(c => c.name === "hidden")) {
    db.exec("ALTER TABLE badges ADD COLUMN hidden TEXT NOT NULL DEFAULT '[]'");
}

export interface BadgeOwner { user_id: string; kinds: string[]; hidden: string[] }
interface BadgeRow { user_id: string; kinds: string; hidden: string }
const badgeOwner = (b: BadgeRow): BadgeOwner =>
    ({ user_id: b.user_id, kinds: JSON.parse(b.kinds) as string[], hidden: JSON.parse(b.hidden) as string[] });

/** Everybody who asked for a badge, with the badges they have and those they hide. */
export const getBadges = () =>
    (db.prepare("SELECT user_id, kinds, hidden FROM badges").all() as unknown as BadgeRow[]).map(badgeOwner);
export const getBadge = (userId: string): BadgeOwner | undefined => {
    const b = db.prepare("SELECT user_id, kinds, hidden FROM badges WHERE user_id = ?").get(userId) as BadgeRow | undefined;
    return b && badgeOwner(b);
};
export const setHiddenBadges = (userId: string, hidden: string[]) =>
    void db.prepare("UPDATE badges SET hidden = ? WHERE user_id = ?").run(JSON.stringify(hidden), userId);
export const setBadge = (userId: string, kinds: string[]) =>
    void db.prepare("INSERT INTO badges (user_id, kinds, created_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET kinds = excluded.kinds")
        .run(userId, JSON.stringify(kinds), Date.now());
export const removeBadge = (userId: string) =>
    db.prepare("DELETE FROM badges WHERE user_id = ?").run(userId).changes > 0;

export const getBan = (userId: string) =>
    db.prepare("SELECT * FROM modmail_bans WHERE user_id = ?").get(userId) as
        { user_id: string; reason: string | null; moderator_id: string; created_at: number } | undefined;
export const addBan = (userId: string, reason: string | null, moderatorId: string) =>
    void db.prepare("INSERT OR REPLACE INTO modmail_bans VALUES (?, ?, ?, ?)").run(userId, reason, moderatorId, Date.now());
export const removeBan = (userId: string) =>
    db.prepare("DELETE FROM modmail_bans WHERE user_id = ?").run(userId).changes > 0;

export const getTicket = (threadId: string) =>
    db.prepare("SELECT * FROM tickets WHERE thread_id = ?").get(threadId) as Ticket | undefined;
export const getOpenTicketsOf = (userId: string) =>
    db.prepare("SELECT * FROM tickets WHERE user_id = ? AND closed = 0").all(userId) as unknown as Ticket[];
export const insertTicket = (t: Pick<Ticket, "thread_id" | "user_id" | "reason" | "message" | "attachments">) =>
    void db.prepare("INSERT INTO tickets (thread_id, user_id, reason, message, attachments, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(t.thread_id, t.user_id, t.reason, t.message, t.attachments, Date.now());
export const claimTicket = (threadId: string, modId: string) =>
    void db.prepare("UPDATE tickets SET claimed_by = ? WHERE thread_id = ?").run(modId, threadId);
export const closeTicket = (threadId: string) =>
    void db.prepare("UPDATE tickets SET closed = 1 WHERE thread_id = ?").run(threadId);

/** A plugin somebody sent in, with its pull request. Who sent it is kept here only, not on GitHub. */
export interface Submission { plugin_id: string; version: string; user_id: string; pull: number }
export const addSubmission = (s: Submission) =>
    void db.prepare("INSERT INTO submissions (plugin_id, version, user_id, pull, created_at) VALUES (?, ?, ?, ?, ?)")
        .run(s.plugin_id, s.version, s.user_id, s.pull, Date.now());
export const getOpenSubmissions = () =>
    db.prepare("SELECT plugin_id, version, user_id, pull FROM submissions WHERE state = 'open' ORDER BY pull").all() as unknown as Submission[];
export const closeSubmissions = (pull: number, state: "merged" | "refused") =>
    void db.prepare("UPDATE submissions SET state = ? WHERE pull = ?").run(state, pull);
/** Whose submission brought the plugin into the catalog: a refused one, by anybody, does not count. */
export const getSender = (pluginId: string) =>
    (db.prepare("SELECT user_id FROM submissions WHERE plugin_id = ? AND state = 'merged' ORDER BY created_at LIMIT 1").get(pluginId) as { user_id: string } | undefined)?.user_id;

export interface PluginPost { plugin_id: string; thread_id: string; version: string; checked: number; listed_at: number }
export const getPluginPosts = () => db.prepare("SELECT * FROM plugin_posts").all() as unknown as PluginPost[];
export const setPluginPost = (p: PluginPost) =>
    void db.prepare("INSERT OR REPLACE INTO plugin_posts (plugin_id, thread_id, version, checked, listed_at) VALUES (?, ?, ?, ?, ?)")
        .run(p.plugin_id, p.thread_id, p.version, p.checked, p.listed_at);
export const removePluginPost = (pluginId: string) => void db.prepare("DELETE FROM plugin_posts WHERE plugin_id = ?").run(pluginId);

/** The issue in which an author asks to have the plugin built into PhoeCord; one per plugin. */
export const getBuiltinRequest = (pluginId: string) =>
    (db.prepare("SELECT issue_url FROM builtin_requests WHERE plugin_id = ?").get(pluginId) as { issue_url: string } | undefined)?.issue_url;
export const addBuiltinRequest = (pluginId: string, userId: string, issueUrl: string) =>
    void db.prepare("INSERT INTO builtin_requests VALUES (?, ?, ?, ?)").run(pluginId, userId, issueUrl, Date.now());
