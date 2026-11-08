import '@testing-library/jest-dom'

// External boundaries must be mocked. This also protects tests that accidentally
// reach a real SDK through an incomplete mock.
const net = require('node:net');
const tls = require('node:tls');
let networkSpy: jest.SpyInstance;
let tlsSpy: jest.SpyInstance;
beforeEach(() => {
  networkSpy = jest.spyOn(net.Socket.prototype, 'connect').mockImplementation(() => {
    throw new Error('Unit tests must mock network connections');
  });
  tlsSpy = jest.spyOn(tls, 'connect').mockImplementation(() => {
    throw new Error('Unit tests must mock TLS connections');
  });
});
afterEach(() => {
  networkSpy.mockRestore();
  tlsSpy.mockRestore();
});

// Polyfills for Node.js environment
const { TextEncoder, TextDecoder } = require('util');
global.TextEncoder = TextEncoder;
global.TextDecoder = TextDecoder;

// Mock Firebase auth
jest.mock('firebase/auth', () => ({
  onAuthStateChanged: jest.fn(),
  getAuth: jest.fn(),
}));

// Mock Firebase config
jest.mock('@/lib/firebase/config', () => ({
  auth: {},
}));

// Set up environment variables for testing
process.env.EMAIL_DISPOSABLE_CHECK_ENABLED = 'true';
process.env.EMAIL_DISPOSABLE_CACHE_ENABLED = 'true';
process.env.EMAIL_DISPOSABLE_CACHE_TTL = '86400000';
process.env.EMAIL_MAX_LENGTH = '254';
process.env.AUTH_MIN_PASSWORD_LENGTH = '8';
process.env.AUTH_MAX_PASSWORD_LENGTH = '128';
process.env.AUTH_SESSION_EXPIRATION_DAYS = '5';
