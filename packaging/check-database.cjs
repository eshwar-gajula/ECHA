const { DatabaseSync } = require('node:sqlite');
const database = new DatabaseSync(process.argv[2], { readOnly: true });
try {
  const version = database.prepare('PRAGMA user_version').get().user_version;
  if (!Number.isSafeInteger(version) || version < 0) process.exitCode = 1;
  else console.log(version);
} finally {
  database.close();
}
