// Google sign-in: verifies the ID token the browser received from Google.
const { OAuth2Client } = require('google-auth-library');

// Returns a function that checks a Google ID token's signature, expiry and audience
// (our client ID) and resolves to its claims (sub, email, name, picture). Tests pass
// a fake `client` so no request reaches Google.
function createGoogleVerifier(clientId, client = new OAuth2Client()) {
  return async credential => {
    const ticket = await client.verifyIdToken({ idToken: credential, audience: clientId });
    return ticket.getPayload();
  };
}

module.exports = { createGoogleVerifier };
