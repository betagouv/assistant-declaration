// Mock for @otplib/v12-adapter
// Uses Node crypto directly to avoid ESM dependency issues

const crypto = require('crypto');

function generateSecret() {
  return crypto.randomBytes(20).toString('base64');
}

function generate(secret, epoch = null) {
  const timestamp = epoch ? epoch : Math.floor(Date.now() / 1000);
  const period = 30;
  const timeStep = Math.floor(timestamp / period);
  const key = Buffer.from(secret, 'base64');
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(timeStep));
  const hmac = crypto.createHmac('sha1', key).update(message).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary = ((hmac[offset] & 0x7f) << 24) | ((hmac[offset + 1] & 0xff) << 16) | ((hmac[offset + 2] & 0xff) << 8) | (hmac[offset + 3] & 0xff);
  const code = (binary % 1000000).toString().padStart(6, '0');
  return code;
}

function check(code, secret, epoch = null) {
  const expected = generate(secret, epoch);
  return expected === code;
}

function uri(secret, accountName, issuerName = '') {
  const encodedSecret = encodeURIComponent(secret);
  const encodedAccount = encodeURIComponent(accountName);
  const issuer = issuerName ? `&issuer=${encodeURIComponent(issuerName)}` : '';
  return `otpauth://totp/${encodedAccount}?secret=${encodedSecret}${issuer}`;
}

// keyuri(accountName, issuer, secret) - same as uri but different argument order
function keyuri(accountName, issuer, secret) {
  return uri(secret, accountName, issuer);
}

module.exports = {
  authenticator: {
    generateSecret,
    generate,
    check,
    uri,
    keyuri,
  },
};
