#!/bin/sh
set -eu
cd "$(dirname "$0")/dist"
for t in localization rules-first disconnected verify-v3 retry-v3 ast-check test-rp
do
  echo "Testing $t"
  node "../$t.cjs"
done
echo 'All seven checks completed'
