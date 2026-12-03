export function io() { const noop = () => {}; return { on: noop, off: noop, emit: noop, connect: noop, disconnect: noop, connected: false }; }
