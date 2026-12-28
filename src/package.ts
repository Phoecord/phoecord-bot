// A plugin's source behind a link: which folders of a repository are plugins, and what their plugin.toml or the header
// of their .js file says. Everything read here was written by strangers. The catalog's own check
// (phoecord/phoecord-plugins) builds and installs it; this is for a quick answer to the author.
import { unzipSync } from "fflate";
import { parse as parseToml } from "smol-toml";

export const RIGHTS = ["kv", "notify", "emit_send", "guilds", "fetch", "rest", "emit_dispatch", "plugins", "data"] as const;
/** Rights that act as the user on Discord, leave the computer or change other plugins. */
export const RISKY: readonly string[] = ["rest", "emit_send", "fetch", "plugins"];

const MAX_ZIP = 32 * 1024 * 1024;
/** What the catalog takes of one plugin (scripts/plugins.py there). */
const MAX_FILES = 300;
const MAX_BYTES = 2 * 1024 * 1024;
const OWNER = "[A-Za-z0-9-]+";
const NAME = "[A-Za-z0-9._-]+";
const FILE = "[A-Za-z0-9._%+()-]+";
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?$/;

/** One plugin, as it says itself. */
export interface Entry {
    id: string;
    name: string;
    author: string;
    description: string;
    version: string;
    rights: string[];
    /** Where people read its source: the author's repository, or in the list its folder in the catalog. */
    repo: string;
}

/** One plugin as the catalog lists it. */
export interface Listed extends Entry {
    download: string;
    sha256: string;
    /** Somebody of the team read the code of this version. */
    checked?: boolean;
}

/** Where the copy in the catalog is from: `source.json` in the plugin's folder. */
export interface Origin { repo: string; commit: string; /** The plugin's folder there. */ path?: string }

/** What a package says about itself. */
export interface Manifest {
    id: string;
    name: string;
    version: string;
    description: string;
    authors: string[];
    rights: string[];
    fetch: string[];
}

/** `files` is what goes into plugins/<id>/ of the catalog, path to text. */
export interface Found { entry: Entry; fetch: string[]; origin: Origin; files: Map<string, string> }

/** A problem the author can do something about; its text is shown to them. */
export class Problem extends Error {}

// ---------------------------------------------------------------------------------------------------------------------
// Links

/** A repository, and with a longer link the branch, tag or commit and the folder in it. */
export interface Link { repo: string; ref?: string; path: string }

const at = (re: string) => new RegExp(`^https://github\\.com/(${OWNER})/(${NAME}?)(?:\\.git)?${re}/?$`);
const REPO = at("(?:/releases(?:/latest)?)?");
const TAG = at(`/releases/(?:tag|download)/(${FILE})(?:/${FILE})?`);
const TREE = at(`/(?:tree|blob)/(${FILE})((?:/${FILE})*)`);

/** What a link leads to. Only GitHub: that is where the catalog takes sources from. */
export function readLink(input: string): Link {
    const url = input.trim().replace(/^<|>$/g, "");
    let m = REPO.exec(url);
    if (m) return { repo: `https://github.com/${m[1]}/${m[2]}`, path: "" };
    m = TAG.exec(url);
    if (m) return { repo: `https://github.com/${m[1]}/${m[2]}`, ref: decode(m[3]!), path: "" };
    m = TREE.exec(url);
    if (m) return { repo: `https://github.com/${m[1]}/${m[2]}`, ref: decode(m[3]!), path: decode(m[4]!).slice(1) };
    throw new Problem("I need a link to a GitHub repository, such as `https://github.com/you/your-plugin`, or to a folder in one.");
}

function decode(s: string): string {
    try {
        return decodeURIComponent(s);
    } catch {
        throw new Problem("The link is broken.");
    }
}

/** GitHub's own hosts: an archive is served from the second one. */
const HOSTS = ["api.github.com", "codeload.github.com"];

async function download(url: string, max: number, headers: Record<string, string> = {}): Promise<Uint8Array> {
    let next = new URL(url);
    for (let hop = 0; hop < 5; hop++) {
        if (next.protocol !== "https:" || !HOSTS.includes(next.hostname) || next.port) throw new Problem("The link leads away from GitHub.");
        // The token is for the API alone.
        const res = await fetch(next, {
            headers: { "User-Agent": "phoecord-bot", ...(next.hostname === "api.github.com" ? headers : {}) },
            redirect: "manual",
            signal: AbortSignal.timeout(60_000),
        });
        const to = res.headers.get("location");
        if (res.status >= 300 && res.status < 400 && to) {
            await res.body?.cancel();
            next = new URL(to, next);
            continue;
        }
        if (res.status === 404) throw new Problem("GitHub has nothing under that link. Is the repository public?");
        if (!res.ok || !res.body) throw new Error(`GitHub answered ${res.status}`);
        const parts: Uint8Array[] = [];
        let size = 0;
        for await (const part of res.body) {
            size += part.length;
            if (size > max) throw new Problem(`The file is larger than ${Math.floor(max / 1024 / 1024)} MB.`);
            parts.push(part);
        }
        return Buffer.concat(parts);
    }
    throw new Problem("The link redirects too often.");
}

// ---------------------------------------------------------------------------------------------------------------------
// What the plugin says about itself

const TEXT_TAGS = ["name", "id", "version", "description", "vencord", "license"];
const LIST_TAGS = ["author", "events", "rights", "fetch", "layers"];
const KNOWN = new Set([...TEXT_TAGS, ...LIST_TAGS, "api", "setting", "menu"]);

/** The tags of a .js plugin's first comment, as crates/phoecord-plugin-runtime/src/js.rs reads them. */
export function readHeader(source: string): Record<string, unknown> {
    let rest = source.replace(/^\uFEFF/, "").trimStart();
    while (rest.startsWith("//")) rest = rest.includes("\n") ? rest.slice(rest.indexOf("\n") + 1).trimStart() : "";
    const end = rest.indexOf("*/", 2);
    if (!rest.startsWith("/*") || end < 0) throw new Problem("The `.js` file must start with a comment that names the plugin: `/** @name ... */`.");
    const tags: [string, string[]][] = [];
    for (const line of rest.slice(2, end).split("\n")) {
        line.trim().replace(/^\*/, "").split(/\s+/).filter(Boolean).forEach((word, n) => {
            const tag = word.startsWith("@") ? word.slice(1) : undefined;
            if (tag !== undefined && KNOWN.has(tag)) tags.push([tag, []]);
            else if (tag !== undefined && n === 0) throw new Problem(`The header has a tag PhoeCord does not know: \`@${clean(tag, 40)}\`.`);
            else tags.at(-1)?.[1].push(word);
        });
    }
    const out: Record<string, unknown> = {};
    for (const [tag, words] of tags) {
        const value = words.join(" ");
        if (TEXT_TAGS.includes(tag)) out[tag] = value;
        else if (tag === "author") out.authors = [...(out.authors as string[] ?? []), ...value.split(",").map(a => a.trim()).filter(Boolean)];
        else if (LIST_TAGS.includes(tag)) out[tag] = [...(out[tag] as string[] ?? []), ...value.split(/[\s,]+/).filter(Boolean)];
    }
    out.id ??= String(out.name ?? "").split(/[^A-Za-z0-9]+/).filter(Boolean).join("_").toLowerCase();
    out.version ??= "0.1.0";
    return out;
}

/** One line of plain text: no control or direction characters, no more than `max` characters. */
export function clean(value: unknown, max: number): string {
    const line = (typeof value === "string" ? value : "").replace(/[\p{C}\p{Zl}\p{Zp}\s]+/gu, " ").trim();
    const chars = [...line];
    return chars.length > max ? `${chars.slice(0, max - 1).join("").trimEnd()}…` : line;
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export function readManifest(raw: Record<string, unknown>): Manifest {
    const m: Manifest = {
        id: typeof raw.id === "string" ? raw.id : "",
        name: clean(raw.name, 64),
        version: typeof raw.version === "string" ? raw.version : "",
        description: clean(raw.description, 300),
        authors: strings(raw.authors).map(a => clean(a, 64)).filter(Boolean),
        rights: strings(raw.rights),
        fetch: strings(raw.fetch).map(h => clean(h, 100)),
    };
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(m.id)) throw new Problem("The plugin's `id` must be small letters, digits and `_`, starting with a letter.");
    if (!m.name) throw new Problem("The plugin has no `name`.");
    if (!SEMVER.test(m.version)) throw new Problem("The plugin's `version` must look like `1.2.3`.");
    if (!m.description) throw new Problem("The plugin has no `description`. One sentence on what it does is enough.");
    const unknown = m.rights.find(r => !(RIGHTS as readonly string[]).includes(r));
    if (unknown !== undefined) throw new Problem(`PhoeCord knows no right \`${clean(unknown, 40)}\`.`);
    m.rights = [...new Set(m.rights)];
    return m;
}

// ---------------------------------------------------------------------------------------------------------------------
// What is behind a link

const MOST = 10;
const NOT_SOURCE = /(?:^|\/)(?:\.git|\.github|\.vscode|\.idea|node_modules|target|dist|package|__MACOSX)\//;
const LICENSE = /^(?:LICEN[SC]E|COPYING)(?:\.(?:md|txt))?$/i;

const json = async <T>(path: string, headers: Record<string, string>) =>
    JSON.parse(new TextDecoder().decode(await download(`https://api.github.com/repos/${path}`, 4 * 1024 * 1024, headers))) as T;

/** The commit people mean: the one in the link, else the latest release's, else the newest. */
async function commitOf(link: Link, headers: Record<string, string>): Promise<Origin> {
    const info = await json<{ html_url: string; full_name: string; default_branch: string }>(link.repo.split("/").slice(3).join("/"), headers);
    let ref = link.ref;
    if (!ref) {
        try {
            ref = (await json<{ tag_name: string }>(`${info.full_name}/releases/latest`, headers)).tag_name;
        } catch (err) {
            if (!(err instanceof Problem)) throw err;
            ref = info.default_branch;
        }
    }
    const { sha } = await json<{ sha: string }>(`${info.full_name}/commits/${encodeURIComponent(ref)}`, headers);
    return { repo: info.html_url, commit: sha };
}

const text = (bytes: Uint8Array): string | undefined => {
    try {
        const s = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
        return s.includes("\0") ? undefined : s;
    } catch {
        return undefined;
    }
};

/** The repository's files at that commit, without the archive's own top folder. */
async function sources(from: Origin, headers: Record<string, string>): Promise<Map<string, Uint8Array>> {
    const zip = await download(`https://api.github.com/repos/${from.repo.split("/").slice(3).join("/")}/zipball/${from.commit}`, MAX_ZIP, headers);
    let size = 0;
    const files = unzipSync(zip, {
        filter: f => {
            const take = !f.name.endsWith("/") && !NOT_SOURCE.test(f.name) && f.originalSize <= MAX_BYTES;
            if (take) size += f.originalSize;
            if (size > 4 * MAX_ZIP) throw new Problem("The repository is too large. Put the plugin into one of its own.");
            return take;
        },
    });
    return new Map(Object.entries(files).map(([n, data]) => [n.slice(n.indexOf("/") + 1), data]));
}

const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);

/** A .js file whose header makes it a plugin; other scripts have no such header. */
const isJsPlugin = (source: string) => /^\s*(?:\/\/[^\n]*\n\s*)*\/\*[\s\S]*?\*\//.exec(source.replace(/^\uFEFF/, ""))?.[0].match(/@(?:events|rights|setting|menu)\b/)
    && /@name\b/.test(source);

/** The plugins under `path`: every folder with a plugin.toml, and every .js file with a plugin's header. */
export function pluginsIn(all: Map<string, Uint8Array>, from: Origin, path: string): Found[] {
    const under = (n: string) => !path || n === path || n.startsWith(`${path.replace(/\/$/, "")}/`);
    const tomls = [...all.keys()].filter(n => under(n) && /(?:^|\/)plugin\.toml$/.test(n));
    const scripts = [...all.keys()].filter(n => under(n) && n.endsWith(".js") && !tomls.some(t => n.startsWith(folderOf(t))))
        .filter(n => isJsPlugin(text(all.get(n)!) ?? ""));
    const mains = [...tomls, ...scripts];
    if (!mains.length) throw new Problem("I see no plugin there. It needs a `plugin.toml`, or a `.js` file that starts with `/** @name ... */`.");
    if (mains.length > MOST) throw new Problem(`There are more than ${MOST} plugins. Send me links to their folders, one by one.`);
    const found = mains.map(main => {
        try {
            return one(all, from, main, tomls);
        } catch (err) {
            if (err instanceof Problem && mains.length > 1) throw new Problem(`\`${clean(main, 80).replace(/`/g, "")}\`: ${err.message}`);
            throw err;
        }
    });
    const twice = found.find((f, n) => found.findIndex(g => g.entry.id === f.entry.id) !== n);
    if (twice) throw new Problem(`\`${twice.entry.id}\` is there twice.`);
    return found;
}

function one(all: Map<string, Uint8Array>, from: Origin, main: string, tomls: string[]): Found {
    const folder = folderOf(main);
    const source = text(all.get(main)!);
    if (source === undefined) throw new Problem("the file is not text.");
    const files = new Map<string, string>();
    let raw: Record<string, unknown>;
    if (main.endsWith(".js")) {
        raw = readHeader(source);
        files.set("plugin.js", source);
    } else {
        try {
            raw = parseToml(source);
        } catch (err) {
            throw new Problem(`\`plugin.toml\` can't be read: ${clean(String((err as Error).message).split("\n")[0]!, 150)}`);
        }
        for (const [n, data] of all) {
            // A plugin in a folder below is another plugin. What is no text (pictures, builds) stays behind.
            if (!n.startsWith(folder) || tomls.some(t => folderOf(t) !== folder && folderOf(t).startsWith(folder) && n.startsWith(folderOf(t)))) continue;
            const s = text(data);
            if (s !== undefined) files.set(n.slice(folder.length), s);
        }
        const lock = files.has("Cargo.toml") ? "Cargo.lock" : files.has("package.json") ? "package-lock.json" : undefined;
        if (!lock) throw new Problem("Beside `plugin.toml` there must be `Cargo.toml` (Rust) or `package.json` (TypeScript): the catalog builds the plugin from its source.");
        if (!files.has(lock)) throw new Problem(`\`${lock}\` is missing. Build the plugin once and commit that file, so that everybody gets the same build.`);
    }
    // The two texts every plugin needs, beside it or at the top of the repository.
    for (const [name, want] of [["README.md", /^README\.md$/i], ["LICENSE", LICENSE]] as const) {
        if (files.has(name)) continue;
        const n = [folder, ""].flatMap(at => [...all.keys()].filter(k => folderOf(k) === at && want.test(k.slice(at.length))))[0];
        const s = n === undefined ? undefined : text(all.get(n)!);
        if (s === undefined) {
            throw new Problem(name === "LICENSE"
                ? "There is no licence. Without one nobody may share your code: add a `LICENSE` file, MIT for example."
                : "There is no `README.md`. A few lines on what the plugin does are enough.");
        }
        if (n!.startsWith(folder)) files.delete(n!.slice(folder.length));
        files.set(name, s);
    }
    const origin = { ...from, ...(folder ? { path: folder.slice(0, -1) } : {}) };
    files.set("source.json", `${JSON.stringify(origin, null, 2)}\n`);
    if (files.size > MAX_FILES || [...files.values()].reduce((n, s) => n + Buffer.byteLength(s), 0) > MAX_BYTES) {
        throw new Problem(`The plugin has more than ${MAX_FILES} files or ${MAX_BYTES / 1024 / 1024} MB of source.`);
    }
    const m = readManifest(raw);
    return {
        entry: {
            id: m.id, name: m.name, author: clean(m.authors.join(", "), 64) || from.repo.split("/")[3]!, description: m.description,
            version: m.version, rights: m.rights, repo: from.repo,
        },
        fetch: m.fetch, origin: from, files,
    };
}

/** Every plugin behind the link. */
export async function inspect(input: string, headers: Record<string, string>): Promise<Found[]> {
    const link = readLink(input);
    const from = await commitOf(link, headers);
    return pluginsIn(await sources(from, headers), from, link.path);
}

/** The plugin `id` as its repository has it now; nothing when that is the copy we have. */
export async function newer(id: string, had: Origin, headers: Record<string, string>): Promise<Found | undefined> {
    const from = await commitOf({ repo: had.repo, path: "" }, headers);
    if (from.commit === had.commit) return undefined;
    const all = await sources(from, headers);
    // Only the plugin's own place: a mistake in another one of the repository is not its fault.
    return pluginsIn(all, from, had.path ?? "").find(f => f.entry.id === id);
}

/** Whether version `a` comes after `b`. A version with `-` comes before the same one without. */
export function isNewer(a: string, b: string): boolean {
    const [x, y] = [SEMVER.exec(a), SEMVER.exec(b)];
    if (!x || !y) return false;
    for (const n of [1, 2, 3]) if (Number(x[n]) !== Number(y[n])) return Number(x[n]) > Number(y[n]);
    return !x[4] && !!y[4];
}
