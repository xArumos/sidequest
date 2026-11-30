const { parseArgs } = require('node:util');
const { connectDatabase } = require('sidequest-database');
const GameDeveloper = require('sidequest-database/models/GameDeveloper');
const User = require('sidequest-database/models/User');
require('sidequest-database/models/Game');
const { findOneUser, runScript } = require('./script-helpers');

const USAGE = `Usage:
  npm run set:role -- --list
      List accounts with approved developer game access and their current role
  npm run set:role -- --user <username, email, or user id> --role <${User.ROLES.join(' | ')}>`;

// Sets an account's persistent role explicitly (#117). Accounts approved as developers
// of a game before roles existed read as `regular` and are never promoted
// automatically: list them, confirm each one, then set the role. Admin access is the
// separate admin flag (set-admin.js), not a role.
async function main() {
  const { values } = parseArgs({
    options: { list: { type: 'boolean', default: false }, user: { type: 'string' }, role: { type: 'string' } },
  });
  if (values.list) {
    if (values.user || values.role) throw new Error(`--list takes no other options.\n${USAGE}`);
    await connectDatabase();
    return listApprovedDevelopers();
  }
  if (!values.user?.trim() || !User.ROLES.includes(values.role)) {
    throw new Error(`Pass --user and a --role of ${User.ROLES.join(' or ')}.\n${USAGE}`);
  }

  await connectDatabase();
  const user = await findOneUser(values.user);
  await User.updateOne({ _id: user._id }, { $set: { role: values.role } }, { runValidators: true });
  console.log(`${user.displayName} <${user.email}> is now a ${values.role} account.`);
}

async function listApprovedDevelopers() {
  const approvals = await GameDeveloper.find({ status: 'approved' }).sort({ user: 1, decidedAt: 1 })
    .populate('user', 'displayName email role').populate('game', 'title').lean();
  const byUser = new Map();
  for (const { user, game } of approvals) {
    if (!user) continue;
    const entry = byUser.get(String(user._id)) ?? { user, games: [] };
    entry.games.push(game?.title ?? 'deleted game');
    byUser.set(String(user._id), entry);
  }
  if (!byUser.size) console.log('No accounts have approved developer game access.');
  for (const [id, { user, games }] of byUser) {
    // Documents saved before roles existed have no role and read as regular.
    console.log(`${id}  ${user.role ?? 'regular'}  ${user.displayName} <${user.email}>  ${games.join(', ')}`);
  }
}

runScript('Setting role', main);
