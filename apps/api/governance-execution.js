const { createServerGovernanceExecutionSafetyFeature } = require('../../src/composition/serverGovernanceExecutionSafetyFeature');
const { getServerGovernanceConfiguration } = require('../../src/core/serverGovernanceConfiguration');

const { createRestGovernanceGuildResolver, snowflake } = require('../../src/infrastructure/discord/discordGovernanceRestGuildResolver');

function createDashboardGovernanceExecution({ request, configuration = getServerGovernanceConfiguration() } = {}) {
  const enabled = configuration.governanceEnabled === true && configuration.executionEnabled === true;
  return createServerGovernanceExecutionSafetyFeature({
    resolveGuild: createRestGovernanceGuildResolver(request),
    configuration: { ...configuration, executionEnabled: enabled }
  }).serverGovernanceExecutionSafety;
}

module.exports = { createDashboardGovernanceExecution, createRestGovernanceGuildResolver, snowflake };
