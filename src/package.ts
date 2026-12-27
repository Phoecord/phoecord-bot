// A plugin package from a link: where it may come from, and what its plugin.toml or the header of its .js file
// says. Everything read here was written by strangers. PhoeCord itself tries the install in the catalog's CI
// (phoecord/phoecord-plugins); this is for a quick answer to the author.
import { createHash } from "node:crypto";
import { unzipSync, type UnzipFileInfo } from "fflate";
import { parse as parseToml } from "smol-toml";

export const RIGHTS = ["kv", "notify", "emit_send", "guilds", "fetch", "rest", "emit_dispatch", "plugins", "data"] as const;
/** Rights that act as the user on Discord, leave the computer or change other plugins. */
export const RISKY: readonly string[] = ["rest", "emit_send", "fetch", "plugins"];

const MAX_FILE = 32 * 1024 * 1024;
const MAX_JS = 1024 * 1024;
const MAX_LIST = 1024 * 1024;
const MAX_TOML = 64 * 1024;
const OWNER = "[A-Za-z0-9-]+";
const NAME = "[A-Za-z0-9._-]+";
const FILE = "[A-Za-z0-9._%+()-]+";
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;

/** One plugin as the catalog lists it. */
export interface Entry {
    id: string;
    name: string;
    author: string;
    description: string;
    version: string;
    download: string;
    sha256: string;
    rights: string[];
    repo: string;
    /** Somebody of the team read the code of this version. Never set here. */
    checked?: boolean;
}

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

export interface Found { entry: Entry; fetch: string[] }

/** A problem the author can do something about; its text is shown to them. */
export class Problem extends Error {}

// ---------------------------------------------------------------------------------------------------------------------
// Links

export type Link =
    | { kind: "repo"; repo: string }
    | { kind: "file"; repo: string; url: string }
    | { kind: "list"; url: string };

const at = (re: string) => new RegExp(`^${re}$`);
const REPO = at(`https://github\\.com/(${OWNER})/(${NAME})(?:/releases(?:/latest)?)?/?`);
const RELEASE = at(`https://github\\.com/(${OWNER})/(${NAME})/releases/download/${FILE}/${FILE}\\.(?:zip|js)`);
const RAW = at(`https://raw\\.githubusercontent\\.com/(${OWNER})/(${NAME})/([^/?#]+)/(?:${FILE}/)*${FILE}\\.(zip|js|json)`);

/** What a link leads to. Only GitHub: a file there has a source beside it. */
export function readLink(input: string): Link {
    const url = input.trim().replace(/^<|>$/g, "");
    let m = RELEASE.exec(url);
    if (m) return { kind: "file", repo: `https://github.com/${m[1]}/${m[2]}`, url };
    m = RAW.exec(url);
    if (m) {
        if (m[4] === "json") return { kind: "list", url };
        if (!/^[0-9a-f]{40}$/.test(m[3]!)) {
            throw new Problem("That file can change under the same link. Put it into a GitHub release and send me the link to the repository.");
        }
        return { kind: "file", repo: `https://github.com/${m[1]}/${m[2]}`, url };
    }
    m = REPO.exec(url);
    if (m) return { kind: "repo", repo: `https://github.com/${m[1]}/${m[2]!.replace(/\.git$/, "")}` };
    throw new Problem("I need a link to a GitHub repository, to a `.zip` or `.js` file of a GitHub release, or to a raw `.json` list of plugins on GitHub.");
}

/** GitHub's own hosts: a release's file is served from a second one. */
const HOSTS = ["github.com", "api.github.com", "raw.githubusercontent.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com"];

export async function download(url: string, max: number, headers: Record<string, string> = {}): Promise<Uint8Array> {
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
// What the package says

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

/** plugin.toml (or plugin.js) at the top of the archive or in one folder, unpacked alone. */
function fromZip(bytes: Uint8Array): Record<string, unknown> {
    const names: string[] = [];
    const wanted = /^(?:[^/]+\/)?plugin\.(?:toml|js)$/;
    let files: Record<string, Uint8Array>;
    try {
        files = unzipSync(bytes, {
            filter: (f: UnzipFileInfo) => {
                names.push(f.name);
                return wanted.test(f.name) && !f.name.startsWith("__MACOSX/")
                    && f.originalSize <= (f.name.endsWith(".js") ? MAX_JS : MAX_TOML);
            },
        });
    } catch {
        throw new Problem("The file is not a zip archive I can open.");
    }
    const found = Object.keys(files).sort((a, b) => a.length - b.length);
    const toml = found.find(n => n.endsWith(".toml"));
    const js = found.find(n => n.endsWith(".js"));
    const text = (n: string) => new TextDecoder().decode(files[n]);
    if (toml) {
        if (!names.includes(toml.replace(/plugin\.toml$/, "plugin.wasm"))) throw new Problem("There is no `plugin.wasm` beside `plugin.toml` in the archive.");
        try {
            return parseToml(text(toml));
        } catch (err) {
            throw new Problem(`\`plugin.toml\` can't be read: ${clean(String((err as Error).message).split("\n")[0]!, 150)}`);
        }
    }
    if (js) return readHeader(text(js));
    throw new Problem("There is no `plugin.toml` in the archive. A `.zip` needs it at the top or in one folder, with `plugin.wasm` beside it.");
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

async function fromFile(repo: string, url: string): Promise<Found> {
    const js = url.endsWith(".js");
    const bytes = await download(url, js ? MAX_JS : MAX_FILE);
    const m = readManifest(js ? readHeader(new TextDecoder().decode(bytes)) : fromZip(bytes));
    const owner = repo.split("/")[3]!;
    return {
        entry: {
            id: m.id, name: m.name, author: clean(m.authors.join(", "), 64) || owner, description: m.description, version: m.version,
            download: url, sha256: createHash("sha256").update(bytes).digest("hex"), rights: m.rights, repo,
        },
        fetch: m.fetch,
    };
}

// ---------------------------------------------------------------------------------------------------------------------
// What is behind a link

interface Release { assets: { name: string; browser_download_url: string }[] }

/** The packages of a repository's latest release; of several, with `id`, those whose file is named after it. */
export async function latest(repo: string, headers: Record<string, string>, id?: string): Promise<Found[]> {
    let release: Release;
    try {
        release = JSON.parse(new TextDecoder().decode(
            await download(`https://api.github.com/repos/${repo.split("/").slice(3).join("/")}/releases/latest`, 4 * 1024 * 1024, headers))) as Release;
    } catch (err) {
        if (err instanceof Problem) throw new Problem("I can't find a release in that repository. Make one on GitHub, put your plugin's `.zip` or `.js` file into it, and try again.");
        throw err;
    }
    let files = release.assets.filter(a => /\.(zip|js)$/.test(a.name));
    if (files.length > 1 && id) files = files.filter(a => a.name.startsWith(id));
    if (!files.length) throw new Problem("The latest release has no `.zip` or `.js` file. Put your plugin into the release as one.");
    if (files.length > MOST) throw new Problem(`The latest release has more than ${MOST} packages. Send me the links to the files, one by one.`);
    const out: Found[] = [];
    for (const f of files) {
        try {
            const link = readLink(f.browser_download_url);
            if (link.kind !== "file") throw new Problem("the file has a name I can't use: letters, digits, `.`, `_` and `-` only.");
            out.push(await fromFile(link.repo, link.url));
        } catch (err) {
            if (err instanceof Problem && files.length > 1) throw new Problem(`\`${clean(f.name, 80).replace(/`/g, "")}\`: ${err.message}`);
            throw err;
        }
    }
    return noDoubles(out);
}

const MOST = 10;

function noDoubles(found: Found[]): Found[] {
    const twice = found.find((f, n) => found.findIndex(g => g.entry.id === f.entry.id) !== n);
    if (twice) throw new Problem(`\`${twice.entry.id}\` is there twice.`);
    return found;
}

/** Every plugin behind the link. A list's own words count for nothing: each package is read anew. */
export async function inspect(input: string, headers: Record<string, string>): Promise<Found[]> {
    const link = readLink(input);
    if (link.kind === "repo") return latest(link.repo, headers);
    if (link.kind === "file") return [await fromFile(link.repo, link.url)];
    let list: { plugins?: unknown };
    try {
        list = JSON.parse(new TextDecoder().decode(await download(link.url, MAX_LIST))) as { plugins?: unknown };
    } catch (err) {
        if (err instanceof SyntaxError) throw new Problem("The list is not valid JSON.");
        throw err;
    }
    const files = Array.isArray(list?.plugins) ? list.plugins.map(p => String((p as { download?: unknown } | null)?.download ?? "")) : [];
    if (!files.length) throw new Problem("The list has no plugins. It needs the catalog's format: `{\"schema\": 1, \"plugins\": [...]}`.");
    if (files.length > MOST) throw new Problem(`That is more than ${MOST} plugins at once. Send them in parts.`);
    const out: Found[] = [];
    for (const [n, url] of files.entries()) {
        try {
            const one = readLink(url);
            if (one.kind !== "file") throw new Problem("its `download` must be a file of a GitHub release.");
            out.push(await fromFile(one.repo, one.url));
        } catch (err) {
            if (err instanceof Problem) throw new Problem(`Plugin ${n + 1} of the list: ${err.message}`);
            throw err;
        }
    }
    return noDoubles(out);
}

/** Whether version `a` comes after `b`. A version with `-` comes before the same one without. */
export function isNewer(a: string, b: string): boolean {
    const [x, y] = [SEMVER.exec(a), SEMVER.exec(b)];
    if (!x || !y) return false;
    for (const n of [1, 2, 3]) if (Number(x[n]) !== Number(y[n])) return Number(x[n]) > Number(y[n]);
    return !x[4] && !!y[4];
}
