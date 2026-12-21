export async function refreshJoinedLogin<T>(options: {
  refresh: () => Promise<T>;
  isSuperseded: (error: unknown) => boolean;
  isExited: () => boolean;
  settled: Promise<unknown>;
  isCurrent: () => boolean;
  isTerminal?: (status: T) => boolean;
  merge: (status: T) => T;
}): Promise<T> {
  let supersededAttempts = 0;
  let rechecked = false;
  while (true) {
    const wasCurrent = options.isCurrent();
    try {
      const status = await options.refresh();
      if (options.isExited()) await options.settled;
      if (wasCurrent && !options.isCurrent() && !rechecked && !options.isTerminal?.(status)) {
        rechecked = true;
        continue;
      }
      return options.isCurrent() ? options.merge(status) : status;
    } catch (error) {
      if (!options.isSuperseded(error)) throw error;
      supersededAttempts += 1;
      if (options.isExited()) await options.settled;
      if (supersededAttempts >= 3) throw error;
    }
  }
}
