process.env.DASHBOARD_SERVE_WEB = 'true';
process.env.NODE_ENV = process.env.NODE_ENV || 'production';

require('dotenv').config();
require('./server').start().catch(() => {
  console.error('Dashboard API failed to start; check server configuration.');
  process.exitCode = 1;
});
