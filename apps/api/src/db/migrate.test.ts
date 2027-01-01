import assert from 'node:assert/strict';
import { test } from 'node:test';
import { migrate } from './migrate.js';
import { Db } from './sqlite.js';

test('removing voice clears its settings and leaves the rest', () => {
  const db = new Db(':memory:');
  migrate(db);
  const set = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)');
  set.run('_voiceEngineUrl', 'ws://host.docker.internal:8899/ws');
  set.run('voiceSensitivity', '"Low"');
  set.run('_homeAssistantUrl', 'http://homeassistant.local:8123');
  db.pragma('user_version = 27');
  migrate(db);
  const keys = db.prepare<[], { key: string }>('SELECT key FROM settings').all().map((row) => row.key);
  assert.deepEqual(keys, ['_homeAssistantUrl']);
});
