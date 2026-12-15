// Source files import siblings as "./x.js" (NodeNext ESM). Jest resolves them to "./x.ts" only when the
// .js file does not exist, so imports inside node_modules are left untouched.
module.exports = (path, options) => {
  try {
    return options.defaultResolver(path, options);
  } catch (error) {
    if (path.startsWith(".") && path.endsWith(".js")) {
      return options.defaultResolver(path.slice(0, -3) + ".ts", options);
    }
    throw error;
  }
};
