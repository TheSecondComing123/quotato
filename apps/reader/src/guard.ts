// Runs before PDF.js is evaluated: the reader must never run with the app's origin (decision 0005).
if (self.origin !== 'null')
  throw new Error(`reader refused to run: origin is ${self.origin}, expected an opaque origin`);
