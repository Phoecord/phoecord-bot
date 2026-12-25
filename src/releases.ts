import { type Client } from "discord.js";
import { COLOR, config } from "./config.js";
import { getState, setState } from "./db.js";
import { card, linkButton } from "./util.js";

interface Release {
    id: number;
    tag_name: string;
    html_url: string;
    body: string | null;
    draft: boolean;
    prerelease: boolean;
    published_at: string | null;
    assets: { name: string; browser_download_url: string }[];
}

/** One GitHub repository whose releases are announced in one channel. */
interface Watch {
    repo: string;
    channel: string;
    /** Key in the state table for the last announced release id. */
    stateKey: string;
    name: string;
    footer: string;
    site: string;
}

export const WATCHES: Watch[] = [
    {
        repo: config.githubRepo,
        channel: config.channels.releases,
        stateKey: "last_release_id",
        name: "PhoeCord",
        footer: "-# Installed copies update themselves within a day. Files are signed: check SHA256SUMS.",
        site: `${config.site}/download`,
    },
    {
        repo: config.portableRepo,
        // In #changelog with PhoeCord's own releases.
        channel: config.channels.releases,
        stateKey: "last_release_id:portable",
        name: "PhoeCord Portable",
        footer: "-# Unzip anywhere and run PhoeCord Portable.exe. It updates PhoeCord and Discord Phoenix by itself.",
        site: `${config.site}/download#portable`,
    },
];

const LIMIT = 3600;
const LABELS: Record<string, string> = { added: "New", new: "New", changed: "Changed", fixed: "Fixed", removed: "Removed" };
const THANKS = /\s*<!--\s*thanks\s+([\d\s,]+?)\s*-->/i;

/** `- **Added:** text <!-- thanks 123, 456 -->` as `- **New:** text (thanks <@123> <@456>!)`; the ids it thanks. */
function item(line: string, ids: string[]): string {
    let text = line.slice(2).trim();
    const t = THANKS.exec(text);
    let thanks = "";
    if (t) {
        const who = t[1]!.split(/[\s,]+/).filter(x => /^\d{15,21}$/.test(x));
        ids.push(...who);
        text = text.replace(THANKS, "").trim();
        if (who.length) thanks = ` (thanks ${who.map(id => `<@${id}>`).join(" ")}!)`;
    }
    const m = /^\*\*([A-Za-z]+)(\s*\([^)]*\))?:\*\*\s*(.*)$/.exec(text);
    if (m) text = `**${LABELS[m[1]!.toLowerCase()] ?? m[1]}${m[2] ?? ""}:** ${m[3]!.replace(/[.]$/, "")}`;
    return `- ${text}${thanks}`;
}

/**
 * The release card (Components V2): the title, the notes' bullets as the team
 * writes them (labels Added → New, a trailing `<!-- thanks <ids> -->` turned into a thanks with
 * mentions), other lines of the notes, the download links per platform, a footer line and the
 * Release notes / Website buttons. Returns the message and the users it thanks.
 */
export function releaseMessage(w: Watch, rel: Release) {
    const version = rel.tag_name.replace(/^v/, "");
    const ids: string[] = [];
    const bullets: string[] = [];
    const notes: string[] = [];
    const lines = (rel.body ?? "").replace(/\r\n/g, "\n").split("\n");
    for (const raw of lines) {
        const line = raw.trimEnd();
        if (/^#{1,6}\s/.test(line) || /^Full list of changes/i.test(line)) break;
        if (!line.trim()) continue;
        if (line.startsWith("- ")) {
            const b = item(line, ids);
            if (/^- \*\*/.test(b)) bullets.push(b);
            else notes.push(b.slice(2));
        } else notes.push(line.trim());
    }
    const tail = [`**Download:** ${w.site} · ${rel.html_url}`, w.footer];
    let items = [...bullets, ...notes];
    if (!items.length) items = ["Fixes and improvements, see the release notes."];
    const fit = () => [items.join("\n"), ...tail].join("\n\n");
    while (fit().length > LIMIT && items.length > 1) items = items.slice(0, -1);
    const message = card(`${w.name} ${version} is out`, fit().slice(0, LIMIT), COLOR, [
        linkButton("Release notes", rel.html_url),
        linkButton("Website", w.site),
    ]);
    return { message, users: [...new Set(ids)] };
}

async function fetchReleases(repo: string): Promise<Release[]> {
    const res = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=5`, {
        headers: { Accept: "application/vnd.github+json", "User-Agent": "phoecord-bot" },
    });
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
    const all = (await res.json()) as Release[];
    return all.filter(r => !r.draft && !r.prerelease).sort((a, b) => a.id - b.id);
}

async function check(client: Client, w: Watch) {
    const releases = await fetchReleases(w.repo);

    const last = getState(w.stateKey);
    if (!last) {
        // First run: remember what already exists so old releases are not announced again.
        // A repository with no release yet starts at 0, so its first release is announced.
        setState(w.stateKey, releases.length ? String(releases.at(-1)!.id) : "0");
        return;
    }

    const fresh = releases.filter(r => r.id > Number(last));
    if (!fresh.length) return;
    const ch = await client.channels.fetch(w.channel).catch(() => null);
    if (!ch?.isSendable()) throw new Error(`can't write in the releases channel of ${w.repo}`);
    for (const rel of fresh) {
        const { message, users } = releaseMessage(w, rel);
        await ch.send({ ...message, allowedMentions: { parse: [], users } });
        setState(w.stateKey, String(rel.id));
        console.log(`announced ${w.repo} ${rel.tag_name}`);
    }
}

export function startReleaseWatcher(client: Client) {
    const run = () => {
        for (const w of WATCHES) check(client, w).catch(err => console.error(`release check failed (${w.repo}):`, err));
    };
    void run();
    setInterval(run, config.releasePollMs).unref();
}
