const User = require('sidequest-database/models/User');
const { HttpError } = require('./http');

// Roles that exist on the server but can never be chosen by the account holder.
// Admin access is the separate `admin` flag, set only by scripts/set-admin.js.
const RESERVED_ROLES = new Set(['admin']);

const invalid = (code, field, message) => new HttpError(400, code, message, { [field]: message });

// Reads the account type from a registration or account-type request body (#117, #118):
// `{ role: 'regular' | 'developer', developerCertification: true }`. The certification
// is required, and must be exactly `true`, only for `developer`. When `required` is
// false a missing role means `regular`, so the legacy registration body still works.
function accountTypeParam(body, { required }) {
  const role = body?.role;
  if (role === undefined && !required) return 'regular';
  if (typeof role === 'string' && RESERVED_ROLES.has(role.trim().toLowerCase())) {
    throw invalid('ROLE_NOT_ALLOWED', 'role', 'That account type cannot be chosen.');
  }
  if (!User.ROLES.includes(role)) {
    throw invalid('INVALID_ROLE', 'role', `role must be one of: ${User.ROLES.join(', ')}.`);
  }
  if (role === 'developer' && body.developerCertification !== true) {
    throw invalid('CERTIFICATION_REQUIRED', 'developerCertification',
      'Confirm that you are a developer or authorized representative of the games you intend to claim.');
  }
  return role;
}

// The role a response reports. Anything other than a stored `developer` is regular,
// including documents saved before roles existed.
const roleOf = user => (user?.role === 'developer' ? 'developer' : 'regular');

module.exports = { accountTypeParam, roleOf, RESERVED_ROLES };
