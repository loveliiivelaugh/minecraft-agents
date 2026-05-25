export function write(stream, value) {
  stream.write(value);
}

export function printJson(stream, value) {
  write(stream, `${JSON.stringify(value, null, 2)}\n`);
}

export function printError(stream, message) {
  write(stream, `Error: ${message}\n`);
}

