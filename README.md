# 🔮 Arcana: Coven Hereafter

*Someone is trying to escape fate before the deck runs out.*

A multiplayer, tarot-inspired card-shedding game for **4–6 players** with
hidden roles, social deduction, corruption, and one parasite wearing a
witch's face. Games run 15–25 minutes; empty seats are filled by AI
"spirits" with personalities.

**To win you need BOTH:** complete your secret role's objective **and**
empty your hand. One without the other is nothing.

---

## 1. Installation

1. Install **Node.js LTS** from <https://nodejs.org> (click through the
   installer, defaults are fine).
2. Download or clone this project, then open a terminal **inside the
   project folder** (Windows Explorer: right-click in the folder →
   *Open in Terminal*).
3. Install dependencies (first time only):

   ```
   npm install
   ```

   > **Windows note:** if PowerShell says *"running scripts is disabled on
   > this system"*, either run `npm.cmd install` instead, or fix it once
   > with:
   > ```
   > Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope CurrentUser
   > ```

## 2. Running locally

```
npm start
```

Open `http://localhost:3000`, click **Play**, and light a circle. Friends on
your Wi-Fi can join the LAN address the server prints. That's the whole
local setup — the same server hosts the client and the game.

## 3. Deploying online (GitHub Pages + Railway)

The goal: friends anywhere just open a website. The **client** lives on
GitHub Pages (free static hosting); the **authoritative game server** runs
on Railway. Never trust the client — the server owns the deck, turns,
roles, AI, votes, and victory checks.

### 3a. Put the project on GitHub

```
git init
git add .
git commit -m "Coven: Hereafter"
```

Create an empty repository on <https://github.com> (the **+** menu → *New
repository*, e.g. `coven-hereafter`, public), then:

```
git remote add origin https://github.com/YOURNAME/coven-hereafter.git
git branch -M main
git push -u origin main
```

### 3b. Deploy the backend to Railway

1. Go to <https://railway.app> and sign in **with your GitHub account**.
2. Click **New Project → Deploy from GitHub repo** and pick
   `coven-hereafter`. Railway detects Node.js, runs `npm install` and
   `npm start` automatically — no configuration needed.
   (No environment variables are required; Railway sets `PORT` itself and
   the server reads it.)
3. When the deploy finishes, open **Settings → Networking → Generate
   Domain**. You'll get a URL like:

   ```
   https://coven-hereafter-production-a1b2.up.railway.app
   ```

   Open it in a browser — the full game should load and work right there.
   (That URL alone is already enough to play with friends! GitHub Pages is
   optional polish.)

### 3c. Deploy the client to GitHub Pages

The client lives in the **`docs/`** folder — exactly what GitHub Pages
expects.

1. Tell the client where its server is: edit **`docs/config.js`**:

   ```js
   window.ARCANA_SERVER = 'https://coven-hereafter-production-a1b2.up.railway.app';
   ```

   (your Railway domain, no trailing slash), then:

   ```
   git add docs/config.js
   git commit -m "point client at Railway"
   git push
   ```

2. On GitHub: your repo → **Settings → Pages** → under *Build and
   deployment* choose **Deploy from a branch**, branch **main**, folder
   **/docs**, and Save.
3. After a minute your game is live at:

   ```
   https://YOURNAME.github.io/coven-hereafter/
   ```

Players visit that link, it connects to Railway automatically, and they
play. No downloads, no port forwarding, no local hosting.

> Free-tier note: Railway's free allowance sleeps or runs out eventually;
> if the site says it can't reach the server, check your Railway dashboard.

## 4. Multiplayer — how a game happens

- **Create a room:** click **Play**, enter a name, **Light a new circle**.
  The lobby shows `Players: X / 6`, a room code like **ARCANA-4821**, and a
  **copy link** button.
- **Invite friends:** send the link (`…/?join=4821`) — it lands them
  straight on the join form — or just tell them the code to type in.
- **Bots:** the host can invite/dismiss spirits; empty seats fill
  automatically at start (minimum 4 players total, maximum 6).
- **Reconnecting:** if someone refreshes or drops, reopening the same page
  in the same tab reseats them automatically; a spirit plays their turns
  while they're away.

## 5. Folder structure

```
server.js          Express + Socket.IO: rooms, reconnect tokens, /roles.json
package.json       dependencies & start script (Railway reads this)
game/
  game.js          the engine: turns, Fate, corruption, votes, Starfall,
                   double-victory checks — fully server-authoritative
  cards.js         the 117-card deck (numbered minors ×2, 21 Majors)
  effects.js       Minor Arcana effect handlers
  events.js        Major Arcana world events
  roles.js         the 16 roles: lore, objectives, passives, abilities
  bots.js          AI spirits: personality + hidden-role strategy
  rng.js           seeded RNG — a game is (seed + actions), replayable
docs/              the entire client (this folder IS the GitHub Pages site)
  index.html       screens: menu, lobby, table
  client.js        rendering, animations, notifications, socket protocol
  deck-art.js      the unified SVG tarot design system
  audio.js         4-channel audio engine + voice-line auto-splitting
  config.js        ← put your Railway URL here for Pages hosting
  assets/          background, hands, fonts, audio, table layout
test/sim.js        all-bot stress harness (npm run sim)
```

## 6. Architecture

```
Frontend (docs/ on GitHub Pages, or served by the server locally)
   ↓ Socket.IO (websocket)
Server (server.js on Railway) — rooms, sockets, reconnection
   ↓
Game Engine (game/) — deck, turns, roles, AI, votes, victory
   ↓
Players — receive per-player redacted state snapshots; every action is
validated server-side. The client only draws what it is told.
```

## 7. The rules, quickly

Full beginner rules live in-game (**How to play** on the menu, **📖 the
roles** for the role manual, **?** at the table for the symbol legend).
The one-paragraph version:

> On your turn play one card matching the pile's **suit or number**, or
> draw. Wounds cost **❤ Fate**, and every lost Fate makes your draws pull
> extra cards. **🌑 Corruption** clots jam your hand until cleansed with
> Cups magic. Every 3rd round the coven **votes** (1 Fate per vote) to
> unmask the **🕳️ Hollow** — who, unmasked, becomes the penitent
> **🕊️ Redeemable**. Rare **Major Arcana** warp the table and are explained
> as they happen. When the deck runs low, **⭐ Starfall** begins: the deck
> burns away each round and turns quicken. Escape fate by completing your
> secret objective **and** emptying your hand before the dark takes
> everyone.

## 8. Development

```
npm run sim              # 25 all-bot games, crash & balance check
node test/sim.js 40 6    # custom: 40 games, 6 players
```

Dev-only tools ship disabled for players: `window.__align()` in the
browser console opens the layout align mode, and the WoodCHUCK table
designer lives in `tools-woodchuck/` (see its README note).
