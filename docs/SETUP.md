# Setup

## 1. The Discord application

In the [Developer Portal](https://discord.com/developers/applications) (application `1575717983341248562`):

- **Bot**: no privileged intents are needed. The bot uses only the `Guilds` intent.
- **Installation**: invite with the `bot` and `applications.commands` scopes.

## 2. Permissions

Give the bot these, at the server level or on the modmail channel:

| Permission | Why |
|:---|:---|
| View Channel, Send Messages, Embed Links, Read Message History | Panels, replies, logs, releases |
| Create Private Threads, Send Messages in Threads | Tickets |
| Manage Threads | Locking and archiving closed tickets, adding people to private threads |
| Ban Members, Moderate Members | `/ban`, `/unban`, `/mute` |
| Manage Messages | `/prune` |
| Manage Channels | `/slowmode` |

The bot's role must be **above** the roles of anyone it should ban or mute. It also needs to write in the log channel,
the releases channel and the modmail channel.

## 3. Run

Node 22.13 or newer. Copy `.env.example` to `.env` and put the bot's token there; git ignores the
file. See the [README](../README.md#run-it) for the tmux commands. Slash commands register themselves
for the server on every start (they appear immediately). The panels in the modmail channel and in #badges are posted
by the bot itself, and posted anew at a start after they changed.

## 4. Data

`data/bot.sqlite3` holds modmail bans, tickets and the last announced release. Back it up if you care about the bans.
It is not in git.

## 5. Changing things

IDs, the cooldown and the release polling interval are in `src/config.ts`; ticket reasons and panel text in
`src/modmail.ts`. Rebuild with `npm run build` and restart the bot.

## 6. Badges

1. `phoecord/phoecord-badges` is a public repository with a `main` branch. The bot replaces its only commit at every
   change, so nothing else belongs there.
2. On GitHub: Settings, Developer settings, Fine-grained tokens. Repository access: only `phoecord-badges`. Permission:
   Contents, read and write. Put it into `.env` as `BADGES_GITHUB_TOKEN` and restart the bot.
3. The roles behind the Developer, Contributor and Bug Hunter badges are `badges.roles` in `src/config.ts`.
4. The bot needs View Channel, Send Messages and Read Message History in #badges, where only it may write.

Without the token the buttons still work and the list is published at the first start with one. Roles are read again
once a day. `badges` in `data/bot.sqlite3` holds who asked: back it up.

## 7. Plugins

1. `phoecord/phoecord-plugins` is a public repository. Its `main` takes pull requests only, and only with a green check.
2. The GitHub token needs that repository too, with Contents, Pull requests and Issues: read and write. Either add the
   repository and the permissions to the badges' token, or make one more and put it into `.env` as `CATALOG_GITHUB_TOKEN`.
3. The channels, the reviewers and the forum's tag are in `src/config.ts` (`channels` and `catalog`).
4. The bot needs in #plugins what it needs in #badges; in #plugin-reviews also Create Public Threads and Send Messages
   in Threads; in the forum Create Posts and Send Messages in Threads.

Without the token the panel is there, but nothing can be sent in. `submissions`, `plugin_posts` and `builtin_requests` in
`data/bot.sqlite3` hold who sent what: back it up.

## 8. Banners

1. `phoecord/phoecord-banners` is a public repository with a `main` branch. The bot replaces its only commit at every
   change: `banners.json` and the pictures.
2. The badges' token has to reach it, "Contents: read and write", or put one more into `.env` as `BANNERS_GITHUB_TOKEN`.
3. The bot needs View Channel, Send Messages, Attach Files and Read Message History in #banners and #banner-reviews; in
   the forum #banner-gallery also Send Messages in Threads and Manage Threads (it pins its first post and deletes the
   post of a banner that was taken down). Only the team sees #banner-reviews.
4. The channels and the forum's two tags are in `src/config.ts`.

`data/banners` holds the pictures and `data/bot.sqlite3` who they belong to: back up both. USRBG's list is asked for only
when somebody presses *Take it from USRBG*, once an hour at most.
