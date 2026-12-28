const { AsyncLocalStorage } = require("node:async_hooks");
const context = new AsyncLocalStorage();
module.exports = {
  withMedia: (request, fn) => context.run(request, fn),
  request: (action, input = {}) => context.getStore()(action, input),
};
