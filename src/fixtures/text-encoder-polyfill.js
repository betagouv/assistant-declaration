// otplib v13 (@otplib/core) instantiates TextEncoder/TextDecoder at module load.
// jest-environment-jsdom does not provide them (jsdom lacks the Encoding API),
// so we polyfill from node:util before any test module is loaded.
const { TextEncoder, TextDecoder } = require('node:util');

if (typeof globalThis.TextEncoder === 'undefined') {
  globalThis.TextEncoder = TextEncoder;
}
if (typeof globalThis.TextDecoder === 'undefined') {
  globalThis.TextDecoder = TextDecoder;
}
