import { mkdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { Ext } from "./picture.js";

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
// Added after the first version: who sent the plugin a post is about, and what the decision on an issue needs.
const addColumn = (table: string, column: string, type: string) => {
    if (!db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
};
addColumn("plugin_posts", "sender", "TEXT");
addColumn("builtin_requests", "team_thread", "TEXT");
addColumn("builtin_requests", "open", "INTEGER NOT NULL DEFAULT 1");
db.exec(`CREATE TABLE IF NOT EXISTS reviews (
    pull        INTEGER PRIMARY KEY,
    plugins     TEXT NOT NULL,
    team_thread TEXT
)`);

/** A pull request without a decision yet, with its thread in #plugin-reviews. */
export interface Review { pull: number; plugins: { id: string; version: string }[]; team_thread: string | null }
export const addReview = (r: Review) =>
    void db.prepare("INSERT OR REPLACE INTO reviews VALUES (?, ?, ?)").run(r.pull, JSON.stringify(r.plugins), r.team_thread);
export const getReviews = (): Review[] =>
    (db.prepare("SELECT * FROM reviews ORDER BY pull").all() as unknown as (Omit<Review, "plugins"> & { plugins: string })[])
        .map(r => ({ ...r, plugins: JSON.parse(r.plugins) as Review["plugins"] }));
export const removeReview = (pull: number) => void db.prepare("DELETE FROM reviews WHERE pull = ?").run(pull);

export const closeSubmissions = (pull: number, state: "merged" | "refused") =>
    void db.prepare("UPDATE submissions SET state = ? WHERE pull = ?").run(state, pull);
/** Whose submission brought the plugin into the catalog: a refused one, by anybody, does not count. */
export const getSender = (pluginId: string) =>
    (db.prepare("SELECT user_id FROM submissions WHERE plugin_id = ? AND state = 'merged' ORDER BY created_at LIMIT 1").get(pluginId) as { user_id: string } | undefined)?.user_id;

/** A plugin's post in the forum. `listed_at` is 0 while the plugin is not in the catalog. */
export interface PluginPost { plugin_id: string; thread_id: string; version: string; checked: number; listed_at: number; sender: string | null }
export const getPluginPosts = () => db.prepare("SELECT * FROM plugin_posts").all() as unknown as PluginPost[];
export const setPluginPost = (p: PluginPost) =>
    void db.prepare("INSERT OR REPLACE INTO plugin_posts (plugin_id, thread_id, version, checked, listed_at, sender) VALUES (?, ?, ?, ?, ?, ?)")
        .run(p.plugin_id, p.thread_id, p.version, p.checked, p.listed_at, p.sender);
export const removePluginPost = (pluginId: string) => void db.prepare("DELETE FROM plugin_posts WHERE plugin_id = ?").run(pluginId);

/** The issue in which an author asks to have the plugin built into PhoeCord; one per plugin. */
export const getBuiltinRequest = (pluginId: string) =>
    (db.prepare("SELECT issue_url FROM builtin_requests WHERE plugin_id = ?").get(pluginId) as { issue_url: string } | undefined)?.issue_url;
export const addBuiltinRequest = (pluginId: string, userId: string, issueUrl: string, teamThread: string | null) =>
    void db.prepare("INSERT INTO builtin_requests (plugin_id, user_id, issue_url, created_at, team_thread) VALUES (?, ?, ?, ?, ?)")
        .run(pluginId, userId, issueUrl, Date.now(), teamThread);
export const getOpenBuiltinRequests = () =>
    db.prepare("SELECT plugin_id, user_id, issue_url, team_thread FROM builtin_requests WHERE open = 1").all() as unknown as
        { plugin_id: string; user_id: string; issue_url: string; team_thread: string | null }[];
export const closeBuiltinRequest = (pluginId: string) => void db.prepare("UPDATE builtin_requests SET open = 0 WHERE plugin_id = ?").run(pluginId);

db.exec(`
CREATE TABLE IF NOT EXISTS banners (
    user_id    TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    hash       TEXT NOT NULL,
    ext        TEXT NOT NULL,
    blob       TEXT,
    thread_id  TEXT
);
CREATE TABLE IF NOT EXISTS banner_requests (
    user_id    TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    hash       TEXT NOT NULL,
    ext        TEXT NOT NULL,
    message_id TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS banner_numbers (
    number     INTEGER PRIMARY KEY AUTOINCREMENT,
    hash       TEXT NOT NULL UNIQUE
);
`);

/** The number of a picture the team said yes to: a new one gets the next. It stays the picture's for good. */
export function bannerNumber(hash: string): number {
    db.prepare("INSERT INTO banner_numbers (hash) SELECT ? WHERE NOT EXISTS (SELECT 1 FROM banner_numbers WHERE hash = ?)").run(hash, hash);
    return (db.prepare("SELECT number FROM banner_numbers WHERE hash = ?").get(hash) as { number: number }).number;
}
/** The banner with this number that has a post in the gallery. */
export const getBannerByNumber = (number: number) =>
    db.prepare("SELECT b.* FROM banners b JOIN banner_numbers n ON n.hash = b.hash WHERE n.number = ? AND b.thread_id IS NOT NULL").get(number) as unknown as Banner | undefined;
/** Everybody who has this picture now. */
export const getBannersOf = (hash: string) => db.prepare("SELECT * FROM banners WHERE hash = ?").all(hash) as unknown as Banner[];

/** A banner the team said yes to. `blob` is the picture's name on GitHub once it is there, `thread_id` its post,
 *  which a banner taken from the gallery does not have. */
export interface Banner { user_id: string; name: string; hash: string; ext: Ext; blob: string | null; thread_id: string | null }
/** A banner that waits for its answer; one per person. `message_id` is the team's card. */
export interface BannerRequest { user_id: string; name: string; hash: string; ext: Ext; message_id: string }
export const getBanners = () => db.prepare("SELECT * FROM banners").all() as unknown as Banner[];
export const getBanner = (userId: string) => db.prepare("SELECT * FROM banners WHERE user_id = ?").get(userId) as unknown as Banner | undefined;
export const setBanner = (b: Banner) =>
    void db.prepare("INSERT OR REPLACE INTO banners (user_id, name, hash, ext, blob, thread_id) VALUES (?, ?, ?, ?, ?, ?)").run(b.user_id, b.name, b.hash, b.ext, b.blob, b.thread_id);
export const setBannerBlob = (userId: string, hash: string, blob: string) => void db.prepare("UPDATE banners SET blob = ? WHERE user_id = ? AND hash = ?").run(blob, userId, hash);
export const forgetBlobs = () => void db.prepare("UPDATE banners SET blob = NULL").run();
export const setBannerThread = (userId: string, threadId: string) => void db.prepare("UPDATE banners SET thread_id = ? WHERE user_id = ?").run(threadId, userId);
export const removeBanner = (userId: string) => void db.prepare("DELETE FROM banners WHERE user_id = ?").run(userId);
export const getBannerRequest = (userId: string) => db.prepare("SELECT * FROM banner_requests WHERE user_id = ?").get(userId) as unknown as BannerRequest | undefined;
export const setBannerRequest = (r: BannerRequest) =>
    void db.prepare("INSERT OR REPLACE INTO banner_requests (user_id, name, hash, ext, message_id) VALUES (?, ?, ?, ?, ?)").run(r.user_id, r.name, r.hash, r.ext, r.message_id);
export const removeBannerRequest = (userId: string) => void db.prepare("DELETE FROM banner_requests WHERE user_id = ?").run(userId);
