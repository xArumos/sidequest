const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const User = require('sidequest-database/models/User');
const { requireAuth } = require('../src/auth');
const { createDevelopersRouter } = require('../src/developers');
const { startApi } = require('./helpers/api');

const password = 'a long enough demo password';
const certified = { role: 'developer', developerCertification: true };

// Persistent account roles at registration and sign-in (#117) and the first-sign-in
// account type choice for new Google accounts (#118), through the real auth routes.
describe('account roles and account-type selection (#117, #118)', () => {
  let api;

  before(async () => {
    api = await startApi({ '': [createDevelopersRouter({ requireAuth })] });
    await api.reset();
  });
  after(() => api.stop());

  // Like api.request, but also returns the session cookie a sign-in sets.
  async function post(path, body, cookie) {
    const response = await fetch(`${api.base}${path}`, {
      method: 'POST',
      headers: { Origin: api.origin, 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }) },
      body: JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null, cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }
  const me = async cookie => (await api.request('/auth/me', { cookie })).body.user;
  const choose = (cookie, body) => post('/auth/account-type', body, cookie);
  const google = sub => post('/auth/google', { credential: sub });
  const logout = cookie => post('/auth/logout', {}, cookie);
  const register = (name, fields = {}) => post('/auth/register', {
    username: name, email: `${name}@example.com`, password, ...fields,
  });
  const accountType = user => ({ role: user.role, accountTypePending: user.accountTypePending });

  describe('registration (#117)', () => {
    test('the legacy body creates a regular account that is never eligible to choose', async () => {
      const created = await register('legacy_player');
      assert.equal(created.status, 201);
      assert.deepEqual(accountType(created.body.user), { role: 'regular', accountTypePending: false });
      assert.equal((await User.findById(created.body.user.id).lean()).role, 'regular');
      const denied = await choose(created.cookie, certified);
      assert.equal(denied.status, 409);
      assert.equal(denied.body.error.code, 'ACCOUNT_TYPE_NOT_PENDING');
      assert.equal((await me(created.cookie)).role, 'regular', 'a password account cannot upgrade itself');
      assert.deepEqual(accountType((await register('explicit_regular', { role: 'regular' })).body.user),
        { role: 'regular', accountTypePending: false });
    });

    test('a certified developer registration persists through login and session restore', async () => {
      const created = await register('studio_dev', certified);
      assert.equal(created.status, 201);
      assert.deepEqual(accountType(created.body.user), { role: 'developer', accountTypePending: false });
      assert.equal((await me(created.cookie)).role, 'developer');
      await logout(created.cookie);
      const login = await post('/auth/login', { identifier: 'studio_dev', password });
      assert.equal(login.status, 200);
      assert.equal(login.body.user.role, 'developer');
      assert.equal((await api.request('/dev/games', { cookie: login.cookie })).status, 200);

      // The response reads the database, so an operator's change shows on the next restore.
      await User.updateOne({ username: 'studio_dev' }, { $set: { role: 'regular' } });
      assert.equal((await me(login.cookie)).role, 'regular');
      assert.equal((await api.request('/dev/games', { cookie: login.cookie })).body.error.code, 'DEVELOPER_ROLE_REQUIRED');
    });

    test('rejects missing certification, invalid roles, and reserved roles without creating an account', async () => {
      const cases = [
        [{ role: 'developer' }, 'CERTIFICATION_REQUIRED', 'developerCertification'],
        [{ role: 'developer', developerCertification: false }, 'CERTIFICATION_REQUIRED', 'developerCertification'],
        [{ role: 'developer', developerCertification: 'true' }, 'CERTIFICATION_REQUIRED', 'developerCertification'],
        [{ role: 'admin', developerCertification: true }, 'ROLE_NOT_ALLOWED', 'role'],
        [{ role: ' Admin ' }, 'ROLE_NOT_ALLOWED', 'role'],
        [{ role: 'owner' }, 'INVALID_ROLE', 'role'],
        [{ role: 'Developer', developerCertification: true }, 'INVALID_ROLE', 'role'],
        [{ role: null }, 'INVALID_ROLE', 'role'],
        [{ role: ['developer'], developerCertification: true }, 'INVALID_ROLE', 'role'],
      ];
      for (const [fields, code, field] of cases) {
        const response = await register('rejected_dev', fields);
        assert.equal(response.status, 400, JSON.stringify(fields));
        assert.equal(response.body.error.code, code, JSON.stringify(fields));
        assert.ok(response.body.error.fields[field], JSON.stringify(fields));
        assert.equal(response.cookie, undefined);
      }
      assert.equal(await User.countDocuments({ username: 'rejected_dev' }), 0);
    });
  });

  describe('Google account-type selection (#118)', () => {
    test('a new Google account stays eligible across refresh and logout/login until it chooses', async () => {
      const first = await google('newcomer');
      assert.deepEqual(accountType(first.body.user), { role: 'regular', accountTypePending: true });
      assert.deepEqual(accountType(await me(first.cookie)), { role: 'regular', accountTypePending: true }, 'refresh');
      assert.equal((await api.request('/dev/games', { cookie: first.cookie })).status, 403, 'regular until chosen');

      await logout(first.cookie);
      const again = await google('newcomer');
      assert.equal(again.body.user.id, first.body.user.id);
      assert.equal(again.body.user.accountTypePending, true, 'still eligible after logout and login');

      for (const [body, code] of [
        [{ role: 'developer' }, 'CERTIFICATION_REQUIRED'],
        [{ role: 'developer', developerCertification: 'yes' }, 'CERTIFICATION_REQUIRED'],
        [{ role: 'admin', developerCertification: true }, 'ROLE_NOT_ALLOWED'],
        [{ role: 'moderator' }, 'INVALID_ROLE'],
        [{}, 'INVALID_ROLE'],
      ]) {
        const response = await choose(again.cookie, body);
        assert.equal(response.status, 400, JSON.stringify(body));
        assert.equal(response.body.error.code, code, JSON.stringify(body));
      }
      assert.deepEqual(accountType(await me(again.cookie)), { role: 'regular', accountTypePending: true }, 'failures change nothing');

      const chosen = await choose(again.cookie, certified);
      assert.equal(chosen.status, 200);
      assert.equal(chosen.body.user.id, first.body.user.id);
      assert.deepEqual(accountType(chosen.body.user), { role: 'developer', accountTypePending: false });
      assert.deepEqual(accountType(await me(again.cookie)), { role: 'developer', accountTypePending: false }, 'refresh');
      assert.equal((await api.request('/dev/games', { cookie: again.cookie })).status, 200);

      for (const body of [certified, { role: 'regular' }]) {
        const repeat = await choose(again.cookie, body);
        assert.equal(repeat.status, 409, JSON.stringify(body));
        assert.equal(repeat.body.error.code, 'ACCOUNT_TYPE_NOT_PENDING');
      }
      await logout(again.cookie);
      const returning = await google('newcomer');
      assert.deepEqual(accountType(returning.body.user), { role: 'developer', accountTypePending: false }, 'after logout and login');
    });

    test('choosing Regular User completes onboarding and cannot later upgrade', async () => {
      const { cookie } = await google('casual');
      const chosen = await choose(cookie, { role: 'regular', developerCertification: true });
      assert.equal(chosen.status, 200);
      assert.deepEqual(accountType(chosen.body.user), { role: 'regular', accountTypePending: false });
      assert.equal((await choose(cookie, certified)).status, 409);
      assert.equal((await me(cookie)).role, 'regular');
    });

    test('a returning Google account keeps its data and permissions and is never eligible', async () => {
      // Saved before roles existed: no role and no accountTypePending field.
      await User.collection.insertOne({ googleId: 'veteran', email: 'old@example.com', displayName: 'Veteran', bio: 'Kept.', admin: true });
      const signedIn = await google('veteran');
      assert.deepEqual(accountType(signedIn.body.user), { role: 'regular', accountTypePending: false });
      assert.equal(signedIn.body.user.admin, true);
      assert.equal(signedIn.body.user.displayName, 'Veteran');
      assert.equal((await choose(signedIn.cookie, certified)).body.error.code, 'ACCOUNT_TYPE_NOT_PENDING');
      const stored = await User.findOne({ googleId: 'veteran' }).lean();
      assert.equal(stored.role, undefined, 'the role was not written');
      assert.equal(stored.bio, 'Kept.');
    });

    test('competing selections apply exactly once', async () => {
      const { cookie } = await google('racer');
      const results = await Promise.all([choose(cookie, certified), choose(cookie, { role: 'regular' })]);
      assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
      const winner = results.find(result => result.status === 200).body.user.role;
      assert.equal((await me(cookie)).role, winner);
    });

    test('requires a session and a same-origin JSON request', async () => {
      assert.equal((await choose(undefined, certified)).status, 401);
      const { cookie } = await google('guarded');
      const foreign = await api.request('/auth/account-type', { method: 'POST', cookie, body: certified, origin: 'https://evil.example' });
      assert.equal(foreign.status, 403);
      assert.equal(foreign.body.error.code, 'INVALID_ORIGIN');
      const form = await fetch(`${api.base}/auth/account-type`, {
        method: 'POST', body: 'role=developer&developerCertification=true',
        headers: { Origin: api.origin, Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
      });
      assert.equal(form.status, 400);
      assert.equal((await me(cookie)).accountTypePending, true);
    });
  });
});
