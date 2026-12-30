<p align="center"><strong>PhoeCord Bot</strong><br />Modmail and support bot for the <a href="https://discord.gg/dV3pVd2aDY">PhoeCord</a> Discord server.</p>

Built with discord.js 14 and Components V2. Tickets are private threads, state lives in a local SQLite file
(Node's built-in `node:sqlite`, so there is nothing native to compile). Ideas follow
[Vencord/venbot](https://github.com/Vencord/venbot).

## What it does

| | |
|:---|:---|
| 📨 **Modmail** | A panel with *Talk to a Mod*, *Claim Donor Perks* and *Get help* buttons. The form asks for a reason, a message and files. Only *I need to talk to a moderator* opens a ticket (a private thread under the modmail channel); the other reasons point to the right place |
| 🙋 **Ticket tools** | *Claim*, *Close* and *Close with reason* buttons inside the thread. Moderators and administrators claim; moderators, administrators and the author close |
| 🚫 **Modmail bans** | `/modmail ban @user [reason]` and `/modmail unban @user`, stored per user |
| ❓ **FAQ** | `/faq` with search over the FAQ from the website |
| 🛟 **Support** | `/support [user]` and the *Send to support* message menu point someone to the support channel |
| 🖼️ **Banners** | Profile banners without Nitro. *Set my banner* takes a picture, *Take it from USRBG* the one a person has there; the team says yes or no in #banner-reviews, and a yes brings a post in #banner-gallery and a place in the public list PhoeCord reads. PhoeCord itself can send the picture too: a direct message from the person's account with `[PhoeCord] set banner` (or `background`, `remove`), which goes into the same queue |
| 🔥 **Badges** | A panel with *Get my badge*, *Choose badges* and *Remove it*. Whoever presses the first is written into the public list PhoeCord shows badges from; roles add the special ones |
| 🧩 **Plugins** | A panel with *Add a plugin* and *Make it built-in*. A link to GitHub becomes a pull request with the plugin's source in the [catalog](https://github.com/phoecord/phoecord-plugins); every plugin in it gets a post in the forum, and new versions are found by themselves |
| 🔨 **Moderation** | `/ban`, `/unban`, `/mute`, `/prune`, `/slowmode`, all logged to the log channel |
| 🚀 **Releases** | Polls GitHub every 5 minutes and posts new releases of `Nanda070/phoecord` to the releases channel and of `phoecord/phoecord-portable` to the same channel |

Everything is listed with details in [docs/COMMANDS.md](docs/COMMANDS.md). Setup and permissions: [docs/SETUP.md](docs/SETUP.md).

## Run it

Needs Node 22.13 or newer.

```bash
npm ci
cp .env.example .env   # then put the bot's token into it
npm run build
npm start
```

On the server, in a tmux session:

```bash
tmux new -s phoecord-bot
cd phoecord-bot && npm ci && npm run build && npm start
# detach with Ctrl+B, then D;  come back with: tmux attach -t phoecord-bot
```

The bot posts its panels (modmail, badges, banners and plugins) by itself, and anew at a start after they changed. Its status is *idle*, watching *modmail*.

## Configuration

Every ID (server, channels, roles, donor contact) is in [src/config.ts](src/config.ts). The tokens are in `.env`, which is
not in git: `DISCORD_TOKEN` runs the bot, `BADGES_GITHUB_TOKEN` lets it publish the badge list
and write to the plugin catalog ([badges](docs/SETUP.md#6-badges), [plugins](docs/SETUP.md#7-plugins)). `npm test` runs the tests.

**Release posts.** Every published release of PhoeCord and PhoeCord Portable is posted to #changelog as a card (Components V2): "<name> <version> is out", the bullets of the release notes (`**Added:**` shown as **New:**), the other lines of the notes up to the first heading or "Full list of changes", a `**Download:** <site> · <release page>` line, a footer line and the Release notes / Website buttons. To thank the people who asked for an item or reported its bug, end that bullet in the notes with `<!-- thanks <discord id>, <discord id> -->`: GitHub does not show the comment, the card turns it into `(thanks @user!)` and pings only them.

## Updating the FAQ

`src/data/faq.json` is a snapshot of the English FAQ from the website. To refresh it from a checkout of the main repo:

```bash
npm run faq:sync -- ../phoecord/site/src/lib/faq.ts
```

## License

GPL-3.0-or-later.
