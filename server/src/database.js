export function databaseStartupMessage(error, uri) {
  const failures = [error, error.cause];
  for (const server of error.reason?.servers?.values() || []) {
    failures.push(server.error, server.error?.cause);
  }
  const codes = new Set(failures.map((failure) => failure?.code));
  const local = /^mongodb:\/\/(?:[^@/]+@)?(?:localhost|127\.0\.0\.1|\[::1\])(?=[:/?]|$)/i.test(uri);
  if (codes.has(18) || codes.has(8000) || codes.has('AuthenticationFailed')) {
    return 'MongoDB authentication failed. Check the database user, password encoding, and authSource in server/.env.';
  }
  if (codes.has('ENOTFOUND') || codes.has('EAI_AGAIN')) {
    return 'MongoDB DNS lookup failed. Check the hostname in server/.env and your network DNS settings.';
  }
  if (local) {
    return 'MongoDB could not be reached. Start the local MongoDB service and check the host and port in server/.env.';
  }
  return 'MongoDB could not be reached. Check the connection settings in server/.env, network access, and the Atlas IP access list if using Atlas.';
}
