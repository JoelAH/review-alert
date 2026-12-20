// The legacy Serverless CLI expects require('decompress') to return a function.
// Keep its asynchronous API while using the maintained ESM extraction library.
module.exports = (...args) => import('@xhmikosr/decompress').then(({ default: decompress }) => decompress(...args));
