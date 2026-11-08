// Fail closed if a test forgets to mock a network boundary. No provider, scraper,
// email, or database connection is permitted by this unit-test configuration.
const net = require('node:net');
const tls = require('node:tls');

beforeEach(() => {
  jest.spyOn(net.Socket.prototype, 'connect').mockImplementation(() => {
    throw new Error('Unit tests must mock network connections');
  });
  jest.spyOn(tls, 'connect').mockImplementation(() => {
    throw new Error('Unit tests must mock TLS connections');
  });
  global.fetch = jest.fn().mockRejectedValue(new Error('Unit tests must mock fetch'));
});

afterEach(() => jest.restoreAllMocks());
