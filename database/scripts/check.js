// `npm run check`: confirms MongoDB is reachable with the current .env settings.
// Prints the database name on success; exits with code 1 and the reason on failure.
const { connectDatabase, disconnectDatabase } = require('..');

async function main() {
  try {
    const connection = await connectDatabase();
    // Connecting doesn't prove the server answers queries, so ping it.
    await connection.db.command({ ping: 1 });
    console.log(`Connected to ${connection.name}.`);
  } catch (error) {
    console.error('Database connection failed:', error.message);
    process.exitCode = 1;
  } finally {
    await disconnectDatabase();
  }
}

main();
