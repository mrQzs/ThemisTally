// Stands in for the vendored npm-cli.js in channel tests: echoes its arguments as JSON and exits 0,
// so the whole server -> runner -> ledger path runs offline.
const [, , subcommand, pkg, ...fields] = process.argv;
process.stdout.write(JSON.stringify({ fake: 'npm-view', subcommand, package: pkg, fields }) + '\n');
