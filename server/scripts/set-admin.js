const { parseArgs } = require('node:util');
const { connectDatabase } = require('sidequest-database');
const User = require('sidequest-database/models/User');
const { findOneUser, runScript } = require('./script-helpers');

const USAGE = `Usage:
  npm run set:admin -- --user <username, email, or user id>
  npm run set:admin -- --user <username, email, or user id> --revoke`;

// The only way to grant or revoke the admin flag (issue #93); no API route changes it.
async function main() {
  const { values } = parseArgs({
    options: { user: { type: 'string' }, revoke: { type: 'boolean', default: false } },
  });
  if (!values.user?.trim()) throw new Error(`Pass --user.\n${USAGE}`);

  await connectDatabase();
  const user = await findOneUser(values.user);
  const admin = !values.revoke;
  await User.updateOne({ _id: user._id }, { $set: { admin } });
  console.log(`${user.displayName} <${user.email}> is ${admin ? 'now' : 'no longer'} an admin.`);
}

runScript('Setting admin', main);
