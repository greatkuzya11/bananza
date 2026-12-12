'use strict';
module.exports = function initBilliards(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS billiards_games (
      id TEXT PRIMARY KEY, chat_id INTEGER NOT NULL REFERENCES chats ON DELETE CASCADE,
      host INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
      guest INTEGER REFERENCES users ON DELETE CASCADE,
      status TEXT NOT NULL CHECK(status IN ('pending','active','finished','closed')),
      options TEXT NOT NULL, board TEXT, replay TEXT, revision INTEGER NOT NULL DEFAULT 0,
      ready INTEGER NOT NULL DEFAULT 0, expires INTEGER, last_action TEXT, parent_id TEXT,
      created INTEGER NOT NULL, updated INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS billiards_guest ON billiards_games(guest,status);
    CREATE INDEX IF NOT EXISTS billiards_status ON billiards_games(status,expires);
    CREATE TABLE IF NOT EXISTS billiards_seats (
      user_id INTEGER PRIMARY KEY REFERENCES users ON DELETE CASCADE,
      game_id TEXT NOT NULL REFERENCES billiards_games ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS billiards_results (
      game_id TEXT PRIMARY KEY, host INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
      guest INTEGER REFERENCES users ON DELETE CASCADE, bot TEXT, level TEXT,
      rules TEXT NOT NULL, winner INTEGER NOT NULL, finished INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS billiards_results_host ON billiards_results(host,finished);
    CREATE INDEX IF NOT EXISTS billiards_results_guest ON billiards_results(guest,finished);
    CREATE TABLE IF NOT EXISTS billiards_profiles (
      user_id INTEGER PRIMARY KEY REFERENCES users ON DELETE CASCADE, data TEXT NOT NULL
    );
  `);
};
