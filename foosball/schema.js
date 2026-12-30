'use strict';
module.exports = (db) =>
  db.exec(`
  CREATE TABLE IF NOT EXISTS foosball_games (
    id TEXT PRIMARY KEY, chat_id INTEGER NOT NULL REFERENCES chats ON DELETE CASCADE,
    host INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    guest INTEGER REFERENCES users ON DELETE CASCADE,
    status TEXT NOT NULL CHECK(status IN ('pending','active','finished','closed')),
    arena TEXT NOT NULL, bot TEXT, level TEXT, rematch INTEGER NOT NULL DEFAULT 0,
    home INTEGER NOT NULL DEFAULT 0, away INTEGER NOT NULL DEFAULT 0,
    winner INTEGER, reason TEXT, expires INTEGER, updated INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS foosball_guest ON foosball_games(guest,status);
  CREATE INDEX IF NOT EXISTS foosball_deadline ON foosball_games(expires);
  CREATE TABLE IF NOT EXISTS foosball_seats (
    user_id INTEGER PRIMARY KEY REFERENCES users ON DELETE CASCADE,
    game_id TEXT NOT NULL REFERENCES foosball_games ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS foosball_results (
    game_id TEXT PRIMARY KEY, host INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    guest INTEGER REFERENCES users ON DELETE CASCADE, bot TEXT, level TEXT, arena TEXT NOT NULL,
    home INTEGER NOT NULL, away INTEGER NOT NULL, winner INTEGER NOT NULL, reason TEXT NOT NULL, finished INTEGER NOT NULL
  );
`);
