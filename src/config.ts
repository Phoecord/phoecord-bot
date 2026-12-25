// Everything the bot needs to know about the PhoeCord server. The two tokens come from the environment or
// from .env (see .env.example) and are never written here.
export const config = {
    /** The bot's token. Only in the environment or in .env. */
    token: process.env.DISCORD_TOKEN ?? "",
    clientId: "1575717983341248562",
    guildId: "1562126624974045348",

    channels: {
        /** The modmail panel is here and every ticket thread is created under it. */
        modmail: "1575718931027591260",
        /** #badges: the badge panel. */
        badges: "1586153294278172713",
        /** Opened / claimed / closed tickets, bans and moderation actions. */
        log: "1575712693539700736",
        support: "1575717648891781302",
        pluginSubmissions: "1575710233802571898",
        /** #changelog: every release of PhoeCord and PhoeCord Portable. #news is for announcements. */
        releases: "1577432636937469982",
    },
    roles: {
        moderator: "1575708728995348500",
    },
    /** Who to message to claim or manage Donor Perks. */
    donorContactId: "1219803151180370021",

    githubRepo: "Nanda070/phoecord",
    portableRepo: "phoecord/phoecord-portable",
    site: "https://phoecord.dev",
    releasePollMs: 5 * 60 * 1000,
    ticketCooldownMs: 60 * 1000,

    badges: {
        /** The public repository with badges.json, which PhoeCord downloads. Nothing else is in it. */
        repo: "phoecord/phoecord-badges",
        /** A fine-grained GitHub token for that repository alone, "Contents: read and write". Only in the environment or in .env. */
        githubToken: process.env.BADGES_GITHUB_TOKEN ?? "",
        /** The server role behind each special badge; "" while there is none. */
        roles: { developer: "1575708728995348500", contributor: "1586152873698263141", bug_hunter: "1586152875078197363" },
    },
} as const;

export const COLOR = 0xff4d1a;
export const COLOR_OK = 0x3da639;
export const COLOR_WARN = 0xff8a1f;
export const COLOR_BAD = 0xd83c3e;

export const guildUrl = (...path: string[]) => `https://discord.com/channels/${config.guildId}/${path.join("/")}`;
