const release = '/opt/DiscordAutoBot-releases/afaa4da1b972c7c03c4b239be28a132bc4772b8a';

module.exports = { apps: [{
  name: 'discord-bot-kuro-v1', cwd: release, script: `${release}/src/index.js`,
  interpreter: '/usr/bin/node', exec_mode: 'fork', instances: 1,
  autorestart: false, watch: false, kill_timeout: 10000,
  env: {
    NODE_ENV: 'production', NODE_OPTIONS: '', NODE_PATH: '',
    SERVER_GOVERNANCE_ENABLED: 'false', SERVER_GOVERNANCE_EXECUTION_ENABLED: 'false', DASHBOARD_WRITE_ENABLED: 'false'
  }
}] };
