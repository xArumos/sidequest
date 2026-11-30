const { disconnectDatabase } = require('sidequest-database');
const User = require('sidequest-database/models/User');

// Finds exactly one user by id, email, or username for the operator scripts.
// Call it after connectDatabase().
async function findOneUser(identifier, fields = 'displayName email') {
  const value = identifier?.trim().toLowerCase();
  if (!value) throw new Error('Pass --user.');
  const filter = /^[a-f\d]{24}$/.test(value) ? { _id: value }
    : value.includes('@') ? { email: value } : { username: value };
  const users = await User.find(filter, fields).limit(2).lean();
  if (!users.length) throw new Error(`No user matches ${identifier}.`);
  // Google and password accounts may share an email address; refuse to guess.
  if (users.length > 1) throw new Error(`More than one user matches ${identifier}; use the user id instead.`);
  return users[0];
}

// Runs a script's main(), reporting a failure as `<label> failed: <message>` with
// exit code 1, and always disconnects.
function runScript(label, main) {
  return main()
    .catch(error => {
      console.error(`${label} failed:`, error.message);
      process.exitCode = 1;
    })
    .finally(disconnectDatabase);
}

module.exports = { findOneUser, runScript };
