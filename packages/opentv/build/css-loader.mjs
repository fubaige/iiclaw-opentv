// Node's contract runner has no CSS loader. The product tests read and check
// the same emitted stylesheet in their DOM before exercising the mount.
import { registerHooks } from 'node:module';
registerHooks({
  load(url, context, next) {
    if (/\/opentv-[\w-]+\.css$/.test(url)) return { format: 'module', source: '', shortCircuit: true };
    return next(url, context);
  },
});
