const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function governanceDocument(kind, { readJsonStrict, updateJsonStrict }) {
  function validate(root) {
    const reject = () => { throw new Error('Invalid governance ' + kind + ' document'); };
    if (!object(root) || root.schemaVersion !== 1 || !object(root.guilds)) reject();
    for (const [guildId, guild] of Object.entries(root.guilds)) {
      if (!object(guild) || !Array.isArray(guild.audit) || guild.audit.some(row => !object(row) || row.guildId !== guildId)) reject();
      if (kind === 'decisions') {
        if (!object(guild.decisions)) reject();
        for (const [id, row] of Object.entries(guild.decisions)) {
          if (!object(row) || row.guildId !== guildId || row.resourceId !== id || row.schemaVersion !== 1 || !row.decision) reject();
        }
      } else if (kind === 'plans') {
        if (!Array.isArray(guild.plans) || guild.plans.some(row => !object(row) || row.plan?.guildId !== guildId || !row.plan.planFingerprint || !Array.isArray(row.plan.operations) || !row.storageStatus)) reject();
      } else if (!Array.isArray(guild.transactions) || guild.transactions.some(row => !object(row) || row.guildId !== guildId || !row.transactionId || !row.status)) reject();
    }
    return root;
  }
  return {
    readJson: (path, fallback) => validate(readJsonStrict(path, fallback)),
    updateJson: (path, update, fallback) => updateJsonStrict(path, current => validate(update(validate(current))), fallback)
  };
}
module.exports = { governanceDocument };
