# Commands

"Staff" means the moderator role (`1575708728995348500`) or the Administrator permission.

## Modmail

The panel is in the modmail channel, the bot keeps it there by itself.

| Command | Who | What |
|:---|:---|:---|
| `/modmail ban user [reason]` | Staff | Blocks a user from opening tickets. Staff can't be blocked |
| `/modmail unban user` | Staff | Lets them open tickets again |

### The ticket form

| Reason | What happens |
|:---|:---|
| I donated and want to redeem my rewards | Private reply: message `@nandak070` (profile button) |
| I need help with PhoeCord / My PhoeCord is broken! | Private reply that points to the support channel. No ticket |
| I want to submit my plugin | Private reply that points to #plugins. No ticket |
| I need to talk to a moderator | A private thread `ticket-<username>` is created under the modmail channel, the author and the moderator role are added and pinged |

Rules: message of 20 to 1000 characters, up to 10 files, one open ticket per person, 60 seconds between tickets.
Files are linked from Discord's CDN, not copied. Banned users are told so and can't open tickets.

### Inside a ticket

| Button | Who | What |
|:---|:---|:---|
| Claim | Staff | Marks the ticket as taken |
| Close | Staff, author | Locks and archives the thread |
| Close with reason | Staff, author | Same, with a reason shown on the card and in the log |

Opened, claimed and closed tickets are written to the log channel. There are no transcripts and no automatic closing.

## Support and FAQ

| Command | Who | What |
|:---|:---|:---|
| `/faq question` | Everyone | Answers from the website FAQ; start typing to search |
| `/support [user]` | Staff | Points a person to the support channel |
| *Send to support* (message menu) | Staff | Replies to that message with the same pointer |

## Banners

The panel is in #banners. *Set my banner* asks for a PNG, JPG or GIF (up to 10 MB, at least 300 x 100), *Take it from USRBG*
fetches the person's own banner from there. What a camera wrote into a PNG or a JPG is cut out. Each one waits in
#banner-reviews, where anybody of the team presses *Yes* or *No*; a no needs a reason, and the person gets the answer as a
direct message. *Set my profile background* asks the same way for a picture behind the whole profile card (PhoeCord reads it from
`profiles.json`, pictures `<key>-p-<hash>.<ext>`). A yes makes a post in #banner-gallery with a number, which stays the picture's, and puts the banner on the
profile. A person can send in 5 at once and have 20 in the gallery; one is on the profile. *Use this banner* under a post, or
its number in *Set my banner*, puts that one on the profile of whoever asks, without a second look. *Take it down* under the
card removes a banner later, from the gallery and from everybody who has it. *Remove* lets a person pick what of theirs goes,
and *Report a banner* puts somebody else's in front of the team, by the person or by its number.

## Badges

The panel is in #badges, the bot keeps it there by itself. *Get my badge* puts the person on the public list, with the special badges of their roles. *Choose badges*
picks which of their badges people see; a hidden one is not on the list. *Remove it* takes them off.
The list is published within about a minute; PhoeCord reads it once an hour.

## Plugins

The panel is in #plugins, the bot keeps it there by itself. The plugins' source is in `plugins/` of `phoecord/phoecord-plugins`, and GitHub builds from it what people install.

| Button | What |
|:---|:---|
| *Add a plugin* | Takes a link to a GitHub repository, or to a folder in one (up to 10 plugins at once). The bot reads the source at the latest release, or at the newest commit when there is none, shows what it found, and after *Send it* opens a pull request that copies the source into the catalog |
| *Make it built-in* | For the person who sent the plugin in, a week after it got into the catalog and once its version is checked: opens an issue where the repository's owner has to agree |

- **#plugin-reviews** (the team only) gets a card for each pull request and each such issue, with a thread under it. Anybody of the team who read the code answers there. *Yes* merges the pull request, only when its check is green and nobody changed it since it was sent in; *No* asks for the reason and closes it. Merging or closing on GitHub works too.
- **The list.** After a merge the catalog's `publish` workflow builds the plugin and leaves the new `plugins.json` on the branch `list`. The bot opens a pull request for it and merges it once the check is green. It takes nothing but `plugins.json` that way.
- **#unofficial-plugins** gets a post for each plugin as soon as it is sent in, with the sender and the reviewers mentioned. Its tag says *Waiting for review*, *In the catalog* or *Not accepted*.
- **The decision.** When the pull request is merged or closed, the bot writes the answer into the thread in #plugin-reviews and into the plugin's post, at once after a button, and within about 5 minutes after GitHub. The reason is the last comment of the team on the pull request, so write one before closing it there. The same goes for a *built-in* issue: closed as completed is a yes, as not planned a no. The team's thread is closed after it, and so is the post of a plugin that was not accepted.
- **New versions** are looked for in the authors' repositories every 6 hours (`source.json` in a plugin's folder says where it is from) and come as pull requests.
- Whoever is banned from modmail can't send plugins. Five of a person's plugins can wait at a time.

## Moderation (staff only)

| Command | What |
|:---|:---|
| `/ban user [reason] [delete_days]` | Bans, can delete up to 7 days of messages |
| `/unban user [reason]` | Unbans |
| `/mute user duration [reason]` | Timeout: `10m`, `2h`, `1d`, `1w` (28 days at most), `off` removes it |
| `/prune amount [user]` | Deletes up to 100 recent messages, optionally only one user's. Messages older than 14 days can't be bulk deleted |
| `/slowmode seconds [channel]` | `0` turns it off |

Staff members can't be banned or muted with these commands. Every action is logged.

## Releases

Every 5 minutes the bot checks `Nanda070/phoecord` and `phoecord/phoecord-portable` on GitHub. New published
releases (not drafts or pre-releases) are posted with a short digest of the notes and download links: both to
#changelog. On the very first run it only remembers the latest
release of each, so old ones are not announced; a repository with no release yet announces its first one.
