# vion's WhatsApp bot

Telegram-controlled WhatsApp bot (Baileys). Host your own number from Telegram, then run `!commands` from that number in any chat.

## Run
    npm install
    node index.js          # tokens/owner id are in config.js (env BOT_TOKEN, LOG_BOT_TOKEN, OWNER_ID override)
`!song`: the bot downloads the standalone yt-dlp binary by itself on first use (no Python needed; saved in DATA_DIR/bin). ffmpeg comes from the `ffmpeg-static` package.
Hosting: set `DATA_DIR` to a persistent volume (sessions and settings live there), e.g. Railway volume at /data.

## Link a number
Telegram: `/login 919876543210` -> the bot sends an 8-character code -> WhatsApp > Settings > Linked devices > Link a device > "Link with phone number instead" -> type the code.
Sessions persist; the number reconnects by itself after restarts.

## Access model
* The hosted account itself and admins added from Telegram (`/add <number>`) are FULL admins: everything, including `!add`, `!dis`, `!admin`, `!stopbot`, `!startbot`.
* Admins added in WhatsApp (`!add @user`) can use every other command, but not those five.
* Everyone else gets the access-denied message. Telegram: only the owner id and users given `/access`.

## Commands
See `/menu` in Telegram and `!menu` in WhatsApp (menu.js).
