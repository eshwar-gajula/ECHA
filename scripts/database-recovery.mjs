import { recoverDatabase } from '../dist/database-recovery.js';

const [operation, source, destination, ...extra] = process.argv.slice(2);
if (!['backup', 'restore'].includes(operation) || !source || !destination || extra.length) {
  console.error('Usage: node scripts/database-recovery.mjs <backup|restore> <source-db> <new-destination-directory>');
  process.exitCode = 2;
} else {
  try {
    await recoverDatabase(source, destination);
    console.log(`Database ${operation} validated. Open echa.db in the requested destination directory.`);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    const reason = /^(DATABASE_[A-Z_]+|UNSUPPORTED_ECHA_DATABASE)$/.test(message) ? message :
      error?.code === 'EEXIST' ? 'DESTINATION_ALREADY_EXISTS' : 'DATABASE_RECOVERY_FAILED';
    console.error(reason);
    process.exitCode = 1;
  }
}
