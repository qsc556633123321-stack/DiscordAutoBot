const { buildFullGuildDesiredState } = require('../domain/community/serverGovernanceDesiredState');
const { ROLES } = require('../domain/community/communityArchitectureV3');
const GAME_REGISTRY = require('../domain/games/gameRegistry');
const { getGameRoleKey, getGameRoleName } = require('../domain/games/gameAccessPolicy');
const { createServerGovernanceExecutionUseCase } = require('../application/community/serverGovernanceExecutionUseCase');
const { createDiscordGuildStructureMutationGateway } = require('../infrastructure/discord/discordGuildStructureMutationGateway');
const { createDiscordGuildChannelInventoryAdapter } = require('../infrastructure/discord/discordGuildChannelInventoryAdapter');
const { createServerGovernanceIdentityResolver } = require('../infrastructure/discord/serverGovernanceIdentityResolver');
const { createServerGovernanceResourceIdentityPolicy } = require('../domain/community/serverGovernanceResourceIdentityPolicy');
const { canOrderChannel, projectChannelPositions, validChannelOrdering } = require('../domain/community/serverGovernanceOrdering');

const channelOrderingPolicy = Object.freeze({ canOrderChannel, projectChannelPositions, validChannelOrdering });

function createGovernanceExecutionIdentityOptions({ resolveGuild, classifyResource, desiredState }) {
  const roleNames = Object.freeze({ everyone: '@everyone', ...Object.fromEntries(ROLES.map((role) => [role.key, role.name])), ...Object.fromEntries(GAME_REGISTRY.map((game) => [getGameRoleKey(game.id), getGameRoleName(game)])) });
  const identityResolver = createServerGovernanceIdentityResolver({ roleNames });
  const resourceIdentityPolicy = createServerGovernanceResourceIdentityPolicy({ desiredState });
  return { resolveGuild, classifyResource, roleNames, classifyInventory: resourceIdentityPolicy.classifyInventory, resolveRolesByKey: identityResolver.resolveRolesByKey, channelOrderingPolicy };
}

function createServerGovernanceExecutionFeature({ resolveGuild, classifyResource } = {}) {
  const desiredState = buildFullGuildDesiredState();
  const identityOptions = createGovernanceExecutionIdentityOptions({ resolveGuild, classifyResource, desiredState });
  const mutationGateway = createDiscordGuildStructureMutationGateway(identityOptions);
  const inventoryPort = createDiscordGuildChannelInventoryAdapter(identityOptions);
  return Object.freeze({ serverGovernanceExecution: createServerGovernanceExecutionUseCase({ mutationGateway, desiredState }), readGuildInventory: (request) => inventoryPort.readGuildInventory(request) });
}
module.exports = { createServerGovernanceExecutionFeature, createGovernanceExecutionIdentityOptions };
