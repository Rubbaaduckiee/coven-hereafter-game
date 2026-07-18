'use strict';

// Arcana server: Express serves the client, Socket.IO carries the game.
// Rooms are 4-letter codes; reconnection works via a per-player token the
// client stores in localStorage.

const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const { Game } = require('./game/game');
const { roleGuide } = require('./game/roles');

const PORT = process.env.PORT || 3000;

const app = express();
// static client (docs/ doubles as the GitHub Pages site) with asset caching
app.use(express.static(path.join(__dirname, 'docs'), {
  maxAge: '7d',
  setHeaders(res, file) {
    if (file.endsWith('.html') || file.endsWith('.js') || file.endsWith('.css') || file.endsWith('.json')) {
      res.setHeader('Cache-Control', 'no-cache');
    }
  },
}));
// the in-game role manual (single source of truth: game/roles.js)
app.get('/roles.json', (req, res) => res.json(roleGuide()));

const server = http.createServer(app);
// CORS open so a GitHub Pages frontend can reach a Railway backend
const io = new Server(server, {
  pingInterval: 10000,
  pingTimeout: 20000,
  cors: { origin: '*', methods: ['GET', 'POST'] },
});

const rooms = new Map();          // code -> { game, sockets: Map<playerId, socket> }
const tokens = new Map();         // token -> { code, playerId }

// Room codes read as ARCANA-4821; only the 4 digits matter.
function makeCode() {
  let code;
  do {
    code = String(1000 + Math.floor(Math.random() * 9000));
  } while (rooms.has(code));
  return code;
}

function normalizeCode(raw) {
  return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(-4);
}

function makeRoom() {
  const code = makeCode();
  const room = { code, sockets: new Map(), cleanupTimer: null };
  room.game = new Game({
    code,
    emit: {
      toAll: (event, data) => io.to(code).emit(event, data),
      toPlayer: (playerId, event, data) => {
        const s = room.sockets.get(playerId);
        if (s) s.emit(event, data);
      },
    },
    options: {
      onFinish: () => {
        // Keep the ended room around briefly so players can read the reveal.
        room.cleanupTimer = setTimeout(() => destroyRoom(room), 10 * 60 * 1000);
      },
    },
  });
  rooms.set(code, room);
  return room;
}

function destroyRoom(room) {
  clearTimeout(room.cleanupTimer);
  for (const p of room.game.players) if (p.token) tokens.delete(p.token);
  rooms.delete(room.code);
}

function lobbyBroadcast(room) {
  io.to(room.code).emit('roomUpdate', room.game.serializeLobby());
}

io.on('connection', (socket) => {
  let room = null;
  let player = null;

  const bind = (r, p) => {
    room = r; player = p;
    socket.join(r.code);
    r.sockets.set(p.id, socket);
  };

  socket.on('createRoom', ({ name }, cb) => {
    if (typeof cb !== 'function') return;
    const clean = String(name || '').trim().slice(0, 18);
    if (!clean) return cb({ error: 'A name is required.' });
    const r = makeRoom();
    const p = r.game.addHuman(clean);
    tokens.set(p.token, { code: r.code, playerId: p.id });
    bind(r, p);
    lobbyBroadcast(r);
    cb({ code: r.code, token: p.token, seat: p.seat });
  });

  socket.on('joinRoom', ({ code, name, token }, cb) => {
    if (typeof cb !== 'function') return;
    const key = normalizeCode(code);
    const r = rooms.get(key);

    // Reconnection path: token identifies an existing player.
    if (token && tokens.has(token)) {
      const ref = tokens.get(token);
      const r2 = rooms.get(ref.code);
      const p = r2 && r2.game.players.find(q => q.id === ref.playerId);
      if (r2 && p && (!key || key === ref.code)) {
        p.connected = true;
        p.autopilot = false;
        bind(r2, p);
        if (r2.game.phase === 'lobby') lobbyBroadcast(r2);
        else {
          r2.game.log(`🕯️ ${p.name} returns to the table.`);
          socket.emit('state', r2.game.serializeFor(p));
        }
        return cb({ code: r2.code, token, seat: p.seat, rejoined: true });
      }
      tokens.delete(token);
    }

    if (!r) return cb({ error: 'No such circle. Check the code.' });
    if (r.game.phase !== 'lobby') return cb({ error: 'That game has already begun.' });
    if (r.game.players.length >= r.game.opts.maxPlayers) return cb({ error: 'The circle is full.' });
    const clean = String(name || '').trim().slice(0, 18);
    if (!clean) return cb({ error: 'A name is required.' });
    if (r.game.players.some(q => q.name.toLowerCase() === clean.toLowerCase())) {
      return cb({ error: 'That name is already at the table.' });
    }
    const p = r.game.addHuman(clean);
    tokens.set(p.token, { code: r.code, playerId: p.id });
    bind(r, p);
    lobbyBroadcast(r);
    cb({ code: r.code, token: p.token, seat: p.seat });
  });

  socket.on('addBot', () => {
    if (!room || !player || !player.isHost || room.game.phase !== 'lobby') return;
    if (room.game.players.length >= room.game.opts.maxPlayers) return;
    room.game.addBot();
    lobbyBroadcast(room);
  });

  socket.on('removeBot', () => {
    if (!room || !player || !player.isHost || room.game.phase !== 'lobby') return;
    const bot = [...room.game.players].reverse().find(q => q.isBot);
    if (bot) room.game.removeFromLobby(bot);
    lobbyBroadcast(room);
  });

  socket.on('startGame', () => {
    if (!room || !player || !player.isHost || room.game.phase !== 'lobby') return;
    room.game.start();
  });

  socket.on('action', (msg) => {
    if (!room || !player || !msg || room.game.phase === 'lobby') return;
    const g = room.game;
    try {
      switch (msg.type) {
        case 'play': g.actPlay(player, msg); break;
        case 'draw': g.actDraw(player); break;
        case 'remember': g.actRemember(player, msg.target); break;
        case 'ability': g.useAbility(player, msg.target); break;
        case 'vote': g.castVote(player, msg.target != null ? msg.target : null); break;
      }
    } catch (err) {
      console.error('[arcana] action error:', err);
    }
  });

  socket.on('chat', (text) => {
    if (!room || !player) return;
    const clean = String(text || '').trim().slice(0, 240);
    if (!clean) return;
    io.to(room.code).emit('chat', { from: player.name, seat: player.seat, text: clean });
  });

  socket.on('disconnect', () => {
    if (!room || !player) return;
    room.sockets.delete(player.id);
    player.connected = false;
    if (room.game.phase === 'lobby') {
      if (player.token) tokens.delete(player.token);
      room.game.removeFromLobby(player);
      if (!room.game.players.some(q => !q.isBot)) destroyRoom(room);
      else lobbyBroadcast(room);
      return;
    }
    if (room.game.ended) return;
    room.game.log(`🌫 ${player.name} fades from the table...`);
    const p = player, g = room.game;
    setTimeout(() => {
      if (!p.connected && !g.ended) {
        p.autopilot = true;
        g.log(`👻 A spirit guides ${p.name}'s hand until they return.`);
        if (g.currentPlayer() === p && g.phase === 'playing') g._botAct(p);
        else g.broadcast();
      }
    }, g.opts.graceMs);
  });
});

server.listen(PORT, () => {
  console.log(`Coven: After-burn (Arcana) is listening at http://localhost:${PORT}`);
  const nets = require('os').networkInterfaces();
  for (const list of Object.values(nets)) {
    for (const net of list || []) {
      if (net.family === 'IPv4' && !net.internal) {
        console.log(`  LAN players can join at http://${net.address}:${PORT}`);
      }
    }
  }
  console.log('  Beyond your network: `npx localtunnel --port ' + PORT + '` or `cloudflared tunnel --url http://localhost:' + PORT + '` and share that link.');
});
