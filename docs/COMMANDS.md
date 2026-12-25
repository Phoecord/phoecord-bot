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
| I want to submit my plugin | Private reply that points to the plugin submissions channel. No ticket |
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

## Badges

The panel is in #badges, the bot keeps it there by itself. *Get my badge* puts the person on the public list, with the special badges of their roles. *Choose badges*
picks which of their badges people see; a hidden one is not on the list. *Remove it* takes them off.
The list is published within about a minute; PhoeCord reads it once an hour.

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
