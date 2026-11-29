const excluded = new Set([
  'afaa4da1b972c7c03c4b239be28a132bc4772b8a',
  '45e0d4005131836862bb69a1340763e2983e9b80'
]);

function observationEcosystem(sha) {
  if (typeof sha !== 'string' || !/^[a-f0-9]{40}$/.test(sha) || excluded.has(sha)) {
    throw new Error('A reviewed replacement SHA is required.');
  }
  const cwd = `/opt/DiscordAutoBot-releases/${sha}`;
  return { apps: [{ name: 'discord-bot-kuro-v1', cwd, script: `${cwd}/src/index.js`, interpreter: '/usr/bin/node',
    exec_mode: 'fork', instances: 1, watch: false, autorestart: false, kill_timeout: 10000,
    env: { NODE_ENV: 'production', NODE_OPTIONS: '', NODE_PATH: '', SERVER_GOVERNANCE_ENABLED: 'false',
      SERVER_GOVERNANCE_EXECUTION_ENABLED: 'false', DASHBOARD_WRITE_ENABLED: 'false',
      KURO_STARTUP_RECOVERY_ENABLED: 'false', KURO_OBSERVATION_ONLY: 'true' } }] };
}

if (require.main === module) {
  try { console.log(JSON.stringify(observationEcosystem(process.argv[2]), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { observationEcosystem };
