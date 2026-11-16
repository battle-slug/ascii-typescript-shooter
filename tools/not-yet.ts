// Placeholder for package.json scripts whose tools arrive in later plan tasks.
// Exit code 3 means "not yet implemented", distinct from a failing check (1).
const name = process.argv[2] ?? '(unknown)';
const json = process.argv.includes('--json');
if (json) {
  process.stdout.write(`${JSON.stringify({ ok: false, script: name, reason: 'not yet implemented' })}\n`);
} else {
  process.stderr.write(`${name}: not yet implemented\n`);
}
process.exit(3);
