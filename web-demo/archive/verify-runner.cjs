// Historical transcripts pin the runner before project.js moved into archive.
// Require the precise migration revision as well as the recorded digest.
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const migration = {
  'v5-local.cjs': [
    '04b79a44fc17a4706d2400139276bfbd783eb2daece3dcab5da08bd8373fbc99',
    'f7a908302cb8367931e1f0086e7078019ed3534fc8c1878a3a5eb8f6d7d467d4'
  ],
  'v5-replay.cjs': [
    'feb1c085ca4577cb17d079e9e02903aa6524c47d841da8271a3c7eb258f647a2',
    '652aebfce9d134f5c9ba4f7d12f9209f71a74057cfd219864f115537032bdf3e'
  ]
};

module.exports = function verifyRunner(file, recorded) {
  assert.match(file, /^[a-z0-9-]+\.cjs$/);
  const source = readFileSync(path.join(__dirname, '..', file));
  const current = createHash('sha256').update(source).digest('hex');
  const pair = migration[file];
  assert.equal(current, pair && recorded === pair[0] ? pair[1] : recorded, file);
};
