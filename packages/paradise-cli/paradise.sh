#!/bin/sh
set -eu
# Executed only by the human operator; no global shell installation or login needed.
BIN="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)"
: "${PARADISE_HOME:?Start Paradise Terminal first (owner workspace required)}"
exec /usr/bin/env -i PATH=/usr/bin:/bin PARADISE_HOME="$PARADISE_HOME" "$BIN/node" "$BIN/../packages/paradise-cli/main.mjs" "$@"
