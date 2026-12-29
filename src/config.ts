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
        /** #banners: the banner panel. */
        banners: "1587473271090315364",
        /** The #banner-gallery forum: a post for each banner. */
        bannerGallery: "1587473272524644372",
        /** #banner-reviews, for the team: banners that wait for an answer, and reported ones. */
        bannerReviews: "1587473274646823034",
        /** #plugins: the panel to add a plugin to the catalog. */
        plugins: "1586838345231892634",
        /** #plugin-reviews, for the team: plugins that wait for a review or that their authors want built in. */
        reviews: "1586838788167049276",
        /** Opened / claimed / closed tickets, bans and moderation actions. */
        log: "1575712693539700736",
        support: "1575717648891781302",
        /** The #unofficial-plugins forum: a post for each plugin of the catalog. */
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

    catalog: {
        /** The public repository with plugins.json, the list PhoeCord installs community plugins from. */
        repo: "phoecord/phoecord-plugins",
        /**
         * A fine-grained GitHub token with that repository, "Contents", "Pull requests" and
         * "Issues": read and write. The
         * badges' token does when that repository was added to it. Only in the environment or in .env.
         */
        githubToken: process.env.CATALOG_GITHUB_TOKEN || process.env.BADGES_GITHUB_TOKEN || "",
        /** Who reads the plugins: called in #plugin-reviews and in a new plugin's post. */
        reviewers: ["1219803151180370021", "1446978881566412850"],
        /** The same on GitHub: the pull request is given to them. */
        assignees: ["Nanda070"],
        label: "needs review",
        builtinLabel: "built-in request",
        /** How long a plugin is in the catalog before its author can ask to have it built into PhoeCord. */
        builtinAfterMs: 7 * 24 * 60 * 60 * 1000,
        /** The forum's tags: every plugin's post has the first and one of the others. */
        tags: {
            plugin: "1575717891481804818",
            waiting: "1586845118261100633",
            listed: "1586845118261100634",
            refused: "1586845118261100635",
        },
        pollMs: 5 * 60 * 1000,
        updatesMs: 6 * 60 * 60 * 1000,
    },

    badges: {
        /** The public repository with badges.json, which PhoeCord downloads. Nothing else is in it. */
        repo: "phoecord/phoecord-badges",
        /** A fine-grained GitHub token for that repository alone, "Contents: read and write". Only in the environment or in .env. */
        githubToken: process.env.BADGES_GITHUB_TOKEN ?? "",
        /** The server role behind each special badge; "" while there is none. */
        roles: { developer: "1575708728995348500", contributor: "1586152873698263141", bug_hunter: "1586152875078197363" },
    },

    banners: {
        /** The public repository with banners.json and the pictures, which PhoeCord downloads. Nothing else is in it. */
        repo: "phoecord/phoecord-banners",
        /** The gallery's tags. */
        tags: { gif: "1587474694326583380", picture: "1587474694326583381" },
        /** The badges' token does when it reaches that repository. Only in the environment or in .env. */
        githubToken: process.env.BANNERS_GITHUB_TOKEN || process.env.BADGES_GITHUB_TOKEN || "",
    },
} as const;

export const COLOR = 0xff4d1a;
export const COLOR_OK = 0x3da639;
export const COLOR_WARN = 0xff8a1f;
export const COLOR_BAD = 0xd83c3e;

export const guildUrl = (...path: string[]) => `https://discord.com/channels/${config.guildId}/${path.join("/")}`;
